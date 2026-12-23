import type { QueueItem } from '../../shared/protocol';
import { loadScript, type PlayerAdapter, type PlayerState } from './PlayerAdapter';

// Minimal typing for the parts of the YouTube IFrame Player API we use.
type YTPlayer = {
  loadVideoById(opts: { videoId: string; startSeconds?: number }): void;
  cueVideoById(opts: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  // Undocumented but long-standing; feature-checked before use.
  getVideoData?(): { video_id?: string } | undefined;
  getPlayerState(): number;
  setVolume(v: number): void;
  unMute(): void;
  mute(): void;
  getAvailablePlaybackRates(): number[];
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
  destroy(): void;
  // Undocumented but long-standing module controls; feature-checked before use.
  unloadModule?(name: string): void;
  setOption?(module: string, option: string, value: unknown): void;
};

/**
 * Hide captions on the stage screen. The documented API only offers cc_load_policy=1 (force *on*);
 * "off" otherwise follows each viewer's YouTube account preference (e.g. auto-translated subtitles).
 * Unloading the captions module is the widely used workaround; it's re-applied per video because
 * YouTube reloads the module whenever a new video starts.
 */
function hideCaptions(p: YTPlayer): void {
  try {
    p.setOption?.('captions', 'track', {});
    p.unloadModule?.('captions');
    p.unloadModule?.('cc');
  } catch {
    /* best effort: never break playback over captions */
  }
}
type YTNamespace = {
  Player: new (
    el: HTMLElement,
    opts: {
      width: number | string;
      height: number | string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => YTPlayer;
};

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

/**
 * The IFrame API talks to its iframes through the window that hosts them, so a player shown in
 * another window (the floating Picture-in-Picture one) needs the API loaded in *that* window.
 */
const apiPromises = new WeakMap<Window, Promise<YTNamespace>>();
function loadYouTubeApi(win: Window): Promise<YTNamespace> {
  let p = apiPromises.get(win);
  if (!p) {
    p = new Promise((resolve, reject) => {
      if (win.YT?.Player) return resolve(win.YT);
      const prev = win.onYouTubeIframeAPIReady;
      win.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve(win.YT!);
      };
      loadScript('https://www.youtube.com/iframe_api', win.document).catch(reject);
    });
    apiPromises.set(win, p);
  }
  return p;
}

export type YouTubeAdapterOptions = {
  /** Window that hosts the player (default: this one). */
  win?: Window;
  /** A silent mirror (the floating window): never makes sound. */
  muted?: boolean;
};

const FATAL = new Set([2, 100, 101, 150]);
/** Trust the player's duration after this long even if it names the video differently. */
const STALE_INFO_MS = 10_000;
/** A new playback rate shows up well within this time when the player accepts it. */
const RATE_REFUSED_MS = 1500;

export class YouTubeAdapter implements PlayerAdapter {
  readonly source = 'youtube' as const;
  /** 16:9 host element placed on the stage screen by StageScreen (CSS3D). */
  readonly element: HTMLDivElement;
  onError: ((code: string) => void) | null = null;

  private player: YTPlayer | null = null;
  private mediaId = '';
  private loadedAt = 0;
  private ready: Promise<YTPlayer>;
  private ytState = -1;
  private volume = 80;
  private wantPlay = false;
  private hasItem = false;
  private lastTime = 0;
  private lastTimeAt = 0;
  private rates: number[] = [1];
  private askedRate = 1;
  private askedRateAt = 0;
  private rateRefused = false;
  private muted: boolean;

  constructor(opts: YouTubeAdapterOptions = {}) {
    const win = opts.win ?? window;
    this.muted = !!opts.muted;
    this.element = win.document.createElement('div');
    this.element.className = 'yt-host';
    const mount = win.document.createElement('div');
    this.element.appendChild(mount);
    const fill = !!opts.win;
    this.ready = loadYouTubeApi(win).then(
      (YT) =>
        new Promise<YTPlayer>((resolve) => {
          const player = new YT.Player(mount, {
            width: fill ? '100%' : 1280,
            height: fill ? '100%' : 720,
            playerVars: {
              autoplay: 0,
              controls: 0,
              disablekb: 1,
              fs: 0,
              iv_load_policy: 3,
              cc_load_policy: 0,
              modestbranding: 1,
              playsinline: 1,
              rel: 0,
              origin: window.location.origin,
            },
            events: {
              onReady: () => {
                this.player = player;
                if (this.muted) player.mute();
                else player.setVolume(this.volume);
                resolve(player);
              },
              onStateChange: (e) => {
                this.ytState = e.data;
                if (e.data === 1 || e.data === 3 || e.data === 5) {
                  hideCaptions(player);
                  // The captions module can finish loading a moment after playback starts.
                  if (e.data === 1) setTimeout(() => hideCaptions(player), 1500);
                }
                if (e.data === 1) {
                  try {
                    this.rates = player.getAvailablePlaybackRates();
                  } catch {
                    this.rates = [1];
                  }
                }
              },
              onError: (e) => {
                console.warn('[lounge] YouTube player error', e.data);
                this.ytState = -2;
                if (FATAL.has(e.data)) this.onError?.(`yt:${e.data}`);
              },
            },
          });
        }),
    );
  }

  load(item: QueueItem, startSec: number, play: boolean): void {
    this.hasItem = true;
    this.wantPlay = play;
    this.mediaId = item.mediaId;
    this.rateRefused = false;
    this.lastTime = startSec;
    this.lastTimeAt = this.loadedAt = performance.now();
    void this.ready.then((p) => {
      // A livestream starts at the live edge: a start position would mean "into the DVR window".
      const opts = item.live ? { videoId: item.mediaId } : { videoId: item.mediaId, startSeconds: Math.max(0, startSec) };
      if (play) p.loadVideoById(opts);
      else p.cueVideoById(opts);
      if (this.muted) {
        p.mute();
        return;
      }
      p.setVolume(this.volume);
      p.unMute();
    });
  }

  play(): void {
    this.wantPlay = true;
    this.player?.playVideo();
  }

  pause(): void {
    this.wantPlay = false;
    this.player?.pauseVideo();
  }

  seek(sec: number): void {
    this.lastTime = sec;
    this.lastTimeAt = performance.now();
    this.player?.seekTo(Math.max(0, sec), true);
  }

  stop(): void {
    this.hasItem = false;
    this.wantPlay = false;
    this.player?.stopVideo();
  }

  currentTime(): number {
    const p = this.player;
    if (!p) return this.lastTime;
    const t = p.getCurrentTime() || 0;
    const now = performance.now();
    // getCurrentTime() is refreshed by postMessage a few times per second; extrapolate between updates.
    if (t !== this.lastTime) {
      this.lastTime = t;
      this.lastTimeAt = now;
      return t;
    }
    if (this.ytState === 1) {
      const rate = p.getPlaybackRate?.() || 1;
      return t + (Math.min(now - this.lastTimeAt, 600) / 1000) * rate;
    }
    return t;
  }

  /**
   * After cueing a video the player keeps answering for the previous one (0.2 to 1 s measured). The
   * room keeps the first duration it is told, so that answer must not count as this track's length.
   */
  duration(): number {
    const p = this.player;
    if (!p) return 0;
    const id = p.getVideoData?.()?.video_id;
    if (id && id !== this.mediaId && performance.now() - this.loadedAt < STALE_INFO_MS) return 0;
    return p.getDuration() || 0;
  }

  state(): PlayerState {
    if (!this.hasItem) return 'idle';
    switch (this.ytState) {
      case 1:
        return 'playing';
      case 2:
        return 'paused';
      case 3:
        return 'buffering';
      case 0:
        return 'ended';
      case -2:
        return 'error';
      case 5:
        return this.wantPlay ? 'loading' : 'paused';
      default:
        return 'loading';
    }
  }

  /** Video only (AutoMix plays the sound from the server stream). Unlike volume, works on iOS. */
  setMuted(on: boolean): void {
    if (this.muted === on) return;
    this.muted = on;
    if (on) this.player?.mute();
    else {
      this.player?.setVolume(this.volume);
      this.player?.unMute();
    }
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.muted) return;
    this.player?.setVolume(volume);
    if (volume > 0) this.player?.unMute();
  }

  /** Remove the player (used when the floating window closes). */
  destroy(): void {
    this.hasItem = false;
    try {
      this.player?.destroy();
    } catch {
      /* window already gone */
    }
    this.player = null;
  }

  /**
   * Nudge the playback rate to close a small drift; returns false when that is not possible. The rates
   * YouTube lists are only its menu steps: 0.95 and 1.05 play exactly as asked although they are not
   * listed. A player that still shows another rate a moment later has refused, so the caller can seek.
   */
  setRate(rate: number): boolean {
    const p = this.player;
    if (!p) return false;
    if (rate !== 1 && (this.rateRefused || rate < Math.min(...this.rates) || rate > Math.max(...this.rates))) return false;
    const now = performance.now();
    if (rate !== this.askedRate) {
      this.askedRate = rate;
      this.askedRateAt = now;
    }
    if (p.getPlaybackRate() === rate) return true;
    if (rate !== 1 && now - this.askedRateAt > RATE_REFUSED_MS) {
      this.rateRefused = true;
      return false;
    }
    p.setPlaybackRate(rate);
    return true;
  }
}
