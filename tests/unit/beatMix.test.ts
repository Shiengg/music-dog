import { afterEach, expect, it, vi } from 'vitest';
import { planBeatMix, type AudioAnalysis } from '../../src/server/beatMix';
import { Room, type NewItem } from '../../src/server/Room';
import { playbackPosition, playbackTimeAt } from '../../src/shared/playbackTime';

function grid(duration: number, period: number, start = 0): AudioAnalysis {
  const beats = Array.from({ length: Math.floor((duration - start) / period) }, (_, i) => start + i * period);
  return { duration, beats, downbeats: beats.filter((_, i) => i % 4 === 0) };
}

function upload(id: string): NewItem {
  return { source: 'upload', mediaId: id, title: id, url: `/api/audio/track/${id}`, author: '', thumbnail: null };
}

afterEach(() => vi.useRealTimers());

it('aligns compatible downbeats and declines a large tempo difference', () => {
  const current = grid(60, 0.5);
  const plan = planBeatMix(current, grid(60, 0.49, 0.75), 40, 10);
  expect(plan).toMatchObject({ exit: 50, cue: 0.75, seconds: 10 });
  expect(plan?.rate).toBeCloseTo(0.98);
  expect(planBeatMix(current, grid(60, 0.42), 40, 10)).toBeUndefined();
  expect(planBeatMix(current, { duration: 60, beats: [], downbeats: [] }, 40, 10)).toBeUndefined();
});

it('uses one timeline for beat mix position, duration, and pause/resume', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const room = new Room('test-room', () => {});
  try {
    room.join('host', 'An', { color: 0, hat: 'none' });
    room.add('host', upload('one'), grid(60, 0.5));
    room.add('host', upload('two'), grid(60, 0.49, 0.75));
    const startedAt = room.playback.startedAt;
    vi.advanceTimersByTime(startedAt + 50_000 - 2_500 - Date.now());
    const plan = room.playback;
    expect(plan.startedAt).toBe(startedAt + 50_000);
    expect(plan.beatMix?.cue).toBe(0.75);
    expect(plan.mix?.item.mediaId).toBe('one');
    const endOfFade = plan.startedAt + 10_000;
    expect(playbackPosition(plan, endOfFade)).toBeCloseTo(10.55);
    expect(playbackTimeAt(plan, 10.55)).toBeCloseTo(endOfFade);
    vi.advanceTimersByTime(7_500);
    expect(room.position()).toBeCloseTo(5.65);
    room.pause('host');
    expect(room.playback.pausedAt).toBeCloseTo(5.65);
    expect(room.playback.beatMix).toBeUndefined();
    room.resume('host');
    vi.advanceTimersByTime(400);
    expect(room.position()).toBeCloseTo(5.65);
  } finally {
    room.dispose();
  }
});

it('recomputes a pending transition if the next upload is removed', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const room = new Room('test-room', () => {});
  try {
    room.join('host', 'An', { color: 0, hat: 'none' });
    room.add('host', upload('one'), grid(60, 0.5));
    room.add('host', upload('compatible'), grid(60, 0.49, 0.75));
    room.add('host', upload('different'), grid(60, 0.42));
    room.remove('host', room.queue[0].id);
    // No beat match with the 0.42 s grid: a quick blend where the outgoing track ends.
    vi.advanceTimersByTime(58_000);
    expect(room.playback.item?.mediaId).toBe('different');
    expect(room.playback.mix).toBeTruthy();
    expect(room.playback.beatMix?.rate ?? 1).toBe(1);
    expect(room.hasAudioUpload('compatible')).toBe(false);
  } finally {
    room.dispose();
  }
});
