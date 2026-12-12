/**
 * Lightweight music analysis for AutoMix, in plain TypeScript (no Python, no model):
 * edge silence, a beat grid with downbeats, tempo and musical key. Input is mono PCM.
 *
 * Beats: spectral-flux onset envelope → autocorrelation tempo with a 120 BPM prior →
 * dynamic-programming beat tracker (Ellis 2007). Downbeats: the beat phase (of 4) with the most
 * low-frequency (kick) onset energy. Key: chroma summed over the track, correlated with the
 * Krumhansl–Kessler major/minor profiles.
 */

export type MusicalKey = { tonic: number; mode: 'major' | 'minor'; camelot: string };

export type AnalysisResult = {
  duration: number;
  beats: number[];
  downbeats: number[];
  bpm: number | null;
  key: MusicalKey | null;
  /** First moment the track is audibly playing (leading silence trimmed). */
  introEnd: number;
  /** Where the music has effectively ended: trailing silence and a long fade tail trimmed. */
  outroStart: number;
  /**
   * Loudness every ENERGY_STEP seconds, in whole dB relative to the track's median loudness
   * (0 = typical, -12 = clearly fading, -60 = silence). Lets the planner tell a natural fade-out
   * from a loud, abrupt ending.
   */
  energy: number[];
  /**
   * Per downbeat (same order as `downbeats`): how surely that bar's grid sits on the music, 0–1.
   * The share of onset energy on the beats versus half-way between them, using the kick band when
   * the bar has a kick drum and the full band otherwise. Around 0.5 means the grid could be half
   * a beat out; a long beat-matched blend needs high values on both sides.
   */
  barConfidence: number[];
};

/** Seconds per `energy` value. */
export const ENERGY_STEP = 0.5;

const ONSET_N = 1024;
const ONSET_HOP = 256;
const CHROMA_N = 8192;
const CHROMA_HOP = 4096;

