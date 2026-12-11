import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveMedia } from '../../src/server/oembed';
import { LIVE_CHECK_MS, Room, type NewItem } from '../../src/server/Room';
import { JUMP, LIMITS } from '../../src/shared/protocol';

const look = { color: 0, hat: 'none' as const };

function track(n: number, live = false): NewItem {
  return {
    source: 'youtube',
    mediaId: `vid${String(n).padStart(8, '0')}`,
    url: `https://www.youtube.com/watch?v=${n}`,
    title: `Song ${n}`,
    author: 'Artist',
    thumbnail: null,
    ...(live ? { live: true } : {}),
  };
}

function setup(isLive?: (id: string) => Promise<boolean | null>) {
  const events: { event: string; args: unknown[] }[] = [];
  const room = new Room('r', (event, ...args) => events.push({ event, args }), Date.now, { isLive });
  room.join('a', 'An', look);
  return { room, events };
}

describe('Room: livestreams', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it('cannot be paused or seeked, and ignores a reported "duration"', () => {
    const { room } = setup();
    room.add('a', track(1, true));
    const before = room.playback;
    room.pause('a');
    room.seek('a', 30);
    room.report('a', before.item!.id, 5000);
    expect(room.playback).toBe(before);
    expect(room.playback.duration).toBeNull();
  });

  it('plays until skipped: no end timer', () => {
    const { room } = setup();
    room.add('a', track(1, true));
    room.add('a', track(2));
    vi.advanceTimersByTime(LIMITS.maxDurationSec * 1000 + 60_000);
    expect(room.playback.item?.title).toBe('Song 1');
    room.hostSkip('a');
    expect(room.playback.item?.title).toBe('Song 2');
  });

  it('never crossfades into or out of a stream', () => {
    const { room } = setup();
    room.setMix('a', 10);
    room.add('a', track(1));
    room.add('a', track(2, true));
    room.report('a', room.playback.item!.id, 200);
    // where AutoMix would have started the fade: still on track 1, no mix
    vi.advanceTimersByTime(LIMITS.trackLeadInMs + (200 - 10) * 1000);
    expect(room.playback.item?.title).toBe('Song 1');
    vi.advanceTimersByTime(11_000);
    expect(room.playback.item?.title).toBe('Song 2');
    expect(room.playback.mix).toBeNull();
    room.add('a', track(3));
    room.mixNow('a');
    expect(room.playback.item?.title).toBe('Song 2');
  });

  it('moves on after the stream is reported off air twice in a row', async () => {
    let onAir: boolean | null = true;
    const { room, events } = setup(async () => onAir);
    room.add('a', track(1, true));
    room.add('a', track(2));
    await vi.advanceTimersByTimeAsync(LIVE_CHECK_MS * 3);
    expect(room.playback.item?.title).toBe('Song 1');
    onAir = null; // YouTube did not answer: keep going
    await vi.advanceTimersByTimeAsync(LIVE_CHECK_MS * 3);
    expect(room.playback.item?.title).toBe('Song 1');
    onAir = false;
    await vi.advanceTimersByTimeAsync(LIVE_CHECK_MS);
    expect(room.playback.item?.title).toBe('Song 1');
    await vi.advanceTimersByTimeAsync(LIVE_CHECK_MS);
    expect(room.playback.item?.title).toBe('Song 2');
    const chat = events.filter((e) => e.event === 'chat:msg').map((e) => (e.args[0] as { text: string }).text);
    expect(chat).toContain('Buổi phát trực tiếp “Song 1” đã kết thúc');
  });

  it('stops checking once the stream is no longer playing', async () => {
    const isLive = vi.fn(async () => true);
    const { room } = setup(isLive);
    room.add('a', track(1, true));
    await vi.advanceTimersByTimeAsync(LIVE_CHECK_MS);
    expect(isLive).toHaveBeenCalledTimes(1);
    room.hostSkip('a');
    await vi.advanceTimersByTimeAsync(LIVE_CHECK_MS * 5);
    expect(isLive).toHaveBeenCalledTimes(1);
  });
});

describe('Room: jump', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it('relays a jump, with a cooldown, and not while seated', () => {
    const { room, events } = setup();
    const jumps = () => events.filter((e) => e.event === 'jump').length;
    room.jump('a');
    room.jump('a'); // still in the air
    expect(jumps()).toBe(1);
    vi.advanceTimersByTime(JUMP.cooldownMs);
    room.jump('a');
    expect(jumps()).toBe(2);
    room.emote('a', 'sit');
    vi.advanceTimersByTime(JUMP.cooldownMs);
    room.jump('a');
    room.jump('nobody');
    expect(jumps()).toBe(2);
  });
});

describe('resolveMedia: livestream links', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ title: 'Lofi radio', author_name: 'Lofi' }), { status: 200 })),
    );
  });
  afterEach(() => vi.unstubAllGlobals());
  const url = 'https://www.youtube.com/live/jfKfPfyJRdk';

  it('flags a stream that is on air', async () => {
    const res = await resolveMedia(url, async () => ({ live: true, upcoming: false }));
    expect(res).toMatchObject({ ok: true, item: { mediaId: 'jfKfPfyJRdk', title: 'Lofi radio', live: true } });
  });

  it('refuses one that has not started', async () => {
    const res = await resolveMedia(url, async () => ({ live: false, upcoming: true }));
    expect(res).toEqual({ ok: false, error: 'Buổi phát trực tiếp này chưa bắt đầu, lát nữa thêm lại nhé.' });
  });

  it('treats the link as a normal video when YouTube cannot be asked', async () => {
    const res = await resolveMedia(url, async () => null);
    expect(res.ok && res.item.live).toBeFalsy();
  });
});
