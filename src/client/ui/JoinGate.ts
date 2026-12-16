import * as THREE from 'three';
import {
  ACCESSORY_SLOTS,
  AVATAR_COLOR_NAMES,
  AVATAR_COLORS,
  normalizeLook,
  readableColor,
  type AccessorySlot,
  type AvatarLook,
} from '../../shared/protocol';
import { Avatar } from '../entities/Avatar';
import { $, el } from './dom';

const PROFILE_KEY = 'lounge.profile';
const LABELS: { [S in AccessorySlot]: Record<(typeof ACCESSORY_SLOTS)[S][number], string> } = {
  hat: {
    none: 'Không',
    beanie: '🧶 Mũ len',
    cap: '🧢 Nón kết',
    headphones: '🎧 Tai nghe',
    crown: '👑 Vương miện',
    bucket: '👒 Nón tai bèo',
    cowboy: '🤠 Cao bồi',
    tophat: '🎩 Mũ ảo thuật',
    party: '🥳 Nón tiệc',
    santa: '🎅 Mũ Noel',
    halo: '😇 Hào quang',
    flowers: '🌸 Vòng hoa',
    horns: '😈 Sừng quỷ',
    bow: '🎀 Nơ',
  },
  face: {
    none: 'Không',
    sunglasses: '🕶️ Kính râm',
    round: '👓 Kính tròn',
    hearts: '😍 Kính tim',
    stars: '⭐ Kính sao',
    goggles: '🥽 Kính trượt tuyết',
    mustache: '🥸 Ria mép',
  },
  neck: {
    none: 'Không',
    scarf: '🧣 Khăn quàng',
    chain: '⛓️ Dây chuyền',
    bowtie: '🤵 Nơ cổ',
    tie: '👔 Cà vạt',
    bandana: '🔺 Bandana',
    lei: '🌺 Vòng hoa Hawaii',
  },
  back: {
    none: 'Không',
    backpack: '🎒 Balo',
    wings: '🪽 Cánh thiên thần',
    cape: '🦸 Áo choàng',
    guitar: '🎸 Guitar',
    jetpack: '🚀 Jetpack',
    balloon: '🎈 Bóng bay',
  },
};
const SLOT_ORDER: AccessorySlot[] = ['hat', 'face', 'neck', 'back'];

export type Profile = { name: string; look: AvatarLook };

export function loadProfile(): Profile {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null') as Profile | null;
    if (p && typeof p.name === 'string' && p.look) return { name: p.name, look: normalizeLook(p.look) };
  } catch {
    /* ignore */
  }
  return { name: '', look: { ...randomLook(), hat: 'headphones' } };
}

const pickOne = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

/** A random outfit; extra slots are left empty sometimes so results don't look overloaded. */
export function randomLook(): AvatarLook {
  const maybe = <T,>(list: readonly T[], chance: number): T => (Math.random() < chance ? pickOne(list.slice(1)) : list[0]);
  return {
    color: Math.floor(Math.random() * AVATAR_COLORS.length),
    hat: maybe(ACCESSORY_SLOTS.hat, 0.85),
    face: maybe(ACCESSORY_SLOTS.face, 0.5),
    neck: maybe(ACCESSORY_SLOTS.neck, 0.5),
    back: maybe(ACCESSORY_SLOTS.back, 0.45),
  };
}

/** Name + avatar picker with a small rotating 3D preview; its submit click unlocks audio. */
/** Frame interval of the avatar preview (30 fps). */
const PREVIEW_FRAME_MS = 1000 / 30;

export class JoinGate {
  private readonly root = $('#join');
  private readonly nameInput = $<HTMLInputElement>('#join-name');
  private readonly submit = $<HTMLButtonElement>('#join-submit');
  private profile = loadProfile();
  private renderer: THREE.WebGLRenderer | null = null;
  private minimal = false;
  private avatar: Avatar | null = null;
  private frame = 0;
  private onJoin: ((p: Profile) => void) | null = null;

