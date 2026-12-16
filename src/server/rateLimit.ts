/** Simple token bucket: `capacity` burst, refilled at `perSecond`. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.perSecond);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export function createLimits() {
  return {
    chat: new TokenBucket(4, 1.5),
    move: new TokenBucket(30, 15),
    add: new TokenBucket(3, 0.2),
    search: new TokenBucket(5, 0.5),
    action: new TokenBucket(6, 2),
    metrics: new TokenBucket(3, 1 / 30),
    ping: new TokenBucket(10, 2),
    // offers/answers + a burst of ICE candidates per peer
    signal: new TokenBucket(200, 40),
    punch: new TokenBucket(4, 3),
    jump: new TokenBucket(3, 2),
    fx: new TokenBucket(4, 1.5),
    react: new TokenBucket(8, 3),
    // password guesses / knocking
    join: new TokenBucket(6, 0.2),
    check: new TokenBucket(6, 0.5),
  };
}
