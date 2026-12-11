import { POOL, type PoolBall } from '../../shared/pool';

export type PoolPointAction = 'preview' | 'click' | 'tap';

export type TablePoint = Pick<PoolBall, 'x' | 'z'>;

export function tracePoolAim(origin: TablePoint, angle: number, balls: PoolBall[], ignoreId: number) {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const edgeX = Math.sign(dx) * (POOL.halfX - POOL.radius);
  const edgeZ = Math.sign(dz) * (POOL.halfZ - POOL.radius);
  let distance = Math.min(
    dx ? (edgeX - origin.x) / dx : Infinity,
    dz ? (edgeZ - origin.z) / dz : Infinity,
  );
  let hit: PoolBall | undefined;
  for (const ball of balls) {
    if (ball.id === ignoreId || ball.pocketed) continue;
    const x = ball.x - origin.x;
    const z = ball.z - origin.z;
    const along = x * dx + z * dz;
    const across = x * dz - z * dx;
    const reach = 4 * POOL.radius ** 2 - across ** 2;
    if (along <= 0 || reach <= 0) continue;
    const contact = Math.max(0, along - Math.sqrt(reach));
    if (contact > distance) continue;
    distance = contact;
    hit = ball;
  }
  return { point: { x: origin.x + dx * distance, z: origin.z + dz * distance }, hit, distance };
}