/** In-place iterative radix-2 FFT. `re`/`im` length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/** Magnitude spectra of successive frames, handed to `each` (bins 0..n/2). */
function stft(pcm: Float32Array, n: number, hop: number, each: (mag: Float64Array, frame: number) => void): number {
  const win = hann(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const mag = new Float64Array(n / 2 + 1);
  const frames = Math.max(0, Math.floor((pcm.length - n) / hop) + 1);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < n; i++) {
      re[i] = pcm[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= n / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    each(mag, f);
  }
  return frames;
}

// ---------- silence ----------

function edges(pcm: Float32Array, sr: number): { introEnd: number; outroStart: number; energy: number[] } {
  const duration = pcm.length / sr;
  const win = Math.round(sr * 0.05);
  const rms: number[] = [];
  for (let off = 0; off + win <= pcm.length; off += win) {
    let s = 0;
    for (let i = off; i < off + win; i++) s += pcm[i] * pcm[i];
    rms.push(Math.sqrt(s / win));
  }
  if (rms.length === 0) return { introEnd: 0, outroStart: duration, energy: [] };
  const peak = Math.max(...rms);
  if (peak < 1e-4) return { introEnd: 0, outroStart: duration, energy: [] };
  // Leading edge: anything audible counts, so quiet intros are kept.
  const audible = Math.max(peak * 10 ** (-42 / 20), 3e-4);
  const first = rms.findIndex((v) => v > audible);
  const introEnd = Math.max(0, first) * 0.05;

  // Trailing edge: 1 s loudness against the track's typical loudness. A long fade-out tail
  // (24 dB below the median) counts as finished, like a DJ would hear it.
  const perSec = 20;
  const loud: number[] = [];
  for (let i = 0; i + perSec <= rms.length; i += perSec) {
    let s = 0;
    for (let j = i; j < i + perSec; j++) s += rms[j] * rms[j];
    loud.push(Math.sqrt(s / perSec));
  }
  const sorted = loud.filter((v) => v > audible).sort((a, b) => a - b);
  if (sorted.length === 0) return { introEnd, outroStart: duration, energy: [] };
  const median = sorted[Math.floor(sorted.length / 2)];
  const per = Math.round(ENERGY_STEP / 0.05);
  const energy: number[] = [];
  for (let i = 0; i + per <= rms.length; i += per) {
    let e = 0;
    for (let j = i; j < i + per; j++) e += rms[j] * rms[j];
    const db = 20 * Math.log10(Math.max(1e-6, Math.sqrt(e / per)) / median);
    energy.push(Math.max(-60, Math.min(20, Math.round(db))));
  }
  const floor = median * 10 ** (-24 / 20);
  let last = loud.length - 1;
  while (last > 0 && loud[last] < floor) last--;
  const outroStart = Math.min(duration, Math.max(introEnd + 1, (last + 1) * 1));
  return { introEnd, outroStart, energy };
}

// ---------- onset envelope ----------

function onsets(pcm: Float32Array, sr: number): { env: Float64Array; low: Float64Array } {
  const lowBins = Math.max(2, Math.round((150 * ONSET_N) / sr));
  let prev = new Float64Array(ONSET_N / 2 + 1);
  let cur = new Float64Array(ONSET_N / 2 + 1);
  const envList: number[] = [];
  const lowList: number[] = [];
  stft(pcm, ONSET_N, ONSET_HOP, (mag) => {
    let flux = 0;
    let lowFlux = 0;
    for (let k = 1; k < mag.length; k++) {
      cur[k] = Math.log1p(100 * mag[k]);
      const d = cur[k] - prev[k];
      if (d > 0) {
        flux += d;
        if (k <= lowBins) lowFlux += d;
      }
    }
    envList.push(flux);
    lowList.push(lowFlux);
    [prev, cur] = [cur, prev];
  });
  if (envList.length) envList[0] = lowList[0] = 0; // the first frame is a jump from silence
  return { env: normalize(Float64Array.from(envList)), low: Float64Array.from(lowList) };
}

/** Remove the slow trend (a moving average of ~0.5 s), rectify and scale to unit std. */
function normalize(x: Float64Array): Float64Array {
  const half = 22;
  const out = new Float64Array(x.length);
  let sum = 0;
  let lo = 0;
  let hi = -1;
  for (let i = 0; i < x.length; i++) {
    while (hi < Math.min(x.length - 1, i + half)) sum += x[++hi];
    while (lo < i - half) sum -= x[lo++];
    out[i] = Math.max(0, x[i] - sum / (hi - lo + 1));
  }
  let mean = 0;
  for (const v of out) mean += v;
  mean /= out.length || 1;
  let varSum = 0;
  for (const v of out) varSum += (v - mean) ** 2;
  const std = Math.sqrt(varSum / (out.length || 1)) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= std;
  return out;
}

// ---------- tempo + beats ----------

/** Beat period in onset frames (fractional), or null when there is no clear pulse. */
function tempoPeriod(env: Float64Array, fps: number): number | null {
  const minLag = Math.floor((60 / 200) * fps);
  const maxLag = Math.ceil((60 / 60) * fps);
  if (env.length < maxLag * 4) return null;
  const ac = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (env.length - lag);
  }
  let best = -1;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    const score = ac[lag] * prior;
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  if (best < 0 || ac[best] <= 0) return null;
  // Parabolic refinement around the peak.
  const a = ac[best - 1];
  const b = ac[best];
  const c = ac[best + 1];
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
  return best + shift;
}

function trackBeats(env: Float64Array, period: number, tightness = 100): number[] {
  const n = env.length;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    for (let prev = t - hi; prev <= t - lo; prev++) {
      if (prev < 0) continue;
      const v = score[prev] - tightness * Math.log((t - prev) / period) ** 2;
      if (arg < 0 || v > best) {
        best = v;
        arg = prev;
      }
    }
    score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // Start from the best-scoring frame in the final beat period.
  let t = n - 1;
  for (let i = Math.max(0, n - Math.round(period)); i < n; i++) if (score[i] > score[t]) t = i;
  const beats: number[] = [];
  while (t >= 0) {
    beats.push(t);
    t = back[t];
  }
  return beats.reverse();
}

