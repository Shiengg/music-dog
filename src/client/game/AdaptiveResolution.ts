/**
 * Picks the canvas pixel ratio from measured frame times.
 *
 * The room is fragment-bound: every lit pixel evaluates all scene lights plus the environment map, so
 * cost scales with drawn pixels. A DPR of 2 on a Retina laptop is ~6.8 M pixels per frame; 1.5 is
 * 44% fewer and hard to tell apart with MSAA on. Slower GPUs step further down, and step back up
 * once frames have been comfortably on time for a while.
 *
 * Below 1 the picture softens but keeps its lighting, shadows and effects, which looks better than a
 * lower preset; `minRatio` says how far a preset may go. Once even that is too slow, `struggling`
 * tells the game to offer (or pick) a lighter preset.
 */
/** Consecutive slow windows at the lowest ratio before the device counts as struggling (~8 s). */
const STRUGGLE_WINDOWS = 4;

export class AdaptiveResolution {
  /** Allowed pixel ratios, best first. */
  readonly levels: number[];
  private index = 0;
  /** Lowest index (best level) we may climb back to; raised after a level proved too slow. */
  private best = 0;
  private windowStart = -1;
  private sum = 0;
  private count = 0;
  private slowWindows = 0;
  private goodWindows = 0;

  /**
   * `minRatio`: the lowest ratio to fall back to. By default a sharp preset (max ratio 1 or more)
   * stays at 1 or above, and a preset already below 1 may drop to 0.6.
   */
  constructor(
    deviceRatio: number,
    maxRatio = 1.5,
    private readonly windowMs = 2000,
    minRatio?: number,
  ) {
    const top = Math.min(Math.max(1, deviceRatio || 1), maxRatio);
    const floor = Math.min(top, minRatio ?? (top < 1 ? 0 : 1));
    this.levels = [...new Set([top, 1.25, 1, 0.85, 0.75, 0.6].filter((r) => r <= top && r >= floor))].sort((a, b) => b - a);
  }

  get pixelRatio(): number {
    return this.levels[this.index];
  }

  /** At the lowest ratio and still missing the frame budget for a while: a lighter preset is needed. */
  get struggling(): boolean {
    return this.index === this.levels.length - 1 && this.slowWindows >= STRUGGLE_WINDOWS;
  }

  /** Drop the current measuring window, e.g. after the frame-rate cap changed mid-window. */
  reset(): void {
    this.windowStart = -1;
    this.sum = 0;
    this.count = 0;
    this.slowWindows = 0;
    this.goodWindows = 0;
  }

  /**
   * Feed the interval since the previous rendered frame. `targetMs` is the frame budget at the current
   * FPS cap. Returns true when the pixel ratio changed and the renderer must be resized.
   */
  sample(frameMs: number, targetMs: number, now: number): boolean {
    // Tab switches, window drags and shader compiles are not the steady-state cost.
    if (frameMs > 250) return false;
    if (this.windowStart < 0) this.windowStart = now;
    this.sum += frameMs;
    this.count++;
    if (now - this.windowStart < this.windowMs) return false;
    const avg = this.sum / this.count;
    this.windowStart = now;
    this.sum = 0;
    this.count = 0;

    if (avg > targetMs * 1.2) {
      this.goodWindows = 0;
      // Wait for two slow windows so a single hitch cannot lower the resolution.
      if (++this.slowWindows >= 2 && this.index < this.levels.length - 1) {
        this.slowWindows = 0;
        this.index++;
        this.best = Math.max(this.best, this.index);
        return true;
      }
      return false;
    }
    this.slowWindows = 0;
    if (avg <= targetMs * 1.05) {
      this.goodWindows++;
      // After a minute on time, allow one more try at the level that was too slow.
      if (this.goodWindows % 30 === 0 && this.best > 0) this.best--;
      if (this.goodWindows >= 5 && this.index > this.best) {
        this.goodWindows = 0;
        this.index--;
        return true;
      }
    } else this.goodWindows = 0;
    return false;
  }
}
