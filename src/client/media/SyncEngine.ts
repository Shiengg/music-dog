import type { Playback, QueueItem } from '../../shared/protocol';
import type { ClockSync } from '../net/ClockSync';
import type { PlayerAdapter } from './PlayerAdapter';
import { SoundCloudAdapter } from './SoundCloudAdapter';
import { YouTubeAdapter } from './YouTubeAdapter';
import { UploadAdapter } from './UploadAdapter';
import { beatMixRate, playbackPosition } from '../../shared/playbackTime';

export type SyncStatus = {
  drift: number; // seconds, actual - expected (positive = ahead)
  state: string;
  blocked: boolean; // autoplay blocked: needs a user tap
  expected: number;
};

const TICK_MS = 1000;
const SEEK_COOLDOWN_MS = 3000;
/**
 * Livestream recovery. Reloading a stream lands it on the live edge again, so a stuck stream is
 * reloaded rather than nursed: after LIVE_BROKEN_S when it had been playing and fell into an error
 * or "unstarted" (YouTube raises error 5 mid-stream now and then and stops there), after
 * LIVE_STALL_S of plain buffering. Repeated failures wait longer each time. Time stuck is counted
 * rather than measured against getDuration(): for a stream that value updates in jumps and sits
 * about an hour off.
 */
const LIVE_BROKEN_S = 4;
const LIVE_STALL_S = 25;
const FADE_STEP_MS = 50;
/** Low-shelf cut for the bassline that is not leading during a DJ blend. */
const BASS_CUT_DB = -24;

/**
 * iOS ignores volume changes on embedded players (the hardware buttons own the volume), so a
 * crossfade would just be two songs at full blast. There we cut instead.
 */
const CAN_FADE = !(
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
);

/** One side of the "DJ mixer": a YouTube and a SoundCloud player, one of them active. */
class Deck {
  readonly yt = new YouTubeAdapter();
  readonly sc: SoundCloudAdapter;
  readonly upload: UploadAdapter;
  active: PlayerAdapter | null = null;
  itemId: string | null = null;
  loadedAt = 0;
  lastSeekAt = 0;
  durationReported = false;
  /** Livestream: has it played since loading, since when (ms) has it been stuck, reloads in a row. */
  livePlayed = false;
  liveStuckSince = 0;
  liveRetries = 0;
  startTimer: ReturnType<typeof setTimeout> | null = null;
  rateTimer: ReturnType<typeof setTimeout> | null = null;
  /** AutoMix link: sound from the direct stream, this YouTube player shows the video muted. */
  video = false;
  /** The direct stream URL loaded for `itemId` (it can be dropped mid-track for the embed). */
  audioUrl: string | undefined;
  lastVideoSeekAt = 0;
  /** 0..1, multiplied with the user's volume. */
  gain = 1;
  /** Last applied clock state, to ignore updates that change nothing (e.g. a duration report). */
  appliedStartedAt = 0;
  appliedPausedAt: number | null = null;

  constructor(hidden: HTMLElement) {
    this.sc = new SoundCloudAdapter(hidden);
    this.upload = new UploadAdapter(hidden);
    this.yt.element.classList.add('yt-deck');
  }

  adapterFor(item: QueueItem): PlayerAdapter {
    if (item.source === 'upload' || item.audio) return this.upload;
    return item.source === 'youtube' ? this.yt : this.sc;
  }

  setVideo(on: boolean): void {
    if (this.video && !on) this.yt.stop();
    this.video = on;
    this.yt.setMuted(on);
  }

  clearStart(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    if (this.rateTimer) clearTimeout(this.rateTimer);
    this.rateTimer = null;
  }

  stop(): void {
    this.clearStart();
    this.active?.stop();
    this.active = null;
    this.itemId = null;
    this.audioUrl = undefined;
    this.setVideo(false);
    this.yt.element.style.opacity = '0';
  }
}

