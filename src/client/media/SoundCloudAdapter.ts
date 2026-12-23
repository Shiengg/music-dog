import type { QueueItem } from '../../shared/protocol';
import { loadScript, type PlayerAdapter, type PlayerState } from './PlayerAdapter';

type SCWidget = {
  bind(event: string, cb: (e?: { currentPosition?: number }) => void): void;
  load(url: string, opts: Record<string, unknown>): void;
  play(): void;
  pause(): void;
  seekTo(ms: number): void;
  setVolume(v: number): void;
  getDuration(cb: (ms: number) => void): void;
  getPosition(cb: (ms: number) => void): void;
  getCurrentSound(cb: (sound: unknown) => void): void;
};
type SCNamespace = {
  Widget: ((el: HTMLIFrameElement) => SCWidget) & {
    Events: Record<'READY' | 'PLAY' | 'PAUSE' | 'FINISH' | 'ERROR' | 'PLAY_PROGRESS', string>;
  };
};

declare global {
  interface Window {
    SC?: SCNamespace;
  }
}

const WIDGET_PARAMS = 'auto_play=false&hide_related=true&show_comments=false&show_user=false&show_reposts=false&visual=false';

export class SoundCloudAdapter implements PlayerAdapter {
  readonly source = 'soundcloud' as const;
  onError: ((code: string) => void) | null = null;

  private iframe: HTMLIFrameElement | null = null;
  private widget: SCWidget | null = null;
  private api: Promise<SCNamespace> | null = null;
  private st: PlayerState = 'idle';
  private volume = 80;
  private durationSec = 0;
  private position = 0; // seconds, last reported
  private positionAt = 0;
  private loadToken = 0;
  /** False while a sound loads: until then the widget's events still belong to the previous one. */
  private current = false;

  constructor(private readonly container: HTMLElement) {}

  load(item: QueueItem, startSec: number, play: boolean): void {
    const token = ++this.loadToken;
    this.st = 'loading';
    this.current = false;
    this.durationSec = 0;
    this.position = Math.max(0, startSec);
    this.positionAt = performance.now();
    void this.ensureWidget(item.url).then(({ widget, fresh }) => {
      if (token !== this.loadToken) return;
      const onReady = () => {
        if (token !== this.loadToken) return;
        this.current = true;
        widget.setVolume(this.volume);
        widget.getCurrentSound((sound) => {
          if (token !== this.loadToken) return;
          if (!sound) {
            this.st = 'error';
            this.onError?.('sc:load');
            return;
          }
          widget.getDuration((ms) => {
            if (token === this.loadToken) this.durationSec = ms / 1000;
          });
          if (play) {
            widget.play();
            if (this.position > 0.5) widget.seekTo(this.position * 1000);
          } else {
            this.st = 'paused';
            if (this.position > 0.5) widget.seekTo(this.position * 1000);
          }
        });
      };
      if (fresh) this.pendingReady = onReady;
      else widget.load(item.url, { auto_play: false, show_comments: false, visual: false, callback: onReady });
    });
  }

  play(): void {
    this.widget?.play();
  }

  pause(): void {
    this.widget?.pause();
    if (this.st === 'playing') this.st = 'paused';
  }

  seek(sec: number): void {
    this.position = Math.max(0, sec);
    this.positionAt = performance.now();
    this.widget?.seekTo(this.position * 1000);
  }

  stop(): void {
    this.loadToken++;
    this.widget?.pause();
    this.st = 'idle';
  }

  currentTime(): number {
    if (this.st !== 'playing') return this.position;
    return this.position + Math.min(performance.now() - this.positionAt, 1500) / 1000;
  }

  duration(): number {
    return this.durationSec;
  }

  state(): PlayerState {
    return this.st;
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.widget?.setVolume(volume);
  }

  private pendingReady: (() => void) | null = null;

  private async ensureWidget(firstUrl: string): Promise<{ widget: SCWidget; fresh: boolean }> {
    if (this.widget) return { widget: this.widget, fresh: false };
    if (!this.api) {
      this.api = loadScript('https://w.soundcloud.com/player/api.js').then(() => window.SC!);
    }
    const SC = await this.api;
    if (this.widget) return { widget: this.widget, fresh: false };
    const iframe = document.createElement('iframe');
    iframe.className = 'sc-frame';
    iframe.allow = 'autoplay; encrypted-media';
    iframe.title = 'SoundCloud player';
    iframe.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(firstUrl)}&${WIDGET_PARAMS}`;
    this.container.appendChild(iframe);
    this.iframe = iframe;
    const widget = SC.Widget(iframe);
    this.widget = widget;
    const E = SC.Widget.Events;
    widget.bind(E.READY, () => {
      const cb = this.pendingReady;
      this.pendingReady = null;
      cb?.();
    });
    widget.bind(E.PLAY, () => {
      if (!this.current) return;
      this.st = 'playing';
      this.positionAt = performance.now();
    });
    widget.bind(E.PAUSE, () => {
      if (this.current && this.st === 'playing') this.st = 'paused';
    });
    widget.bind(E.FINISH, () => {
      if (!this.current) return;
      this.st = 'ended';
    });
    widget.bind(E.PLAY_PROGRESS, (e) => {
      if (!this.current) return;
      if (typeof e?.currentPosition === 'number') {
        this.position = e.currentPosition / 1000;
        this.positionAt = performance.now();
        if (this.st !== 'playing' && this.st !== 'ended') this.st = 'playing';
      }
      if (this.durationSec) return;
      const token = this.loadToken;
      widget.getDuration((ms) => {
        if (token === this.loadToken) this.durationSec = ms / 1000;
      });
    });
    return { widget, fresh: true };
  }

  dispose(): void {
    this.iframe?.remove();
  }
}
