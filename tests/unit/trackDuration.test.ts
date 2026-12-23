import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundCloudAdapter } from '../../src/client/media/SoundCloudAdapter';
import { SyncEngine } from '../../src/client/media/SyncEngine';
import { YouTubeAdapter } from '../../src/client/media/YouTubeAdapter';
import type { ClockSync } from '../../src/client/net/ClockSync';
import type { QueueItem } from '../../src/shared/protocol';

vi.mock('../../src/client/media/UploadAdapter', () => ({
  UploadAdapter: class { stop() {} setVolume() {} setBass() {} setMuted() {} },
}));

// The server keeps the first duration any listener reports, so a player that still answers for the
// previous track gives the whole room the wrong end time.

const element = () => ({ appendChild() {}, style: {}, classList: { add() {} } });
const track = (id: string, source: QueueItem['source'] = 'youtube'): QueueItem => ({
  id, source, mediaId: id, url: `https://example.test/${id}`,
  title: '', author: '', thumbnail: null, addedBy: 'host', addedByName: '',
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { createElement: element });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/**
 * Timing measured on the real IFrame API when cueing over another video: its cache empties, a late
 * update restores the previous video, then the new one arrives. A seek past the end starts over.
 */
class FakePlayer {
  static lengths: Record<string, number> = { long: 280, short: 180 };
  static last: FakePlayer;
  info: { id?: string; duration?: number } = {};
  state = -1;
  seeks = 0;
  private base = 0;
  private since = 0;
  constructor(_el: unknown, private readonly opts: { events: { onReady(): void; onStateChange(e: { data: number }): void } }) {
    FakePlayer.last = this;
    setTimeout(() => opts.events.onReady());
  }
  private set(state: number) {
    this.base = this.getCurrentTime();
    this.since = performance.now();
    this.state = state;
    this.opts.events.onStateChange({ data: state });
  }
  private open(id: string, at: number, then: () => void) {
    const previous = this.info;
    this.info = {};
    setTimeout(() => { this.info = previous; }, 200);
    setTimeout(() => {
      this.info = { id, duration: FakePlayer.lengths[id] };
      this.state = -1;
      this.base = at;
      then();
    }, 1100);
  }
  cueVideoById(o: { videoId: string; startSeconds: number }) { this.open(o.videoId, o.startSeconds, () => this.set(5)); }
  loadVideoById(o: { videoId: string; startSeconds: number }) { this.open(o.videoId, o.startSeconds, () => this.set(1)); }
  playVideo() { if (this.info.id) this.set(1); }
  pauseVideo() { this.set(2); }
  stopVideo() {}
  seekTo(sec: number) {
    this.seeks++;
    this.base = sec < (this.info.duration ?? Infinity) ? sec : 0;
    this.since = performance.now();
  }
  getCurrentTime() {
    const t = this.base + (this.state === 1 ? ((performance.now() - this.since) / 1000) * this.rate : 0);
    return t % (this.info.duration ?? Infinity);
  }
  getDuration() { return this.info.duration; }
  getVideoData(): { video_id?: string } | undefined { return this.info.id ? { video_id: this.info.id } : undefined; }
  getPlayerState() { return this.state; }
  // The real player lists only its menu steps, yet plays 0.95x and 1.05x exactly when asked.
  rate = 1;
  fixedRate = false;
  getAvailablePlaybackRates() { return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]; }
  getPlaybackRate() { return this.rate; }
  setPlaybackRate(rate: number) {
    if (this.fixedRate) return;
    this.base = this.getCurrentTime();
    this.since = performance.now();
    this.rate = rate;
  }
  setVolume() {}
  mute() {}
  unMute() {}
}

const useFakeYouTube = () => beforeEach(() => {
  vi.stubGlobal('window', { YT: { Player: FakePlayer }, location: { origin: '' }, document: { createElement: element } });
});