/**
 * Onset peaks wobble by ±1–2 frames around the true pulse. Replace each beat with a straight-line
 * fit over its neighbours (±16 beats) when it sits close to that line, so steady music gets a grid
 * precise enough to beat-match; genuinely irregular spots stay as tracked (and fail the mix check).
 */
function smoothGrid(beats: number[], half = 16, tolerance = 0.07): number[] {
  return beats.map((beat, i) => {
    const lo = Math.max(0, i - half);
    const hi = Math.min(beats.length - 1, i + half);
    const n = hi - lo + 1;
    if (n < 5) return beat;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let j = lo; j <= hi; j++) {
      sx += j;
      sy += beats[j];
      sxx += j * j;
      sxy += j * beats[j];
    }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const fit = (sy - slope * sx) / n + slope * i;
    return Math.abs(fit - beat) < tolerance ? fit : beat;
  });
}

// ---------- key ----------

// Key profiles from Ibrahim Sha'ath's KeyFinder (tuned on popular music rather than classical).
const MAJOR = [6.6, 2.0, 3.5, 2.3, 4.6, 4.0, 2.5, 5.2, 2.4, 3.7, 2.3, 3.4];
const MINOR = [6.5, 2.7, 3.5, 5.4, 2.6, 3.5, 2.5, 5.2, 4.0, 2.7, 4.3, 3.2];
/** Camelot wheel numbers by tonic pitch class (C = 0). */
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

