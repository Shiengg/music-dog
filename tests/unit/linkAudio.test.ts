import { afterEach, describe, expect, it, vi } from 'vitest';
import { planTransition, type AudioAnalysis } from '../../src/server/beatMix';
import { linkSource, type LinkAudioProvider, type LinkTrack } from '../../src/server/LinkAudio';
import { Room, type NewItem } from '../../src/server/Room';
import { MIX_LEAD_MS, type QueueItem } from '../../src/shared/protocol';

afterEach(() => vi.useRealTimers());

function grid(duration: number, period: number, extra: Partial<AudioAnalysis> = {}): AudioAnalysis {
  const start = extra.introEnd ?? 0;
  const end = extra.outroStart ?? duration;
  const beats = Array.from({ length: Math.floor((end - start) / period) }, (_, i) => start + i * period);
  return { duration, beats, downbeats: beats.filter((_, i) => i % 4 === 0), ...extra };
}

function yt(id: string): NewItem {
  return { source: 'youtube', mediaId: id, title: id, url: `https://youtu.be/${id}`, author: '', thumbnail: null };
}

/** A provider whose downloads finish when the test says so. */
function fakeProvider(analyses: Record<string, AudioAnalysis>, opts: { cached?: string[]; failDownload?: boolean } = {}) {
  const pending = new Map<string, (t: LinkTrack | null) => void>();
  const requested: string[] = [];
  const provider: LinkAudioProvider = {
    cached: (item) => (opts.cached?.includes(item.mediaId) ? (analyses[item.mediaId] as never) : undefined),
    request: (item: QueueItem) => {
      requested.push(item.mediaId);
      return new Promise((resolve) => pending.set(item.mediaId, resolve));
    },
  };
  const finish = async (id: string) => {
    pending.get(id)!(opts.failDownload
      ? { url: null, analysis: analyses[id] as never }
      : { url: `/api/audio/link/${id}`, analysis: analyses[id] as never });
    await Promise.resolve();
    await Promise.resolve();
  };
  return { provider, finish, requested };
}

