import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../../src/client/game/AdaptiveResolution';

/** Feed `seconds` of frames at `frameMs` each; returns how many times the ratio changed. */
function run(q: AdaptiveResolution, frameMs: number, seconds: number, clock: { t: number }, targetMs = 1000 / 60): number {
  let changes = 0;
  const end = clock.t + seconds * 1000;
  while (clock.t < end) {
    clock.t += frameMs;
    if (q.sample(frameMs, targetMs, clock.t)) changes++;
  }
  return changes;
}

describe('AdaptiveResolution', () => {
  it('caps Retina displays at 1.5 and never exceeds the device ratio', () => {
    expect(new AdaptiveResolution(2).levels).toEqual([1.5, 1.25, 1]);
    expect(new AdaptiveResolution(3).pixelRatio).toBe(1.5);
    expect(new AdaptiveResolution(1).levels).toEqual([1]);
    expect(new AdaptiveResolution(1.25).levels).toEqual([1.25, 1]);
  });

  it('keeps full resolution while frames are on time', () => {
    const q = new AdaptiveResolution(2);
    expect(run(q, 16.7, 30, { t: 0 })).toBe(0);
    expect(q.pixelRatio).toBe(1.5);
  });

  it('steps down on a slow GPU, one level per ~4 s, down to 1', () => {
    const q = new AdaptiveResolution(2);
    const clock = { t: 0 };
    run(q, 33, 4.5, clock);
    expect(q.pixelRatio).toBe(1.25);
    run(q, 33, 4.5, clock);
    expect(q.pixelRatio).toBe(1);
    run(q, 33, 10, clock);
    expect(q.pixelRatio).toBe(1);
  });

  it('ignores a single hitch and tab-switch gaps', () => {
    const q = new AdaptiveResolution(2);
    const clock = { t: 0 };
    run(q, 16.7, 2, clock);
    run(q, 40, 2, clock); // one slow window
    run(q, 16.7, 4, clock);
    clock.t += 5000;
    q.sample(5000, 1000 / 60, clock.t); // came back to the tab
    expect(q.pixelRatio).toBe(1.5);
  });

  it('lets a preset soften below 1 down to its floor', () => {
    expect(new AdaptiveResolution(2, 1, 2000, 0.75).levels).toEqual([1, 0.85, 0.75]);
    expect(new AdaptiveResolution(1, 1, 2000, 0.75).levels).toEqual([1, 0.85, 0.75]);
    expect(new AdaptiveResolution(2, 0.7).levels).toEqual([0.7, 0.6]);
    const q = new AdaptiveResolution(1, 1, 2000, 0.75);
    const clock = { t: 0 };
    run(q, 33, 9, clock);
    expect(q.pixelRatio).toBe(0.75);
  });

  it('reports struggling only after staying slow at the lowest ratio', () => {
    const q = new AdaptiveResolution(1, 1, 2000, 0.75);
    const clock = { t: 0 };
    run(q, 33, 9, clock);
    expect(q.pixelRatio).toBe(0.75);
    expect(q.struggling).toBe(false);
    run(q, 33, 8.5, clock);
    expect(q.struggling).toBe(true);
    // On-time frames clear it.
    run(q, 16.7, 4.5, clock);
    expect(q.struggling).toBe(false);
  });

  it('never reports struggling while a lower ratio is left to try', () => {
    const q = new AdaptiveResolution(2);
    const clock = { t: 0 };
    for (let i = 0; i < 4; i++) {
      run(q, 33, 2.05, clock);
      if (q.pixelRatio > 1) expect(q.struggling).toBe(false);
    }
  });

  it('does not bounce straight back to a level that was too slow, but retries after a minute', () => {
    const q = new AdaptiveResolution(2);
    const clock = { t: 0 };
    run(q, 33, 4.5, clock);
    expect(q.pixelRatio).toBe(1.25);
    run(q, 16.7, 20, clock);
    expect(q.pixelRatio).toBe(1.25);
    run(q, 16.7, 50, clock);
    expect(q.pixelRatio).toBe(1.5);
  });
});