function correlate(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export function estimateKey(pcm: Float32Array, sr: number): MusicalKey | null {
  const chroma = new Array<number>(12).fill(0);
  const binPc: number[] = [];
  for (let k = 0; k <= CHROMA_N / 2; k++) {
    const f = (k * sr) / CHROMA_N;
    binPc.push(f < 65 || f > 2000 ? -1 : ((Math.round(12 * Math.log2(f / 440)) % 12) + 12 + 9) % 12);
  }
  // Spectral peaks only (partials, not the noise between them), weighted by energy, and every
  // frame votes equally so loud choruses do not drown out the rest of the song.
  const frame = new Array<number>(12);
  stft(pcm, CHROMA_N, CHROMA_HOP, (mag) => {
    frame.fill(0);
    for (let k = 2; k < mag.length - 1; k++) {
      if (binPc[k] < 0 || mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      frame[binPc[k]] += mag[k] * mag[k];
    }
    const sum = frame.reduce((a, v) => a + v, 0);
    if (sum > 0) for (let i = 0; i < 12; i++) chroma[i] += frame[i] / sum;
  });
  if (chroma.every((v) => v === 0)) return null;
  let best: MusicalKey | null = null;
  let bestR = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = chroma.map((_, i) => chroma[(i + tonic) % 12]);
    for (const mode of ['major', 'minor'] as const) {
      const r = correlate(rotated, mode === 'major' ? MAJOR : MINOR);
      if (r > bestR) {
        bestR = r;
        const num = (mode === 'major' ? CAMELOT_MAJOR : CAMELOT_MINOR)[tonic];
        best = { tonic, mode, camelot: `${num}${mode === 'major' ? 'B' : 'A'}` };
      }
    }
  }
  return bestR > 0.3 ? best : null;
}

/** Keys that mix without a clash: same, ±1 on the Camelot wheel, or the relative major/minor. */
export function keysCompatible(a: MusicalKey | null | undefined, b: MusicalKey | null | undefined): boolean {
  if (!a || !b) return true; // unknown: do not hold the mix back
  const na = Number.parseInt(a.camelot, 10);
  const nb = Number.parseInt(b.camelot, 10);
  const la = a.camelot.at(-1);
  const lb = b.camelot.at(-1);
  if (la === lb) {
    const d = Math.abs(na - nb);
    return d === 0 || d === 1 || d === 11;
  }
  return na === nb;
}

// ---------- entry point ----------

export function analyzePcm(pcm: Float32Array, sr: number): AnalysisResult {
  const duration = pcm.length / sr;
  const { introEnd, outroStart, energy } = edges(pcm, sr);
  const fps = sr / ONSET_HOP;
  const { env, low } = onsets(pcm, sr);
  const period = tempoPeriod(env, fps);
  let beats: number[] = [];
  let downbeats: number[] = [];
  let bpm: number | null = null;
  let barConfidence: number[] = [];
  if (period) {
    // The flux of frame t describes the window centred half a frame later.
    const offset = ONSET_N / 2 / sr;
    const frames = trackBeats(env, period);
    // Sub-frame precision: parabolic peak of the onset envelope around each tracked beat.
    const refined = new Map<number, number>();
    for (const f of frames) {
      let p = f;
      for (let d = -2; d <= 2; d++) if ((env[f + d] ?? -1) > env[p]) p = f + d;
      const a = env[p - 1] ?? 0;
      const b = env[p];
      const c = env[p + 1] ?? 0;
      const den = a - 2 * b + c;
      refined.set(f, b > 0 && den < 0 ? p + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : f);
    }
    // Drop an off-grid first/last beat (the tracker's ends are not anchored by both neighbours).
    while (frames.length > 2 && Math.abs(refined.get(frames[1])! - refined.get(frames[0])! - period) > period * 0.15) frames.shift();
    while (frames.length > 2 && Math.abs(refined.get(frames.at(-1)!)! - refined.get(frames.at(-2)!)! - period) > period * 0.15) frames.pop();
    const toSec = (f: number) => (refined.get(f)! * ONSET_HOP) / sr + offset;
    // Drop beats in the leading/trailing silence: the tracker fills gaps with a phantom grid.
    beats = frames.map(toSec).filter((t) => t >= introEnd - 0.05 && t <= outroStart + 2);
    const framesKept = frames.filter((f) => {
      const t = toSec(f);
      return t >= introEnd - 0.05 && t <= outroStart + 2;
    });
    beats = smoothGrid(beats);
    if (beats.length >= 8) {
      const phase = [0, 1, 2, 3].map((k) => {
        let s = 0;
        let c = 0;
        for (let i = k; i < framesKept.length; i += 4) {
          const f = framesKept[i];
          s += Math.max(low[f] ?? 0, low[f + 1] ?? 0);
          c++;
        }
        return c ? s / c : 0;
      });
      const k = phase.indexOf(Math.max(...phase));
      downbeats = beats.filter((_, i) => i % 4 === k);
      barConfidence = gridConfidence(beats, k, env, low, (t) => (t - offset) * fps);
      const gaps = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b);
      bpm = Math.round((60 / gaps[Math.floor(gaps.length / 2)]) * 10) / 10;
    } else {
      beats = [];
    }
  }
  return { duration, beats, downbeats, bpm, key: estimateKey(pcm, sr), introEnd, outroStart, energy, barConfidence };
}

function gridConfidence(
  beats: number[], first: number, env: Float64Array, low: Float64Array, frameAt: (t: number) => number,
): number[] {
  const peak = (arr: Float64Array, t: number) => {
    const f = Math.round(frameAt(t));
    return Math.max(arr[f - 1] ?? 0, arr[f] ?? 0, arr[f + 1] ?? 0);
  };
  let lowMean = 0;
  for (const v of low) lowMean += v;
  lowMean /= low.length || 1;
  const out: number[] = [];
  for (let i = first; i < beats.length; i += 4) {
    let lowOn = 0, lowOff = 0, on = 0, off = 0, n = 0;
    for (let j = i; j < Math.min(i + 4, beats.length - 1); j++) {
      const half = beats[j] + (beats[j + 1] - beats[j]) / 2;
      lowOn += peak(low, beats[j]);
      lowOff += peak(low, half);
      on += peak(env, beats[j]);
      off += peak(env, half);
      n++;
    }
    if (!n) { out.push(0); continue; }
    const kick = lowOn / n > 1.5 * lowMean;
    const share = kick ? lowOn / (lowOn + lowOff || 1) : on / (on + off || 1);
    out.push(Math.round(share * 100) / 100);
  }
  return out;
}