/**
 * Keeps the local embedded players aligned with the room's server clock.
 * The server owns `startedAt`; the expected playhead is (serverNow - startedAt).
 *
 * AutoMix: two decks. When the server announces a track with `mix` (the previous one fading out),
 * the playing deck keeps going and fades down while the other deck loads the new track and fades
 * up from its `startedAt`: volume on an equal-power curve, and the stage video cross-dissolves.
 */
export class SyncEngine {
  /** Host element for the stage screen (CSS3D): both decks' YouTube players stacked. */
  readonly screenElement: HTMLDivElement;
  status: SyncStatus = { drift: 0, state: 'idle', blocked: false, expected: 0 };
  onStatus: ((s: SyncStatus) => void) | null = null;
  onReportDuration: ((itemId: string, duration: number) => void) | null = null;
  onReportError: ((itemId: string, code: string) => void) | null = null;

  private readonly decks: [Deck, Deck];
  private cur = 0;
  /** The deck fading out, and when (server ms) / for how long. */
  private out: { deck: Deck; start: number; ms: number; timeline: Pick<Playback, 'startedAt' | 'pausedAt' | 'beatMix'> } | null = null;
  private lastNudge = 0;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private playback: Playback | null = null;
  private volume = 80;
  private sessionGain = 1;
  private sessionFade: ReturnType<typeof setInterval> | null = null;
  private pendingSession: Playback | null = null;
  private tickTimer: ReturnType<typeof setInterval>;
  private enabled = false;
  private audioContext: AudioContext | undefined;

  constructor(
    private readonly clock: ClockSync,
    hiddenContainer: HTMLElement,
  ) {
    this.decks = [new Deck(hiddenContainer), new Deck(hiddenContainer)];
    this.screenElement = document.createElement('div');
    this.screenElement.className = 'yt-screen';
    for (const deck of this.decks) {
      this.screenElement.appendChild(deck.yt.element);
      deck.yt.element.style.opacity = '0';
      for (const adapter of [deck.yt, deck.sc, deck.upload]) {
        adapter.onError = (code) => {
          const id = this.playback?.item?.id;
          if (id && deck === this.deck && adapter === deck.active) this.onReportError?.(id, code);
        };
      }
    }
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
  }

  /** The deck playing the current track. */
  private get deck(): Deck {
    return this.decks[this.cur];
  }

  private get otherDeck(): Deck {
    return this.decks[1 - this.cur];
  }

  /** True while two tracks are audible together. */
  get mixing(): boolean {
    return !!this.out;
  }

  /** Call from a user gesture (the "join" click) so the browser allows audio. */
  enable(): void {
    this.enabled = true;
    if (typeof AudioContext !== 'undefined' && !this.audioContext) {
      this.audioContext = new AudioContext();
      for (const deck of this.decks) deck.upload.connect(this.audioContext);
    }
    void this.audioContext?.resume().catch(() => {});
    if (this.playback) this.apply(this.playback);
  }

  /** Retry playback from a user gesture when the browser blocked autoplay. */
  unblock(): void {
    void this.audioContext?.resume().catch(() => {});
    this.status = { ...this.status, blocked: false };
    this.deck.itemId = null;
    if (this.playback) this.apply(this.playback);
    this.deck.active?.play();
  }

  expectedPosition(pb: Playback | null = this.playback): number {
    if (!pb?.item || pb.item.live) return 0; // a stream has no shared position
    return playbackPosition(pb, this.clock.now());
  }

