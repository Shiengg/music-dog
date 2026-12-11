import type { Playback, QueueItem, Votes } from '../../shared/protocol';
import { sourceLabel } from '../../shared/media';
import { YouTubeAdapter } from '../media/YouTubeAdapter';
import { fmt, proxied } from '../world/StageScreen';

/** Chrome / Edge desktop (116+): an always-on-top window we can put our own DOM in. */
type DocumentPiP = { requestWindow(opts?: { width?: number; height?: number }): Promise<Window>; window: Window | null };
declare global {
  interface Window {
    documentPictureInPicture?: DocumentPiP;
  }
}

export type MiniPlayerActions = {
  voteSkip(): void;
  togglePause(): void;
  skip(): void;
  mixNow(): void;
  volume(v: number): void;
  /** Server-synced clock (ms). */
  now(): number;
};

export type MiniPlayerView = {
  playback: Playback;
  votes: Votes;
  selfId: string;
  canControl: boolean;
  queueLength: number;
  mixing: boolean;
  volume: number;
};

const CSS = `
html, body { margin: 0; height: 100%; background: #120a1a; color: #fff; overflow: hidden; }
body { font-family: 'Be Vietnam Pro', 'Segoe UI', system-ui, sans-serif; }
.mp { display: flex; flex-direction: column; height: 100vh; }
.mp-video { position: relative; flex: 1; min-height: 0; background: #000; overflow: hidden; }
[hidden] { display: none !important; }
.mp-frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; pointer-events: none; background: #000; }
.mp-art { position: absolute; inset: 0; background: center / cover no-repeat; filter: saturate(1.1); }
.mp-art::after { content: ''; position: absolute; inset: 0; background: linear-gradient(transparent 55%, rgba(0,0,0,.55)); }
.mp-idle { position: absolute; inset: 0; display: grid; place-items: center; text-align: center; padding: 12px;
  color: rgba(255,255,255,.7); font-weight: 600; background: radial-gradient(circle at 50% 40%, #3a1747, #120a1a 70%); }
.mp-mixing { position: absolute; top: 8px; right: 8px; padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 800;
  background: rgba(255,79,163,.9); letter-spacing: .04em; }
.mp-panel { padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 6px; background: #1a1022; }
.mp-title-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.mp-title { font-weight: 700; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp-sub { font-size: 12px; opacity: .65; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp-progress { display: flex; align-items: center; gap: 8px; font-size: 11px; font-variant-numeric: tabular-nums; opacity: .85; }
.mp-bar { flex: 1; height: 4px; border-radius: 4px; background: rgba(255,255,255,.15); overflow: hidden; }
.mp-bar i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, #ff4fa3, #ffb36b); }
.mp-ctrls { display: flex; align-items: center; gap: 6px; }
.mp-ctrls button { display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 10px; border-radius: 9px;
  border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.07); color: #fff; font: inherit; font-size: 12px;
  font-weight: 600; cursor: pointer; white-space: nowrap; }
.mp-ctrls button:hover { background: rgba(255,79,163,.3); }
.mp-ctrls button[hidden] { display: none; }
.mp-ctrls button.on { background: #ff4fa3; border-color: #ff4fa3; }
.mp-ctrls button:disabled { opacity: .4; cursor: default; }
.mp-vol { flex: 1; min-width: 50px; accent-color: #ff4fa3; }
.src { font-size: 10px; font-weight: 800; padding: 2px 5px; border-radius: 4px; flex: none; }
.src.youtube { background: #ff0033; } .src.soundcloud { background: #ff5500; } .src:empty { display: none; }
@media (max-height: 200px) { .mp-panel { display: none; } }
`;

/**
 * "Cửa sổ nổi": the current track in an always-on-top window (Document Picture-in-Picture), like
 * YouTube's PiP. Audio keeps coming from the main tab; here a *muted* YouTube player mirrors the
 * room clock (SoundCloud shows the artwork), with the usual controls.
 */
export class MiniPlayer {
  readonly supported = typeof window.documentPictureInPicture?.requestWindow === 'function';
  onChange: ((open: boolean) => void) | null = null;

  private win: Window | null = null;
  private yt: YouTubeAdapter | null = null;
  /** Same-origin page inside the PiP window that hosts the muted YouTube mirror. */
  private frame: HTMLIFrameElement | null = null;
  private els: Record<string, HTMLElement> = {};
  private view: MiniPlayerView | null = null;
  /** What the window shows: during an AutoMix lead-in, still the outgoing track. */
  private shown: { item: QueueItem; startedAt: number; pausedAt: number | null } | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSeekAt = 0;

  constructor(private readonly actions: MiniPlayerActions) {}

  get isOpen(): boolean {
    return !!this.win;
  }

