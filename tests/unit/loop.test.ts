import { afterEach, describe, expect, it, vi } from 'vitest';
import { Loop } from '../../src/core/Loop';

/** Drive the loop with a display refreshing at `hz` for three seconds; returns frames rendered per second. */
function rendersPerSecond(hz: number, maxFps: number, onLoop?: (loop: Loop) => void): number {
  let cb: FrameRequestCallback | null = null;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => ((cb = f), 1));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let renders = 0;
  const loop = new Loop(() => {}, () => renders++, () => maxFps);
  loop.start();
  const vsync = 1000 / hz;
  // A little rAF jitter, like a real display.
  for (let i = 1; i <= hz * 3; i++) cb!(1000 + i * vsync + Math.sin(i) * 0.3);
  loop.stop();
  onLoop?.(loop);
  return renders / 3;
}

describe('Loop frame cap', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders every frame of a 60 Hz display under a 60 fps cap', () => {
    expect(rendersPerSecond(60, 60)).toBeCloseTo(60, 0);
  });

  it('halves a 120 Hz display to 60 fps', () => {
    expect(rendersPerSecond(120, 60)).toBeCloseTo(60, 0);
  });

  it('averages ~60 fps on 144 Hz', () => {
    const fps = rendersPerSecond(144, 60);
    expect(fps).toBeGreaterThan(56);
    expect(fps).toBeLessThan(64);
  });

  it('can render at 120 fps on high-refresh displays', () => {
    expect(rendersPerSecond(120, 120)).toBeCloseTo(120, 0);
    expect(rendersPerSecond(144, 120)).toBeCloseTo(120, 0);
    expect(rendersPerSecond(60, 120)).toBeCloseTo(60, 0);
  });

  it('drops to the backdrop cap', () => {
    expect(rendersPerSecond(60, 30)).toBeCloseTo(30, 0);
    expect(rendersPerSecond(120, 30)).toBeCloseTo(30, 0);
  });

  it('measures the display refresh interval, even under a lower cap', () => {
    for (const [hz, cap] of [[60, 90], [120, 60], [144, 30]] as const) {
      let loop: Loop | undefined;
      rendersPerSecond(hz, cap, (l) => (loop = l));
      // The fake display jitters by ±0.3 ms; the frame budget tolerates 20%.
      expect(1000 / loop!.refreshMs).toBeGreaterThan(hz * 0.97);
      expect(1000 / loop!.refreshMs).toBeLessThan(hz * 1.1);
    }
  });
});
