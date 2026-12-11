/**
 * One shared AudioContext for voice chat and synthesized sound effects.
 * Created/resumed inside the "Vào phòng" click so browsers allow it to play.
 */
let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;

export function audioCtx(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.6;
    sfxBus.connect(ctx.destination);
  }
  return ctx;
}

export function unlockAudio(): void {
  void audioCtx().resume();
}

/** 0..100, follows the music volume slider. */
export function setSfxVolume(v: number): void {
  audioCtx();
  sfxBus!.gain.value = (Math.max(0, Math.min(100, v)) / 100) * 0.75;
}

function bus(): { c: AudioContext; out: GainNode } {
  const c = audioCtx();
  return { c, out: sfxBus! };
}

let noiseBuf: AudioBuffer | null = null;
function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

function env(g: GainNode, at: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
}

export const sfx = {
  /** Fist connecting: noise slap + low thump. `vol` 0..1 (distance falloff). */
  punch(vol = 1, heavy = false): void {
    if (vol < 0.02) return;
    const { c, out } = bus();
    const t = c.currentTime;
    const n = c.createBufferSource();
    n.buffer = noise(c);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = heavy ? 1800 : 2600;
    const ng = c.createGain();
    env(ng, t, 0.9 * vol, 0.003, 0.09);
    n.connect(lp).connect(ng).connect(out);
    n.start(t);
    n.stop(t + 0.15);
    const o = c.createOscillator();
    o.frequency.setValueAtTime(heavy ? 120 : 150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const og = c.createGain();
    env(og, t, 1.0 * vol, 0.004, heavy ? 0.28 : 0.18);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.35);
  },

  /** Soft thump of feet landing from a jump. */
  land(vol = 1): void {
    if (vol < 0.02) return;
    const { c, out } = bus();
    const t = c.currentTime;
    const n = c.createBufferSource();
    n.buffer = noise(c);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 650;
    const ng = c.createGain();
    env(ng, t, 0.35 * vol, 0.002, 0.06);
    n.connect(lp).connect(ng).connect(out);
    n.start(t);
    n.stop(t + 0.1);
    const o = c.createOscillator();
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.1);
    const og = c.createGain();
    env(og, t, 0.45 * vol, 0.003, 0.1);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.2);
  },

  /** Air swish for a punch that hits nothing. */
  whoosh(vol = 1): void {
    if (vol < 0.02) return;
    const { c, out } = bus();
    const t = c.currentTime;
    const n = c.createBufferSource();
    n.buffer = noise(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(500, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.16);
    const g = c.createGain();
    env(g, t, 0.35 * vol, 0.04, 0.14);
    n.connect(bp).connect(g).connect(out);
    n.start(t);
    n.stop(t + 0.22);
  },

  /** Boxing bell: ding-ding. */
  bell(vol = 1): void {
    const { c, out } = bus();
    for (const delay of [0, 0.32]) {
      const t = c.currentTime + delay;
      for (const [f, a] of [
        [1180, 0.5],
        [2950, 0.18],
        [4210, 0.08],
      ] as const) {
        const o = c.createOscillator();
        o.frequency.value = f;
        const g = c.createGain();
        env(g, t, a * vol, 0.002, 1.1);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + 1.2);
      }
    }
  },

  /** Glasses clinking: one bright "ting" per glass, slightly scattered in time and pitch. */
  clink(vol = 1, glasses = 2): void {
    if (vol < 0.02) return;
    const { c, out } = bus();
    const n = Math.min(6, Math.max(1, glasses));
    for (let i = 0; i < n; i++) {
      const t = c.currentTime + i * 0.035 + Math.random() * 0.02;
      const base = 2400 + Math.random() * 900;
      for (const [ratio, a, d] of [
        [1, 0.32, 0.5],
        [2.76, 0.14, 0.28],
        [5.4, 0.06, 0.14],
      ] as const) {
        const o = c.createOscillator();
        o.frequency.value = base * ratio;
        const g = c.createGain();
        env(g, t, (a * vol) / Math.sqrt(n), 0.002, d);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + d + 0.05);
      }
    }
  },

  /** A drink hitting the floor. */
  splash(vol = 1): void {
    if (vol < 0.02) return;
    const { c, out } = bus();
    const t = c.currentTime;
    const n = c.createBufferSource();
    n.buffer = noise(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.35);
    bp.Q.value = 0.8;
    const g = c.createGain();
    env(g, t, 0.6 * vol, 0.01, 0.4);
    n.connect(bp).connect(g).connect(out);
    n.start(t);
    n.stop(t + 0.5);
  },

  /** Reggae/club airhorn: BWAA-BWA-BWA-BWAAAAA from detuned, distorted saws. */
  airhorn(vol = 1): void {
    const { c, out } = bus();
    const shaper = c.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 3);
    }
    shaper.curve = curve;
    const peak = c.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = 1400;
    peak.gain.value = 8;
    const master = c.createGain();
    master.gain.value = 0.3 * vol;
    shaper.connect(peak).connect(master).connect(out);
    const blasts: [number, number][] = [
      [0, 0.32],
      [0.42, 0.12],
      [0.6, 0.12],
      [0.78, 0.9],
    ];
    for (const [start, len] of blasts) {
      const t = c.currentTime + start;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(1, t + 0.02);
      g.gain.setValueAtTime(1, t + len - 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      g.connect(shaper);
      for (const f of [440, 443.5, 554, 557]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f * 0.94, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
        o.connect(g);
        o.start(t);
        o.stop(t + len + 0.02);
      }
    }
  },
};
