import type { Playback, Votes } from '../../shared/protocol';
import { sourceLabel } from '../../shared/media';
import { fmt } from '../world/StageScreen';
import { $ } from './dom';

export type NowPlayingActions = {
  voteSkip(): void;
  togglePause(): void;
  seek(sec: number): void;
  volume(v: number): void;
};

const VOL_KEY = 'lounge.volume';

export class NowPlaying {
  private readonly root = $('#now-playing');
  private readonly fill = $('#np-fill');
  private readonly bar = $('#np-bar');
  private readonly pos = $('#np-pos');
  private readonly dur = $('#np-dur');
  private readonly volume = $<HTMLInputElement>('#volume');
  private readonly mute = $('#mute-btn');
  private playback: Playback | null = null;
  private duration = 0;
  private lastVolume = 80;
  isHost = false;

  constructor(private readonly actions: NowPlayingActions) {
    const saved = Number(localStorage.getItem(VOL_KEY));
    this.volume.value = String(Number.isFinite(saved) && localStorage.getItem(VOL_KEY) !== null ? saved : 80);
    this.lastVolume = Number(this.volume.value) || 80;
    $('#skip-btn').addEventListener('click', () => this.actions.voteSkip());
    $('#host-toggle').addEventListener('click', () => this.actions.togglePause());
    this.volume.addEventListener('input', () => this.applyVolume());
    this.mute.addEventListener('click', () => {
      const v = Number(this.volume.value);
      if (v > 0) {
        this.lastVolume = v;
        this.volume.value = '0';
      } else this.volume.value = String(this.lastVolume || 80);
      this.applyVolume();
    });
    this.bar.addEventListener('click', (e) => {
      if (!this.isHost || !this.duration || this.playback?.item?.live) return;
      const r = this.bar.getBoundingClientRect();
      this.actions.seek(((e.clientX - r.left) / r.width) * this.duration);
    });
  }

  currentVolume(): number {
    return Number(this.volume.value);
  }

  /** Set the volume from elsewhere (the floating window) as if the slider moved. */
  setVolume(v: number): void {
    this.volume.value = String(Math.max(0, Math.min(100, Math.round(v))));
    this.applyVolume();
  }

  private applyVolume(): void {
    const v = Number(this.volume.value);
    localStorage.setItem(VOL_KEY, String(v));
    this.mute.classList.toggle('muted', v === 0);
    this.actions.volume(v);
  }

  setHost(isHost: boolean): void {
    this.isHost = isHost;
    this.root.classList.toggle('is-host', isHost);
  }

  setPlayback(pb: Playback, selfId: string): void {
    this.playback = pb;
    const item = pb.item;
    const thumb = $('#np-thumb');
    const badge = $('#np-source');
    if (!item) {
      thumb.style.backgroundImage = '';
      badge.textContent = '';
      badge.className = 'source-badge';
      $('#np-title').textContent = 'Chưa phát bài nào';
      $('#np-sub').textContent = 'Tìm bài hoặc dán link vào hàng đợi để bắt đầu';
    } else {
      thumb.style.backgroundImage = item.thumbnail ? `url("${encodeURI(item.thumbnail)}")` : '';
      badge.textContent = sourceLabel(item.source).toUpperCase();
      badge.className = `source-badge ${item.source}`;
      $('#np-title').textContent = item.title;
      $('#np-sub').textContent = `${item.author ? `${item.author} · ` : ''}${item.addedByName} chọn`;
    }
    // A livestream: no progress, no pause, no seek; a red "TRỰC TIẾP" instead of the times.
    this.root.classList.toggle('live', !!item?.live);
    $('#host-toggle').classList.toggle('paused', pb.pausedAt !== null);
    $('#host-toggle').setAttribute('aria-label', pb.pausedAt !== null ? 'Phát tiếp' : 'Tạm dừng');
    const skipText = item && item.addedBy === selfId ? 'Bỏ bài mình' : 'Bỏ qua';
    $('#skip-label').textContent = skipText;
    $('#skip-btn').title = item && item.addedBy === selfId ? skipText : `Vote ${skipText.toLowerCase()} bài này`;
    ($('#skip-btn') as HTMLButtonElement).disabled = !item;
  }

  setVotes(votes: Votes, selfId: string): void {
    $('#skip-count').textContent = `${votes.count}/${votes.needed}`;
    $('#skip-btn').classList.toggle('voted', votes.voters.includes(selfId));
  }

  tick(position: number, duration: number): void {
    this.duration = duration;
    const pb = this.playback;
    if (!pb?.item) {
      this.fill.style.width = '0%';
      this.pos.textContent = '0:00';
      this.dur.textContent = '0:00';
      return;
    }
    if (pb.item.live) {
      this.fill.style.width = '100%';
      this.pos.textContent = '🔴 TRỰC TIẾP';
      this.dur.textContent = '';
      return;
    }
    const p = Math.max(0, duration ? Math.min(position, duration) : position);
    this.fill.style.width = duration ? `${(p / duration) * 100}%` : '0%';
    this.pos.textContent = fmt(p);
    this.dur.textContent = duration ? fmt(duration) : '--:--';
  }
}
