/** Aggregate counters only. Never send track URLs, room codes, or player names. */
export function playbackCounters() {
  return {
    samples: 0, playing: 0, bufferingMs: 0, stalls: 0, blocked: 0, hidden: 0,
    directSamples: 0, mixSamples: 0, driftSamples: 0, peakDriftMs: 0, driftTotalMs: 0, seeks: 0, nudges: 0, fallbacks: 0, errors: 0,
    peakTickGapMs: 0, tracks: 0, mixes: 0,
  };
}

export type PlaybackMetrics = ReturnType<typeof playbackCounters> & {
  session: number;
  ageSec: number;
  windowMs: number;
  reconnects: number;
  rttMs: number;
};

export function validPlaybackMetrics(value: unknown): value is PlaybackMetrics {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = [...Object.keys(playbackCounters()), 'session', 'ageSec', 'windowMs', 'reconnects', 'rttMs'];
  const fields = value as Record<string, unknown>;
  return Object.keys(fields).length === keys.length && keys.every(key => {
    const n = fields[key];
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;
  });
}
