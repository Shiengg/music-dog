import type { Playback } from './protocol';

type Timeline = Pick<Playback, 'startedAt' | 'pausedAt' | 'beatMix'>;

export function playbackPosition(playback: Timeline, now: number): number {
  if (playback.pausedAt !== null) return playback.pausedAt;
  const elapsed = (now - playback.startedAt) / 1000;
  const mix = playback.beatMix;
  if (!mix || elapsed < 0) return elapsed;
  return mix.cue + elapsed + Math.min(elapsed, mix.seconds) * (mix.rate - 1);
}

export function playbackTimeAt(playback: Timeline, position: number): number {
  const mix = playback.beatMix;
  if (!mix) return playback.startedAt + position * 1000;
  const distance = position - mix.cue;
  const elapsed = distance < mix.seconds * mix.rate
    ? distance / mix.rate
    : distance + mix.seconds * (1 - mix.rate);
  return playback.startedAt + elapsed * 1000;
}
