import { RING } from './protocol';

export const POOL = {
  x: -RING.x, z: RING.z, halfX: 1.24, halfZ: 0.62, scale: 2.6,
  radius: 0.0285, pocketRadius: 0.063, rail: 0.09, height: 1.28,
};

export const POOL_POCKETS = [-POOL.halfZ, POOL.halfZ].flatMap((z) =>
  [-POOL.halfX, 0, POOL.halfX].map((x) => ({ x, z })),
);

export const POOL_COLORS = [
  '#fff5dd', '#e9ba30', '#3576ca', '#d3443e', '#8e58b5', '#e78030', '#338752', '#8c333d',
  '#202124', '#e9ba30', '#3576ca', '#d3443e', '#8e58b5', '#e78030', '#338752', '#8c333d',
];

export function nearPool(x: number, z: number): boolean {
  return Math.abs(x - POOL.x) <= (POOL.halfX + POOL.rail) * POOL.scale + 1.7
    && Math.abs(z - POOL.z) <= (POOL.halfZ + POOL.rail) * POOL.scale + 1.7;
}

export const POOL_CUE_SPEED = 4.2;
export const POOL_SNAPSHOT_MS = 50;
export const POOL_GRAVITY = 9.81;
export const POOL_CONTACT_RADIUS = 0.82;
export const POOL_MAX_ELEVATION = 65;
export type PoolContact = { x: number; y: number };

export function validPoolContact(value: unknown): value is PoolContact {
  if (!value || typeof value !== 'object') return false;
  const { x, y } = value as Partial<PoolContact>;
  return typeof x === 'number' && typeof y === 'number' && Math.hypot(x, y) <= POOL_CONTACT_RADIUS + 1e-9;
}

export function poolShotVelocity(contact: PoolContact, elevation: number, power: number) {
  const radians = elevation * Math.PI / 180;
  const incline = Math.sin(radians);
  return {
    travel: power * POOL_CUE_SPEED * Math.cos(radians),
    rise: Math.max(0, power - 0.14) * (
      Math.max(0, incline - 0.18) * (3.45 - 1.35 * contact.y)
      + Math.max(0, -contact.y - 0.72) * 1.3
    ),
  };
}

export type PoolBall = { id: number; x: number; z: number; y?: number; pocketed: boolean };
export type PoolGroup = 'solids' | 'stripes';
export const poolGroup = (id: number): PoolGroup => id < 8 ? 'solids' : 'stripes';
export type PoolSide = 0 | 1;
export type PoolPlayer = { id: string; name: string; group: PoolGroup | null; side?: PoolSide };
export type PoolState = {
  players: PoolPlayer[];
  balls: PoolBall[];
  phase: 'idle' | 'waiting' | 'aim' | 'rolling' | 'finished';
  turn: string | null;
  winner: string | null;
  winnerSide?: PoolSide;
  teamPlay?: boolean;
  cueContact?: boolean;
  practice: boolean;
  ballInHand: boolean;
  foul: boolean;
};

export type PoolAction =
  | { kind: 'join' | 'practice' | 'team' | 'start' | 'leave' | 'rematch' }
  | { kind: 'place'; x: number; z: number }
  | { kind: 'shoot'; angle: number; power: number; contact?: PoolContact; elevation?: number };

export function rackPool(): PoolBall[] {
  const balls: PoolBall[] = [{ id: 0, x: -0.65, z: 0, pocketed: false }];
  const order = [1, 10, 2, 3, 8, 11, 12, 4, 13, 5, 6, 14, 7, 9, 15];
  const spacing = 2 * POOL.radius + 0.0005;
  let index = 0;
  for (let row = 0; row < 5; row++) {
    for (let column = 0; column <= row; column++) {
      balls.push({
        id: order[index++],
        x: 0.57 + row * spacing * Math.sqrt(3) / 2,
        z: (column - row / 2) * spacing,
        pocketed: false,
      });
    }
  }
  return balls;
}
