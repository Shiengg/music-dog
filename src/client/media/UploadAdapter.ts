import type { QueueItem } from '../../shared/protocol';
import type { PlayerAdapter, PlayerState } from './PlayerAdapter';

export class UploadAdapter implements PlayerAdapter {
  readonly source = 'upload' as const;
  onError: PlayerAdapter['onError'] = null;
  private readonly audio = new Audio();
  private gain: GainNode | undefined;
  private pendingSeek: number | undefined;

  constructor(container: HTMLElement) {
    this.audio.preload = 'auto';
    this.audio.preservesPitch = true;
    container.append(this.audio);
    this.audio.addEventListener('loadedmetadata', () => {
      if (this.pendingSeek !== undefined) this.seek(this.pendingSeek);
    });
    this.audio.addEventListener('error', () => {
      if (this.audio.hasAttribute('src')) this.onError?.('upload:load');
    });
  }

  connect(context: AudioContext): void {
    if (this.gain) return;
    this.gain = context.createGain();
    context.createMediaElementSource(this.audio).connect(this.gain).connect(context.destination);
  }

  load(item: QueueItem, startSec: number, play: boolean): void {
    this.audio.pause();
    this.audio.src = item.audio ?? item.url;
    this.seek(startSec);
    if (play) this.play();
  }

  play(): void { void this.audio.play().catch(() => {}); }
  pause(): void { this.audio.pause(); }

  seek(sec: number): void {
    if (this.audio.readyState === 0) this.pendingSeek = sec;
    else {
      this.pendingSeek = undefined;
      this.audio.currentTime = sec;
    }
  }

  stop(): void {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.pendingSeek = undefined;
  }

  currentTime(): number { return this.audio.currentTime; }
  duration(): number { return Number.isFinite(this.audio.duration) ? this.audio.duration : 0; }

  state(): PlayerState {
    if (!this.audio.hasAttribute('src')) return 'idle';
    if (this.audio.error) return 'error';
    if (this.audio.ended) return 'ended';
    if (this.audio.readyState < 2 || this.audio.seeking) return this.audio.paused ? 'loading' : 'buffering';
    return this.audio.paused ? 'paused' : 'playing';
  }

  setRate(rate: number): void { this.audio.playbackRate = rate; }

  setVolume(volume: number): void {
    if (this.gain) this.gain.gain.setTargetAtTime(volume / 100, this.gain.context.currentTime, 0.01);
    else this.audio.volume = volume / 100;
  }
}