  constructor() {
    this.nameInput.value = this.profile.name;
    const colors = $('#color-picker');
    AVATAR_COLORS.forEach((c, i) => {
      const b = el('button', 'swatch');
      b.type = 'button';
      b.style.background = c;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', AVATAR_COLOR_NAMES[i] ?? `Màu ${i + 1}`);
      b.title = AVATAR_COLOR_NAMES[i] ?? '';
      b.addEventListener('click', () => this.setLook({ ...this.profile.look, color: i }));
      colors.appendChild(b);
    });
    for (const slot of SLOT_ORDER) {
      const row = $(`#${slot}-picker`);
      for (const id of ACCESSORY_SLOTS[slot]) {
        const b = el('button', 'chip', (LABELS[slot] as Record<string, string>)[id]);
        b.type = 'button';
        b.dataset.slot = slot;
        b.dataset.item = id;
        if (slot === 'hat') b.dataset.hat = id;
        b.setAttribute('role', 'radio');
        b.addEventListener('click', () => this.setLook({ ...this.profile.look, [slot]: id }));
        row.appendChild(b);
      }
    }
    $('#look-random').addEventListener('click', () => this.setLook(randomLook(), true));
    $<HTMLFormElement>('#join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = this.nameInput.value.trim();
      if (!name) {
        this.nameInput.focus();
        return;
      }
      this.profile = { ...this.profile, name };
      localStorage.setItem(PROFILE_KEY, JSON.stringify(this.profile));
      this.onJoin?.(this.profile);
    });
  }

  show(roomId: string, onJoin: (p: Profile) => void): void {
    this.onJoin = onJoin;
    $('#join-room-code').textContent = roomId;
    this.root.hidden = false;
    this.setError('');
    if (!this.minimal) this.startPreview();
    this.setLook(this.profile.look, true);
    setTimeout(() => {
      if (!this.root.hidden && !this.root.contains(document.activeElement)) {
        (this.nameInput.value ? this.submit : this.nameInput).focus();
      }
    }, 50);
  }

  hide(): void {
    this.root.hidden = true;
    this.stopPreview();
  }

  setMinimal(minimal: boolean): void {
    this.minimal = minimal;
    if (minimal) this.stopPreview();
    else if (!this.root.hidden) this.startPreview();
  }

  setBusy(busy: boolean, label = 'Đang vào…'): void {
    this.submit.disabled = busy;
    this.submit.textContent = busy ? label : 'Vào phòng';
  }

  /** Locked room: ask for the password (and keep what was typed). */
  needPassword(msg: string): void {
    const field = $('#join-pass-field');
    const first = field.hidden;
    field.hidden = false;
    this.setError(first ? '' : msg);
    if (first) $('#join-error').textContent = '🔒 ' + msg;
    const input = $<HTMLInputElement>('#join-pass');
    input.focus();
    input.select();
  }

  password(): string {
    return $('#join-pass-field').hidden ? '' : $<HTMLInputElement>('#join-pass').value.trim();
  }

  setError(msg: string): void {
    $('#join-error').textContent = msg;
  }

  private setLook(look: AvatarLook, reveal = false): void {
    this.profile = { ...this.profile, look };
    document.querySelectorAll<HTMLElement>('#color-picker .swatch').forEach((b, i) => {
      b.setAttribute('aria-checked', String(i === look.color));
    });
    document.querySelectorAll<HTMLElement>('.chip[data-slot]').forEach((b) => {
      const on = look[b.dataset.slot as AccessorySlot] === b.dataset.item;
      b.setAttribute('aria-checked', String(on));
      // Keep the chosen chip visible in its scrolling row (after a random pick or on open).
      if (on && reveal) {
        const row = b.parentElement!;
        row.scrollTo({ left: b.offsetLeft - row.offsetLeft - 8, behavior: 'smooth' });
      }
    });
    document.documentElement.style.setProperty('--pick', readableColor(AVATAR_COLORS[look.color]));
    this.avatar?.setLook(look);
  }

  private startPreview(): void {
    if (this.renderer) return;
    const canvas = $<HTMLCanvasElement>('#avatar-preview');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(canvas.clientWidth || 240, canvas.clientHeight || 280, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, (canvas.clientWidth || 240) / (canvas.clientHeight || 280), 0.1, 50);
    // Framed with headroom for tall hats (top hat, party hat) and the balloon.
    camera.position.set(0, 1.55, 6.2);
    camera.lookAt(0, 1.2, 0);
    scene.add(new THREE.HemisphereLight('#c9bfff', '#3a1f2a', 1.6));
    const key = new THREE.DirectionalLight('#ffe0c8', 2.4);
    key.position.set(2, 4, 3);
    scene.add(key);
    const rim = new THREE.DirectionalLight('#ff4fa3', 2);
    rim.position.set(-3, 2, -2);
    scene.add(rim);
    const avatar = new Avatar('', this.profile.look);
    scene.add(avatar.root);
    this.avatar = avatar;
    this.renderer = renderer;
    const t0 = performance.now();
    let last = 0;
    const loop = (now = performance.now()) => {
      this.frame = requestAnimationFrame(loop);
      // A small idle preview: 30 fps is plenty, and 120 Hz displays would otherwise draw it 120 times a second.
      if (last && now - last < PREVIEW_FRAME_MS - 2) return;
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 1 / 30;
      last = now;
      const t = (now - t0) / 1000;
      avatar.animate(dt, t, 0, 0);
      avatar.root.rotation.y = Math.PI + Math.sin(t * 0.8) * 0.6; // body faces −z by default
      renderer.render(scene, camera);
    };
    loop();
  }

  private stopPreview(): void {
    cancelAnimationFrame(this.frame);
    this.avatar?.dispose();
    this.avatar = null;
    this.renderer?.dispose();
    if (this.renderer) {
      // dispose() keeps the WebGL context alive; release it so the room has the GPU to itself.
      this.renderer.forceContextLoss();
      // A lost context stays on its canvas, so the next preview needs a fresh element.
      const canvas = this.renderer.domElement;
      canvas.replaceWith(canvas.cloneNode());
    }
    this.renderer = null;
  }
}