describe('linkSource', () => {
  it('builds canonical URLs and refuses anything else', () => {
    expect(linkSource({ source: 'youtube', mediaId: 'dQw4w9WgXcQ' })).toEqual({
      key: 'youtube:dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
    expect(linkSource({ source: 'youtube', mediaId: '--exec=rm' })).toBeNull();
    expect(linkSource({ source: 'youtube', mediaId: 'dQw4w9WgXcQ', live: true })).toBeNull();
    expect(linkSource({ source: 'soundcloud', mediaId: 'https://soundcloud.com/a/b?x=1' })?.url).toBe('https://soundcloud.com/a/b');
    expect(linkSource({ source: 'soundcloud', mediaId: 'https://evil.com/soundcloud.com' })).toBeNull();
    expect(linkSource({ source: 'upload', mediaId: 'x' })).toBeNull();
  });
});

describe('planTransition', () => {
  /** Loudness per 0.5 s: 0 dB (typical) until `loudUntil`, then `tailDb` until the end. */
  const energy = (duration: number, loudUntil: number, tailDb: number) =>
    Array.from({ length: duration * 2 }, (_, i) => (i * 0.5 < loudUntil ? 0 : tailDb));

  it('blends over a natural fade-out and skips the silent intro', () => {
    const out = grid(200, 0.5, { outroStart: 190, energy: energy(200, 178, -12) });
    const inc = grid(180, 0.42, { introEnd: 2.4 });
    const plan = planTransition(out, inc, { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: true });
    expect(plan).toMatchObject({ kind: 'fade', exit: 180, cue: 2.4, rate: 1, seconds: 10 });
  });

  it('never fades over a loud ending: quick blend where the music stops', () => {
    const out = grid(200, 0.5, { outroStart: 190, energy: energy(200, 190, -40) });
    const inc = grid(180, 0.42);
    const plan = planTransition(out, inc, { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: true });
    expect(plan).toMatchObject({ kind: 'quick', exit: 188, cue: 0, rate: 1, seconds: 2 });
  });

  it('a short fade tail is still an abrupt ending', () => {
    const out = grid(200, 0.5, { outroStart: 190, energy: energy(200, 188, -12) });
    const plan = planTransition(out, grid(180, 0.42), { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: true });
    expect(plan?.kind).toBe('quick');
  });

  it('beat-matches only on the direct-audio deck', () => {
    const out = grid(200, 0.5);
    const inc = grid(180, 0.49, { introEnd: 0.75 });
    expect(planTransition(out, inc, { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: true })?.kind).toBe('beat');
    expect(planTransition(out, inc, { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: false })).toMatchObject({ kind: 'quick', cue: 0.75 });
  });

  it('shortens the overlap when the keys clash', () => {
    const out = grid(200, 0.5, { key: { tonic: 0, mode: 'major', camelot: '8B' } });
    const inc = grid(180, 0.5, { key: { tonic: 6, mode: 'major', camelot: '2B' } });
    const plan = planTransition(out, inc, { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: true });
    expect(plan?.kind).toBe('beat');
    // 8 bars instead of the 16 a compatible pair gets.
    expect(plan!.seconds).toBe(16);
    const friendly = grid(180, 0.5, { key: { tonic: 7, mode: 'major', camelot: '9B' } });
    expect(planTransition(out, friendly, { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: true })?.seconds).toBe(32);
  });

  it('does nothing special without analysis', () => {
    expect(planTransition(undefined, undefined, { earliest: 100, fadeSec: 10, duration: 200, canBeatMatch: true })).toBeUndefined();
  });
});

describe('Room with link audio', () => {
  it('streams prepared links, beat-matches the pair and announces it', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { provider, finish, requested } = fakeProvider({
      aaaaaaaaaaa: grid(120, 0.5, { bpm: 120 }),
      bbbbbbbbbbb: grid(120, 0.49, { introEnd: 0.75, bpm: 122.4 }),
    });
    const chat: string[] = [];
    const room = new Room('r', (event, ...args) => {
      if (event === 'chat:msg') chat.push((args[0] as { text: string }).text);
    }, Date.now, { linkAudio: provider });
    try {
      room.join('host', 'An', { color: 0, hat: 'none' });
      // Both queued while nothing plays: the first starts at once on its embed.
      room.add('host', yt('aaaaaaaaaaa'));
      room.add('host', yt('bbbbbbbbbbb'));
      expect(requested).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
      await finish('aaaaaaaaaaa');
      expect(room.playback.item?.audio).toBeUndefined(); // already playing: keeps its embed
      expect(room.playback.duration).toBeNull();
      await finish('bbbbbbbbbbb');
      expect(room.queue[0].audio).toBe('/api/audio/link/bbbbbbbbbbb');
      room.report('host', room.playback.item!.id, 120);
      vi.advanceTimersByTime(120_000);
      expect(room.playback.item?.mediaId).toBe('bbbbbbbbbbb');
      expect(room.playback.duration).toBe(120);
      // The outgoing track is an embed, so no tempo stretch: but the silent intro is skipped.
      expect(room.playback.beatMix).toMatchObject({ cue: 0.75, rate: 1 });
      expect(chat.some((t) => t.startsWith('AutoMix khớp nhịp'))).toBe(false);
    } finally {
      room.dispose();
    }
  });

  it('beat-matches two streamed links', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { provider, finish } = fakeProvider({
      zzzzzzzzzzz: grid(100, 0.5),
      aaaaaaaaaaa: grid(120, 0.5, { bpm: 120 }),
      bbbbbbbbbbb: grid(120, 0.49, { introEnd: 0.75, bpm: 122.4 }),
    });
    const chat: string[] = [];
    const room = new Room('r', (event, ...args) => {
      if (event === 'chat:msg') chat.push((args[0] as { text: string }).text);
    }, Date.now, { linkAudio: provider });
    try {
      room.join('host', 'An', { color: 0, hat: 'none' });
      room.add('host', yt('zzzzzzzzzzz'));
      room.add('host', yt('aaaaaaaaaaa'));
      room.add('host', yt('bbbbbbbbbbb'));
      await finish('zzzzzzzzzzz');
      await finish('aaaaaaaaaaa');
      await finish('bbbbbbbbbbb');
      room.report('host', room.playback.item!.id, 100);
      vi.advanceTimersByTime(100_000);
      expect(room.playback.item?.mediaId).toBe('aaaaaaaaaaa');
      vi.advanceTimersByTime(120_000);
      expect(room.playback.item?.mediaId).toBe('bbbbbbbbbbb');
      expect(room.playback.beatMix?.rate).toBeCloseTo(0.98);
      expect(chat).toContain('AutoMix khớp nhịp 120 → 122 BPM');
    } finally {
      room.dispose();
    }
  });

  it('reuses cached analysis without waiting, and falls back to the embed if the stream fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { provider, finish } = fakeProvider(
      { aaaaaaaaaaa: grid(120, 0.5, { outroStart: 110 }), bbbbbbbbbbb: grid(120, 0.5) },
      { cached: ['aaaaaaaaaaa'] },
    );
    const room = new Room('r', () => {}, Date.now, { linkAudio: provider });
    try {
      room.join('host', 'An', { color: 0, hat: 'none' });
      room.add('host', yt('aaaaaaaaaaa'));
      room.add('host', yt('bbbbbbbbbbb'));
      await finish('bbbbbbbbbbb');
      room.report('host', room.playback.item!.id, 120);
      // Cached analysis: the music stops at 110 s (no fade data, so a quick blend just before),
      // known without any download for this track.
      vi.advanceTimersByTime(room.playback.startedAt + 108_000 - MIX_LEAD_MS + 10 - Date.now());
      expect(room.playback.item?.mediaId).toBe('bbbbbbbbbbb');
      expect(room.playback.item?.audio).toBeTruthy();
      vi.advanceTimersByTime(MIX_LEAD_MS + 27_500);
      room.join('guest', 'Lan', null);
      const before = room.playback;
      room.report('host', room.playback.item!.id, undefined, 'upload:load');
      room.report('host', room.playback.item!.id, undefined, 'upload:load');
      expect(room.playback).toBe(before);
      room.report('guest', room.playback.item!.id, undefined, 'upload:load');
      expect(room.playback.item?.mediaId).toBe('bbbbbbbbbbb');
      expect(room.playback.item?.audio).toBeUndefined();
      expect(room.position()).toBeGreaterThan(27);
      expect(room.position()).toBeLessThan(28);
    } finally {
      room.dispose();
    }
  });
});
