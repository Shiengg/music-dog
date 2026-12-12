import { ENERGY_STEP, keysCompatible, type MusicalKey } from './audio/analyze';

export type AudioAnalysis = {
  duration: number;
  downbeats: number[];
  beats: number[];
  bpm?: number | null;
  key?: MusicalKey | null;
  /** Leading silence ends here (seconds). */
  introEnd?: number;
  /** The music has effectively ended here: trailing silence / fade tail trimmed. */
  outroStart?: number;
  /** Loudness per ENERGY_STEP seconds, dB relative to the song's median. */
  energy?: number[];
  /** Per downbeat: how surely the bar's grid sits on the music, 0–1 (see analyzePcm). */
  barConfidence?: number[];
};

/**
 * Whether the grid can be trusted over [from, to): a long blend on a grid that is half a beat out
 * is a trainwreck. Analyses without confidence data (older uploads) are trusted as before.
 */
export function gridTrusted(a: AudioAnalysis, from: number, to: number): boolean {
  const conf = a.barConfidence;
  if (!conf?.length) return true;
  const bars = conf.filter((_, i) => a.downbeats[i] >= from - 0.05 && a.downbeats[i] < to - 0.05);
  if (!bars.length) return false;
  // Music with strong off-beats (hi-hats, off-beat basslines) sits near 0.5 even on a correct
  // grid, so only clear evidence counts against it: a bar with most of its energy between the
  // beats, or many bars leaning that way.
  const leaning = bars.filter((v) => v < 0.45).length;
  return Math.min(...bars) >= 0.25 && leaning <= bars.length / 4;
}

function stableBeatPeriod(beats: number[], downbeat: number, end: number): number | undefined {
  const grid = beats.filter((beat) => beat >= downbeat - 0.03 && beat <= end + 0.03);
  if (grid.length < 8 || Math.abs(grid[0] - downbeat) > 0.03) return;
  const period = (grid.at(-1)! - grid[0]) / (grid.length - 1);
  if (period < 0.3 || period > 0.8) return;
  if (grid.some((beat, index) => Math.abs(beat - grid[0] - index * period) > 0.035)) return;
  return period;
}

/** Largest tempo change for a beat-matched blend (pitch is preserved by the browser). */
export const MAX_TEMPO_CHANGE = 0.08;
/** Longest beat-matched blend, so a slow song does not lose a whole verse. */
export const MAX_BLEND_SEC = 36;
/** After the blend, the incoming song glides back to its own tempo over this many bars. */
const GLIDE_BARS = 8;

const typicalPeriod = (a: AudioAnalysis): number | undefined => {
  if (a.bpm) return 60 / a.bpm;
  if (a.beats.length < 2) return;
  return (a.beats.at(-1)! - a.beats[0]) / (a.beats.length - 1);
};

/**
 * A DJ-style blend: the incoming song enters on a downbeat, time-stretched to the outgoing tempo,
 * and the overlap is a whole phrase (16 or 8 bars, 4 as a last resort) that ends where the
 * outgoing music ends. Halfway through, on a downbeat, the basslines swap (`swap`). Afterwards
 * the incoming song glides back to its own tempo over 8 bars (`ramp`) instead of jumping.
 * `fadeSec` is the room's AutoMix length: short settings get shorter phrases. On a key clash the
 * melodic overlap is kept to 8 bars.
 */
export function planBeatMix(outgoing: AudioAnalysis, incoming: AudioAnalysis, earliest: number, fadeSec: number, clash = false) {
  const end = Math.min(outgoing.duration, outgoing.outroStart ?? outgoing.duration);
  const entryLimit = (incoming.introEnd ?? 0) + 8;
  const outGuess = typicalPeriod(outgoing);
  const inGuess = typicalPeriod(incoming);
  if (!outGuess || !inGuess || Math.abs(inGuess / outGuess - 1) > MAX_TEMPO_CHANGE + 0.01) return;
  let phrases = fadeSec <= 5 ? [8, 4] : [16, 8, 4];
  if (clash) phrases = phrases.filter((bars) => bars <= 8);
  for (const bars of phrases) {
    const guess = bars * 4 * outGuess;
    if (guess > Math.min(MAX_BLEND_SEC, outgoing.duration / 3)) continue;
    // Latest exits first: the blend should finish where the outgoing music ends, not earlier.
    const exits = outgoing.downbeats
      .filter((d) => d >= earliest && d + guess <= end + 0.5 && d + guess >= end - 4 * 4 * outGuess)
      .reverse();
    for (const exit of exits) {
      const outPeriod = stableBeatPeriod(outgoing.beats, exit, exit + guess);
      if (!outPeriod) continue;
      const seconds = bars * 4 * outPeriod;
      if (exit + seconds > outgoing.duration) continue;
      if (!outgoing.downbeats.some((beat) => Math.abs(beat - exit - outPeriod * 4) < 0.05)) continue;
      if (!gridTrusted(outgoing, exit, exit + seconds)) continue;
      for (const cue of incoming.downbeats) {
        if (cue > entryLimit) break;
        const inPeriod = stableBeatPeriod(incoming.beats, cue, cue + (seconds * inGuess) / outGuess);
        if (!inPeriod) continue;
        const rate = inPeriod / outPeriod;
        if (Math.abs(rate - 1) > MAX_TEMPO_CHANGE) continue;
        if (!incoming.downbeats.some((beat) => Math.abs(beat - cue - inPeriod * 4) < 0.05)) continue;
        if (!gridTrusted(incoming, cue, cue + seconds * rate)) continue;
        const ramp = Math.abs(rate - 1) < 0.002 ? 0 : GLIDE_BARS * 4 * inPeriod;
        if (cue + seconds * rate + ramp + 10 >= incoming.duration) continue;
        return { exit, cue, rate, seconds, ramp, swap: (bars / 2) * 4 * outPeriod };
      }
    }
  }
}

