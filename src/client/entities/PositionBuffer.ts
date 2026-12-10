/**
 * Snapshot interpolation for one remote avatar.
 *
 * Positions arrive ~10 times a second. Chasing the latest one (exponential smoothing) makes a walker
 * surge and brake on every packet: measured on screen, a steady 6 u/s walk swung between 4 and 8.6 u/s.
 * Instead each sample keeps the time it was taken, and the avatar is drawn a fixed delay in the
 * past, moving in a straight line between the two samples around that moment: constant speed.
 */
export type Sample = { t: number; x: number; z: number };

/**
 * How far behind real time remote avatars are drawn (ms): one send interval (~100-117 ms at 10 Hz on a
 * 60 fps client) + up to 50 ms waiting for the 20 Hz broadcast + network jitter.
 */
export const INTERP_DELAY_MS = 200;
/** A jump this long (respawn, knock-out, stage hop glitch) is shown as a snap, not a slide. */
const SNAP_DISTANCE = 6;
/** No sample for this long means the avatar had stopped: the next walk starts from where it stood. */
const RESTART_GAP_MS = 250;
const MAX_SAMPLES = 16;

export class PositionBuffer {
  private readonly samples: Sample[] = [];

  constructor(private readonly sendIntervalMs: number) {}

  /** Add a position taken at local time `t` (ms). `standing` is where the avatar is drawn now. */
  push(t: number, x: number, z: number, standing: { x: number; z: number }): void {
    const s = this.samples;
    const last = s[s.length - 1];
    if (last && t <= last.t) {
      // Duplicate or out of order: the newest value for the same instant wins, older ones are dropped.
      if (t === last.t) {
        last.x = x;
        last.z = z;
      }
      return;
    }
    if (last && Math.hypot(x - last.x, z - last.z) > SNAP_DISTANCE) {
      s.length = 0;
      s.push({ t: -Infinity, x, z });
      return;
    }
    if (!last || t - last.t > RESTART_GAP_MS) {
      // Starting to walk after standing still: begin one send interval earlier, from where it stood,
      // so the first step has the same speed as the rest instead of a jump.
      const from = last ?? standing;
      s.length = 0;
      s.push({ t: t - this.sendIntervalMs, x: from.x, z: from.z });
    }
    s.push({ t, x, z });
    if (s.length > MAX_SAMPLES) s.splice(0, s.length - MAX_SAMPLES);
  }

  /** Position at local time `t` (ms), written into `out`. Returns false when there is no data yet. */
  sample(t: number, out: { x: number; z: number }): boolean {
    const s = this.samples;
    if (s.length === 0) return false;
    // Drop samples we have moved past, keeping the one just before `t`.
    while (s.length > 2 && s[1].t <= t) s.shift();
    const a = s[0];
    if (t <= a.t || s.length === 1) {
      out.x = a.x;
      out.z = a.z;
      return true;
    }
    for (let i = 0; i < s.length - 1; i++) {
      const p = s[i];
      const q = s[i + 1];
      if (t < q.t) {
        const k = (t - p.t) / (q.t - p.t);
        out.x = p.x + (q.x - p.x) * k;
        out.z = p.z + (q.z - p.z) * k;
        return true;
      }
    }
    // Ran past the newest sample (stopped, or the next packet is late): hold there.
    const last = s[s.length - 1];
    out.x = last.x;
    out.z = last.z;
    return true;
  }
}

/**
 * Maps server timestamps onto this page's performance.now(). The offset is the smallest
 * (arrival − server time) seen, i.e. the fastest delivery, so network jitter does not shake it.
 * It creeps up slowly so a slower route after a network change is picked up again.
 */
export class ServerTimeMapper {
  private offset = Infinity;
  private lastAt = 0;

  observe(serverAt: number, localNow: number): void {
    if (!Number.isFinite(serverAt)) return;
    if (Number.isFinite(this.offset)) this.offset += (localNow - this.lastAt) * 0.001;
    this.offset = Math.min(this.offset, localNow - serverAt);
    this.lastAt = localNow;
  }

  /** Local time of a server timestamp; falls back to `localNow` when unknown. */
  toLocal(serverT: number | undefined, localNow: number): number {
    if (serverT === undefined || !Number.isFinite(serverT) || !Number.isFinite(this.offset)) return localNow;
    // A sender's clock estimate can be slightly ahead; never place a sample in the future.
    return Math.min(serverT + this.offset, localNow);
  }
}
