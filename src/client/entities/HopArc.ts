const HOP_SECONDS = 0.42;

/**
 * Feet height of an avatar moving between levels (floor, sofa, ring, stage): a short hop instead of a pop.
 *
 * The height is a base path between real levels plus an arc on top. When a new level comes in mid-hop
 * (spamming E to sit / stand) the hop restarts from the current *base* height and the arc still in
 * the air only fades out. Restarting from the full height, arc included, made each retarget start
 * higher and, as the arc grows with the height difference, flung the avatar into the sky.
 */
export class HopArc {
  /** Current feet height to draw. */
  height = 0;
  private from = 0;
  private to = 0;
  private t = 1;
  /** Arc height still in the air when the current hop started; fades out over the new hop. */
  private carried = 0;

  update(level: number, dt: number): number {
    if (Math.abs(level - this.to) > 0.01) {
      const base = this.base();
      this.carried = Math.max(0, this.height - base);
      this.from = base;
      this.to = level;
      this.t = 0;
    }
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / HOP_SECONDS);
      const k = smooth(this.t);
      const arc = 0.3 + Math.abs(this.to - this.from) * 0.45;
      // max, not sum: an interrupted hop never stacks a new arc on top of the old one.
      const lift = Math.max(this.carried * (1 - k), Math.sin(Math.PI * this.t) * arc);
      this.height = this.from + (this.to - this.from) * k + lift;
    } else {
      this.height = this.to;
      this.carried = 0;
    }
    return this.height;
  }

  /** Height on the straight path between levels, without the arc. */
  private base(): number {
    return this.t >= 1 ? this.to : this.from + (this.to - this.from) * smooth(this.t);
  }
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}