export type Transition = {
  /** Position in the outgoing track where the incoming one starts. */
  exit: number;
  /** Position in the incoming track to start from. */
  cue: number;
  /** Incoming playback rate during the overlap (1 = no tempo change). */
  rate: number;
  /** Overlap length (seconds of the shared clock). */
  seconds: number;
  /** Beat mixes: seconds after the overlap for the tempo to glide back to 1. */
  ramp?: number;
  /** Beat mixes: seconds into the overlap where the basslines swap. */
  swap?: number;
  kind: 'beat' | 'fade' | 'quick';
};

/** Overlap when two songs cannot be beat-matched and the outgoing one ends loud. */
export const QUICK_MIX_SEC = 2;
/** A fade-out tail shorter than this is an abrupt ending, not a fade. */
const MIN_FADE_TAIL_SEC = 3;
/** Loudness (dB vs the song's median) below which the outgoing song counts as fading out. */
const FADING_DB = -6;

/**
 * Where the outgoing song's natural fade-out starts: walking back from `end`, the first moment at
 * or above FADING_DB. Undefined when the song stays loud to the end (abrupt ending) or there is
 * no loudness data.
 */
export function fadeOutStart(a: AudioAnalysis, end: number): number | undefined {
  const e = a.energy;
  if (!e?.length) return undefined;
  let j = Math.min(e.length, Math.floor(end / ENERGY_STEP)) - 1;
  while (j >= 0 && e[j] < FADING_DB) j--;
  const start = (j + 1) * ENERGY_STEP;
  return end - start >= MIN_FADE_TAIL_SEC ? start : undefined;
}

/**
 * AutoMix for one pair, like a DJ would choose:
 * 1. **beat**: both tracks stream as direct audio with steady grids within 8% tempo: a phrase-long
 *    blend with a bass swap (see planBeatMix);
 * 2. **fade**: the outgoing song fades out on its own: bring the next one in over that fade,
 *    never over a loud chorus;
 * 3. **quick**: the outgoing song ends loud: a short blend right where its music stops (two
 *    unsynced beats overlapping for long is a trainwreck);
 * 4. undefined: no analysis of the outgoing song, use the room's plain crossfade.
 * The incoming song always skips its leading silence.
 */
export function planTransition(
  outgoing: AudioAnalysis | undefined,
  incoming: AudioAnalysis | undefined,
  opts: { earliest: number; fadeSec: number; duration: number; canBeatMatch: boolean },
): Transition | undefined {
  const { earliest, fadeSec, duration, canBeatMatch } = opts;
  if (outgoing && incoming && canBeatMatch) {
    const clash = !keysCompatible(outgoing.key, incoming.key);
    const beat = planBeatMix(outgoing, incoming, earliest, fadeSec, clash);
    if (beat) return { ...beat, kind: 'beat' };
  }
  const lead = incoming?.introEnd ?? 0;
  const cue = lead > 0.3 ? lead : 0;
  if (!outgoing) {
    if (cue === 0) return undefined;
    const exit = Math.max(earliest, duration - fadeSec);
    return { exit, cue, rate: 1, seconds: Math.max(1, Math.min(fadeSec, duration - exit)), kind: 'fade' };
  }
  const end = Math.min(duration, outgoing.outroStart ?? duration);
  const fading = fadeOutStart(outgoing, end);
  if (fading !== undefined) {
    const exit = Math.max(earliest, fading, end - fadeSec);
    return { exit, cue, rate: 1, seconds: Math.max(1, Math.min(fadeSec, end - exit)), kind: 'fade' };
  }
  const seconds = Math.min(QUICK_MIX_SEC, fadeSec);
  const exit = Math.max(earliest, end - seconds);
  return { exit, cue, rate: 1, seconds: Math.max(1, Math.min(seconds, duration - exit)), kind: 'quick' };
}
