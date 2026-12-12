import type { Playback } from './protocol';

type Timeline = Pick<Playback, 'startedAt' | 'pausedAt' | 'beatMix'>;
type BeatMix = NonNullable<Playback['beatMix']>;

/** Playback rate `elapsed` seconds after the track started: stretched, gliding back, then 1. */
export function beatMixRate(mix: BeatMix | undefined, elapsed: number): number {
  if (!mix || elapsed < 0) return 1;
  if (elapsed < mix.seconds) return mix.rate;
  const ramp = mix.ramp ?? 0;
  if (elapsed < mix.seconds + ramp) return mix.rate + ((1 - mix.rate) * (elapsed - mix.seconds)) / ramp;
  return 1;
}

/** Track seconds covered `elapsed` seconds after the start (the integral of beatMixRate). */
function travelled(mix: BeatMix, elapsed: number): number {
  const { rate: r, seconds: s } = mix;
  const ramp = mix.ramp ?? 0;
  if (elapsed <= s) return r * elapsed;
  if (elapsed <= s + ramp) {
    const x = elapsed - s;
    return r * s + r * x + ((1 - r) * x * x) / (2 * ramp);
  }
  return r * s + (ramp * (r + 1)) / 2 + (elapsed - s - ramp);
}

export function playbackPosition(playback: Timeline, now: number): number {
  if (playback.pausedAt !== null) return playback.pausedAt;
  const elapsed = (now - playback.startedAt) / 1000;
  const mix = playback.beatMix;
  if (!mix || elapsed < 0) return elapsed;
  return mix.cue + travelled(mix, elapsed);
}

export function playbackTimeAt(playback: Timeline, position: number): number {
  const mix = playback.beatMix;
  if (!mix) return playback.startedAt + position * 1000;
  const { rate: r, seconds: s } = mix;
  const ramp = mix.ramp ?? 0;
  const d = position - mix.cue;
  let elapsed: number;
  if (d <= r * s) elapsed = d / r;
  else if (d <= r * s + (ramp * (r + 1)) / 2) {
    // Solve r·x + (1 − r)·x² / (2·ramp) = d − r·s for the time x into the glide.
    const rest = d - r * s;
    const a = (1 - r) / (2 * ramp);
    elapsed = s + (Math.abs(a) < 1e-12 ? rest / r : (-r + Math.sqrt(r * r + 4 * a * rest)) / (2 * a));
  } else elapsed = s + ramp + d - r * s - (ramp * (r + 1)) / 2;
  return playback.startedAt + elapsed * 1000;
}
