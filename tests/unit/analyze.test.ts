import { describe, expect, it } from 'vitest';
import { analyzePcm, estimateKey, keysCompatible } from '../../src/server/audio/analyze';

const SR = 22050;

/** A drum-machine-ish loop: a low kick on beat 1 of each bar, clicks on the other beats. */
function clickTrack(bpm: number, seconds: number, lead = 0, tail = 0): Float32Array {
  const pcm = new Float32Array(Math.round((lead + seconds + tail) * SR));
  const period = 60 / bpm;
  for (let beat = 0; beat * period < seconds; beat++) {
    const start = Math.round((lead + beat * period) * SR);
    const kick = beat % 4 === 0;
    for (let i = 0; i < SR * 0.08 && start + i < pcm.length; i++) {
      const t = i / SR;
      const env = Math.exp(-t * (kick ? 30 : 60));
      pcm[start + i] += env * (kick ? 0.9 * Math.sin(2 * Math.PI * 60 * t) : 0.4 * Math.sin(2 * Math.PI * 2000 * t));
    }
  }
  // A quiet pad so the loudness floor is musical, not digital silence.
  for (let i = Math.round(lead * SR); i < Math.round((lead + seconds) * SR); i++) pcm[i] += 0.02 * Math.sin((2 * Math.PI * 220 * i) / SR);
  return pcm;
}

function chord(freqs: number[], seconds: number): Float32Array {
  const pcm = new Float32Array(seconds * SR);
  for (let i = 0; i < pcm.length; i++) {
    for (const f of freqs) pcm[i] += 0.2 * Math.sin((2 * Math.PI * f * i) / SR);
  }
  return pcm;
}

describe('analyzePcm', () => {
  it('finds tempo, a regular grid and the kick downbeats', () => {
    const r = analyzePcm(clickTrack(124, 40), SR);
    expect(r.bpm).toBeGreaterThan(122);
    expect(r.bpm).toBeLessThan(126);
    const period = 60 / 124;
    for (let i = 1; i < r.beats.length; i++) expect(Math.abs(r.beats[i] - r.beats[i - 1] - period)).toBeLessThan(0.03);
    // Downbeats land on the kicks (multiples of one bar).
    for (const d of r.downbeats.slice(1, -1)) {
      const bars = d / (4 * period);
      expect(Math.abs(bars - Math.round(bars)) * 4 * period).toBeLessThan(0.04);
    }
  });

  it('trims leading and trailing silence', () => {
    const r = analyzePcm(clickTrack(120, 30, 3, 6), SR);
    expect(r.introEnd).toBeGreaterThan(2.8);
    expect(r.introEnd).toBeLessThan(3.2);
    expect(r.outroStart).toBeGreaterThan(32);
    expect(r.outroStart).toBeLessThan(34.5);
    expect(r.beats[0]).toBeGreaterThan(2.9);
  });
});

describe('key', () => {
  it('hears C major and A minor triads', () => {
    expect(estimateKey(chord([261.63, 329.63, 392.0, 130.81], 8), SR)?.camelot).toBe('8B');
    expect(estimateKey(chord([220.0, 261.63, 329.63, 110.0], 8), SR)?.mode).toBe('minor');
  });

  it('follows the Camelot wheel', () => {
    const k = (camelot: string) => ({ tonic: 0, mode: 'major' as const, camelot });
    expect(keysCompatible(k('8B'), k('9B'))).toBe(true);
    expect(keysCompatible(k('12B'), k('1B'))).toBe(true);
    expect(keysCompatible(k('8B'), k('8A'))).toBe(true);
    expect(keysCompatible(k('8B'), k('3A'))).toBe(false);
    expect(keysCompatible(null, k('3A'))).toBe(true);
  });
});
