import { BAR, ROOM, ROOM_BOUNDS } from './protocol';
import type { CardMode } from './cardTable';

const axis = (ROOM.minX + ROOM.maxX) / 2;
export const CARD_TABLE = {
  x: 2 * axis - BAR.counterX, z: BAR.centerZ,
  halfWidth: 1.08, halfLength: 3.32, height: 1.24,
  chairHalf: 0.31, seatY: 0.76,
};
const rx = 1.74;
const rz = 4.13;
const steps = 360;
const perimeter = [0];
for (let i = 1; i <= steps; i++) {
  const a = (i - 1) * Math.PI * 2 / steps;
  const b = i * Math.PI * 2 / steps;
  perimeter.push(perimeter[i - 1] + Math.hypot(rx * (Math.sin(b) - Math.sin(a)), rz * (Math.cos(b) - Math.cos(a))));
}

function angleAt(fraction: number): number {
  const distance = fraction * perimeter[steps];
  const i = perimeter.findIndex((length) => length >= distance);
  return i <= 0 ? 0 : (i - 1 + (distance - perimeter[i - 1]) / (perimeter[i] - perimeter[i - 1])) * Math.PI * 2 / steps;
}

export function cardSeats(mode: CardMode, count: number) {
  return Array.from({ length: count }, (_, seat) => {
    const angle = mode === 'tienLen' ? -seat * Math.PI * 2 / count : (mode === 'poker' ? 1 : -1) * angleAt(seat / count);
    const x = rx * Math.sin(angle);
    const z = -rz * Math.cos(angle);
    const facing = Math.atan2(-x, -z);
    const chairRadius = CARD_TABLE.chairHalf * (Math.abs(Math.sin(facing)) + Math.abs(Math.cos(facing)));
    return {
      x: CARD_TABLE.x + x, z: CARD_TABLE.z + z, y: CARD_TABLE.seatY,
      facing, chairRadius, cardX: CARD_TABLE.x + x * 0.48, cardZ: CARD_TABLE.z + z * 0.64,
      exitX: Math.max(ROOM_BOUNDS.minX, CARD_TABLE.x + x * 1.61),
      exitZ: CARD_TABLE.z + z * 1.34,
    };
  });
}

export function nearCardTable(x: number, z: number): boolean {
  return Math.abs(x - CARD_TABLE.x) <= 4 && Math.abs(z - CARD_TABLE.z) <= 5.8;
}
