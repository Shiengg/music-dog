import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Room } from '../../src/server/Room';
import type { ClockSync } from '../../src/client/net/ClockSync';
import { SyncEngine } from '../../src/client/media/SyncEngine';
import type { Playback, QueueItem } from '../../src/shared/protocol';
import { playbackCounters, validPlaybackMetrics } from '../../src/shared/playbackMetrics';

// Only replace browser decoders. Run the real room scheduler, shared clock and mixer.
const { Decoder, direct, embeds } = vi.hoisted(() => {
  class Decoder {
    element = { classList: { add() {} }, style: {} };
    onError?: (code: string) => void;
    playing = false;
    stalled = false;
    position = 0;
    since = 0;
    rate = 1;
    seeks = 0;
    load(_item: unknown, position: number, play: boolean) {
      this.position = position;
      this.since = Date.now();
      this.playing = play;
      this.rate = 1;
    }
    play() { this.since = Date.now(); this.playing = true; }
    stop() { this.playing = false; }
    state() { return this.stalled ? 'buffering' : this.playing ? 'playing' : 'paused'; }
    currentTime() { return this.position + (this.playing ? (Date.now() - this.since) * this.rate / 1000 : 0); }
    setRate(rate: number) {
      this.position = this.currentTime();
      this.since = Date.now();
      this.rate = rate;
      return true;
    }
    seek(position: number) { this.seeks++; this.position = position; this.since = Date.now(); }
    duration() { return 180; }
    setVolume() {}
    setMuted() {}
    setBass() {}
    connect() {}
  }
  return { Decoder, direct: [] as Decoder[], embeds: [] as Decoder[] };
});
vi.mock('../../src/client/media/YouTubeAdapter', () => ({
  YouTubeAdapter: class extends Decoder { constructor() { super(); embeds.push(this); } },
}));
vi.mock('../../src/client/media/UploadAdapter', () => ({
  UploadAdapter: class extends Decoder { constructor() { super(); direct.push(this); } },
}));

let engine: SyncEngine;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.stubGlobal('document', { createElement: () => ({ appendChild() {} }) });
  vi.stubGlobal('AudioContext', class {
    state = 'running';
    async resume() {}
    async close() {}
  });
  direct.length = embeds.length = 0;
  engine = new SyncEngine({ now: Date.now } as ClockSync, {} as HTMLElement);
  engine.enable();
});
afterEach(() => {
  engine.dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const item: QueueItem = {
  id: 'one', source: 'youtube', audio: '/prepared', mediaId: 'aaaaaaaaaaa', url: '',
  title: '', author: '', thumbnail: null, addedBy: 'host', addedByName: '',
};

it('runs six hours of alternating beat grids without accumulating drift or deck timers', () => {
  const room = new Room('soak', (event, ...args) => {
    if (event === 'playback:update') engine.apply(args[0] as Playback);
  });
  let windows = 0;
  let mixes = 0;
  let peak = 0;
  engine.onMetrics = summary => {
    windows++;
    mixes += summary.mixes;
    peak = Math.max(peak, summary.peakDriftMs);
  };
  try {
    room.join('host', 'An', null);
    let tracks = 0;
    for (let minute = 0; minute < 360; minute++) {
      while (room.queue.length < 3) {
        const period = tracks++ % 2 ? 0.49 : 0.5;
        const beats = Array.from({ length: Math.floor(180 / period) }, (_, i) => i * period);
        const result = room.add('host', {
          source: 'upload', mediaId: String(tracks), url: '/track', title: 'test', author: '', thumbnail: null,
        }, { duration: 180, beats, downbeats: beats.filter((_, i) => i % 4 === 0) });
        expect(result.ok).toBe(true);
      }
      vi.advanceTimersByTime(60_000);
      expect(room.playback.item).toBeTruthy();
      expect(vi.getTimerCount()).toBeLessThan(10);
    }
    expect(windows).toBe(360);
    expect(mixes).toBeGreaterThan(120);
    expect(peak).toBeLessThan(150);
    expect(direct.reduce((sum, deck) => sum + deck.seeks, 0)).toBe(0);
  } finally {
    room.dispose();
  }
});

it('ignores transient drift, corrects sustained drift and recovers a stalled link locally', () => {
  const playback: Playback = { item, startedAt: Date.now(), duration: 180, pausedAt: null };
  const reportError = vi.fn();
  engine.onReportError = reportError;
  engine.apply(playback);
  direct[0].position += 1;
  vi.advanceTimersByTime(1000);
  expect(direct[0].seeks).toBe(0);
  vi.advanceTimersByTime(2000);
  expect(direct[0].seeks).toBe(1);
  direct[0].stalled = true;
  vi.advanceTimersByTime(9000);
  expect(direct[0].playing).toBe(false);
  expect(embeds[0].currentTime()).toBeCloseTo(12);
  engine.apply(playback);
  expect(direct[0].playing).toBe(false);
  expect(reportError).not.toHaveBeenCalled();
  expect(playback.item?.audio).toBe('/prepared');
});

it('only accepts bounded numeric diagnostics', () => {
  const report = { ...playbackCounters(), session: 3, ageSec: 60, reconnects: 0, windowMs: 60000, rttMs: 42 };
  expect(validPlaybackMetrics(report)).toBe(true);
  expect(validPlaybackMetrics({ ...report, extra: 'unexpected' })).toBe(false);
  expect(validPlaybackMetrics({ ...report, stalls: -1 })).toBe(false);
});
