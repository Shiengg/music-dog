import {
  POOL, POOL_GRAVITY, POOL_MAX_ELEVATION, POOL_POCKETS, nearPool, poolGroup, poolShotVelocity, rackPool, validPoolContact,
  type PoolAction, type PoolBall, type PoolContact, type PoolPlayer, type PoolSide, type PoolState,
} from '../shared/pool';
import type { Ack, Member } from '../shared/protocol';

type Ball = PoolBall & { vx: number; vz: number };
type Seat = PoolPlayer & { side: PoolSide };
const STEP = 1 / 240;
const DIAMETER = POOL.radius * 2;
const freshBalls = (): Ball[] => rackPool().map((ball) => ({ ...ball, vx: 0, vz: 0 }));
const fail = (error: string): Ack => ({ ok: false, error });

export class PoolMatch {
  private balls = freshBalls();
  private players: Seat[] = [];
  private phase: PoolState['phase'] = 'idle';
  private practice = false;
  private teamPlay = false;
  private turn = 0;
  private nextSeat: [number, number] = [0, 1];
  private winner: string | null = null;
  private winnerSide: PoolSide | undefined;
  private ballInHand = false;
  private foul = false;
  private breaking = true;
  private eligibleForEight = false;
  private firstHit: number | null = null;
  private railAfterContact = false;
  private sunk: number[] = [];
  private steps = 0;
  private cueHeight = 0;
  private cueRise = 0;
  private sideSpin = 0;
  private verticalSpin = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly publish: (state: PoolState) => void) {}

  snapshot(): PoolState {
    return {
      players: this.players.map((player) => ({ ...player })),
      balls: this.balls.map(({ id, x, z, pocketed }) => ({
        id, x, z, pocketed, y: id === 0 && this.cueHeight > 0 ? this.cueHeight : undefined,
      })),
      cueContact: true,
      phase: this.phase,
      turn: this.phase === 'aim' || this.phase === 'rolling' ? this.players[this.turn].id : null,
      winner: this.winner, winnerSide: this.winnerSide, teamPlay: this.teamPlay, practice: this.practice, ballInHand: this.ballInHand, foul: this.foul,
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
      case 'team':
      case 'join':
        if (seated) return { ok: true };
        if (this.phase !== 'idle' && (this.phase !== 'waiting' || action.kind !== 'join')) {
          return fail('Bàn đang có người chơi');
        }
        if (this.phase === 'idle') {
          this.practice = action.kind === 'practice';
          this.teamPlay = action.kind === 'team';
        }
        this.players.push({ id: member.id, name: member.name, group: null, side: this.sideForSeat(this.players.length) });
        this.phase = this.practice || (!this.teamPlay && this.players.length === 2) ? 'aim' : 'waiting';
        break;
      case 'start':
        if (!this.teamPlay || this.phase !== 'waiting' || this.players[0]?.id !== member.id) {
          return fail('Chỉ người mở bàn có thể bắt đầu trận đấu đội');
        }
        if (this.players.length < 2 || this.players.length % 2 !== 0) return fail('Cần số người chơi chẵn để chia hai đội');
        this.phase = 'aim';
        break;
      case 'rematch':
        if (!seated || this.phase !== 'finished') return fail('Ván đấu chưa kết thúc');
        this.resetRack();
        this.phase = this.practice || (!this.teamPlay && this.players.length === 2) ? 'aim' : 'waiting';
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
        if (action.contact !== undefined && !validPoolContact(action.contact)) return fail('Điểm chạm bi cái không hợp lệ');
        if (action.elevation !== undefined && (!Number.isFinite(action.elevation)
            || action.elevation < 0 || action.elevation > POOL_MAX_ELEVATION)) return fail('Độ nghiêng cơ không hợp lệ');
        this.shoot(action.angle, action.power, action.contact ?? { x: 0, y: 0 }, action.elevation ?? 0);
        break;
      default:
        return fail('Thao tác không hợp lệ');
    }
    this.emit();
    return { ok: true };
  }

  leave(id: string): void {
    const leaving = this.players.find((player) => player.id === id);
    if (!leaving) return;
    this.dispose();
    this.players = this.players.filter((player) => player.id !== id);
    if (this.players.length === 0) {
      this.practice = false;
      this.teamPlay = false;
      this.resetRack();
      this.phase = 'idle';
    } else if (this.phase === 'aim' || this.phase === 'rolling') {
      this.endMatch(leaving.side === 0 ? 1 : 0);
    } else if (this.phase === 'waiting') {
      this.rebalance();
    }
    this.emit();
  }

  private sideForSeat(index: number): PoolSide {
    return index % 2 === 0 ? 0 : 1;
  }

  private rebalance(): void {
    this.players.forEach((player, index) => { player.side = this.sideForSeat(index); });
  }

  private endMatch(side: PoolSide): void {
    this.winner = this.players.find((player) => player.side === side)?.id ?? null;
    this.winnerSide = this.teamPlay ? side : undefined;
    this.ballInHand = false;
    this.cueHeight = this.cueRise = 0;
    this.phase = 'finished';
  }

  dispose(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private resetRack(): void {
    this.balls = freshBalls();
    for (const player of this.players) player.group = null;
    this.rebalance();
    this.turn = 0;
    this.nextSeat = [0, 1];
    this.winner = null;
    this.winnerSide = undefined;
    this.cueHeight = this.cueRise = 0;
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

  private shoot(angle: number, power: number, contact: PoolContact, elevation: number): void {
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
    const { travel, rise } = poolShotVelocity(contact, elevation, power);
    this.cueHeight = 0;
    this.cueRise = rise;
    this.sideSpin = contact.x;
    this.verticalSpin = contact.y;
    this.balls[0].vx = Math.cos(angle) * travel;
    this.balls[0].vz = Math.sin(angle) * travel;
    this.timer = setInterval(() => {
      for (let tick = 0; tick < 12; tick++) this.step();
      this.steps += 12;
      if (this.steps >= 240 * 8 || (this.cueHeight === 0 && this.balls.every(({ vx, vz }) => vx === 0 && vz === 0))) {
        this.finishShot();
      }
      this.emit();
    }, 50);
    this.timer.unref();
  }

  private step(): void {
    if (this.cueRise > 0 || this.cueHeight > 0) {
      this.cueHeight += this.cueRise * STEP;
      this.cueRise -= POOL_GRAVITY * STEP;
      if (this.cueHeight <= 0) {
        this.cueHeight = this.cueRise = 0;
        this.balls[0].vx *= 0.92;
        this.balls[0].vz *= 0.92;
      }
    }
    this.sideSpin *= 1 - 1.4 * STEP;
    this.verticalSpin *= 1 - 0.72 * STEP;
    for (const ball of this.balls) {
      if (ball.pocketed) continue;
      ball.x += ball.vx * STEP;
      ball.z += ball.vz * STEP;
      const height = ball.id === 0 ? this.cueHeight : 0;
      const offTable = height > 0.055
        && (Math.abs(ball.x) > POOL.halfX + POOL.rail || Math.abs(ball.z) > POOL.halfZ + POOL.rail);
      const inPocket = height <= POOL.radius
        && POOL_POCKETS.some(({ x, z }) => Math.hypot(ball.x - x, ball.z - z) < POOL.pocketRadius);
      if (offTable || inPocket) {
        ball.pocketed = true;
        ball.vx = ball.vz = 0;
        if (ball.id === 0) this.cueHeight = this.cueRise = 0;
        this.sunk.push(ball.id);
        continue;
      }
      for (const [axis, velocity, half] of [['x', 'vx', POOL.halfX], ['z', 'vz', POOL.halfZ]] as const) {
        const limit = half - POOL.radius;
        if (Math.abs(ball[axis]) <= limit || height > 0.055) continue;
        const sign = Math.sign(ball[axis]);
        ball[axis] = sign * limit;
        if (sign * ball[velocity] > 0) {
          ball[velocity] *= -0.79;
          if (ball.id === 0) {
            const tangent = axis === 'x' ? 'vz' : 'vx';
            const spin = this.sideSpin * sign * (axis === 'x' ? 1 : -1);
            ball[tangent] += spin * Math.abs(ball[velocity]) * 0.38;
            this.sideSpin *= 0.6;
          }
          if (this.firstHit !== null) this.railAfterContact = true;
        }
      }
      const speed = Math.hypot(ball.vx, ball.vz);
      const factor = speed > 0.012 ? Math.max(0, 1 - (height > 0 ? 0.08 : 0.67) * STEP / speed) : 0;
      ball.vx *= factor;
      ball.vz *= factor;
    }

    for (let i = 0; i < this.balls.length; i++) {
      const a = this.balls[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < this.balls.length; j++) {
        const b = this.balls[j];
        if (b.pocketed) continue;
        const height = a.id === 0 ? this.cueHeight : 0;
        const reach = DIAMETER ** 2 - height ** 2;
        if (reach <= 0) continue;
        const distance = Math.hypot(b.x - a.x, b.z - a.z);
        const diameter = Math.sqrt(reach);
        if (distance >= diameter) continue;
        const nx = distance ? (b.x - a.x) / distance : 1;
        const nz = distance ? (b.z - a.z) / distance : 0;
        const overlap = (diameter - distance) / 2;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;
        const approach = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        if (approach <= 0) continue;
        const impulse = approach * 0.97 * reach / DIAMETER ** 2;
        const first = a.id === 0 && this.firstHit === null;
        if (first) this.firstHit = b.id;
        const follow = first && height === 0 ? this.verticalSpin * impulse * 0.52 : 0;
        a.vx -= (impulse - follow) * nx;
        a.vz -= (impulse - follow) * nz;
        b.vx += impulse * nx;
        b.vz += impulse * nz;
      }
    }
  }

  private finishShot(): void {
    this.dispose();
    this.cueHeight = this.cueRise = 0;
    for (const ball of this.balls) ball.vx = ball.vz = 0;
    const shooter = this.players[this.turn];
    const opponent: PoolSide = shooter.side === 0 ? 1 : 0;
    const hit = this.firstHit;
    const objects = this.sunk.filter((id) => id !== 0 && id !== 8);
    const wrongFirst = hit === null || (this.eligibleForEight ? hit !== 8
      : hit === 8 || (shooter.group !== null && poolGroup(hit) !== shooter.group));
    this.foul = wrongFirst || this.sunk.includes(0) || (!this.sunk.length && !this.railAfterContact);

    if (this.sunk.includes(8)) {
      if (this.breaking) this.spotEight();
      else {
        this.endMatch(this.eligibleForEight && !this.foul ? shooter.side : opponent);
        return;
      }
    }
    if (!this.practice && !this.breaking && !this.foul && !shooter.group && objects.length) {
      const group = poolGroup(objects[0]);
      for (const player of this.players) {
        player.group = player.side === shooter.side ? group : group === 'solids' ? 'stripes' : 'solids';
      }
    }
    if (!this.practice) {
      // Active rosters alternate sides and always have an even number of seats.
      this.nextSeat[shooter.side] = (this.turn + 2) % this.players.length;
      const keepsTurn = !this.foul && objects.some((id) => !shooter.group || poolGroup(id) === shooter.group);
      this.turn = this.nextSeat[keepsTurn ? shooter.side : opponent];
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