  apply(pb: Playback): void {
    if (this.pendingSession) {
      this.pendingSession = pb;
      return;
    }
    this.playback = pb;
    if (!this.enabled) return;

    const item = pb.item;
    if (!item) {
      this.endMix();
      this.deck.stop();
      this.emit({ state: 'idle', drift: 0, blocked: false, expected: 0 });
      return;
    }

    const deck = this.deck;
    if (deck.itemId === item.id && deck.audioUrl === item.audio) {
      this.applySame(deck, pb);
      if (!pb.mix) this.endMix(); // paused / seeked mid-mix: drop the outgoing track
      return;
    }

    const mix = pb.mix;
    if (mix && pb.pausedAt === null && deck.itemId === mix.item.id && deck.active) {
      // AutoMix: the playing deck becomes the outgoing one; the other deck takes the new track.
      this.endMix();
      const incoming = this.otherDeck;
      incoming.stop();
      this.out = { deck, start: pb.startedAt, ms: mix.fadeMs, timeline: { startedAt: mix.startedAt, pausedAt: null, beatMix: mix.beatMix } };
      this.cur = 1 - this.cur;
      this.setGain(incoming, this.canFade(pb) ? 0 : 1);
      this.load(incoming, pb);
      this.startFade();
      return;
    }

    // Hard cut (first track, skip, late join…).
    this.endMix();
    this.otherDeck.stop();
    const adapter = deck.adapterFor(item);
    if (deck.active && deck.active !== adapter) deck.active.stop();
    this.setGain(deck, 1);
    this.load(deck, pb);
  }

  switchSession(playback: Playback): void {
    if (this.sessionFade) clearInterval(this.sessionFade);
    this.pendingSession = playback;
    const started = performance.now();
    const initial = this.sessionGain;
    this.sessionFade = setInterval(() => {
      const elapsed = performance.now() - started;
      if (elapsed < 100) this.sessionGain = initial * (1 - elapsed / 100);
      else {
        if (this.pendingSession) {
          const next = this.pendingSession;
          this.pendingSession = null;
          this.sessionGain = 0;
          this.apply(next);
        }
        this.sessionGain = Math.min(1, (elapsed - 100) / 200);
      }
      this.setVolume(this.volume);
      if (this.sessionGain === 1 && !this.pendingSession && this.sessionFade) {
        clearInterval(this.sessionFade);
        this.sessionFade = null;
      }
    }, 25);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    for (const d of this.decks) this.setGain(d, d.gain);
  }

  // ---------- decks ----------

  private load(deck: Deck, pb: Playback): void {
    const item = pb.item!;
    const adapter = deck.adapterFor(item);
    deck.clearStart();
    deck.active = adapter;
    deck.itemId = item.id;
    deck.audioUrl = item.audio;
    deck.setVideo(adapter === deck.upload && item.source === 'youtube');
    deck.loadedAt = performance.now();
    deck.durationReported = false;
    deck.appliedStartedAt = pb.startedAt;
    deck.appliedPausedAt = pb.pausedAt;
    this.showVideo(deck, this.out ? 0 : 1);
    if (item.live) {
      // Everyone joins at the live edge; no shared clock to wait for.
      deck.livePlayed = false;
      deck.liveStuckSince = 0;
      deck.liveRetries = 0;
      adapter.load(item, 0, true);
      return;
    }
    const expected = this.expectedPosition(pb);
    const paused = pb.pausedAt !== null;
    if (!paused && expected < 0) {
      adapter.load(item, pb.beatMix?.cue ?? 0, false);
      if (deck.video) deck.yt.load(item, pb.beatMix?.cue ?? 0, false);
      deck.startTimer = setTimeout(() => {
        deck.startTimer = null;
        if (adapter === deck.upload && this.clock.now() > pb.startedAt + 50) {
          adapter.seek(this.expectedPosition(pb));
        }
        adapter.play();
        if (deck.video) deck.yt.play();
      }, -expected * 1000);
    } else {
      adapter.load(item, Math.max(0, expected), !paused);
      if (deck.video) deck.yt.load(item, Math.max(0, expected), !paused);
    }
    this.applyUploadRate(deck, pb);
  }