  /** Must run inside a click handler (the API needs a user gesture). */
  async toggle(): Promise<void> {
    if (this.win) {
      this.win.close();
      return;
    }
    const pip = window.documentPictureInPicture;
    if (!pip) return;
    const win = await pip.requestWindow({ width: 420, height: 340 });
    this.win = win;
    this.build(win);
    win.addEventListener('pagehide', () => this.closed(), { once: true });
    this.shown = null;
    if (this.view) this.update(this.view);
    this.onChange?.(true);
  }

  update(view: MiniPlayerView): void {
    this.view = view;
    if (!this.win) return;
    const { playback: pb, votes, selfId, canControl, queueLength } = view;
    const e = this.els;

    // AutoMix: keep showing the outgoing track until the new one actually starts.
    const now = this.actions.now();
    const target =
      pb.mix && pb.pausedAt === null && now < pb.startedAt
        ? { item: pb.mix.item, startedAt: pb.mix.startedAt, pausedAt: null }
        : pb.item
          ? { item: pb.item, startedAt: pb.startedAt, pausedAt: pb.pausedAt }
          : null;
    if (target?.item.id !== this.shown?.item.id) this.show(target);
    else if (target && this.shown && (target.startedAt !== this.shown.startedAt || target.pausedAt !== this.shown.pausedAt)) {
      this.shown = target;
      this.syncVideo(true);
    }

    const paused = pb.pausedAt !== null;
    (e.toggle as HTMLButtonElement).hidden = !canControl || !pb.item || !!pb.item.live;
    e.toggle.textContent = paused ? '▶ Phát' : '⏸ Dừng';
    (e.skip as HTMLButtonElement).hidden = !canControl || !pb.item;
    (e.mix as HTMLButtonElement).hidden = !canControl;
    (e.mix as HTMLButtonElement).disabled = !pb.item || !!pb.item.live || paused || queueLength === 0 || view.mixing;
    const vote = e.vote as HTMLButtonElement;
    vote.hidden = canControl || !pb.item;
    vote.textContent = `⏭ Bỏ qua ${votes.count}/${votes.needed}`;
    vote.classList.toggle('on', votes.voters.includes(selfId));
    e.mixing.hidden = !view.mixing;
    const vol = e.vol as HTMLInputElement;
    if (this.win.document.activeElement !== vol) vol.value = String(view.volume);
  }

  /** ~4 Hz from the app: progress bar + keep the mirror in sync. */
  tick(): void {
    if (!this.win || !this.view) return;
    this.update(this.view);
    const s = this.shown;
    if (s?.item.live) {
      this.els.pos.textContent = '🔴 TRỰC TIẾP';
      this.els.dur.textContent = '';
      this.els.fill.style.width = '100%';
      this.syncVideo(false);
      return;
    }
    const pos = s ? this.position(s) : 0;
    const dur = s && this.view.playback.item?.id === s.item.id ? (this.view.playback.duration ?? 0) : (this.yt?.duration() ?? 0);
    this.els.pos.textContent = fmt(Math.max(0, pos));
    this.els.dur.textContent = dur ? fmt(dur) : '--:--';
    this.els.fill.style.width = dur ? `${Math.min(100, (Math.max(0, pos) / dur) * 100)}%` : '0%';
    this.syncVideo(false);
  }

  // ---------- internals ----------

  private position(s: { startedAt: number; pausedAt: number | null }): number {
    return s.pausedAt !== null ? s.pausedAt : (this.actions.now() - s.startedAt) / 1000;
  }

  private show(target: { item: QueueItem; startedAt: number; pausedAt: number | null } | null): void {
    this.shown = target;
    const e = this.els;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    e.art.hidden = true;
    e.idle.hidden = true;
    if (this.frame) this.frame.style.visibility = 'hidden';
    if (!target) {
      this.yt?.stop();
      e.idle.hidden = false;
      e.title.textContent = 'Chưa phát bài nào';
      e.sub.textContent = 'Tìm bài hoặc dán link vào hàng đợi trong phòng để bắt đầu';
      e.src.textContent = '';
      e.src.className = 'src';
      return;
    }
    const { item } = target;
    e.title.textContent = item.title;
    e.sub.textContent = `${item.author ?? ''}${item.author ? ' · ' : ''}${item.addedByName} chọn`;
    e.src.textContent = sourceLabel(item.source).toUpperCase();
    e.src.className = `src ${item.source}`;
    this.win!.document.title = `${item.title} — Lounge`;
    if (item.source === 'youtube') {
      if (this.frame) this.frame.style.visibility = 'visible';
      this.syncVideo(true);
    } else {
      this.yt?.stop();
      const art = proxied(item.thumbnail);
      e.art.style.backgroundImage = art ? `url("${new URL(art, location.href).href}")` : '';
      e.art.hidden = false;
    }
  }

