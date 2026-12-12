import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../../src/client/game/AdaptiveResolution';

describe('AdaptiveResolution.reset', () => {
  it('forgets a half-measured window, so mixed frame-rate caps do not read as slow frames', () => {
    const q = new AdaptiveResolution(2);
    let t = 0;
    // Two slow windows lower the ratio; one slow window followed by a reset must not.
    for (let i = 0; i < 70; i++) q.sample(33, 1000 / 60, (t += 33));
    q.reset();
    for (let i = 0; i < 40; i++) q.sample(33, 1000 / 60, (t += 33));
    q.reset();
    for (let i = 0; i < 200; i++) expect(q.sample(16.7, 1000 / 60, (t += 16.7))).toBe(false);
    expect(q.pixelRatio).toBe(1.5);
  });
});
