export const FLOOR = { x: -18, z: 3, half: 4, capacity: 8 };
export const FALLBACK_TEMPOS = [
  { bpm: 120, label: 'Chậm' },
  { bpm: 150, label: 'Vừa nhanh' },
  { bpm: 180, label: 'Cao thủ' },
] as const;
type FallbackBpm = typeof FALLBACK_TEMPOS[number]['bpm'];
export const ARROWS = ['←', '↑', '↓', '→'] as const;
export const POINTS = { PERFECT: 1000, GREAT: 700, COOL: 400, BAD: 100, MISS: 0 };
export type Grade = keyof typeof POINTS;
export type Dancer = {
  id: string; name: string; slot: number; score: number; combo: number;
  grade: Grade | null; judged: number;
};
export type DanceRound = { id: number; keys: number[]; beats: number[]; bpm: number; fallback: boolean };
export type DanceState = {
  fallbackBpm: FallbackBpm;
  players: Dancer[]; round: DanceRound | null; title: string; status: string; winner: string;
};
export type DanceAction = { type: 'join' | 'leave' } |
  { type: 'tempo'; bpm: FallbackBpm } |
  { type: 'hit'; round: number; keys: number[]; at: number };

export function nearDance(x: number, z: number): boolean {
  return Math.max(Math.abs(x - FLOOR.x), Math.abs(z - FLOOR.z)) <= FLOOR.half + 1.2;
}

export function danceSpot(slot: number) {
  return { x: FLOOR.x + [ -1, 1, -3, 3 ][slot % 4], z: FLOOR.z + (slot < 4 ? 1.4 : -1.6) };
}

export function judge(round: DanceRound, keys: number[], at: number): Grade {
  if (!Number.isFinite(at) || keys.length !== round.keys.length || round.keys.some((k, i) => keys[i] !== k)) return 'MISS';
  const error = Math.abs(at - round.beats[8]);
  return error <= 40 ? 'PERFECT' : error <= 80 ? 'GREAT' : error <= 120 ? 'COOL' : error <= 180 ? 'BAD' : 'MISS';
}

/** Fractional beat on the server clock, including tempo changes inside the phrase. */
export function danceBeat(round: DanceRound, now: number): number {
  const b = round.beats;
  let i = 0;
  while (i < 7 && now > b[i + 1]) i++;
  return i + (now - b[i]) / (b[i + 1] - b[i]);
}
