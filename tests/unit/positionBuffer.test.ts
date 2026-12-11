import { describe, expect, it } from 'vitest';
import { PositionBuffer, ServerTimeMapper } from '../../src/client/entities/PositionBuffer';

const at = (b: PositionBuffer, t: number) => {
  const out = { x: NaN, z: NaN };
  b.sample(t, out);
  return out;
};

describe('PositionBuffer', () => {
  it('moves at constant speed between samples, whatever their spacing', () => {
    const b = new PositionBuffer(100);
    const stand = { x: 0, z: 0 };
    // walking at 6 u/s, samples 100 ms then 200 ms apart (a missed packet)
    b.push(1000, 0.6, 0, stand);
    b.push(1100, 1.2, 0, stand);
    b.push(1300, 2.4, 0, stand);
    const xs = [950, 1000, 1050, 1100, 1150, 1200, 1250].map((t) => at(b, t).x);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeCloseTo(0.3, 5);
  });

  it('starts a walk from where the avatar stood, without a jump', () => {
    const b = new PositionBuffer(100);
    b.push(5000, 0.6, 0, { x: 0, z: 0 });
    expect(at(b, 4800).x).toBe(0);
    expect(at(b, 4950).x).toBeCloseTo(0.3, 5);
    expect(at(b, 5000).x).toBeCloseTo(0.6, 5);
  });

  it('holds the last position when it stops (or a packet is late)', () => {
    const b = new PositionBuffer(100);
    b.push(1000, 1, 2, { x: 0, z: 2 });
    b.push(1100, 2, 2, { x: 0, z: 2 });
    expect(at(b, 5000)).toEqual({ x: 2, z: 2 });
  });

  it('resumes from the stop position after a pause', () => {
    const b = new PositionBuffer(100);
    b.push(1000, 1, 0, { x: 0, z: 0 });
    b.push(1100, 2, 0, { x: 0, z: 0 });
    at(b, 3000);
    b.push(4000, 2.6, 0, { x: 2, z: 0 });
    expect(at(b, 3900).x).toBeCloseTo(2, 5);
    expect(at(b, 3950).x).toBeCloseTo(2.3, 5);
  });

  it('snaps across long jumps instead of sliding through the room', () => {
    const b = new PositionBuffer(100);
    b.push(1000, 0, 0, { x: 0, z: 0 });
    b.push(1100, 20, 0, { x: 0, z: 0 });
    expect(at(b, 1050).x).toBe(20);
  });

  it('ignores out-of-order samples', () => {
    const b = new PositionBuffer(100);
    b.push(1000, 1, 0, { x: 0, z: 0 });
    b.push(1100, 2, 0, { x: 0, z: 0 });
    b.push(1050, 9, 0, { x: 0, z: 0 });
    expect(at(b, 1100).x).toBeCloseTo(2, 5);
  });

  it('has nothing to say before the first sample', () => {
    const out = { x: 7, z: 7 };
    expect(new PositionBuffer(100).sample(0, out)).toBe(false);
    expect(out).toEqual({ x: 7, z: 7 });
  });

  it('keeps a steady walk moving when snapshots arrive more than 200 ms late', () => {
    const buffer = new PositionBuffer(100);
    const standing = { x: 0, z: 0 };
    const packets = [
      { t: 100, arrival: 320 },
      { t: 200, arrival: 435 },
      { t: 300, arrival: 505 },
      { t: 400, arrival: 630 },
      { t: 500, arrival: 720 },
      { t: 600, arrival: 805 },
    ];
    const out = { ...standing };
    for (let now = 460; now <= 900; now += 20) {
      while (packets[0] && packets[0].arrival <= now) {
        const { t, arrival } = packets.shift()!;
        buffer.push(t, t * 0.006, 0, standing, arrival);
      }
      const before = out.x;
      expect(buffer.draw(now, out)).toBe(true);
      if (now > 460) {
        expect(out.x - before).toBeGreaterThanOrEqual(0.085);
        expect(out.x - before).toBeLessThanOrEqual(0.135);
      }
    }
  });

  it('slows playback without rewinding when a later update needs more buffering', () => {
    const buffer = new PositionBuffer(100);
    const standing = { x: 0, z: 0 };
    const out = { ...standing };
    buffer.push(100, 0.6, 0, standing, 110);
    buffer.push(200, 1.2, 0, standing, 210);
    buffer.draw(350, out);
    expect(out.x).toBeCloseTo(0.9);

    buffer.push(300, 1.8, 0, standing, 460);
    buffer.draw(460, out);
    expect(out.x).toBeGreaterThan(0.9);
    expect(out.x).toBeLessThan(1.56);

    buffer.draw(700, out);
    expect(out.x).toBe(1.8);
  });
});

describe('ServerTimeMapper', () => {
  it('uses the fastest delivery as the offset, so jitter does not move samples', () => {
    const m = new ServerTimeMapper();
    // server clock is 10 s behind performance.now(); latency 30-90 ms
    m.observe(50_000, 60_090);
    m.observe(50_100, 60_130);
    m.observe(50_200, 60_260);
    expect(m.toLocal(50_100, 60_300)).toBeCloseTo(60_130, 0);
  });

  it('falls back to local time until it has seen the server clock', () => {
    const m = new ServerTimeMapper();
    expect(m.toLocal(123, 999)).toBe(999);
    m.observe(1000, 1050);
    expect(m.toLocal(undefined, 1200)).toBe(1200);
  });

  it('never places a sample in the future', () => {
    const m = new ServerTimeMapper();
    m.observe(1000, 1050);
    expect(m.toLocal(5000, 1100)).toBe(1100);
  });
});
