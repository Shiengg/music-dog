import * as THREE from 'three';
import type { QueueItem } from '../../shared/protocol';
import { SCREEN } from './LoungeScene';

type Mode = 'idle' | 'youtube' | 'art' | 'preview';

const CW = 1280;
const CH = 720;

export function proxied(url: string | null): string | null {
  return url ? `/api/img?u=${encodeURIComponent(url)}` : null;
}

/**
 * The stage display. YouTube video is a real iframe placed with CSS3D *behind* the
 * transparent WebGL canvas; the display mesh "punches a hole" (alpha 0, depth written)
 * so the video shows through while avatars in front still occlude it.
 * SoundCloud / idle states are drawn into a canvas texture instead.
 */
export class StageScreen {
  readonly group = new THREE.Group();
  private readonly display: THREE.Mesh;
  private readonly holeMat = new THREE.MeshBasicMaterial({ color: 0x000000, opacity: 0, blending: THREE.NoBlending });
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly artMat: THREE.MeshBasicMaterial;
  private mode: Mode = 'idle';
  private item: QueueItem | null = null;
  private art: HTMLImageElement | null = null;
  private progress = { pos: 0, dur: 0 };
  private lastDraw = 0;
  private previewTitle = '';
  private previewCaption = '';
  /**
   * The parts of the idle / art picture that do not move (background, blurred cover, titles), drawn
   * once: the 8 Hz redraw then only paints the equaliser and progress on top. The cover blur alone
   * cost several ms per redraw.
   */
  private layer: HTMLCanvasElement | null = null;
  private layerKey = '';
  /** Bumped when web fonts finish loading, so cached text is redrawn in the right face. */
  private fontsVersion = 0;

