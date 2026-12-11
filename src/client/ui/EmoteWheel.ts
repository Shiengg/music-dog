import { EMOTES, type EmoteId } from '../../shared/protocol';
import { $, el } from './dom';

/** GTA-style action menu: F7 toggles, 1–8 picks, 0 stops, Esc closes. */
export class EmoteWheel {
  private readonly root = $('#emote-wheel');
  private readonly label = $('#wheel-label');

  constructor(
    private readonly onPick: (id: EmoteId | null) => void,
    private readonly canOpen: () => boolean,
  ) {
    const host = $('#wheel-items');
    EMOTES.forEach((e, i) => {
      const b = el('button', `wheel-item${e.loop ? ' loop' : ''}`);
      b.type = 'button';
      b.dataset.emote = e.id;
      b.style.setProperty('--a', `${(i / EMOTES.length) * 360}deg`);
      b.title = e.loop ? `${e.label} (lặp đến khi bạn di chuyển)` : e.label;
      b.append(el('span', 'num', String(i + 1)), el('span', 'icon', e.icon), el('span', 'label', e.label));
      b.addEventListener('click', () => this.pick(e.id));
      b.addEventListener('pointerenter', () => (this.label.textContent = e.label));
      b.addEventListener('focus', () => (this.label.textContent = e.label));
      host.appendChild(b);
    });
    $('#emote-stop').addEventListener('click', () => this.pick(null));
    $('#emote-open').addEventListener('click', () => this.toggle());
    $('#emote-open-mobile').addEventListener('click', () => this.toggle());
    this.root.addEventListener('pointerdown', (e) => {
      if (e.target === this.root) this.close();
    });

    // Capture phase so F7 is handled before anything else (and before the browser's caret-browsing shortcut).
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'F7' || e.code === 'F7') {
          if (this.root.hidden && !this.canOpen()) return;
          e.preventDefault();
          e.stopPropagation();
          this.toggle();
          return;
        }
        if (this.root.hidden) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          this.close();
          return;
        }
        const digit = /^Digit([0-9])$/.exec(e.code)?.[1] ?? /^Numpad([0-9])$/.exec(e.code)?.[1];
        if (digit !== undefined) {
          e.preventDefault();
          const n = Number(digit);
          if (n === 0) this.pick(null);
          else if (EMOTES[n - 1]) this.pick(EMOTES[n - 1].id);
        }
      },
      true,
    );
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  setActive(id: EmoteId | null): void {
    this.root.querySelectorAll<HTMLElement>('.wheel-item').forEach((b) => b.classList.toggle('active', b.dataset.emote === id));
  }

  toggle(): void {
    if (this.root.hidden) this.open();
    else this.close();
  }

  open(): void {
    if (!this.canOpen()) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.label.textContent = 'Chọn động tác';
    this.root.hidden = false;
  }

  close(): void {
    this.root.hidden = true;
  }

  private pick(id: EmoteId | null): void {
    this.onPick(id);
    this.setActive(id);
    this.close();
  }
}
