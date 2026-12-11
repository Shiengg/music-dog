import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PoolMatch } from '../../src/server/PoolMatch';
import { POOL, rackPool, type PoolState } from '../../src/shared/pool';
import { RING, normalizeLook, type Member } from '../../src/shared/protocol';

const player = (id: string, x = POOL.x): Member => ({
  id, name: id, x, z: POOL.z + 2.5,
  look: normalizeLook(null),
  joinedAt: 0, emote: null, mic: false, hp: 100, drink: null,
});

describe('8-ball pool', () => {
  let match: PoolMatch;
  let last: PoolState;
  const a = player('An');
  const b = player('Binh');

  beforeEach(() => {
    vi.useFakeTimers();
    match = new PoolMatch((state) => { last = state; });
  });
  afterEach(() => {
    match.dispose();
    vi.useRealTimers();
  });

  it('mirrors the ring and racks all 15 object balls with the 8 in the center', () => {
    expect(POOL.x).toBe(-RING.x);
    expect(POOL.z).toBe(RING.z);
    const balls = rackPool();
    expect(balls.map(({ id }) => id).sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, id) => id));
    expect(balls[5]).toMatchObject({ id: 8, z: 0 });
    expect(balls[11].id).toBeLessThan(8);
    expect(balls[15].id).toBeGreaterThan(8);
  });

  it('waits for a second player and publishes the authoritative break', () => {
    expect(match.act(player('Far', 0), { kind: 'join' }).ok).toBe(false);
    expect(match.act(a, { kind: 'join' }).ok).toBe(true);
    expect(last.phase).toBe('waiting');
    expect(match.act(b, { kind: 'join' }).ok).toBe(true);
    expect(last.turn).toBe(a.id);
    expect(match.act(b, { kind: 'shoot', angle: 0, power: 1 }).ok).toBe(false);
    expect(match.act(a, { kind: 'shoot', angle: 0, power: Infinity }).ok).toBe(false);
    expect(match.act(a, { kind: 'shoot', angle: 0, power: 1 }).ok).toBe(true);
    expect(last.phase).toBe('rolling');
    expect(match.act(a, { kind: 'shoot', angle: 0, power: 1 }).ok).toBe(false);
    vi.advanceTimersByTime(500);
    expect(last.balls.slice(1)).not.toEqual(rackPool().slice(1));
    vi.advanceTimersByTime(8000);
    expect(last.phase).toBe('aim');
    expect(last.balls.map(({ x, z }) => Number.isFinite(x) && Number.isFinite(z))).not.toContain(false);
  });

  it('gives the opponent ball in hand after a missed rack and rejects overlapping placement', () => {
    match.act(a, { kind: 'join' });
    match.act(b, { kind: 'join' });
    match.act(a, { kind: 'shoot', angle: Math.PI, power: 0.15 });
    vi.advanceTimersByTime(2000);
    expect(last).toMatchObject({ phase: 'aim', turn: b.id, ballInHand: true });
    expect(match.act(b, { kind: 'place', x: 0.57, z: 0 }).ok).toBe(false);
    expect(match.act(a, { kind: 'place', x: -0.65, z: 0 }).ok).toBe(false);
    expect(match.act(b, { kind: 'place', x: -0.65, z: 0 }).ok).toBe(true);
    expect(last.ballInHand).toBe(false);
    expect(last.balls[0]).toMatchObject({ x: -0.65, z: 0, pocketed: false });
  });

  it('stops an active shot when a player leaves and frees the table when everyone leaves', () => {
    match.act(a, { kind: 'join' });
    match.act(b, { kind: 'join' });
    match.act(a, { kind: 'shoot', angle: 0, power: 1 });
    match.leave(b.id);
    const finished = last;
    vi.advanceTimersByTime(5000);
    expect(last).toBe(finished);
    expect(last).toMatchObject({ winner: a.id, phase: 'finished' });
    match.leave(a.id);
    expect(last).toMatchObject({ phase: 'idle', players: [] });
    expect(match.act(b, { kind: 'practice' }).ok).toBe(true);
    expect(last).toMatchObject({ phase: 'aim', turn: b.id, practice: true });
  });
});
