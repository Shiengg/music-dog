import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tracePoolAim } from '../../src/client/world/poolAim';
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

  it.each([[1, 'solids', 'stripes'], [9, 'stripes', 'solids']] as const)(
    'assigns groups after the first legal post-break pocket of ball %i',
    (id, group, opponentGroup) => {
      match.act(a, { kind: 'join' });
      match.act(b, { kind: 'join' });
      match.act(a, { kind: 'shoot', angle: Math.PI, power: 0.15 });
      vi.advanceTimersByTime(2000);
      expect(last.players.map((player) => player.group)).toEqual([null, null]);
      // Make a clear straight shot at the middle pocket, without relying on a break layout.
      const target = match['balls'].find((ball) => ball.id === id)!;
      Object.assign(target, { x: 0, z: 0.4 });
      expect(match.act(b, { kind: 'place', x: 0, z: 0 }).ok).toBe(true);
      expect(match.act(b, { kind: 'shoot', angle: Math.PI / 2, power: 0.5 }).ok).toBe(true);
      vi.advanceTimersByTime(3000);
      expect(last.balls.find((ball) => ball.id === id)?.pocketed).toBe(true);
      expect(last.players.map((player) => player.group)).toEqual([opponentGroup, group]);
    },
  );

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

  it('stops the simulation when the solo player leaves during a shot', () => {
    match.act(a, { kind: 'practice' });
    match.act(a, { kind: 'shoot', angle: 0, power: 1 });
    match.leave(a.id);
    const idle = last;
    vi.advanceTimersByTime(8000);
    expect(last).toBe(idle);
    expect(last).toMatchObject({ phase: 'idle', players: [] });
    expect(match.act(b, { kind: 'practice' }).ok).toBe(true);
  });
});

describe('pool aiming guide', () => {
  it('finds the first reachable ball and locates the cue center at contact', () => {
    const cue = { id: 0, x: -0.4, z: 0, pocketed: false };
    const near = { id: 3, x: 0.2, z: 0.025, pocketed: false };
    const far = { id: 9, x: 0.6, z: 0, pocketed: false };
    const { point, hit } = tracePoolAim(cue, 0, [cue, far, near], cue.id);
    expect(hit).toBe(near);
    expect(Math.hypot(hit!.x - point.x, hit!.z - point.z)).toBeCloseTo(POOL.radius * 2);
    expect(hit!.z - point.z).toBeGreaterThan(0);
    expect(tracePoolAim(cue, Math.PI, [cue, near, far], cue.id).hit).toBeUndefined();
  });
});