  /** Keep the muted mirror on the room clock (loose: it is only pictures). */
  private syncVideo(force: boolean): void {
    const s = this.shown;
    const yt = this.yt;
    if (!s || !yt || s.item.source !== 'youtube') return;
    const state = yt.state();
    if (s.item.live) {
      // A stream: just keep the mirror playing at its live edge.
      if (force || state === 'idle' || state === 'error') yt.load(s.item, 0, true);
      else if (state === 'paused') yt.play();
      return;
    }
    const expected = this.position(s);
    const paused = s.pausedAt !== null;
    if (force || state === 'idle') {
      if (this.startTimer) clearTimeout(this.startTimer);
      this.startTimer = null;
      if (!paused && expected < 0) {
        yt.load(s.item, 0, false);
        this.startTimer = setTimeout(() => yt.play(), -expected * 1000);
      } else yt.load(s.item, Math.max(0, expected), !paused);
      this.lastSeekAt = performance.now();
      return;
    }
    if (paused || expected < 0) {
      if (state === 'playing') yt.pause();
      return;
    }
    if (state === 'paused' || state === 'ended') yt.play();
    if (state === 'playing' && Math.abs(yt.currentTime() - expected) > 1 && performance.now() - this.lastSeekAt > 4000) {
      yt.seek(expected + 0.2);
      this.lastSeekAt = performance.now();
    }
  }

  private build(win: Window): void {
    const doc = win.document;
    // Fonts + shared tokens from the app, then our own layout.
    for (const sheet of [...document.styleSheets]) {
      try {
        const style = doc.createElement('style');
        style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
        doc.head.appendChild(style);
      } catch {
        if (!sheet.href) continue;
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        doc.head.appendChild(link);
      }
    }
    const style = doc.createElement('style');
    style.textContent = CSS;
    doc.head.appendChild(style);
    doc.title = 'Lounge';

    const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (text) el.textContent = text;
      return el;
    };
    const root = h('div', 'mp');
    const video = h('div', 'mp-video');
    // The PiP document is about:blank (no referrer → YouTube error 153), so the player lives in a
    // small page from our own origin; it is same-origin, so we drive it directly.
    const frame = h('iframe', 'mp-frame');
    frame.src = new URL('/yt-frame.html', location.href).href;
    frame.style.visibility = 'hidden';
    frame.addEventListener(
      'load',
      () => {
        const fw = frame.contentWindow;
        if (!fw || this.win !== win) return;
        this.yt = new YouTubeAdapter({ win: fw, muted: true });
        fw.document.body.appendChild(this.yt.element);
        const s = this.shown;
        if (s?.item.source === 'youtube') {
          frame.style.visibility = 'visible';
          this.syncVideo(true);
        }
      },
      { once: true },
    );
    this.frame = frame;
    const art = h('div', 'mp-art');
    const idle = h('div', 'mp-idle', 'Chưa phát bài nào');
    const mixing = h('div', 'mp-mixing', '🔀 AUTOMIX');
    video.append(frame, art, idle, mixing);

    const panel = h('div', 'mp-panel');
    const titleRow = h('div', 'mp-title-row');
    const src = h('span', 'src');
    const title = h('div', 'mp-title');
    titleRow.append(src, title);
    const sub = h('div', 'mp-sub');
    const progress = h('div', 'mp-progress');
    const pos = h('span', '', '0:00');
    const bar = h('div', 'mp-bar');
    const fill = h('i');
    bar.appendChild(fill);
    const dur = h('span', '', '0:00');
    progress.append(pos, bar, dur);

    const ctrls = h('div', 'mp-ctrls');
    const btn = (text: string, title: string, fn: () => void) => {
      const b = h('button', '', text);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    const toggle = btn('⏸ Dừng', 'Dừng / phát cho cả phòng', () => this.actions.togglePause());
    const skip = btn('⏭', 'Chuyển bài', () => this.actions.skip());
    const mix = btn('🔀 Mix', 'Mix sang bài tiếp theo ngay', () => this.actions.mixNow());
    const vote = btn('⏭ Bỏ qua', 'Vote bỏ qua bài này', () => this.actions.voteSkip());
    const vol = h('input', 'mp-vol');
    vol.type = 'range';
    vol.min = '0';
    vol.max = '100';
    vol.title = 'Âm lượng';
    vol.addEventListener('input', () => this.actions.volume(Number(vol.value)));
    ctrls.append(toggle, skip, mix, vote, vol);

    panel.append(titleRow, sub, progress, ctrls);
    root.append(video, panel);
    doc.body.appendChild(root);
    this.els = { art, idle, mixing, src, title, sub, pos, fill, dur, toggle, skip, mix, vote, vol };
  }

  private closed(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    this.yt?.destroy();
    this.yt = null;
    this.frame = null;
    this.win = null;
    this.shown = null;
    this.els = {};
    this.onChange?.(false);
  }
}
