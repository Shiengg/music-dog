import { afterEach, expect, it, vi } from 'vitest';
import { planBeatMix, type AudioAnalysis } from '../../src/server/beatMix';
import { Room, type NewItem } from '../../src/server/Room';
import { MIX_LEAD_MS } from '../../src/shared/protocol';
import { playbackPosition, playbackTimeAt } from '../../src/shared/playbackTime';

function grid(duration: number, period: number, start = 0): AudioAnalysis {
  const beats = Array.from({ length: Math.floor((duration - start) / period) }, (_, i) => start + i * period);
  return { duration, beats, downbeats: beats.filter((_, i) => i % 4 === 0) };
}

function upload(id: string): NewItem {
  return { source: 'upload', mediaId: id, title: id, url: `/api/audio/track/${id}`, author: '', thumbnail: null };
}

afterEach(() => vi.useRealTimers());

it('blends a whole phrase ending with the outgoing music, swaps bass halfway and glides back', () => {
  const current = grid(60, 0.5);
  const plan = planBeatMix(current, grid(60, 0.49, 0.75), 40, 10);
  // 16 bars (32 s) do not fit after 40 s, so 8 bars (16 s) that end exactly at 60 s.
  expect(plan).toMatchObject({ exit: 44, cue: 0.75, seconds: 16, swap: 8 });
  expect(plan?.rate).toBeCloseTo(0.98);
  expect(plan?.ramp).toBeCloseTo(8 * 4 * 0.49);
  // Same tempo: no glide needed. A long song gets the full 16-bar blend.
  expect(planBeatMix(grid(200, 0.5), grid(200, 0.5), 100, 10)).toMatchObject({ exit: 168, seconds: 32, swap: 16, ramp: 0 });
  // A short AutoMix setting keeps the blend to 8 bars.
  expect(planBeatMix(grid(200, 0.5), grid(200, 0.5), 100, 5)?.seconds).toBe(16);
  // 0.5 → 0.42 s beats is a 16% tempo change: too much to stretch.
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
    vi.advanceTimersByTime(startedAt + 44_000 - MIX_LEAD_MS - Date.now());
    const plan = room.playback;
    expect(plan.startedAt).toBe(startedAt + 44_000);
    expect(plan.beatMix).toMatchObject({ cue: 0.75, seconds: 16, swap: 8 });
    expect(plan.mix?.item.mediaId).toBe('one');
    const endOfFade = plan.startedAt + 16_000;
    expect(playbackPosition(plan, endOfFade)).toBeCloseTo(0.75 + 16 * 0.98);
    expect(playbackTimeAt(plan, 0.75 + 16 * 0.98)).toBeCloseTo(endOfFade);
    // The glide back to normal speed covers ramp × the average of 0.98 and 1.
    const ramp = plan.beatMix!.ramp!;
    const endOfGlide = endOfFade + ramp * 1000;
    expect(playbackPosition(plan, endOfGlide)).toBeCloseTo(0.75 + 16 * 0.98 + ramp * 0.99);
    expect(playbackPosition(plan, endOfGlide + 3000)).toBeCloseTo(0.75 + 16 * 0.98 + ramp * 0.99 + 3);
    expect(playbackTimeAt(plan, 0.75 + 16 * 0.98 + ramp * 0.5)).toBeGreaterThan(endOfFade);
    vi.advanceTimersByTime(MIX_LEAD_MS + 5_000);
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