describe('YouTube', () => {
  useFakeYouTube();

  it('has no duration until the player answers for the new video', async () => {
    const yt = new YouTubeAdapter();
    yt.load(track('long'), 0, true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(yt.duration()).toBe(280);
    yt.load(track('short'), 0, false);
    const seen = new Set<number>();
    for (let ms = 0; ms < 2000; ms += 20) {
      seen.add(yt.duration());
      await vi.advanceTimersByTimeAsync(20);
    }
    expect([...seen]).toEqual([0, 180]);
  });

  it('still reports a duration when the player keeps another id for the same video', async () => {
    const yt = new YouTubeAdapter();
    yt.load(track('long'), 0, true);
    await vi.advanceTimersByTimeAsync(2000);
    FakePlayer.last.getVideoData = () => ({ video_id: 'alias' });
    expect(yt.duration()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(yt.duration()).toBe(280);
  });

  it('waits at the end of a track the room believes is longer instead of restarting it', async () => {
    const engine = new SyncEngine({ now: Date.now } as ClockSync, element() as unknown as HTMLElement);
    engine.enable();
    try {
      engine.apply({ item: track('short'), startedAt: Date.now(), duration: 280, pausedAt: null });
      await vi.advanceTimersByTimeAsync(178_000);
      const before = engine['deck'].yt['player'] as unknown as FakePlayer;
      const seeks = before.seeks;
      await vi.advanceTimersByTimeAsync(90_000);
      expect(before.seeks).toBe(seeks);
    } finally {
      engine.dispose();
    }
  });
});

describe('YouTube speed correction', () => {
  useFakeYouTube();

  it.each([
    ['closes a gap too small to seek by playing slightly faster', false, 0],
    ['seeks when the player refuses the speed', true, 1],
  ])('%s', async (_name, fixedRate, seeks) => {
    const engine = new SyncEngine({ now: Date.now } as ClockSync, element() as unknown as HTMLElement);
    engine.enable();
    try {
      engine.apply({ item: track('long'), startedAt: Date.now(), duration: 280, pausedAt: null });
      await vi.advanceTimersByTimeAsync(20_000);
      const player = engine['deck'].yt['player'] as unknown as { fixedRate: boolean; rate: number; seeks: number; base: number };
      const before = player.seeks;
      player.fixedRate = fixedRate;
      player.base -= fixedRate ? 0.6 : 0.4;
      await vi.advanceTimersByTimeAsync(12_000);
      expect(Math.abs(engine.status.drift)).toBeLessThan(0.2);
      expect(player.seeks - before).toBe(seeks);
      expect(player.rate).toBe(1);
    } finally {
      engine.dispose();
    }
  });
});

describe('SoundCloud', () => {
  it('ignores progress from the previous sound while the next one loads', async () => {
    const handlers: Record<string, (e?: { currentPosition?: number }) => void> = {};
    let length = 280_000;
    let ready: () => void = () => {};
    const widget = {
      bind: (event: string, cb: () => void) => { handlers[event] = cb; },
      load: (_url: string, opts: { callback(): void }) => { ready = opts.callback; },
      getDuration: (cb: (ms: number) => void) => cb(length),
      getCurrentSound: (cb: (sound: unknown) => void) => cb({}),
      play() {}, pause() {}, seekTo() {}, setVolume() {},
    };
    const Events = Object.fromEntries(['READY', 'PLAY', 'PAUSE', 'FINISH', 'ERROR', 'PLAY_PROGRESS'].map((e) => [e, e]));
    vi.stubGlobal('window', { SC: { Widget: Object.assign(() => widget, { Events }) } });
    vi.stubGlobal('document', {
      createElement: element,
      querySelector: () => ({ dataset: { loaded: '1' } }),
    });
    const sc = new SoundCloudAdapter(element() as unknown as HTMLElement);
    sc.load(track('long', 'soundcloud'), 0, true);
    await vi.advanceTimersByTimeAsync(0);
    handlers.READY();
    handlers.PLAY();
    handlers.PLAY_PROGRESS({ currentPosition: 1000 });
    expect(sc.duration()).toBe(280);

    sc.load(track('short', 'soundcloud'), 0, true);
    await vi.advanceTimersByTimeAsync(0);
    handlers.PLAY_PROGRESS({ currentPosition: 279_000 });
    expect(sc.duration()).toBe(0);
    expect(sc.state()).toBe('loading');
    expect(sc.currentTime()).toBe(0);

    length = 180_000;
    ready();
    handlers.PLAY();
    handlers.PLAY_PROGRESS({ currentPosition: 500 });
    expect(sc.duration()).toBe(180);
    expect(sc.state()).toBe('playing');
  });
});
