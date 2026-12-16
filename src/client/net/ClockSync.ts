import type { LoungeSocket } from './Socket';

type Sample = { offset: number; rtt: number; at: number };

/**
 * NTP-style estimate of (serverTime - localTime). The sample with the smallest
 * round trip is the most trustworthy, so keep a short window and use its best.
 */
export class ClockSync {
  private samples: Sample[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  offset = 0;
  rtt = 0;
  latestRtt = 0;

  constructor(private readonly socket: LoungeSocket) {}

  async start(): Promise<void> {
    await this.burst(6);
    this.timer = setInterval(() => void this.burst(3), 30_000);
  }

  now(): number {
    return Date.now() + this.offset;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async burst(count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      const sample = await this.ping();
      if (sample) this.samples.push(sample);
      await new Promise((r) => setTimeout(r, 120));
    }
    this.latestRtt = this.samples.at(-1)?.rtt ?? 0;
    const cutoff = Date.now() - 5 * 60_000;
    this.samples = this.samples.filter((s) => s.at > cutoff).slice(-24);
    const best = this.samples.reduce<Sample | null>((b, s) => (!b || s.rtt < b.rtt ? s : b), null);
    if (best) {
      this.offset = best.offset;
      this.rtt = best.rtt;
    }
  }

  private ping(): Promise<Sample | null> {
    return new Promise((resolve) => {
      if (!this.socket.connected) return resolve(null);
      const t0 = Date.now();
      const timeout = setTimeout(() => resolve(null), 3000);
      this.socket.emit('time:ping', t0, ({ serverTime }) => {
        clearTimeout(timeout);
        const t1 = Date.now();
        const rtt = t1 - t0;
        resolve({ offset: serverTime + rtt / 2 - t1, rtt, at: t1 });
      });
    });
  }
}