  constructor(surface = SCREEN) {
    this.canvas.width = CW;
    this.canvas.height = CH;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.artMat = new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false });

    this.display = new THREE.Mesh(new THREE.PlaneGeometry(surface.width, surface.height), this.artMat);
    this.display.name = 'stageDisplay';
    this.group.add(this.display);
    this.group.position.set(surface.x, surface.y, surface.z);

    document.fonts?.addEventListener('loadingdone', () => {
      this.fontsVersion++;
      this.draw(performance.now(), true);
    });
    this.draw(0);
  }

  setItem(item: QueueItem | null): void {
    this.item = item;
    this.art = null;
    this.progress = { pos: 0, dur: 0 };
    if (!item) this.setMode('idle');
    else if (item.source === 'youtube') this.setMode('youtube');
    else {
      this.setMode('art');
      this.loadArt(item);
    }
    this.draw(performance.now(), true);
  }

  setPreview(item: QueueItem | null, title: string, caption = ''): void {
    const changedItem = this.item?.id !== item?.id;
    const entering = this.mode !== 'preview';
    if (!entering && !changedItem && this.previewTitle === title && this.previewCaption === caption) return;
    this.previewTitle = title;
    this.previewCaption = caption;
    this.setMode('preview');
    if (changedItem || entering) {
      this.item = item;
      this.art = null;
      if (item) this.loadArt(item);
    }
    this.draw(performance.now());
  }

  private loadArt(item: QueueItem): void {
    const src = proxied(item.thumbnail);
    if (!src) return;
    const img = new Image();
    img.onload = () => {
      if (this.item?.id !== item.id || (this.mode !== 'art' && this.mode !== 'preview')) return;
      this.art = img;
      this.draw(performance.now());
    };
    img.src = src;
  }

  setProgress(pos: number, dur: number): void {
    this.progress = { pos, dur };
  }

  update(now: number, elapsed: number): void {
    if (this.mode === 'youtube' || this.mode === 'preview') return;
    if (now - this.lastDraw > 120) this.draw(now, false, elapsed);
  }

  private setMode(mode: Mode): void {
    this.mode = mode;
    this.display.material = mode === 'youtube' ? this.holeMat : this.artMat;
  }

  private draw(now: number, _force = false, elapsed = now / 1000): void {
    this.lastDraw = now;
    const g = this.ctx;
    g.save();
    g.clearRect(0, 0, CW, CH);
    if (this.mode === 'preview') this.drawPreview(g);
    else if (this.mode === 'art' && this.item) this.drawArt(g, elapsed);
    else this.drawIdle(g, elapsed);
    g.restore();
    this.texture.needsUpdate = true;
  }

  private drawPreview(g: CanvasRenderingContext2D): void {
    g.fillStyle = '#161023';
    g.fillRect(0, 0, CW, CH);
    if (this.art) {
      g.globalAlpha = 0.38;
      g.drawImage(this.art, 0, 0, CW, CH);
      g.globalAlpha = 1;
    }
    g.fillStyle = '#fff4fa';
    g.textAlign = 'center';
    g.font = '700 82px system-ui, sans-serif';
    g.fillText(this.previewTitle, CW / 2, 296);
    g.font = '600 45px system-ui, sans-serif';
    g.fillText(ellipsis(g, this.item?.title ?? 'Chưa có bài nào', CW - 100), CW / 2, 383);
    g.font = '500 39px system-ui, sans-serif';
    g.fillText(this.previewCaption, CW / 2, 464);
  }

  /** The cached static picture for `key`, painted by `paint` when the key changes. */
  private staticLayer(key: string, paint: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
    key = `${key}|${this.fontsVersion}`;
    if (this.layer && this.layerKey === key) return this.layer;
    const layer = this.layer ?? document.createElement('canvas');
    layer.width = CW; // also clears it
    layer.height = CH;
    const g = layer.getContext('2d')!;
    paint(g);
    this.layer = layer;
    this.layerKey = key;
    return layer;
  }

  private drawIdle(g: CanvasRenderingContext2D, t: number): void {
    // The texts sit above the tallest bar, so painting them first gives the same picture.
    g.drawImage(this.staticLayer('idle', (s) => this.paintIdleStatic(s)), 0, 0);
    // equalizer bars
    const bars = 32;
    const bw = 22;
    const startX = CW / 2 - (bars * (bw + 10)) / 2;
    for (let i = 0; i < bars; i++) {
      const h = 40 + (Math.sin(t * 2 + i * 0.55) * 0.5 + 0.5) * (60 + (i % 5) * 18);
      const grad = g.createLinearGradient(0, 470 - h, 0, 470);
      grad.addColorStop(0, '#ff4fa3');
      grad.addColorStop(1, '#ffb347');
      g.fillStyle = grad;
      g.globalAlpha = 0.55;
      g.fillRect(startX + i * (bw + 10), 470 - h, bw, h);
    }
    g.globalAlpha = 1;
  }

  private paintIdleStatic(g: CanvasRenderingContext2D): void {
    const bg = g.createLinearGradient(0, 0, CW, CH);
    bg.addColorStop(0, '#1a0f2b');
    bg.addColorStop(1, '#3a1435');
    g.fillStyle = bg;
    g.fillRect(0, 0, CW, CH);
    g.fillStyle = '#fff4fa';
    g.textAlign = 'center';
    g.font = '700 64px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    g.fillText('Chưa có bài nào', CW / 2, 200);
    g.font = '500 34px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    g.fillStyle = 'rgba(255,240,250,0.72)';
    g.fillText('Tìm bài hoặc dán link vào hàng đợi để phát', CW / 2, 262);
  }

  private drawArt(g: CanvasRenderingContext2D, t: number): void {
    const item = this.item!;
    g.drawImage(this.staticLayer(`art|${item.id}|${this.art ? 1 : 0}`, (s) => this.paintArtStatic(s, item)), 0, 0);
    const size = 420;
    const ax = 110;
    const ay = 130;
    const tx = ax + size + 70;
    const maxW = CW - tx - 80;

    // progress
    const py = ay + size - 20;
    const { pos, dur } = this.progress;
    g.fillStyle = 'rgba(255,255,255,0.18)';
    roundRect(g, tx, py, maxW, 10, 5);
    g.fill();
    if (dur > 0) {
      g.fillStyle = '#ff7a1a';
      roundRect(g, tx, py, Math.max(10, (maxW * Math.min(pos, dur)) / dur), 10, 5);
      g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.font = '600 26px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'left';
    g.fillText(fmt(pos), tx, py + 50);
    g.textAlign = 'right';
    g.fillText(dur > 0 ? fmt(dur) : '--:--', tx + maxW, py + 50);

    // tiny live equaliser
    for (let i = 0; i < 5; i++) {
      const h = 10 + (Math.sin(t * 6 + i * 1.3) * 0.5 + 0.5) * 26;
      g.fillStyle = '#ff7a1a';
      g.fillRect(tx + 250 + i * 12, ay + 40 - h, 7, h);
    }
  }

  private paintArtStatic(g: CanvasRenderingContext2D, item: QueueItem): void {
    g.fillStyle = '#120a1c';
    g.fillRect(0, 0, CW, CH);
    if (this.art) {
      g.save();
      g.filter = 'blur(40px) saturate(1.4) brightness(0.55)';
      g.drawImage(this.art, -80, -280, CW + 160, CW + 160);
      g.restore();
    }
    const vignette = g.createLinearGradient(0, 0, 0, CH);
    vignette.addColorStop(0, 'rgba(10,5,20,0.25)');
    vignette.addColorStop(1, 'rgba(10,5,20,0.75)');
    g.fillStyle = vignette;
    g.fillRect(0, 0, CW, CH);

    const size = 420;
    const ax = 110;
    const ay = 130;
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.6)';
    g.shadowBlur = 40;
    g.fillStyle = '#2a1a3a';
    roundRect(g, ax, ay, size, size, 18);
    g.fill();
    g.restore();
    if (this.art) {
      g.save();
      roundRect(g, ax, ay, size, size, 18);
      g.clip();
      g.drawImage(this.art, ax, ay, size, size);
      g.restore();
    }

    const tx = ax + size + 70;
    const maxW = CW - tx - 80;
    g.textAlign = 'left';
    g.fillStyle = '#ff7a1a';
    g.font = '700 28px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    g.fillText('SOUNDCLOUD', tx, ay + 40);
    g.fillStyle = '#ffffff';
    g.font = '800 58px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    const lines = wrap(g, item.title, maxW, 3);
    lines.forEach((line, i) => g.fillText(line, tx, ay + 120 + i * 68));
    g.fillStyle = 'rgba(255,255,255,0.72)';
    g.font = '500 34px "Be Vietnam Pro", "Segoe UI", system-ui, sans-serif';
    g.fillText(ellipsis(g, item.author, maxW), tx, ay + 140 + lines.length * 68);
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else line = test;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines) lines[maxLines - 1] = ellipsis(g, lines[maxLines - 1], maxW);
  return lines.map((l) => ellipsis(g, l, maxW));
}

function ellipsis(g: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (g.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

export function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}
