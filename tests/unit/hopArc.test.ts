import { describe, expect, it } from 'vitest';
import { HopArc } from '../../src/client/entities/HopArc';

const SEAT = 0.7;
const STAGE = 1.3;

describe('HopArc', () => {
  it('hops from the floor onto a seat and lands exactly on it', () => {
    const h = new HopArc();
    let peak = 0;
    for (let i = 0; i < 40; i++) peak = Math.max(peak, h.update(SEAT, 1 / 60));
    expect(h.height).toBe(SEAT);
    expect(peak).toBeGreaterThan(SEAT); // there is an arc
    expect(peak).toBeLessThan(SEAT + 1);
  });

  it('never flies away when sit / stand is spammed mid-hop', () => {
    // Before the fix: 40 presses 120 ms apart reached ~450 m.
    for (const gapFrames of [2, 4, 7, 12, 20]) {
      const h = new HopArc();
      let peak = 0;
      for (let press = 0; press < 200; press++) {
        const level = press % 2 === 0 ? SEAT : 0;
        for (let f = 0; f < gapFrames; f++) peak = Math.max(peak, h.update(level, 1 / 60));
      }
      expect(peak).toBeLessThan(SEAT + 1);
    }
  });

  it('stays bounded between floor and stage too, then settles', () => {
    const h = new HopArc();
    let peak = 0;
    for (let press = 0; press < 300; press++) {
      for (let f = 0; f < 5; f++) peak = Math.max(peak, h.update(press % 2 ? STAGE : 0, 1 / 60));
    }
    expect(peak).toBeLessThan(STAGE + 1.2);
    for (let f = 0; f < 60; f++) h.update(0, 1 / 60);
    expect(h.height).toBe(0);
  });

  it('is continuous when a hop is interrupted (no pop)', () => {
    const h = new HopArc();
    for (let f = 0; f < 10; f++) h.update(SEAT, 1 / 60);
    const before = h.height;
    const after = h.update(0, 1 / 60);
    expect(Math.abs(after - before)).toBeLessThan(0.1);
  });
});
