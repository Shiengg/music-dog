import type { EmoteId } from '../../shared/protocol';

/** Joint targets for one frame. `ry` is added on top of the walking facing. */
export type Pose = {
  y: number;
  rx: number;
  ry: number;
  rz: number;
  sy: number;
  legLx: number;
  legLz: number;
  legRx: number;
  legRz: number;
  armLx: number;
  armLz: number;
  armRx: number;
  armRz: number;
  headX: number;
  headY: number;
  headZ: number;
  /** 0..1: snap the lowest point of the body onto the floor (floor moves, flips). */
  ground: number;
};

export const POSE_KEYS = Object.keys(neutral()) as (keyof Pose)[];

export function neutral(out?: Pose): Pose {
  const p = out ?? ({} as Pose);
  p.y = 0;
  p.rx = 0;
  p.ry = 0;
  p.rz = 0;
  p.sy = 1;
  p.legLx = 0;
  p.legLz = 0;
  p.legRx = 0;
  p.legRz = 0;
  p.armLx = 0;
  p.armLz = -0.35;
  p.armRx = 0;
  p.armRz = 0.35;
  p.headX = -0.05;
  p.headY = 0;
  p.headZ = 0;
  p.ground = 0;
  return p;
}

const TAU = Math.PI * 2;
const smooth = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** Writes the emote pose at `t` seconds since it started into `p` (pre-filled with neutral). */
export function emotePose(id: EmoteId, t: number, p: Pose): void {
  switch (id) {
    case 'dance': {
      // ~120 BPM bounce, hip sway, alternating fist pumps.
      const bounce = Math.abs(Math.sin(t * Math.PI * 2));
      const beat = Math.sin(t * TAU);
      p.y = bounce * 0.14;
      p.sy = 1 - (1 - bounce) * 0.06;
      p.rz = beat * 0.14;
      p.ry = Math.sin(t * Math.PI) * 0.5;
      p.armLx = -0.3;
      p.armRx = -0.3;
      p.armLz = -0.6 - Math.max(0, beat) * 2.0;
      p.armRz = 0.6 + Math.max(0, -beat) * 2.0;
      p.legLx = beat * 0.35;
      p.legRx = -beat * 0.35;
      p.headX = Math.sin(t * TAU * 2) * 0.12;
      p.headZ = -p.rz * 0.8;
      return;
    }
    case 'hiphop': {
      // Two fast turns on one leg, then a crossed-arms freeze; repeats every 2 s.
      const cycle = 2;
      const k = Math.floor(t / cycle);
      const ph = t - k * cycle;
      p.ry = (k + smooth(ph / 1.1)) * TAU * 2;
      const freeze = smooth((ph - 1.1) / 0.15) * smooth((cycle - ph) / 0.15);
      p.y = mix(0.06, 0, freeze);
      p.armLz = mix(-1.45, 0.65, freeze);
      p.armRz = mix(1.45, -0.65, freeze);
      p.armLx = mix(0, -1.25, freeze);
      p.armRx = mix(0, -1.25, freeze);
      p.legRx = mix(-0.75, 0, freeze);
      p.legRz = mix(0.25, 0.28, freeze);
      p.legLz = mix(0, -0.28, freeze);
      p.rz = mix(0, 0.08, freeze);
      p.headX = mix(-0.1, 0.18, freeze);
      p.headY = mix(0, 0.35, freeze);
      return;
    }
    case 'breakdance':
      breakdance(t % BREAK_CYCLE, t, p);
      return;
    case 'robot': {
      // Snappy key poses, 4 per second.
      const A = [-1.57, -1.57, -1.57, 0, 0, -1.57, -0.8, 0];
      const B = [0, -1.57, -1.57, -1.57, 0, 0, -0.8, -1.57];
      const H = [0.5, 0.5, 0, -0.5, -0.5, 0, 0, 0.3];
      const R = [0, 0, 0.4, 0.4, 0, -0.4, -0.4, 0];
      const L = [0, 0.2, 0, -0.2, 0, 0.2, 0, -0.2];
      const f = t * 4;
      const i = Math.floor(f) % 8;
      const j = (i + 7) % 8;
      const e = smooth((f - Math.floor(f)) / 0.25);
      p.armLx = mix(A[j], A[i], e);
      p.armRx = mix(B[j], B[i], e);
      p.armLz = -0.12;
      p.armRz = 0.12;
      p.headY = mix(H[j], H[i], e);
      p.ry = mix(R[j], R[i], e);
      p.legLx = mix(L[j], L[i], e);
      p.legRx = -p.legLx;
      p.headX = 0;
      return;
    }
    case 'rave': {
      // Both hands in the air, headbang, little hops.
      const w = Math.sin(t * TAU * 2);
      p.armLz = -2.6 + w * 0.25;
      p.armRz = 2.6 + w * 0.25;
      p.armLx = -0.2;
      p.armRx = -0.2;
      p.headX = 0.12 + w * 0.3;
      const hop = Math.abs(Math.sin(t * TAU));
      p.y = hop * 0.18;
      p.sy = 1 + (hop - 0.5) * 0.06;
      p.legLx = w * 0.15;
      p.legRx = -w * 0.15;
      return;
    }
    case 'wave': {
      p.armRz = 2.5 + Math.sin(t * TAU * 1.8) * 0.35;
      p.armRx = -0.15;
      p.headZ = 0.12;
      p.headX = -0.1;
      return;
    }
    case 'clap': {
      const c = Math.sin(t * TAU * 2.8) * 0.5 + 0.5;
      p.armLx = -1.35;
      p.armRx = -1.35;
      p.armLz = 0.05 + 0.32 * c;
      p.armRz = -(0.05 + 0.32 * c);
      p.headX = 0.08;
      p.y = c * 0.02;
      return;
    }
    case 'jump': {
      const hopT = t % 0.65;
      const air = Math.max(0, Math.sin(Math.min(hopT / 0.6, 1) * Math.PI));
      p.y = air * 0.75;
      p.sy = air > 0.08 ? 1 + air * 0.08 : 0.9;
      p.armLz = -0.35 - air * 2.3;
      p.armRz = 0.35 + air * 2.3;
      p.legLx = -0.5 * air;
      p.legRx = -0.5 * air;
      p.headX = -0.15 * air;
      return;
    }
    case 'dj': {
      // Hands on the decks: left rides the fader, right scratches; big head nods on the beat.
      const beat = t * 2; // 120 BPM
      const nod = Math.abs(Math.sin(beat * Math.PI));
      p.y = -0.04 * nod;
      p.headX = 0.05 + nod * 0.22;
      p.rx = 0.08;
      p.armLx = -1.05 + Math.sin(beat * Math.PI * 0.5) * 0.08;
      p.armLz = -0.12;
      p.armRx = -1.1 + Math.sin(t * 9) * 0.12;
      p.armRz = 0.2 + Math.sin(t * 9) * 0.25;
      p.legLx = -0.1 * nod;
      p.rz = Math.sin(beat * Math.PI * 0.5) * 0.04;
      // every 4 bars, one hand up for the crowd
      if (beat % 16 > 14) {
        const k = Math.sin(((beat % 16) - 14) * 0.5 * Math.PI);
        p.armLz = -0.12 - k * 2.4;
        p.armLx = -1.05 * (1 - k);
      }
      return;
    }
    case 'sit': {
      // Root sits on the cushion top; drop the hips onto it, legs out front, nodding to the music.
      p.y = -0.3;
      p.rx = -0.08;
      p.legLx = -1.45 + Math.sin(t * 3.1) * 0.1;
      p.legRx = -1.45 - Math.sin(t * 3.1) * 0.1;
      p.legLz = -0.08;
      p.legRz = 0.08;
      p.armLx = -0.45;
      p.armRx = -0.45;
      p.armLz = -0.5;
      p.armRz = 0.5;
      p.headX = -0.02 + Math.abs(Math.sin(t * Math.PI * 2)) * 0.07;
      p.headZ = Math.sin(t * 1.1) * 0.06;
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Breakdance: a real b-boy round instead of one tilted spin.
// toprock → drop → footwork circle → kick up → headspin → flip down → baby freeze → pop up
const BREAK = { top: 1.4, drop: 1.8, foot: 3.4, kick: 3.8, spin: 5.2, land: 5.6, freeze: 6.6 };
const BREAK_CYCLE = 7.0;
const tmpA = neutral();
const tmpB = neutral();

function blendInto(a: Pose, b: Pose, k: number, out: Pose): void {
  for (const key of POSE_KEYS) out[key] = mix(a[key], b[key], k);
}

/** Standing cross-step on the beat (the "dance before the floor"). */
function toprock(t: number, p: Pose): void {
  const step = Math.sin(t * TAU);
  const bounce = Math.abs(Math.sin(t * TAU));
  p.y = bounce * 0.06;
  p.ry = step * 0.35;
  p.legLz = 0.38 * Math.max(0, step); // left foot crosses over
  p.legRz = -0.38 * Math.max(0, -step);
  p.legLx = -0.2 * Math.max(0, step);
  p.legRx = -0.2 * Math.max(0, -step);
  p.armLx = -0.7 + step * 0.35;
  p.armRx = -0.7 - step * 0.35;
  p.armLz = -0.55;
  p.armRz = 0.55;
  p.headX = 0.05 + bounce * 0.08;
  p.rz = -step * 0.06;
}

/** Low crouch, one hand on the floor, legs sweeping round while the body circles. */
function footwork(u: number, t: number, p: Pose): void {
  const w = t * TAU * 2;
  p.ry = smooth(u) * TAU;
  p.rx = 0.5;
  p.sy = 0.94;
  p.armRx = -0.95;
  p.armRz = 0.15;
  p.armLx = -0.3;
  p.armLz = -1.3;
  p.legLx = -0.9 - 0.4 * Math.max(0, Math.sin(w));
  p.legRx = -0.9 - 0.4 * Math.max(0, -Math.sin(w));
  p.legLz = -0.2 - 0.9 * Math.max(0, Math.sin(w));
  p.legRz = 0.2 + 0.9 * Math.max(0, -Math.sin(w));
  p.headX = 0.25;
  p.ground = 1;
}

/** Upside down on the head, legs in a V, hands by the head; spin speeds up then slows. */
function headspin(u: number, p: Pose): void {
  p.rx = Math.PI;
  p.ry = smooth(u) * TAU * 3;
  p.legLz = -0.55;
  p.legRz = 0.55;
  p.legLx = Math.sin(u * TAU * 3) * 0.12;
  p.legRx = -p.legLx;
  p.armLz = -2.35;
  p.armRz = 2.35;
  p.armLx = -0.3;
  p.armRx = -0.3;
  p.headX = 0;
  p.ground = 1;
}

/** Baby freeze: balanced sideways on one hand, knees tucked, looking at the crowd. */
function freeze(t: number, p: Pose): void {
  p.rz = 1.05;
  p.ry = 0.5;
  p.armLz = -1.4;
  p.armLx = 0;
  p.armRx = -1.25;
  p.armRz = -0.35;
  p.legLx = -1.4;
  p.legRx = -1.0;
  p.legRz = 0.55;
  p.headZ = -0.45;
  p.headX = -0.15 + Math.sin(t * 9) * 0.02;
  p.ground = 1;
}

function breakdance(c: number, t: number, p: Pose): void {
  const A = neutral(tmpA);
  const B = neutral(tmpB);
  const B_ = BREAK;
  if (c < B_.top) return toprock(t, p);
  if (c < B_.drop) {
    toprock(t, A);
    footwork(0, t, B);
    return blendInto(A, B, smooth((c - B_.top) / (B_.drop - B_.top)), p);
  }
  if (c < B_.foot) return footwork((c - B_.drop) / (B_.foot - B_.drop), t, p);
  if (c < B_.kick) {
    // Kick the legs up and roll onto the head.
    footwork(1, t, A);
    A.ry = 0;
    headspin(0, B);
    blendInto(A, B, smooth((c - B_.foot) / (B_.kick - B_.foot)), p);
    return;
  }
  if (c < B_.spin) return headspin((c - B_.kick) / (B_.spin - B_.kick), p);
  if (c < B_.land) {
    // Keep rotating forward (π → 2π) to come down into the freeze, not back the way we came.
    headspin(1, A);
    A.ry = 0;
    freeze(t, B);
    const k = smooth((c - B_.spin) / (B_.land - B_.spin));
    blendInto(A, B, k, p);
    p.rx = mix(Math.PI, TAU, k);
    return;
  }
  if (c < B_.freeze) return freeze(t, p);
  freeze(t, A);
  toprock(t, B);
  blendInto(A, B, smooth((c - B_.freeze) / (BREAK_CYCLE - B_.freeze)), p);
}
