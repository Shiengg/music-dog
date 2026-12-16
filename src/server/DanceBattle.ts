import { danceSpot, FALLBACK_TEMPOS, FLOOR, judge, nearDance, POINTS, type DanceAction, type DanceState, type Dancer, type Grade } from '../shared/dance';
import type { Ack, Member, Playback } from '../shared/protocol';
import { playbackTimeAt, playbackPosition } from '../shared/playbackTime';
import { gridTrusted, type AudioAnalysis } from './beatMix';

export class DanceBattle {
  private readonly state: DanceState = { players: [], round: null, title: '', status: '', winner: '', fallbackBpm: FALLBACK_TEMPOS[0].bpm };
  private timer?: ReturnType<typeof setTimeout>;
  private track = '';
  private serial = 0;
  private level = 0;

  constructor(private readonly now: () => number, private readonly music: () => {
    playback: Playback; analysis?: AudioAnalysis;
  }, private readonly broadcast: (state: DanceState) => void) {}

  snapshot(): DanceState { return this.state; }
  player(id: string) { return this.state.players.find(p => p.id === id); }

  act(member: Member, action: DanceAction): Ack {
    const { players, round } = this.state;
    const player = this.player(member.id);
    if (action?.type === 'tempo') {
      if (!player || !FALLBACK_TEMPOS.some(t => t.bpm === action.bpm))
        return { ok: false, error: 'Không thể chọn nhịp này' };
      if (this.state.fallbackBpm !== action.bpm) {
        this.state.fallbackBpm = action.bpm;
        this.broadcast(this.state);
      }
      return { ok: true };
    }
    if (action?.type === 'leave') {
      this.leave(member.id);
      return { ok: true };
    }
    if (action?.type === 'join') {
      if (player) return { ok: true };
      if (!nearDance(member.x, member.z) || member.emote?.id === 'sit') return { ok: false, error: 'Đến gần sàn nhảy để tham gia' };
      if (players.length >= FLOOR.capacity) return { ok: false, error: 'Sàn đã đủ 8 người' };
      let slot = 0;
      while (players.some(p => p.slot === slot)) slot++;
      const late = round && round.beats[8] - this.now() < 1500;
      players.push({ id: member.id, name: member.name, slot, score: 0, combo: 0, grade: null, judged: late ? round.id : -1 });
      Object.assign(member, danceSpot(slot));
      if (players.length === 1) this.restart();
      else this.broadcast(this.state);
      return { ok: true };
    }
    if (action?.type !== 'hit' || !player || !round || round.id !== action.round || player.judged === round.id ||
        !Array.isArray(action.keys) || action.keys.length > 8 || !Number.isFinite(action.at))
      return { ok: false, error: 'Lượt không hợp lệ' };
    const now = this.now();
    // Accept one input per phrase, with bounded transit and audio calibration allowance.
    const at = Math.max(now - 400, Math.min(now + 180, action.at));
    this.score(player, judge(round, action.keys, at));
    this.broadcast(this.state);
    return { ok: true };
  }

  private score(player: Dancer, grade: Grade) {
    player.judged = this.state.round!.id;
    player.grade = grade;
    player.combo = grade === 'MISS' ? 0 : player.combo + 1;
    player.score += POINTS[grade] + Math.min(10, Math.max(0, player.combo - 1)) * 20;
  }

  leave(id: string) {
    const i = this.state.players.findIndex(p => p.id === id);
    if (i < 0) return;
    this.state.players.splice(i, 1);
    if (!this.state.players.length) {
      this.dispose();
      this.track = '';
      this.state.round = null;
      this.state.winner = '';
    }
    this.broadcast(this.state);
  }

  dispose() { clearTimeout(this.timer); }

  restart() {
    this.dispose();
    const s = this.state;
    if (!s.players.length) return;
    const { playback: pb } = this.music();
    const id = pb.item?.id ?? '';
    if (this.track !== id) {
      const best = [...s.players].sort((a, b) => b.score - a.score)[0];
      s.winner = best.score ? s.players.filter(p => p.score === best.score).map(p => p.name).join(', ') + ' · ' + best.score : '';
      for (const p of s.players) Object.assign(p, { combo: 0, score: 0, grade: null });
      this.level = 0;
      this.track = id;
    }
    s.title = pb.item?.title ?? '';
    s.round = null;
    this.next(this.now() + 500);
  }

  private next(earliest: number) {
    const { playback: pb, analysis } = this.music();
    const s = this.state;
    s.status = !pb.item ? 'Chờ phòng phát nhạc' : pb.pausedAt !== null ? 'Nhạc đang tạm dừng' : '';
    s.round = null;
    if (!s.status) {
      const start = Math.max(earliest, pb.startedAt);
      const pos = Math.max(0, playbackPosition(pb, start));
      const grid = analysis?.beats ?? [];
      let index = grid.findIndex(t => t >= pos - .015);
      if (index >= 0) {
        const bar = analysis?.downbeats.find(t => t >= pos - .015);
        const offset = bar === undefined ? -1 : grid.slice(index, index + 4).findIndex(t => Math.abs(t - bar) < .05);
        index = offset >= 0 ? index + offset : Math.ceil(index / 4) * 4;
      }
      const times = index >= 0 ? grid.slice(index, index + 9) : [];
      const fallback = times.length !== 9 || !analysis || !gridTrusted(analysis, times[0], times[8]) ||
        times.some((t, i) => !Number.isFinite(t) ||
        (i > 0 && (t - times[i - 1] < .22 || t - times[i - 1] > 1.4)));
      // A playback speed ramp must not change the selected fallback tempo.
      const period = 60000 / s.fallbackBpm;
      const first = Math.ceil((start - pb.startedAt - 5) / period);
      const beats = fallback
        ? Array.from({ length: 9 }, (_, i) => Math.round(pb.startedAt + (first + i) * period))
        : times.map(t => Math.round(playbackTimeAt(pb, t)));
      if (pb.duration && beats[8] >= playbackTimeAt(pb, pb.duration)) s.status = 'Chờ bài tiếp theo';
      else {
        const keys = Array.from({ length: Math.min(8, 4 + Math.floor(this.level / 3)) }, () => Math.floor(Math.random() * 4));
        const id = ++this.serial;
        s.round = { id, keys, beats, fallback, bpm: Math.round(480000 / (beats[8] - beats[0])) };
        this.timer = setTimeout(() => {
          if (s.round?.id !== id) return;
          for (const p of s.players) if (p.judged !== id) this.score(p, 'MISS');
          this.level++;
          this.next(beats[8]);
        }, Math.max(0, beats[8] + 550 - this.now()));
      }
    }
    this.broadcast(s);
  }
}
