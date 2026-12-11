/**
 * Snapshot interpolation for one remote avatar.
 *
 * Positions arrive ~10 times a second. Chasing the latest one (exponential smoothing) makes a walker
 * surge and brake on every packet: measured on screen, a steady 6 u/s walk swung between 4 and 8.6 u/s.
 * Each sample keeps its capture time so the avatar can move smoothly between snapshots.
 */
export type Sample = { t: number; x: number; z: number };

/**
 * Minimum playback delay (ms): one send interval, server batching, and some jitter.
 */
const MIN_DELAY_MS = 200;
const MAX_DELAY_MS = 650;
const JITTER_HEADROOM_MS = 35;
/** A jump this long (respawn, knock-out, stage hop glitch) is shown as a snap, not a slide. */
const SNAP_DISTANCE = 6;
/** No sample for this long means the avatar had stopped: the next walk starts from where it stood. */
const RESTART_GAP_MS = 250;
const MAX_SAMPLES = 16;

export class PositionBuffer {
  private readonly samples: Sample[] = [];
  private targetDelay = MIN_DELAY_MS;
  private delay = MIN_DELAY_MS;
  private lastArrival: number | undefined;
  private lastDraw: number | undefined;

  constructor(private readonly sendIntervalMs: number) {}

  /** How far behind real time (ms) this avatar is drawn right now. */
  get playbackDelay(): number {
    return this.delay;
  }

  /** Add a position taken at local time `t` (ms). `standing` is where the avatar is drawn now. */
  push(t: number, x: number, z: number, standing: { x: number; z: number }, arrival = t): void {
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
    const needed = Math.min(MAX_DELAY_MS, arrival - t + this.sendIntervalMs + JITTER_HEADROOM_MS);
    const elapsed = this.lastArrival === undefined ? 0 : arrival - this.lastArrival;
    this.targetDelay = Math.max(MIN_DELAY_MS, needed, this.targetDelay - elapsed * 0.025);
    this.lastArrival = arrival;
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

  /** Each sender gets enough time for its updates to arrive. Ease delay changes to keep motion forward. */
  draw(now: number, out: { x: number; z: number }): boolean {
    if (this.samples.length === 0) return false;
    if (this.lastDraw === undefined) this.delay = this.targetDelay;
    else {
      const elapsed = now - this.lastDraw;
      this.delay += Math.max(-elapsed * 0.1, Math.min(elapsed * 0.25, this.targetDelay - this.delay));
    }
    this.lastDraw = now;
    return this.sample(now - this.delay, out);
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
