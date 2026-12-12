/**
 * requestAnimationFrame loop with a frame-rate cap.
 *
 * Without a cap the scene is drawn on every display refresh: 120 Hz / 144 Hz laptops then render the
 * whole room 2-2.4x more often than needed, which keeps the GPU pegged and the machine hot.
 * `maxFps` is read every frame so callers can lower it while the room is only a backdrop.
 */
export class Loop {
  private frameId = 0;
  private lastTime = 0;
  private nextAt = 0;
  private running = false;
  private lastTick = 0;
  /**
   * Shortest gap seen between two display refreshes (ms), 0 until measured. rAF timestamps are
   * vsync-aligned, and skipped (capped) ticks cost nothing, so this settles on the display's refresh
   * interval even when rendering is slow. A 90 fps cap on a 60 Hz screen can only ever get 60.
   */
  refreshMs = 0;

  constructor(
    private readonly update: (deltaSeconds: number, elapsedSeconds: number) => void,
    private readonly render: () => void,
    private readonly maxFps: () => number = () => 60,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.lastTick = 0;
    this.nextAt = 0;
    this.frameId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.frameId);
  }

  private readonly tick = (time: number) => {
    if (!this.running) return;
    this.frameId = requestAnimationFrame(this.tick);
    const gap = time - this.lastTick;
    // Ignore the first tick after start() and anything faster than a 300 Hz display.
    if (this.lastTick && gap > 3.3) this.refreshMs = this.refreshMs ? Math.min(this.refreshMs, gap) : gap;
    this.lastTick = time;
    const interval = 1000 / this.maxFps();
    // 2 ms of slack: a 60 Hz display (16.6 ms) must not skip frames under a 60 fps cap (16.67 ms).
    if (time < this.nextAt - 2) return;
    // Keep the ideal slot when slack allows an early frame. Use the current time after a stall.
    this.nextAt = Math.max(this.nextAt + interval, time);
    const deltaSeconds = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;
    this.update(deltaSeconds, time / 1000);
    this.render();
  };
}