  /** Same track, new clock state: pause / resume / seek. */
  private applySame(deck: Deck, pb: Playback): void {
    const adapter = deck.active;
    if (!adapter) return;
    if (deck.appliedStartedAt === pb.startedAt && deck.appliedPausedAt === pb.pausedAt) return; // e.g. duration arrived
    if (pb.item?.live) return; // streams are never paused or seeked
    deck.appliedStartedAt = pb.startedAt;
    deck.appliedPausedAt = pb.pausedAt;
    deck.clearStart();
    this.applyUploadRate(deck, pb);
    const expected = this.expectedPosition(pb);
    const targets = deck.video ? [adapter, deck.yt] : [adapter];
    for (const a of targets) {
      if (pb.pausedAt !== null) {
        a.pause();
        a.seek(Math.max(0, expected));
      } else if (expected < 0) {
        a.pause();
        a.seek(pb.beatMix?.cue ?? 0);
      } else {
        a.seek(expected);
        a.play();
      }
    }
    if (pb.pausedAt === null && expected < 0) {
      deck.startTimer = setTimeout(() => { for (const a of targets) a.play(); }, -expected * 1000);
    }
  }

  private setGain(deck: Deck, gain: number): void {
    deck.gain = gain;
    const v = Math.round(this.volume * gain * this.sessionGain);
    deck.yt.setVolume(v);
    deck.sc.setVolume(v);
    deck.upload.setVolume(this.volume * gain * this.sessionGain);
  }

  private applyUploadRate(deck: Deck, pb: Playback): void {
    if (deck.active !== deck.upload) return;
    // The sync loop follows the glide from here (every tick, and every 250 ms during a fade).
    deck.upload.setRate(this.uploadBaseRate(pb));
  }

  /** The direct deck's nominal rate now: the beat-mix stretch, its glide back, then 1. */
  private uploadBaseRate(pb: Pick<Playback, 'startedAt' | 'beatMix'>): number {
    return beatMixRate(pb.beatMix, (this.clock.now() - pb.startedAt) / 1000);
  }

  /**
   * Keep a direct-audio deck on the shared clock without audible jumps: speed up or slow down a
   * little in proportion to the drift (pitch preserved), and seek only when it is far off.
   */
  private nudgeUpload(deck: Deck, expected: number, base: number): void {
    const drift = deck.upload.currentTime() - expected;
    const now = performance.now();
    if (Math.abs(drift) > 0.25 && now - deck.lastSeekAt > SEEK_COOLDOWN_MS) {
      deck.upload.seek(expected);
      deck.lastSeekAt = now;
      deck.upload.setRate(base);
    } else if (Math.abs(drift) > 0.01) {
      deck.upload.setRate(base * (1 - Math.max(-0.05, Math.min(0.05, drift))));
    } else {
      deck.upload.setRate(base);
    }
  }

  private canFade(pb: Playback): boolean {
    const direct = (item: QueueItem | undefined) => item?.source === 'upload' || !!item?.audio;
    return CAN_FADE || (!!this.audioContext && direct(pb.item ?? undefined) && direct(pb.mix?.item));
  }

  private showVideo(deck: Deck, alpha: number): void {
    deck.yt.element.style.opacity = deck.active === deck.yt || deck.video ? String(alpha) : '0';
  }

  // ---------- crossfade ----------

  private startFade(): void {
    if (this.fadeTimer) clearInterval(this.fadeTimer);
    this.fadeTimer = setInterval(() => this.fadeStep(), FADE_STEP_MS);
    this.fadeStep();
  }

