import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Room, votesNeeded, type NewItem } from '../../src/server/Room';
import { WATCH_SOFAS, type WatchMedia } from '../../src/shared/protocol';
import { AVATAR_COLORS, BAR, CHEERS, DJ_SPOT, FIGHT, LIMITS, MIX_LEAD_MS, RING, ROOM_BOUNDS, readableColor } from '../../src/shared/protocol';

const look = { color: 0, hat: 'none' as const };

function item(n: number): NewItem {
  return {
    source: 'youtube',
    mediaId: `vid${String(n).padStart(8, '0')}`,
    url: `https://www.youtube.com/watch?v=${n}`,
    title: `Song ${n}`,
    author: 'Artist',
    thumbnail: null,
  };
}

function setup() {
  const events: { event: string; args: unknown[] }[] = [];
  const room = new Room('test-room', (event, ...args) => events.push({ event, args }));
  return { room, events };
}

describe('votesNeeded', () => {
  it('requires strictly more than half', () => {
    expect([1, 2, 3, 4, 5, 6].map(votesNeeded)).toEqual([1, 2, 2, 3, 3, 4]);
  });
});

describe('Room', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it('makes the first member host and transfers host to the earliest remaining member', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    vi.advanceTimersByTime(10);
    room.join('b', 'Bình', look);
    vi.advanceTimersByTime(10);
    room.join('c', 'Chi', look);
    expect(room.hostId).toBe('a');
    room.leave('a');
    expect(room.hostId).toBe('b');
    room.leave('b');
    room.leave('c');
    expect(room.hostId).toBeNull();
    expect(room.emptySince).not.toBeNull();
  });

  it('starts playing the first added track with a lead-in and queues the rest', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    expect(room.add('a', item(1)).ok).toBe(true);
    expect(room.playback.item?.title).toBe('Song 1');
    expect(room.playback.startedAt).toBe(Date.now() + LIMITS.trackLeadInMs);
    room.add('a', item(2));
    expect(room.queue.map((q) => q.title)).toEqual(['Song 2']);
  });

  it('isolates the sofa queue and restores the stage when viewers stand up', async () => {
    const media: { id: string; state: WatchMedia }[] = [];
    const room = new Room('test-room', () => {}, Date.now,
      { watchMedia: (id, state) => media.push({ id, state }) });
    room.join('a', 'An', look);
    room.join('b', 'Bình', look, true);
    room.join('c', 'Chi', look, true);
    room.add('a', item(1));
    room.move('a', WATCH_SOFAS.right.x, WATCH_SOFAS.right.z);
    room.emote('a', 'sit');
    expect(room.mediaRoom('a', false)).toBe(room);
    room.move('c', 0, 0);
    room.emote('c', 'sit');
    expect(room.mediaRoom('c', true)).toBeUndefined();
    room.move('b', WATCH_SOFAS.right.x, WATCH_SOFAS.right.z);
    room.emote('b', 'sit');
    const sofa = room.mediaRoom('b', true)!;
    expect(room.mediaRoom('b', false)).toBeUndefined();
    expect(room.mediaRoom('a', true)).toBeUndefined();
    sofa.add('b', item(2));
    sofa.add('b', item(3));
    await Promise.resolve();
    expect(media.at(-1)?.state).toMatchObject({ sofa: true, controllerId: 'b' });
    expect(room.snapshot('a').watch?.item?.title).toBe('Song 2');
    expect(room.playback.item?.title).toBe('Song 1');
    expect(room.queue).toHaveLength(0);
    room.move('c', WATCH_SOFAS.right.x + 1.2, WATCH_SOFAS.right.z);
    room.emote('c', 'sit');
    room.move('b', WATCH_SOFAS.right.x, WATCH_SOFAS.right.z - 2);
    expect(room.mediaRoom('b', false)).toBe(room);
    expect(media.at(-1)?.state).toMatchObject({ sofa: false, playback: { item: { title: 'Song 1' } } });
    expect(sofa.hostId).toBe('c');
    room.leave('c');
    expect(room.snapshot('a').watch?.sides?.right).toEqual({ viewers: 0, item: null });
    room.dispose();
  });

  it('gives stage-side TVs independent controllers, queues and media actions', async () => {
    const media = new Map<string, WatchMedia>();
    const room = new Room('test-room', () => {}, Date.now, {
      watchMedia: (id, state) => media.set(id, state),
    });
    room.join('stage', 'An', look, true);
    room.add('stage', item(1));
    for (const side of ['left', 'right'] as const) {
      const { x, z } = WATCH_SOFAS[side];
      room.join(side, side, look, true);
      room.move(side, x, z);
      room.emote(side, 'sit');
    }
    const left = room.mediaRoom('left', 'left')!;
    const right = room.mediaRoom('right', 'right')!;
    expect(left).not.toBe(right);
    expect(room.mediaRoom('left', 'right')).toBeUndefined();
    expect(room.mediaRoom('right', 'left')).toBeUndefined();
    expect(room.mediaRoom('stage', false)).toBe(room);
    left.add('left', item(2));
    left.add('left', item(3));
    right.add('right', item(4));
    await Promise.resolve();
    expect(left.queue.map((entry) => entry.title)).toEqual(['Song 3']);
    expect(right.queue).toHaveLength(0);
    expect(media.get('left')).toMatchObject({ side: 'left', playback: { item: { title: 'Song 2' } } });
    expect(media.get('right')).toMatchObject({ side: 'right', playback: { item: { title: 'Song 4' } } });
    expect(room.snapshot('stage').watch).toMatchObject({
      viewers: 2,
      sides: {
        left: { viewers: 1, item: { title: 'Song 2' } },
        right: { viewers: 1, item: { title: 'Song 4' } },
      },
    });
    room.leaveWatch('left');
    expect(media.get('left')).toMatchObject({ sofa: false, playback: { item: { title: 'Song 1' } } });
    expect(room.mediaRoom('right', 'right')).toBe(right);
    expect(right.playback.item?.title).toBe('Song 4');
    room.dispose();
  });

  it('advances when the reported duration elapses, ignoring later duration reports', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.add('a', item(1));
    room.add('a', item(2));
    const id = room.playback.item!.id;
    room.report('b', id, 10);
    room.report('a', id, 999);
    expect(room.playback.duration).toBe(10);
    vi.advanceTimersByTime(LIMITS.trackLeadInMs + 10_000 + 999);
    expect(room.playback.item?.title).toBe('Song 1');
    vi.advanceTimersByTime(2);
    expect(room.playback.item?.title).toBe('Song 2');
  });

  it('skips on a fatal embed error only when most of the room hits it', () => {
    const { room } = setup();
    for (const id of ['a', 'b', 'c']) room.join(id, id, look);
    room.add('a', item(1));
    room.add('a', item(2));
    const id = room.playback.item!.id;
    room.report('a', id, undefined, 'yt:5'); // transient: ignored
    room.report('a', id, undefined, 'yt:150');
    room.report('a', id, undefined, 'yt:150'); // same member twice counts once
    expect(room.playback.item?.title).toBe('Song 1');
    room.report('b', id, undefined, 'yt:101');
    expect(room.playback.item?.title).toBe('Song 2');
  });

  it('skips a failing track when the members who could play it leave', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.add('a', item(1));
    room.report('a', room.playback.item!.id, undefined, 'yt:150');
    expect(room.playback.item).not.toBeNull();
    room.leave('b');
    expect(room.playback.item).toBeNull();
  });

  it('ignores reports for a track that is no longer current', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.add('a', item(1));
    const old = room.playback.item!.id;
    // single member: their own failure is a majority
    room.add('a', item(2));
    room.hostSkip('a');
    room.report('a', old, undefined, 'yt:150');
    expect(room.playback.item?.title).toBe('Song 2');
  });

  it('vote-skips once more than half the room votes; votes toggle', () => {
    const { room } = setup();
    for (const id of ['a', 'b', 'c', 'd']) room.join(id, id, look);
    room.add('a', item(1));
    room.add('a', item(2));
    room.voteSkip('b');
    room.voteSkip('c');
    expect(room.votes()).toMatchObject({ count: 2, needed: 3 });
    room.voteSkip('c'); // un-vote
    expect(room.votes().count).toBe(1);
    room.voteSkip('c');
    room.voteSkip('d');
    expect(room.playback.item?.title).toBe('Song 2');
    expect(room.votes().count).toBe(0);
  });

  it('lets the person who added the track skip it alone', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.add('b', item(1));
    room.voteSkip('b');
    expect(room.playback.item).toBeNull();
  });

  it('re-checks votes when someone leaves', () => {
    const { room } = setup();
    for (const id of ['a', 'b', 'c']) room.join(id, id, look);
    room.add('a', item(1));
    room.voteSkip('b');
    expect(room.playback.item).not.toBeNull();
    room.leave('c'); // 2 online -> needs 2, only 1 vote
    expect(room.playback.item).not.toBeNull();
    room.leave('a'); // 1 online -> needs 1
    expect(room.playback.item).toBeNull();
  });

  it('only lets the host pause/resume/seek, and pause holds the position', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.add('b', item(1));
    room.report('a', room.playback.item!.id, 100);
    vi.advanceTimersByTime(LIMITS.trackLeadInMs + 20_000);
    room.pause('b');
    expect(room.playback.pausedAt).toBeNull();
    room.pause('a');
    expect(room.playback.pausedAt).toBeCloseTo(20, 1);
    vi.advanceTimersByTime(500_000);
    expect(room.playback.item).not.toBeNull(); // no end timer while paused
    room.resume('a');
    vi.advanceTimersByTime(400);
    expect(room.position()).toBeCloseTo(20, 1);
    room.seek('a', 90);
    vi.advanceTimersByTime(300);
    expect(room.position()).toBeCloseTo(90, 1);
    vi.advanceTimersByTime(11_001);
    expect(room.playback.item).toBeNull();
  });

  it('enforces queue limits and removal permissions', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.add('b', item(0)); // becomes current
    for (let i = 1; i <= LIMITS.queuePerUser; i++) expect(room.add('b', item(i)).ok).toBe(true);
    expect(room.add('b', item(99)).ok).toBe(false);
    const target = room.queue[0];
    room.remove('c', target.id); // not in the room
    expect(room.queue[0].id).toBe(target.id);
    room.join('c', 'Chi', look);
    room.remove('c', target.id); // any member can drop an unplayed track, and the room is told
    expect(room.queue.some((q) => q.id === target.id)).toBe(false);
    expect(room.chat.at(-1)?.text).toContain('Chi đã bỏ');
  });

  it('sanitises chat and names, keeps bounded history', () => {
    const { room, events } = setup();
    room.join('a', '   \u0000  ', look);
    expect(room.members.get('a')!.name).toBe('Khách');
    expect(room.say('a', '   ').ok).toBe(false);
    expect(room.say('a', `<img src=x onerror=alert(1)>${'x'.repeat(500)}`).ok).toBe(true);
    const last = events.filter((e) => e.event === 'chat:msg').at(-1)!.args[0] as { text: string };
    expect(last.text.length).toBe(LIMITS.chatMax);
    for (let i = 0; i < 80; i++) room.say('a', `m${i}`);
    expect(room.chat.length).toBe(LIMITS.chatHistory);
  });

  it('clamps movement to the room bounds and batches positions', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.move('a', 999, -999);
    room.move('a', Number.NaN, 0);
    room.flushPositions();
    const batch = events.filter((e) => e.event === 'positions').at(-1)!.args[0] as { x: number; z: number }[];
    expect(batch).toHaveLength(1);
    // clamped to the walls, and the NaN move was ignored
    expect(Number.isFinite(batch[0].x)).toBe(true);
    expect(batch[0].x).toBeLessThanOrEqual(ROOM_BOUNDS.maxX);
    expect(batch[0].x).toBeGreaterThan(ROOM_BOUNDS.maxX - 1);
    expect(batch[0].z).toBeGreaterThanOrEqual(ROOM_BOUNDS.minZ);
    room.flushPositions();
    expect(events.filter((e) => e.event === 'positions')).toHaveLength(1);
  });

  it('forwards when each move happened, clamped to the last second', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    const now = Date.now();
    room.move('a', 1, 1, now - 300);
    room.move('b', 2, 2, now + 60_000); // a clock far ahead is not trusted
    room.flushPositions();
    const ev = events.filter((e) => e.event === 'positions').at(-1)!;
    const batch = ev.args[0] as { id: string; t: number }[];
    const sentAt = ev.args[1] as number;
    expect(sentAt).toBeGreaterThanOrEqual(now);
    expect(batch.find((p) => p.id === 'a')!.t).toBeGreaterThanOrEqual(now - 301);
    expect(batch.find((p) => p.id === 'a')!.t).toBeLessThan(now - 250);
    expect(batch.find((p) => p.id === 'b')!.t).toBeLessThanOrEqual(sentAt);
  });

  it('broadcasts valid emotes and keeps jumps active during movement', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    const emotes = () => events.filter((e) => e.event === 'emote').map((e) => e.args[0]);
    room.emote('a', 'dance');
    expect(room.members.get('a')!.emote).toEqual({ id: 'dance', at: Date.now() });
    room.emote('a', 'moonwalk');
    room.emote('a', { id: 'dance' });
    expect(emotes()).toHaveLength(1);
    expect(room.snapshot('a').members[0].emote?.id).toBe('dance');
    const m = room.members.get('a')!;
    room.move('a', m.x + 0.01, m.z); // jitter: keep dancing
    expect(m.emote?.id).toBe('dance');
    room.move('a', m.x + 1, m.z);
    expect(m.emote).toBeNull();
    expect(emotes().at(-1)).toEqual({ memberId: 'a', emote: null });
    room.emote('a', null); // already idle: no extra event
    expect(emotes()).toHaveLength(2);
    room.emote('a', 'jump');
    room.move('a', m.x + 1, m.z);
    expect(m.emote?.id).toBe('jump');
    expect(emotes()).toHaveLength(3);
  });

  it('accepts the appended dark skin colour', () => {
    const { room } = setup();
    room.join('a', 'An', { color: AVATAR_COLORS.length - 1, hat: 'none' });
    expect(room.members.get('a')!.look.color).toBe(AVATAR_COLORS.length - 1);
    expect(readableColor(AVATAR_COLORS[AVATAR_COLORS.length - 1])).not.toBe(AVATAR_COLORS[AVATAR_COLORS.length - 1]);
    expect(readableColor('#ff6b9d')).toBe('#ff6b9d');
  });

  it('fills missing accessory slots and drops unknown ones', () => {
    const { room } = setup();
    // Old profile from before accessories existed.
    room.join('a', 'An', { color: 2, hat: 'crown' });
    expect(room.members.get('a')!.look).toEqual({ color: 2, hat: 'crown', face: 'none', neck: 'none', back: 'none' });
    room.join('b', 'Bình', { color: 1, hat: 'santa', face: 'hearts', neck: 'chain', back: 'wings' });
    expect(room.members.get('b')!.look).toEqual({ color: 1, hat: 'santa', face: 'hearts', neck: 'chain', back: 'wings' });
    room.join('c', 'Chi', { color: 99, hat: '<script>', face: 1, neck: null, back: 'jetpack', extra: 'x' });
    expect(room.members.get('c')!.look).toEqual({ color: 0, hat: 'none', face: 'none', neck: 'none', back: 'jetpack' });
  });

  // ---------- voice / fights / DJ / vote kick ----------

  it('broadcasts mic state changes once', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.setMic('a', true);
    room.setMic('a', true);
    room.setMic('a', 'yes');
    expect(events.filter((e) => e.event === 'mic')).toHaveLength(1);
    expect(room.members.get('a')!.mic).toBe(true);
  });

  it('a punch outside the ring only shoves; it must face the victim and be in reach', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.move('a', 0, 0);
    room.move('b', 0, 1); // straight ahead along +z
    room.punch('a', Math.PI); // facing away
    expect(events.some((e) => e.event === 'hit')).toBe(false);
    vi.advanceTimersByTime(FIGHT.cooldownMs);
    room.punch('a', 0);
    const hit = events.find((e) => e.event === 'hit')!.args[0] as { damage: number; victimId: string };
    expect(hit.victimId).toBe('b');
    expect(hit.damage).toBe(0);
    expect(room.members.get('b')!.hp).toBe(FIGHT.hpMax);
  });

  it('ring fights deal damage, knock out at 0 hp, then heal', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.move('a', RING.x, RING.z);
    room.move('b', RING.x, RING.z + 1);
    let guard = 0;
    while (room.members.get('b')!.hp > 0 && guard++ < 50) {
      room.punch('a', 0);
      vi.advanceTimersByTime(FIGHT.cooldownMs);
    }
    expect(room.members.get('b')!.hp).toBe(0);
    expect(room.isKo('b')).toBe(true);
    const ko = events.filter((e) => e.event === 'hit').at(-1)!.args[0] as { ko: boolean };
    expect(ko.ko).toBe(true);
    // a knocked-out fighter cannot be hit again
    const hits = events.filter((e) => e.event === 'hit').length;
    room.punch('a', 0);
    expect(events.filter((e) => e.event === 'hit').length).toBe(hits);
    vi.advanceTimersByTime(FIGHT.koMs);
    expect(room.members.get('b')!.hp).toBe(FIGHT.hpMax);
  });

  it('lets one person at the decks be DJ with host-like music controls', () => {
    const { room } = setup();
    room.join('a', 'An', look); // host
    room.join('b', 'Bình', look);
    room.join('c', 'Chi', look);
    room.add('a', item(1));
    room.add('a', item(2));
    room.add('a', item(3));
    room.claimDj('b'); // not on stage
    expect(room.djId).toBeNull();
    room.move('b', DJ_SPOT.x, DJ_SPOT.z);
    room.claimDj('b');
    expect(room.djId).toBe('b');
    room.move('c', DJ_SPOT.x + 0.5, DJ_SPOT.z);
    room.claimDj('c');
    expect(room.djId).toBe('b');
    room.promote('b', room.queue[1].id);
    expect(room.queue.map((q) => q.title)).toEqual(['Song 3', 'Song 2']);
    room.pause('b');
    expect(room.playback.pausedAt).not.toBeNull();
    room.pause('c');
    room.hostSkip('c');
    expect(room.playback.item?.title).toBe('Song 1');
    room.move('b', 0, 5); // walks off
    expect(room.djId).toBeNull();
    room.hostSkip('b');
    expect(room.playback.item?.title).toBe('Song 1');
  });

  it('only the DJ can fire effects, and only known ones', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.move('a', DJ_SPOT.x, DJ_SPOT.z);
    room.djFx('a', 'confetti');
    room.claimDj('a');
    room.djFx('a', 'confetti');
    room.djFx('a', 'nuke');
    expect(events.filter((e) => e.event === 'dj:fx')).toHaveLength(1);
  });

  it('vote kick needs more than half of everyone but the target, and does not let the target vote', () => {
    const kicked: string[] = [];
    const events: { event: string; args: unknown[] }[] = [];
    const room = new Room('t', (event, ...args) => events.push({ event, args }), Date.now, { kick: (id) => kicked.push(id) });
    for (const id of ['a', 'b', 'c', 'd', 'e']) room.join(id, id.toUpperCase(), look);
    expect(room.startKick('a', 'a').ok).toBe(false);
    expect(room.startKick('a', 'e').ok).toBe(true);
    expect(room.startKick('b', 'c').ok).toBe(false); // one at a time
    expect(room.kickVote!.needed).toBe(3); // 4 voters → 3
    room.voteKick('e', true); // target cannot vote
    room.voteKick('b', true);
    expect(kicked).toEqual([]);
    room.voteKick('b', false);
    room.voteKick('b', true);
    room.voteKick('c', true);
    expect(kicked).toEqual(['e']);
    expect(room.members.has('e')).toBe(false);
    expect(room.kickVote).toBeNull();
  });

  it('a vote kick expires after 30 seconds', () => {
    const { room } = setup();
    for (const id of ['a', 'b', 'c']) room.join(id, id, look);
    room.startKick('a', 'c');
    vi.advanceTimersByTime(30_000);
    expect(room.kickVote).toBeNull();
    expect(room.members.has('c')).toBe(true);
  });

  // ---------- AutoMix ----------

  it('AutoMix announces the next track so its fade ends when the current one does', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.add('a', item(1));
    room.add('a', item(2));
    const first = room.playback;
    vi.advanceTimersByTime(LIMITS.trackLeadInMs);
    room.report('a', first.item!.id, 200);
    expect(room.mixSec).toBe(10);
    // just before the mix point nothing changes
    vi.advanceTimersByTime((200 - 10) * 1000 - MIX_LEAD_MS - 100);
    expect(room.playback.item?.title).toBe('Song 1');
    vi.advanceTimersByTime(200);
    const pb = room.playback;
    expect(pb.item?.title).toBe('Song 2');
    expect(pb.mix?.item.title).toBe('Song 1');
    expect(pb.mix?.startedAt).toBe(first.startedAt);
    // the new track starts exactly 10 s before the old one ends, and the fade lasts those 10 s
    expect(pb.startedAt + pb.mix!.fadeMs).toBe(first.startedAt + 200_000);
    expect(pb.mix!.fadeMs).toBe(10_000);
    // the outgoing track is forgotten once faded out
    vi.advanceTimersByTime(MIX_LEAD_MS + 10_000);
    expect(room.playback.mix).toBeNull();
  });

  it('plays to the end (hard cut) when AutoMix is off, the queue is empty, or the track is short', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.add('a', item(1));
    vi.advanceTimersByTime(LIMITS.trackLeadInMs);
    room.report('a', room.playback.item!.id, 100);
    vi.advanceTimersByTime(95_000);
    room.add('a', item(2)); // added late: too close to the end to mix
    vi.advanceTimersByTime(6_100);
    expect(room.playback.item?.title).toBe('Song 2');
    expect(room.playback.mix ?? null).toBeNull();
    room.setMix('a', 0);
    room.add('a', item(3));
    vi.advanceTimersByTime(LIMITS.trackLeadInMs);
    room.report('a', room.playback.item!.id, 200);
    vi.advanceTimersByTime(199_000);
    expect(room.playback.item?.title).toBe('Song 2');
    vi.advanceTimersByTime(2_100);
    expect(room.playback.item?.title).toBe('Song 3');
    expect(room.playback.mix ?? null).toBeNull();
  });

  it('only host/DJ can change AutoMix or mix now; invalid lengths are ignored', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.setMix('b', 5);
    room.setMix('a', 7);
    expect(room.mixSec).toBe(10);
    room.setMix('a', 5);
    expect(room.mixSec).toBe(5);
    expect(events.filter((e) => e.event === 'mix:update')).toHaveLength(1);
    room.add('a', item(1));
    vi.advanceTimersByTime(LIMITS.trackLeadInMs + 30_000);
    room.mixNow('a'); // nothing queued
    expect(room.playback.item?.title).toBe('Song 1');
    room.add('a', item(2));
    room.mixNow('b');
    expect(room.playback.item?.title).toBe('Song 1');
    room.mixNow('a');
    expect(room.playback.item?.title).toBe('Song 2');
    expect(room.playback.mix?.item.title).toBe('Song 1');
    expect(room.playback.mix?.fadeMs).toBe(5_000);
    expect(room.playback.startedAt).toBe(Date.now() + MIX_LEAD_MS);
  });

  it('pausing during a crossfade drops the outgoing track', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    room.add('a', item(1));
    room.add('a', item(2));
    vi.advanceTimersByTime(LIMITS.trackLeadInMs + 20_000);
    room.mixNow('a');
    expect(room.playback.mix).toBeTruthy();
    vi.advanceTimersByTime(MIX_LEAD_MS + 1000);
    room.pause('a');
    expect(room.playback.mix).toBeNull();
  });

  // ---------- bar ----------

  it('serves drinks only at the bar; a punch knocks the drink out of your hand', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.join('b', 'Bình', look);
    room.move('a', 0, 8);
    room.setDrink('a', 'beer'); // not at the bar
    expect(room.members.get('a')!.drink).toBeNull();
    room.move('a', BAR.counterX - 2, -4);
    room.setDrink('a', 'whisky');
    room.setDrink('a', 'beer');
    expect(room.members.get('a')!.drink).toBe('beer');
    room.move('b', BAR.counterX - 2, -5);
    room.punch('b', Math.PI); // facing away: misses
    vi.advanceTimersByTime(FIGHT.cooldownMs);
    room.punch('b', 0);
    expect(room.members.get('a')!.drink).toBeNull();
    expect(events.some((e) => e.event === 'drink' && (e.args[0] as { spilled?: boolean }).spilled)).toBe(true);
  });

  it('"1, 2, 3, dô!" gathers drinkers nearby and fires after the countdown', () => {
    const { room, events } = setup();
    for (const id of ['a', 'b', 'c']) {
      room.join(id, id.toUpperCase(), look);
      room.move(id, BAR.counterX - 2, -4);
      room.setDrink(id, 'beer');
    }
    room.move('c', 0, 10); // too far
    room.cheersStart('a');
    room.cheersStart('b'); // joins a's toast
    room.cheersStart('c'); // starts its own over there
    const updates = events.filter((e) => e.event === 'cheers:update');
    expect(updates).toHaveLength(3);
    vi.advanceTimersByTime(CHEERS.countdownMs);
    const go = events.filter((e) => e.event === 'cheers:go').map((e) => e.args[0] as { members: string[] });
    expect(go.map((g) => g.members.sort())).toEqual([['a', 'b'], ['c']]);
    expect(room.chat.some((m) => m.text.includes('A và B cụng ly'))).toBe(true);
  });

  it('only known reactions are broadcast', () => {
    const { room, events } = setup();
    room.join('a', 'An', look);
    room.react('a', '🔥');
    room.react('a', '<b>');
    room.react('zz', '🔥');
    expect(events.filter((e) => e.event === 'react')).toHaveLength(1);
  });

  // ---------- room access ----------

  it('password rooms let in the right password, and members back from a dropped connection', () => {
    const { room } = setup();
    room.join('a', 'An', look);
    expect(room.setAccess('a', 'password', '').ok).toBe(false);
    expect(room.setAccess('a', 'password', 'bia123').ok).toBe(true);
    room.join('b', 'Bình', look); // already a member before the lock
    const token = room.snapshot('b').rejoinToken;
    expect(room.admit('x', { name: 'X' })).toMatchObject({ ok: false, code: 'password' });
    expect(room.admit('x', { name: 'X', password: 'sai' })).toMatchObject({ ok: false, code: 'password' });
    expect(room.admit('x', { name: 'X', password: ' bia123 ' }).ok).toBe(true);
    room.leave('b');
    expect(room.admit('b2', { name: 'Bình', token }).ok).toBe(true);
    expect(room.admit('b3', { name: 'Bình', token }).ok).toBe(false); // one use
    expect(room.setAccess('b', 'open').ok).toBe(false); // only the host
  });

  it('approve mode: knock, host decides; leaving approve mode lets everyone waiting in', () => {
    const sent: { to: string; event: string; payload: unknown }[] = [];
    const room = new Room('t', () => {}, Date.now, { send: (to, event, payload) => sent.push({ to, event, payload }) });
    room.join('a', 'An', look);
    room.setAccess('a', 'approve');
    expect(room.admit('x', { name: 'Xuân' })).toMatchObject({ ok: false, code: 'pending' });
    expect(room.snapshot('a').requests.map((r) => r.name)).toEqual(['Xuân']);
    expect(sent.at(-1)).toMatchObject({ to: 'a', event: 'access:requests' });
    room.decide('x', 'x', true); // not the host
    room.decide('a', 'x', true);
    expect(sent.find((s) => s.to === 'x')?.payload).toEqual({ ok: true });
    expect(room.admit('x', { name: 'Xuân' }).ok).toBe(true);
    room.admit('y', { name: 'Yến' });
    room.admit('z', { name: 'Zin' });
    room.decide('a', 'y', false);
    expect(sent.filter((s) => s.to === 'y').at(-1)?.payload).toMatchObject({ ok: false });
    room.setAccess('a', 'open');
    expect(sent.filter((s) => s.to === 'z').at(-1)?.payload).toEqual({ ok: true });
    expect(room.admit('z', { name: 'Zin' }).ok).toBe(true);
  });

  it('a voted-out member cannot use their reconnect pass', () => {
    const room = new Room('t', () => {}, Date.now, { kick: () => {} });
    for (const id of ['a', 'b', 'c']) room.join(id, id, look);
    room.setAccess('a', 'approve');
    const token = room.snapshot('c').rejoinToken;
    room.startKick('a', 'c');
    room.voteKick('b', true);
    expect(room.members.has('c')).toBe(false);
    expect(room.admit('c2', { name: 'c', token })).toMatchObject({ ok: false, code: 'pending' });
  });
});
