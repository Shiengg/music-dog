import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { danceBeat, danceSpot, FLOOR, judge, nearDance, type DanceRound } from '../../src/shared/dance';
import { Room, type NewItem } from '../../src/server/Room';

const song: NewItem = { source: 'upload', mediaId: 'song', title: 'Track', author: '', url: 'song.mp3', thumbnail: null };
const grid = Array.from({ length: 100 }, (_, i) => .3 + i * .6);
const audio = { beats: grid, downbeats: grid.filter((_, i) => i % 4 === 0), duration: 60, bpm: 100 };

describe('Dance Battle', () => {
  let room: Room;
  beforeEach(() => {
    vi.useFakeTimers();
    room = new Room('disco', () => {});
    room.join('p', 'An', null);
    room.move('p', FLOOR.x, FLOOR.z);
  });
  afterEach(() => { room.dispose(); vi.useRealTimers(); });
  const join = (id: string) => room.danceAction(id, { type: 'join' });
  const state = () => room.snapshot('p').dance!;
  const hit = (r: DanceRound) => room.danceAction('p', { type: 'hit', round: r.id, keys: r.keys, at: r.beats[8] });

  it('uses measured beats and rejects wrong sequences, stale or duplicate hits', () => {
    room.add('p', song, audio);
    expect(join('p').ok).toBe(true);
    const r = state().round!;
    expect(r).toMatchObject({ bpm: 100, fallback: false });
    expect(r.beats[8] - r.beats[0]).toBe(4800);
    expect(danceBeat(r, r.beats[1] + 300)).toBeCloseTo(1.5);
    expect(judge(r, [], r.beats[8])).toBe('MISS');
    for (const [d, grade] of [[40, 'PERFECT'], [80, 'GREAT'], [120, 'COOL'], [180, 'BAD'], [181, 'MISS']] as const) {
      expect(judge(r, r.keys, r.beats[8] - d)).toBe(grade);
    }
    vi.advanceTimersByTime(r.beats[8] - Date.now() + 110);
    expect(hit(r).ok).toBe(true);
    expect(hit(r).ok).toBe(false);
    expect(state().players[0]).toMatchObject({ grade: 'PERFECT', combo: 1, score: 1000 });
    vi.advanceTimersByTime(550);
    expect(hit(r).ok).toBe(false);
    const next = state().round!;
    vi.advanceTimersByTime(next.beats[8] - Date.now() + 551);
    expect(state().players[0]).toMatchObject({ grade: 'MISS', combo: 0, score: 1000 });
  });

  it('shares tempo changes on the next fallback round without interrupting play', () => {
    room.add('p', song);
    const change = (bpm: 120 | 150 | 180) => room.danceAction('p', { type: 'tempo', bpm });
    expect(change(150).ok).toBe(false);
    join('p');
    expect(change(200 as 180).ok).toBe(false);
    expect(state().round?.bpm).toBe(120);
    for (const bpm of [150, 180, 120] as const) {
      const r = state().round!;
      expect(change(bpm).ok).toBe(true);
      expect(state().fallbackBpm).toBe(bpm);
      expect(state().round?.id).toBe(r.id);
      vi.advanceTimersByTime(r.beats[8] - Date.now());
      expect(hit(r).ok).toBe(true);
      vi.advanceTimersByTime(551);
      const next = state().round!;
      expect(next.bpm).toBe(bpm);
      expect(Math.abs(next.beats[8] - next.beats[0] - 480000 / bpm)).toBeLessThan(1);
    }
    expect(state().players[0].combo).toBe(3);
  });

  it('keeps measured beats ahead of the chosen fallback', () => {
    join('p');
    room.danceAction('p', { type: 'tempo', bpm: 180 });
    room.add('p', song, audio);
    expect(state().round).toMatchObject({ fallback: false, bpm: 100 });
  });

  it('falls back when the measured beats have low confidence', () => {
    room.add('p', song, { ...audio, barConfidence: audio.downbeats.map(() => .1) });
    join('p');
    expect(state().round).toMatchObject({ fallback: true, bpm: 120 });
  });

  it('waits for music, handles fallback, pause, seek and resets on a new song', () => {
    join('p');
    expect(state().round).toBeNull();
    room.add('p', song);
    const r = state().round!;
    expect(r.fallback).toBe(true);
    vi.advanceTimersByTime(r.beats[8] - Date.now());
    hit(r);
    room.pause('p');
    expect(state().round).toBeNull();
    room.resume('p');
    const id = state().round!.id;
    room.seek('p', 30);
    expect(state().round!.id).not.toBe(id);
    expect(state().players[0].score).toBe(1000);
    room.add('p', { ...song, mediaId: 'other', title: 'Next' });
    room.hostSkip('p');
    expect(state().title).toBe('Next');
    expect(state().winner).toContain('An');
    expect(state().players[0].score).toBe(0);
  });

  it('shares one sequence between eight distinct places and frees them on departure', () => {
    room.add('p', song);
    join('p');
    for (let i = 1; i <= 8; i++) {
      const id = String(i);
      room.join(id, id, null);
      expect(join(id).ok).toBe(false);
      room.move(id, FLOOR.x, FLOOR.z);
      expect(join(id).ok).toBe(i < 8);
      expect(room.snapshot(id).dance?.round?.keys).toEqual(state().round!.keys);
    }
    expect(new Set(state().players.map(p => p.slot)).size).toBe(8);
    for (const p of state().players) {
      const spot = danceSpot(p.slot);
      expect(nearDance(spot.x, spot.z)).toBe(true);
      expect(room.members.get(p.id)).toMatchObject(spot);
    }
    room.leave('2');
    expect(join('8').ok).toBe(true);
    for (const p of [...state().players]) room.danceAction(p.id, { type: 'leave' });
    expect(state().round).toBeNull();
  });
});