  private fadeStep(): void {
    const out = this.out;
    if (!out) return;
    const now = this.clock.now();
    const u = Math.min(1, Math.max(0, (now - out.start) / out.ms));
    if (!this.playback || !this.canFade(this.playback)) {
      // Cut on the first beat of the new track instead.
      if (now >= out.start) this.endMix();
      return;
    }
    // Beat-matched overlaps need both decks on the shared clock to within a few ms.
    if (now - this.lastNudge >= 250) {
      this.lastNudge = now;
      const deck = this.deck;
      if (deck.active === deck.upload && deck.upload.state() === 'playing') {
        this.nudgeUpload(deck, this.expectedPosition(this.playback), this.uploadBaseRate(this.playback));
      }
      if (out.deck.active === out.deck.upload && out.deck.upload.state() === 'playing') {
        this.nudgeUpload(out.deck, playbackPosition(out.timeline, now), this.uploadBaseRate(out.timeline));
      }
    }
    const swap = this.playback.beatMix?.swap;
    if (swap !== undefined && swap * 1000 < out.ms) {
      // DJ blend: the new track rises with its bass cut while the old one plays on; on the swap
      // downbeat the basslines trade places (over ~0.4 s), then the old track fades away.
      const w = (swap * 1000) / out.ms;
      const k = Math.min(1, Math.max(0, (now - out.start - swap * 1000) / 400 + 0.5));
      this.setGain(this.deck, u < w ? Math.sin(((u / w) * Math.PI) / 2) : 1);
      this.setGain(out.deck, u < w ? 1 : Math.cos((((u - w) / (1 - w)) * Math.PI) / 2));
      this.deck.upload.setBass(BASS_CUT_DB * (1 - k));
      out.deck.upload.setBass(BASS_CUT_DB * k);
    } else {
      // Equal-power curve: the sum stays about as loud as one track all the way through.
      this.setGain(out.deck, Math.cos((u * Math.PI) / 2));
      this.setGain(this.deck, Math.sin((u * Math.PI) / 2));
    }
    this.showVideo(out.deck, 1 - u);
    this.showVideo(this.deck, u);
    if (u >= 1) this.endMix();
  }

  private endMix(): void {
    if (this.fadeTimer) clearInterval(this.fadeTimer);
    this.fadeTimer = null;
    const out = this.out;
    if (!out) return;
    this.out = null;
    out.deck.stop();
    this.setGain(out.deck, 1);
    this.setGain(this.deck, 1);
    out.deck.upload.setBass(0);
    this.deck.upload.setBass(0);
    this.showVideo(this.deck, 1);
  }

  // ---------- drift correction ----------

  private tick(): void {
    const pb = this.playback;
    const deck = this.deck;
    const adapter = deck.active;
    if (!this.enabled || !pb?.item || !adapter) return;

    const state = adapter.state();
    const duration = adapter.duration();
    if (pb.item.live) {
      this.tickLive(deck, adapter, pb.item, state);
      return;
    }
    if (!deck.durationReported && duration > 0 && pb.duration === null) {
      deck.durationReported = true;
      this.onReportDuration?.(pb.item.id, duration);
    }

    const expected = this.expectedPosition(pb);
    const paused = pb.pausedAt !== null;
    const sinceLoad = performance.now() - deck.loadedAt;
    if (deck.video) this.followVideo(deck, expected, paused || expected < 0);

    if (paused || expected < 0) {
      if (state === 'playing') adapter.pause();
      this.emit({ state, drift: 0, blocked: false, expected: Math.max(0, expected) });
      return;
    }

    const limit = pb.duration ?? (duration || Infinity);
    if (expected >= limit - 0.5) {
      this.emit({ state, drift: 0, blocked: false, expected });
      return; // waiting for the server to advance
    }

    // Should be playing but is not: retry, and after a few seconds ask the user for a tap.
    if (state === 'paused' || state === 'ended' || (state === 'loading' && sinceLoad > 4000)) {
      if (adapter === deck.upload) adapter.seek(expected);
      adapter.play();
      const blocked = sinceLoad > 3000;
      this.emit({ state, drift: 0, blocked, expected });
      return;
    }
    if (state !== 'playing') {
      this.emit({ state, drift: 0, blocked: false, expected });
      return;
    }

    const actual = adapter.currentTime();
    const drift = actual - expected;
    const abs = Math.abs(drift);
    const now = performance.now();

    if (adapter === deck.yt) {
      if (abs > 0.6 && now - deck.lastSeekAt > SEEK_COOLDOWN_MS) {
        deck.yt.setRate(1);
        adapter.seek(expected + 0.15); // seeking costs a little; land slightly ahead
        deck.lastSeekAt = now;
      } else if (abs > 0.12 && abs <= 0.6) {
        if (!deck.yt.setRate(drift > 0 ? 0.95 : 1.05) && abs > 0.35 && now - deck.lastSeekAt > SEEK_COOLDOWN_MS) {
          adapter.seek(expected + 0.15);
          deck.lastSeekAt = now;
        }
      } else {
        deck.yt.setRate(1);
      }
    } else if (adapter === deck.upload) {
      if (this.audioContext?.state !== 'running' && sinceLoad > 3000) {
        this.emit({ state, drift, blocked: true, expected });
        return;
      }
      this.nudgeUpload(deck, expected, this.uploadBaseRate(pb));
    } else if (abs > 0.8 && now - deck.lastSeekAt > SEEK_COOLDOWN_MS) {
      adapter.seek(expected + 0.05);
      deck.lastSeekAt = now;
    }

    this.emit({ state, drift, blocked: false, expected });
  }

