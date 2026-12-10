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

  constructor(
    private readonly update: (deltaSeconds: number, elapsedSeconds: number) => void,
    private readonly render: () => void,
    private readonly maxFps: () => number = () => 60,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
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
    const interval = 1000 / this.maxFps();
    // 2 ms of slack: a 60 Hz display (16.6 ms) must not skip frames under a 60 fps cap (16.67 ms).
    if (time < this.nextAt - 2) return;
    // Schedule from the ideal slot so 144 Hz still averages the cap, but never more than one
    // interval behind (no catch-up bursts after a stall) or ahead (no drift into skipped frames).
    const base = Math.max(this.nextAt, time - interval);
    this.nextAt = Math.min(base + interval, time + interval);
    const deltaSeconds = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;
    this.update(deltaSeconds, time / 1000);
    this.render();
  };
}
