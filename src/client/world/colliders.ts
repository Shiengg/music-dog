import { ROOM_BOUNDS } from '../../shared/protocol';

export type Box = { minX: number; maxX: number; minZ: number; maxZ: number };

export const AVATAR_RADIUS = 0.38;

/** Axis-separated slide against static boxes, so walking into furniture glides along it. */
export function resolveMove(
  colliders: Box[],
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  r = AVATAR_RADIUS,
): { x: number; z: number } {
  let x = clamp(toX, ROOM_BOUNDS.minX, ROOM_BOUNDS.maxX);
  let z = fromZ;
  if (hit(colliders, x, z, r)) x = fromX;
  z = clamp(toZ, ROOM_BOUNDS.minZ, ROOM_BOUNDS.maxZ);
  if (hit(colliders, x, z, r)) z = fromZ;
  return { x, z };
}

export function hit(colliders: Box[], x: number, z: number, r = AVATAR_RADIUS): boolean {
  for (const b of colliders) {
    if (x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r) return true;
  }
  return false;
}

/** Nudge a point out of any collider (e.g. a click target inside a sofa). */
export function nearestFree(colliders: Box[], x: number, z: number, r = AVATAR_RADIUS): { x: number; z: number } {
  if (!hit(colliders, x, z, r)) return { x, z };
  for (let ring = 1; ring <= 12; ring++) {
    const d = ring * 0.3;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const px = clamp(x + Math.cos(a) * d, ROOM_BOUNDS.minX, ROOM_BOUNDS.maxX);
      const pz = clamp(z + Math.sin(a) * d, ROOM_BOUNDS.minZ, ROOM_BOUNDS.maxZ);
      if (!hit(colliders, px, pz, r)) return { x: px, z: pz };
    }
  }
  return { x, z };
}

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}
