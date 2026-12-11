import {
  POOL, POOL_POCKETS, nearPool, poolGroup, rackPool,
  type PoolAction, type PoolBall, type PoolState,
} from '../shared/pool';
import type { Ack, Member } from '../shared/protocol';

type Ball = PoolBall & { vx: number; vz: number };
const STEP = 1 / 240;
const DIAMETER = POOL.radius * 2;
const freshBalls = (): Ball[] => rackPool().map((ball) => ({ ...ball, vx: 0, vz: 0 }));
const fail = (error: string): Ack => ({ ok: false, error });

export class PoolMatch {
  private balls = freshBalls();
  private players: PoolState['players'] = [];
  private phase: PoolState['phase'] = 'idle';
  private practice = false;
  private turn = 0;
  private winner: string | null = null;
  private ballInHand = false;
  private foul = false;
  private breaking = true;
  private eligibleForEight = false;
  private firstHit: number | null = null;
  private railAfterContact = false;
  private sunk: number[] = [];
  private steps = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly publish: (state: PoolState) => void) {}

  snapshot(): PoolState {
    return {
      players: this.players.map((player) => ({ ...player })),
      balls: this.balls.map(({ id, x, z, pocketed }) => ({ id, x, z, pocketed })),
      phase: this.phase,
      turn: this.phase === 'aim' || this.phase === 'rolling' ? this.players[this.turn].id : null,
      winner: this.winner, practice: this.practice, ballInHand: this.ballInHand, foul: this.foul,
    };
  }

  act(member: Member, action: PoolAction): Ack {
    if (action?.kind === 'leave') {
      this.leave(member.id);
      return { ok: true };
    }
    if (!nearPool(member.x, member.z)) return fail('Hãy đến gần bàn bi-a');
    const seated = this.players.some(({ id }) => id === member.id);
    switch (action?.kind) {
      case 'practice':
      case 'join':
        if (seated) return { ok: true };
        if (this.phase !== 'idle' && (this.phase !== 'waiting' || action.kind === 'practice')) {
          return fail('Bàn đang có người chơi');
        }
        this.players.push({ id: member.id, name: member.name, group: null });
        this.practice = action.kind === 'practice';
        this.phase = this.practice || this.players.length === 2 ? 'aim' : 'waiting';
        break;
      case 'rematch':
        if (!seated || this.phase !== 'finished') return fail('Ván đấu chưa kết thúc');
        this.resetRack();
        this.phase = this.practice || this.players.length === 2 ? 'aim' : 'waiting';
        break;
      case 'place':
        if (!this.canPlay(member.id) || !this.ballInHand) return fail('Chưa thể đặt bi cái');
        if (!this.canPlace(action.x, action.z)) return fail('Chọn vị trí trống trên mặt bàn');
        Object.assign(this.balls[0], { x: action.x, z: action.z, pocketed: false });
        this.ballInHand = false;
        break;
      case 'shoot':
        if (!this.canPlay(member.id) || this.ballInHand) return fail('Chưa thể đánh');
        if (!Number.isFinite(action.angle) || !Number.isFinite(action.power)
            || action.power < 0.05 || action.power > 1) return fail('Cú đánh không hợp lệ');
        this.shoot(action.angle, action.power);
        break;
      default:
        return fail('Thao tác không hợp lệ');
    }
    this.emit();
    return { ok: true };
  }

  leave(id: string): void {
    if (!this.players.some((player) => player.id === id)) return;
    this.players = this.players.filter((player) => player.id !== id);
    const awarded = this.players.length > 0 && (this.phase === 'aim' || this.phase === 'rolling');
    const finished = this.phase === 'finished' && this.players.length > 0;
    if (awarded || finished) {
      this.dispose();
      this.ballInHand = false;
      if (awarded) this.winner = this.players[0].id;
      this.phase = 'finished';
    } else {
      this.practice = false;
      this.resetRack();
      this.phase = 'idle';
    }
    this.emit();
  }

  dispose(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private resetRack(): void {
    this.balls = freshBalls();
    for (const player of this.players) player.group = null;
    this.turn = 0;
    this.winner = null;
    this.breaking = true;
    this.ballInHand = false;
    this.foul = false;
  }

  private emit(): void {
    this.publish(this.snapshot());
  }

  private canPlay(id: string): boolean {
    return this.phase === 'aim' && this.players[this.turn].id === id;
  }

  private canPlace(x: number, z: number, ballId = 0): boolean {
    return Number.isFinite(x) && Number.isFinite(z)
      && Math.abs(x) <= POOL.halfX - POOL.radius && Math.abs(z) <= POOL.halfZ - POOL.radius
      && POOL_POCKETS.every((pocket) => Math.hypot(x - pocket.x, z - pocket.z) > POOL.pocketRadius)
      && this.balls.every((other) => other.id === ballId || other.pocketed
        || Math.hypot(x - other.x, z - other.z) >= DIAMETER);
  }

  private shoot(angle: number, power: number): void {
    const group = this.players[this.turn].group;
    this.eligibleForEight = (this.practice || group !== null) && this.balls.every((ball) =>
      ball.id === 0 || ball.id === 8 || ball.pocketed || (!this.practice && poolGroup(ball.id) !== group),
    );
    this.firstHit = null;
    this.railAfterContact = false;
    this.sunk = [];
    this.steps = 0;
    this.foul = false;
    this.phase = 'rolling';
    this.balls[0].vx = Math.cos(angle) * power * 4.2;
    this.balls[0].vz = Math.sin(angle) * power * 4.2;
    this.timer = setInterval(() => {
      for (let tick = 0; tick < 12; tick++) this.step();
      this.steps += 12;
      if (this.steps >= 240 * 8 || this.balls.every(({ vx, vz }) => vx === 0 && vz === 0)) this.finishShot();
      this.emit();
    }, 50);
    this.timer.unref();
  }

  private step(): void {
    for (const ball of this.balls) {
      if (ball.pocketed) continue;
      ball.x += ball.vx * STEP;
      ball.z += ball.vz * STEP;
      if (POOL_POCKETS.some(({ x, z }) => Math.hypot(ball.x - x, ball.z - z) < POOL.pocketRadius)) {
        ball.pocketed = true;
        ball.vx = ball.vz = 0;
        this.sunk.push(ball.id);
        continue;
      }
      for (const [axis, velocity, half] of [['x', 'vx', POOL.halfX], ['z', 'vz', POOL.halfZ]] as const) {
        const limit = half - POOL.radius;
        if (Math.abs(ball[axis]) <= limit) continue;
        const sign = Math.sign(ball[axis]);
        ball[axis] = sign * limit;
        if (sign * ball[velocity] > 0) {
          ball[velocity] *= -0.79;
          if (this.firstHit !== null) this.railAfterContact = true;
        }
      }
      const speed = Math.hypot(ball.vx, ball.vz);
      const factor = speed > 0.012 ? Math.max(0, 1 - 0.67 * STEP / speed) : 0;
      ball.vx *= factor;
      ball.vz *= factor;
    }

    for (let i = 0; i < this.balls.length; i++) {
      const a = this.balls[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < this.balls.length; j++) {
        const b = this.balls[j];
        if (b.pocketed) continue;
        const distance = Math.hypot(b.x - a.x, b.z - a.z);
        if (distance >= DIAMETER) continue;
        const nx = distance ? (b.x - a.x) / distance : 1;
        const nz = distance ? (b.z - a.z) / distance : 0;
        const overlap = (DIAMETER - distance) / 2;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;
        const approach = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        if (approach <= 0) continue;
        if (a.id === 0 && this.firstHit === null) this.firstHit = b.id;
        const impulse = approach * 0.97;
        a.vx -= impulse * nx;
        a.vz -= impulse * nz;
        b.vx += impulse * nx;
        b.vz += impulse * nz;
      }
    }
  }

  private finishShot(): void {
    this.dispose();
    for (const ball of this.balls) ball.vx = ball.vz = 0;
    const shooter = this.players[this.turn];
    const other = this.players[1 - this.turn];
    const hit = this.firstHit;
    const objects = this.sunk.filter((id) => id !== 0 && id !== 8);
    const wrongFirst = hit === null || (this.eligibleForEight ? hit !== 8
      : hit === 8 || (shooter.group !== null && poolGroup(hit) !== shooter.group));
    this.foul = wrongFirst || this.sunk.includes(0) || (!this.sunk.length && !this.railAfterContact);

    if (this.sunk.includes(8)) {
      if (this.breaking) this.spotEight();
      else {
        this.winner = this.eligibleForEight && !this.foul ? shooter.id : other?.id ?? null;
        this.phase = 'finished';
        return;
      }
    }
    if (other && !this.breaking && !this.foul && !shooter.group && objects.length) {
      shooter.group = poolGroup(objects[0]);
      other.group = shooter.group === 'solids' ? 'stripes' : 'solids';
    }
    if (other && (this.foul || !objects.some((id) => !shooter.group || poolGroup(id) === shooter.group))) {
      this.turn = 1 - this.turn;
    }
    if (this.foul) {
      this.ballInHand = true;
      this.balls[0].pocketed = true;
    }
    this.breaking = false;
    this.phase = 'aim';
  }

  private spotEight(): void {
    const eight = this.balls.find(({ id }) => id === 8)!;
    // At most 15 balls can obstruct the spot. The grid also covers a packed center line.
    for (let column = 0; column < 14; column++) {
      for (let row = 0; row < 8; row++) {
        const x = 0.57 - column * DIAMETER;
        const z = row * DIAMETER;
        if (!this.canPlace(x, z, 8)) continue;
        Object.assign(eight, { x, z, pocketed: false });
        return;
      }
    }
  }
}
