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
};

function stableBeatPeriod(beats: number[], downbeat: number, end: number): number | undefined {
  const grid = beats.filter((beat) => beat >= downbeat - 0.03 && beat <= end + 0.03);
  if (grid.length < 8 || Math.abs(grid[0] - downbeat) > 0.03) return;
  const period = (grid.at(-1)! - grid[0]) / (grid.length - 1);
  if (period < 0.3 || period > 0.8) return;
  if (grid.some((beat, index) => Math.abs(beat - grid[0] - index * period) > 0.035)) return;
  return period;
}

export function planBeatMix(outgoing: AudioAnalysis, incoming: AudioAnalysis, earliest: number, fadeSec: number) {
  const target = Math.min(outgoing.duration, outgoing.outroStart ?? outgoing.duration) - fadeSec;
  const entryLimit = (incoming.introEnd ?? 0) + 6;
  const exits = outgoing.downbeats
    .filter((cue) => cue >= earliest && cue >= target - 2 && cue <= target + 2)
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
  for (const exit of exits) {
    // Only the overlap has to be steady: the fade tail after it can be loose.
    const outPeriod = stableBeatPeriod(outgoing.beats, exit, Math.min(outgoing.duration, exit + fadeSec));
    if (!outPeriod) continue;
    const bars = Math.floor(Math.min(fadeSec, outgoing.duration - exit) / (4 * outPeriod));
    if (bars < 2) continue;
    const seconds = bars * 4 * outPeriod;
    for (const cue of incoming.downbeats) {
      if (cue > entryLimit) break;
      const inPeriod = stableBeatPeriod(incoming.beats, cue, cue + seconds * 1.04);
      if (!inPeriod || Math.abs(inPeriod / outPeriod - 1) > 0.04) continue;
      if (cue + seconds * inPeriod / outPeriod + 5 >= incoming.duration) continue;
      // Require 4/4 bar spacing around each candidate as well as a stable beat interval.
      if (!outgoing.downbeats.some((beat) => Math.abs(beat - exit - outPeriod * 4) < 0.05)) continue;
      if (!incoming.downbeats.some((beat) => Math.abs(beat - cue - inPeriod * 4) < 0.05)) continue;
      return { exit, cue, rate: inPeriod / outPeriod, seconds };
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
 * 1. **beat**: both tracks stream as direct audio with steady grids within 4% tempo: line up
 *    downbeats and time-stretch the incoming track during the overlap (shorter when keys clash);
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
    const beat = planBeatMix(outgoing, incoming, earliest, clash ? Math.min(fadeSec, 6) : fadeSec);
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
