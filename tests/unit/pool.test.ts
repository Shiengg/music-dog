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
    expect(last.balls.slice(1).some((ball, i) =>
      Math.hypot(ball.x - rackPool()[i + 1].x, ball.z - rackPool()[i + 1].z) > 0.001,
    )).toBe(true);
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

  it('synchronizes a jump over a blocking ball and returns the cue ball to the cloth', () => {
    match.act(a, { kind: 'practice' });
    const blocker = match['balls'].find((ball) => ball.id === 1)!;
    Object.assign(blocker, { x: -0.30, z: 0 });
    expect(match.act(a, { kind: 'shoot', angle: 0, power: 1, elevation: 85 }).ok).toBe(false);
    expect(match.act(a, { kind: 'shoot', angle: 0, power: 1, contact: { x: 0.7, y: -0.7 } }).ok).toBe(false);
    expect(match.act(a, { kind: 'shoot', angle: 0, power: 1, elevation: 55, contact: { x: 0, y: -0.35 } }).ok).toBe(true);
    vi.advanceTimersByTime(200);
    expect(last.balls[0].y).toBeGreaterThan(2 * POOL.radius);
    expect(last.balls[0].x).toBeGreaterThan(blocker.x);
    expect(last.balls.find((ball) => ball.id === 1)?.x).toBeCloseTo(-0.30);
    vi.advanceTimersByTime(1200);
    expect(last.balls[0].y ?? 0).toBe(0);
  });

  it('draws the cue ball backward after contact on a low level strike', () => {
    match.act(a, { kind: 'practice' });
    const target = match['balls'].find((ball) => ball.id === 1)!;
    Object.assign(target, { x: -0.40, z: 0 });
    match.act(a, { kind: 'shoot', angle: 0, power: 0.5, elevation: 0, contact: { x: 0, y: -0.65 } });
    vi.advanceTimersByTime(150);
    const contactPosition = last.balls[0].x;
    expect(last.balls[0].y ?? 0).toBe(0);
    expect(last.balls.find((ball) => ball.id === 1)?.x).toBeGreaterThan(-0.37);
    vi.advanceTimersByTime(350);
    expect(last.balls[0].x).toBeLessThan(contactPosition - 0.04);
  });

  it('applies side spin to the cue ball on a cushion rebound', () => {
    match.act(a, { kind: 'practice' });
    match.act(a, { kind: 'shoot', angle: Math.PI, power: 0.5, contact: { x: 0.6, y: 0 } });
    vi.advanceTimersByTime(650);
    expect(Math.abs(last.balls[0].z)).toBeGreaterThan(0.03);
  });

  it('starts balanced teams, shares the first group and rotates both team rosters', () => {
    const c = player('Chi');
    const d = player('Dung');
    expect(match.act(a, { kind: 'team' }).ok).toBe(true);
    match.act(b, { kind: 'join' });
    match.act(c, { kind: 'join' });
    expect(match.act(a, { kind: 'start' }).ok).toBe(false);
    match.act(d, { kind: 'join' });
    expect(last.players.map((seat) => seat.side)).toEqual([0, 1, 0, 1]);
    expect(match.act(b, { kind: 'start' }).ok).toBe(false);
    expect(match.act(a, { kind: 'start' }).ok).toBe(true);
    expect(last).toMatchObject({ phase: 'aim', turn: a.id, teamPlay: true });
    expect(match.act(c, { kind: 'shoot', angle: 0, power: 1 }).ok).toBe(false);

    match.act(a, { kind: 'shoot', angle: Math.PI, power: 0.15 });
    vi.advanceTimersByTime(2000);
    expect(last.turn).toBe(b.id);
    const stripe = match['balls'].find((ball) => ball.id === 9)!;
    Object.assign(stripe, { x: 0, z: 0.4 });
    match.act(b, { kind: 'place', x: 0, z: 0 });
    match.act(b, { kind: 'shoot', angle: Math.PI / 2, power: 0.5 });
    vi.advanceTimersByTime(3000);
    expect(last.players.map(({ group }) => group)).toEqual(['solids', 'stripes', 'solids', 'stripes']);
    expect(last.turn).toBe(d.id);
    match.act(d, { kind: 'shoot', angle: Math.PI, power: 0.05 });
    vi.advanceTimersByTime(2000);
    expect(last.turn).toBe(c.id);
  });

  it('awards the opposing team after a forfeit and rebalances a rematch lobby', () => {
    const c = player('Chi');
    const d = player('Dung');
    match.act(a, { kind: 'team' });
    for (const participant of [b, c, d]) match.act(participant, { kind: 'join' });
    match.act(a, { kind: 'start' });
    match.leave(a.id);
    expect(last).toMatchObject({ phase: 'finished', winnerSide: 1 });
    expect(match.act(b, { kind: 'rematch' }).ok).toBe(true);
    expect(last).toMatchObject({ phase: 'waiting', teamPlay: true });
    expect(last.players.map(({ side }) => side)).toEqual([0, 1, 0]);
    expect(match.act(b, { kind: 'start' }).ok).toBe(false);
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
