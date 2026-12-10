import type { MediaSource, QueueItem } from '../../shared/protocol';

export type PlayerState = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';

export interface PlayerAdapter {
  readonly source: MediaSource;
  /** Load a track positioned at `startSec`; begin playing immediately when `play` is true. */
  load(item: QueueItem, startSec: number, play: boolean): void;
  play(): void;
  pause(): void;
  seek(sec: number): void;
  stop(): void;
  /** Best current estimate of the playhead in seconds (extrapolated for async players). */
  currentTime(): number;
  /** Duration in seconds, or 0 when unknown. */
  duration(): number;
  state(): PlayerState;
  setVolume(volume: number): void;
  /** Fired with a fatal error code such as `yt:150` or `sc:load`. */
  onError: ((code: string) => void) | null;
}

/** Load a script once per document (pass another window's document to run it in that window). */
export function loadScript(src: string, doc: Document = document): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = doc.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded) resolve();
      else existing.addEventListener('load', () => resolve(), { once: true });
      return;
    }
    const script = doc.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    doc.head.appendChild(script);
  });
}