  /** The muted stage video loosely follows the audio clock (picture only: a few frames is fine). */
  private followVideo(deck: Deck, expected: number, stopped: boolean): void {
    const yt = deck.yt;
    const state = yt.state();
    if (stopped) {
      if (state === 'playing') yt.pause();
      return;
    }
    if (state === 'paused' || state === 'ended') {
      yt.play();
      return;
    }
    if (state !== 'playing') return;
    const now = performance.now();
    if (Math.abs(yt.currentTime() - expected) > 0.8 && now - deck.lastVideoSeekAt > 5000) {
      yt.seek(expected + 0.15);
      deck.lastVideoSeekAt = now;
    }
  }

  /**
   * A livestream: keep it playing and near its live edge. Viewers end up a few seconds apart
   * (YouTube picks each one's latency); a shared clock cannot fix that, so nothing tries to.
   * When the stream ends the player stops on 'ended' and the server moves on after it checks.
   */
  private tickLive(deck: Deck, adapter: PlayerAdapter, item: QueueItem, state: string): void {
    const now = performance.now();
    const sinceLoad = now - deck.loadedAt;
    if (state === 'playing' || state === 'ended') {
      if (state === 'playing') {
        deck.livePlayed = true;
        deck.liveRetries = 0;
      }
      deck.liveStuckSince = 0;
      this.emit({ state, drift: 0, blocked: false, expected: 0 });
      return;
    }
    if (sinceLoad < 4000) {
      this.emit({ state, drift: 0, blocked: false, expected: 0 });
      return; // still starting up
    }
    deck.liveStuckSince ||= now;
    const broken = deck.livePlayed && state !== 'buffering';
    const wait = (broken ? LIVE_BROKEN_S : LIVE_STALL_S) * 1000 * 2 ** Math.min(deck.liveRetries, 3);
    if (now - deck.liveStuckSince > wait) {
      deck.liveRetries++;
      deck.liveStuckSince = 0;
      deck.loadedAt = now;
      adapter.load(item, 0, true);
      this.emit({ state: 'loading', drift: 0, blocked: false, expected: 0 });
      return;
    }
    // Never started (autoplay blocked?): retry, and ask for a tap. Once it has played, a stop is a
    // glitch, not the browser: no tap prompt, the reload above deals with it.
    const stuck = state === 'paused' || state === 'loading';
    if (stuck) adapter.play();
    this.emit({ state, drift: 0, blocked: stuck && !deck.livePlayed && sinceLoad > 3000, expected: 0 });
  }

  private emit(s: SyncStatus): void {
    this.status = s;
    this.onStatus?.(s);
  }

  dispose(): void {
    clearInterval(this.tickTimer);
    this.endMix();
    for (const d of this.decks) {
      d.stop();
      d.sc.dispose();
    }
    void this.audioContext?.close().catch(() => {});
  }
}
