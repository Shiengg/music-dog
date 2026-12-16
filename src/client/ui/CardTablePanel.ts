import { CARD_GAMES, cardLabel, rank, suit, type Card, type CardMode, type CardMove, type CardSeatView, type CardTableView, type TableAction } from '../../shared/cardTable';
import type { Ack } from '../../shared/protocol';
import { legalTienCombo, suggestTien, tienCombo } from '../../shared/tienLenRules';
import { copyStyles } from './dom';
import type { PokerTable } from './PokerTable';

const MOVE_TEXT: Record<CardMove['type'], string> = {
  fold: 'Bỏ bài', check: 'Xem', call: 'Theo', raise: 'Tố', allIn: 'Tất tay',
  play: 'Đánh bài', pass: 'Bỏ lượt', hit: 'Rút bài', stand: 'Dằn',
};
/** Display order in the action bar: retreat first, the expected move last and filled. */
const MOVE_ORDER: CardMove['type'][] = ['fold', 'pass', 'stand', 'allIn', 'raise', 'check', 'call', 'hit', 'play'];
const PRIMARY = new Set<CardMove['type']>(['check', 'call', 'play', 'hit']);
const COMBO_TEXT = { single: 'Lẻ', pair: 'Đôi', triple: 'Sám', four: 'Tứ quý', straight: 'Sảnh', pairs: 'Đôi thông' } as const;
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = '♠♣♦♥';
const AVATAR_HUES = ['#f0c27a', '#7fe0b0', '#9fb4ff', '#7fd3e8', '#e8d36e', '#c8a7ff', '#b7e07a', '#f2a65a'];
const WIN = /^(\+|Về nhất|Thắng)/;
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  leave: '<path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14M10 16l4-4-4-4M14 12H4"/>',
  swap: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>',
};

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ct-icon');
  svg.innerHTML = ICONS[name];
  return svg;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function hue(key: string): string {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_HUES[hash % AVATAR_HUES.length];
}

export class CardTablePanel {
  private readonly root = document.createElement('section');
  private readonly body = document.createElement('div');
  private readonly alert = document.createElement('p');
  private readonly heading = el('div', 'ct-heading');
  private readonly selected = new Set<Card>();
  private seenHand = new Set<Card>();
  private view: CardTableView | null = null;
  private pending = false;
  private readonly compact = window.matchMedia('(max-width: 700px) and (orientation: portrait)');
  private poker?: PokerTable;
  private pokerLoad: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  /** Document Picture-in-Picture window the panel currently lives in, if any. */
  private pipWindow: Window | null = null;
  private readonly onKey = (event: KeyboardEvent) => {
    if (this.root.hidden || event.code !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.target instanceof HTMLElement && event.target.closest('#chat-panel')) {
      event.target.blur();
      return;
    }
    if (this.view?.mode === 'poker' && this.poker?.dismiss()) return;
    if (this.root.classList.contains('ct-expanded')) {
      this.setExpanded(false);
      return;
    }
    // In the floating window Esc only closes popovers; leaving it is the window's own close button.
    if (!this.pipWindow) this.close();
  };
  private autoLimit: number | null = null;
  private draftLimit: number | null = null;

  constructor(
    private readonly send: (action: TableAction, done: (result: Ack) => void) => void,
    private readonly sendChat: (text: string) => void,
    private readonly onExpand: (expanded: boolean) => void,
  ) {
    this.root.id = 'card-table-panel';
    this.root.setAttribute('role', 'dialog');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Bàn bài');
    const header = el('header', 'ct-head');
    const close = this.button('', () => this.close(), false, 'ct-close');
    close.append(icon('close'));
    close.setAttribute('aria-label', 'Đóng bàn bài');
    header.append(this.heading, close);
    this.alert.setAttribute('role', 'status');
    this.alert.className = 'card-table-error';
    this.body.className = 'ct-body';
    this.root.append(header, this.alert, this.body);
    document.body.append(this.root);
    this.compact.addEventListener('change', () => { if (!this.root.hidden) this.render(); });
    window.addEventListener('keydown', this.onKey, true);
    new ResizeObserver(() => {
      this.poker?.fit();
    }).observe(this.root);
  }

  private setExpanded(expanded: boolean): void {
    if (this.root.classList.contains('ct-expanded') === expanded) return;
    this.root.classList.toggle('ct-expanded', expanded);
    this.poker?.setExpanded(expanded);
    this.onExpand(expanded);
  }

  open(): void {
    this.root.hidden = false;
    this.alert.textContent = '';
    this.render();
    this.root.querySelector<HTMLElement>('.ct-body button:not(:disabled), .ct-close')?.focus({ preventScroll: true });
  }

  close(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.setExpanded(false);
    this.clearAuto();
    this.selected.clear();
    this.pipWindow?.close();
    const prompt = document.querySelector<HTMLButtonElement>('#interact');
    if (prompt && !prompt.hidden) prompt.focus({ preventScroll: true });
  }

  private clearAuto(): void {
    this.autoLimit = null;
    this.draftLimit = null;
  }

  sync(view: CardTableView | null): void {
    const previous = this.view;
    this.view = view;
    if (previous?.revision !== view?.revision) this.alert.textContent = '';
    if (!view || this.root.hidden || !view.active || view.mode !== 'poker' || view.ownSeat === null
        || previous?.ownSeat !== view.ownSeat || view.options.call === undefined) {
      this.clearAuto();
    } else if (this.autoLimit !== null) {
      const limit = this.autoLimit;
      const { actions, call } = view.options;
      if (call > limit) {
        this.clearAuto();
        this.alert.textContent = 'Mức theo vượt giới hạn · Đã hủy tự động';
      } else if (view.round?.turn === view.ownSeat) {
        this.clearAuto();
        const type = call === 0 ? 'check' : 'call';
        if (actions.includes(type)) this.act({ type: 'move', revision: view.revision, move: { type } });
      }
    } else if (view.options.actions.length) {
      this.draftLimit = null;
    }
    for (const card of this.selected) if (!view?.hand.includes(card)) this.selected.delete(card);
    if (!this.root.hidden) this.render();
  }

  /**
   * Float the table in an always-on-top window so you can play while doing something else. The panel's own
   * node moves there (listeners and state come along) and moves back when that window closes. Must run in a
   * click handler: the API needs a user gesture. Only one such window exists per tab, so this replaces the
   * music mini player's window and vice versa.
   */
  private async togglePip(): Promise<void> {
    if (this.pipWindow) {
      this.pipWindow.close();
      return;
    }
    const pip = window.documentPictureInPicture;
    if (!pip) return;
    let win: Window;
    try {
      win = await pip.requestWindow({ width: 640, height: 360 });
    } catch {
      this.alert.textContent = 'Không mở được cửa sổ nổi';
      return;
    }
    copyStyles(win.document);
    win.document.title = 'Bàn bài · Lounge';
    this.setExpanded(false);
    this.pipWindow = win;
    this.root.classList.add('ct-floating');
    win.document.body.append(this.root);
    this.poker?.fit();
    win.addEventListener('keydown', this.onKey, true);
    win.addEventListener('resize', () => this.poker?.fit());
    win.addEventListener('pagehide', () => this.leavePip(win), { once: true });
    this.render();
  }

  /** The floating window closed: return the table to the room. */
  private leavePip(win: Window): void {
    if (win !== this.pipWindow) return;
    this.pipWindow = null;
    this.root.classList.remove('ct-floating');
    document.body.append(this.root);
    if (!this.root.hidden) {
      this.render();
      this.poker?.fit();
    }
  }

  private button(label: string, run: () => void, disabled = false, className = ''): HTMLButtonElement {
    const button = el('button', className, label || undefined);
    button.type = 'button';
    button.disabled = disabled;
    button.addEventListener('click', run);
    return button;
  }

  private act(action: TableAction): void {
    if (this.pending) return;
    this.clearAuto();
    const leavePoker = action.type === 'leave' && this.view?.mode === 'poker';
    this.pending = true;
    this.root.classList.add('ct-pending');
    this.alert.textContent = '';
    this.send(action, (ack) => {
      this.pending = false;
      this.root.classList.remove('ct-pending');
      this.alert.textContent = ack.ok ? '' : ack.error;
      if (ack.ok && leavePoker) this.close();
      if (ack.ok && action.type === 'move') this.selected.clear();
      if (!this.root.hidden && ack.ok && action.type === 'move') this.render();
    });
  }

  private configurable(view: CardTableView): boolean {
    return !view.active && (view.ownSeat !== null || view.seats.every((seat) => !seat.occupied));
  }

  private async loadPoker(): Promise<void> {
    this.pokerLoad = 'loading';
    try {
      const { PokerTable } = await import('./PokerTable');
      this.poker = new PokerTable({
        act: (action) => this.act(action),
        close: () => this.close(),
        chat: this.sendChat,
        expand: () => this.setExpanded(!this.root.classList.contains('ct-expanded')),
        autoAction: (call, chips) => this.autoAction(call, chips),
        configure: (view) => this.configurable(view) ? this.configure(view) : null,
        pip: {
          supported: typeof window.documentPictureInPicture?.requestWindow === 'function',
          isOpen: () => this.pipWindow !== null,
          toggle: () => void this.togglePip(),
        },
      });
      this.pokerLoad = 'ready';
    } catch {
      this.pokerLoad = 'failed';
      if (this.view?.mode === 'poker' && !this.compact.matches) {
        this.alert.textContent = 'Không tải được giao diện Poker. Đang dùng bàn gọn.';
      }
    }
    if (!this.root.hidden) this.render();
  }

  private render(): void {
    const view = this.view;
    const focused = this.root.ownerDocument.activeElement;
    const focus = focused && this.body.contains(focused) ? focused.getAttribute('data-focus') : null;
    const poker = view?.mode === 'poker' && (this.pipWindow !== null || !this.compact.matches);
    if (!poker || this.pipWindow) this.setExpanded(false);
    if (view) this.root.dataset.mode = view.mode;
    else delete this.root.dataset.mode;
    this.root.classList.toggle('ct-your-turn', !!view?.active && view.round?.turn === view.ownSeat && view.options.actions.length > 0);
    if (poker && this.pokerLoad === 'idle') void this.loadPoker();
    // Reserve the final dimensions while loading. Only use the compact fallback on failure.
    this.root.classList.toggle('ct-poker', poker && this.pokerLoad !== 'failed');
    if (poker && this.pokerLoad === 'loading') {
      if (!this.body.querySelector('.ct-loading')) {
        this.heading.replaceChildren();
        const loading = el('div', 'ct-loading', 'Đang tải bàn bài…');
        loading.setAttribute('role', 'status');
        this.body.replaceChildren(loading);
      }
      return;
    }
    if (view && poker && this.poker) {
      if (this.body.firstChild !== this.poker.root) {
        this.heading.replaceChildren();
        this.body.replaceChildren(this.poker.root);
        this.poker.fit();
      }
      this.poker.render(view);
      if (focus) [...this.body.querySelectorAll<HTMLElement>('[data-focus]')]
        .find((item) => item.dataset.focus === focus)?.focus({ preventScroll: true });
      return;
    }
    this.body.replaceChildren();
    this.heading.replaceChildren();
    if (!view) {
      this.heading.append(el('strong', 'ct-title', 'Bàn bài'));
      this.body.append(el('p', 'ct-note', 'Đang kết nối…'));
      return;
    }
    const { mode, seats, ownSeat, active, round, options } = view;
    const occupied = seats.filter((seat) => seat.id).length;
    const yourTurn = active && round?.turn === ownSeat && options.actions.length > 0;

    // Heading: game, seat count, and the live phase.
    const titleRow = el('div', 'ct-title-row');
    titleRow.append(
      el('strong', 'ct-title', CARD_GAMES[mode].name),
      el('span', 'ct-meta', occupied + '/' + view.capacity + ' ghế' + (ownSeat === null ? ' · Đang xem' : '')),
    );
    this.heading.append(titleRow);
    if (round?.phase) {
      const turn = round.turn === null ? '' : ' · Lượt ' + (round.turn === ownSeat ? 'của bạn' : seats[round.turn].name || 'ghế ' + (round.turn + 1));
      this.heading.append(el('span', 'ct-phase' + (yourTurn ? ' ct-phase-you' : ''), round.phase + turn));
    } else if (!active) {
      const ready = seats.filter((seat) => seat.id && seat.ready).length;
      this.heading.append(el('span', 'ct-phase ct-phase-idle', 'Chờ ván mới · ' + ready + '/' + view.capacity + ' sẵn sàng'));
    }

    this.body.append(this.table(view));

    if (view.hand.length && ownSeat !== null) this.hand(view);
    const configurable = this.configurable(view);
    if (configurable && ownSeat === null) this.body.append(this.configure(view));

    if (ownSeat !== null) {
      if (active) this.actions(view);
      else {
        const controls = el('div', 'card-table-actions ct-actions');
        const self = seats[ownSeat];
        const readyLabel = self.chips === 0 ? 'Nhận chip và sẵn sàng' : self.ready ? 'Hủy sẵn sàng' : 'Sẵn sàng';
        const ready = this.button(readyLabel, () => this.act({ type: 'ready' }), false, self.ready ? 'ct-btn' : 'ct-btn ct-btn-primary');
        ready.dataset.focus = 'ready';
        const canDeal = occupied >= view.capacity && seats.every((seat) => seat.ready);
        const deal = this.button('Chia bài', () => this.act({ type: 'start' }), !canDeal, canDeal ? 'ct-btn ct-btn-primary' : 'ct-btn');
        deal.dataset.focus = 'start';
        controls.append(ready, deal);
        this.body.append(controls);
      }
      if (configurable) this.body.append(this.configure(view));
      const footer = el('div', 'ct-footer');
      const leave = this.button('Rời ghế', () => this.act({ type: 'leave' }), false, 'ct-link');
      leave.prepend(icon('leave'));
      leave.dataset.focus = 'leave';
      footer.append(leave);
      this.body.append(footer);
    }

    if (focus) [...this.body.querySelectorAll<HTMLElement>('[data-focus]')]
      .find((item) => item.dataset.focus === focus)?.focus({ preventScroll: true });
  }

  /** The felt oval: seats on the rail, bets and shown cards in front of them, the board in the middle. */
  private table(view: CardTableView): HTMLElement {
    const { mode, seats, ownSeat, active, round } = view;
    const table = el('div', 'ct-table');
    table.dataset.size = view.capacity <= 4 ? 's' : view.capacity <= 7 ? 'm' : 'l';
    table.append(el('div', 'ct-felt'));
    const ring = el('div', 'ct-ring');

    const center = el('div', 'ct-center');
    if (round?.center.length) center.append(this.cards(round.center, 'ct-board'));
    if (round?.pot !== undefined && !(round.result.length && !active)) {
      const pot = el('span', 'ct-pot');
      pot.append(el('span', 'ct-chip-dot'), el('span', '', 'Pot ' + round.pot));
      center.append(pot);
    }
    if (!round) {
      const canSit = ownSeat === null && !active && seats.some((seat) => !seat.occupied);
      center.append(el('span', 'ct-center-hint', canSit ? 'Chọn một ghế trống để ngồi' : ownSeat !== null ? 'Đủ người và sẵn sàng là chia bài' : 'Bàn đang đủ người'));
    }
    ring.append(center);

    // Lay out the bottom row left to right, keeping our seat near its center.
    const lower = el('ol', 'card-seat-list ct-seats ct-lower');
    const upper = el('ol', 'card-seat-list ct-seats ct-upper');
    const bottomCount = Math.ceil(seats.length / 2);
    const first = (ownSeat ?? 0) + Math.floor(bottomCount / 2);
    const dealer = round?.dealer ?? (mode === 'xiDach' ? 0 : -1);
    for (let i = 0; i < seats.length; i++) {
      const seat = seats[(first - i + seats.length) % seats.length];
      const item = this.seat(view, seat, dealer === seat.seat);
      const front = this.front(view, seat);
      if (front) item.append(front);
      if (i < bottomCount) lower.append(item);
      else upper.prepend(item);
    }
    ring.prepend(upper);
    ring.append(lower);
    table.append(ring);
    return table;
  }

  private seat(view: CardTableView, seat: CardSeatView, isDealer: boolean): HTMLElement {
    const { mode, ownSeat, active, round } = view;
    const item = el('li', 'ct-seat');
    item.dataset.seat = String(seat.seat);
    const own = seat.seat === ownSeat;
    const away = seat.occupied && !seat.id;
    const turn = active && round?.turn === seat.seat;
    item.classList.toggle('ct-seat-own', own);
    item.classList.toggle('card-seat-active', turn);
    item.classList.toggle('ct-seat-folded', Boolean(active && seat.folded));
    item.classList.toggle('ct-seat-away', away);

    const canSit = !(seat.occupied || active || ownSeat !== null);
    if (canSit) {
      item.classList.add('ct-seat-open');
      const sit = this.button('', () => this.act({ type: 'sit', seat: seat.seat }), false, 'ct-sit');
      sit.setAttribute('aria-label', 'Ghế ' + (seat.seat + 1) + ' · Ngồi');
      sit.dataset.focus = 'seat-' + seat.seat;
      sit.append(el('span', 'ct-avatar ct-avatar-empty', String(seat.seat + 1)), el('span', 'ct-plate', 'Ngồi'));
      item.append(sit);
      return item;
    }
    if (away) {
      const label = 'Đã rời';
      item.append(el('span', 'ct-avatar ct-avatar-empty', String(seat.seat + 1)), el('span', 'ct-plate', label));
      item.setAttribute('aria-label', 'Ghế ' + (seat.seat + 1) + ' · ' + label);
      return item;
    }
    if (!seat.occupied) {
      item.classList.add('ct-seat-empty');
      item.append(el('span', 'ct-avatar ct-avatar-empty', String(seat.seat + 1)), el('span', 'ct-plate ct-plate-quiet', 'Trống'));
      item.setAttribute('aria-label', 'Ghế ' + (seat.seat + 1) + ' · Trống');
      return item;
    }

    const avatar = el('span', 'ct-avatar', (seat.name.trim()[0] ?? '?').toUpperCase());
    avatar.style.setProperty('--hue', hue(seat.id ?? seat.name));
    avatar.setAttribute('aria-hidden', 'true');
    if (isDealer) {
      const puck = el('span', 'ct-puck', mode === 'xiDach' ? 'Cái' : 'D');
      puck.title = mode === 'xiDach' ? 'Nhà cái' : 'Chia bài';
      avatar.append(puck);
    }
    if (!active && seat.id && seat.ready) {
      const tick = el('span', 'ct-ready');
      tick.append(icon('check'));
      avatar.append(tick);
    }
    const plate = el('span', 'ct-plate');
    plate.append(el('span', 'ct-name', own ? 'Bạn' : seat.name));
    const status = active && seat.folded ? 'Đã bỏ'
      : seat.chips !== undefined ? String(seat.chips)
      : active && seat.count ? seat.count + ' lá'
      : !active ? (seat.ready ? 'Sẵn sàng' : 'Đang chờ') : '';
    if (status) {
      const sub = el('span', 'ct-sub' + (seat.chips !== undefined && !(active && seat.folded) ? ' ct-sub-chips' : ''));
      if (sub.classList.contains('ct-sub-chips')) sub.append(el('span', 'ct-chip-dot'));
      sub.append(document.createTextNode(status));
      plate.append(sub);
    }
    const result = round?.result.find((entry) => entry.seat === seat.seat);
    if (result) {
      const won = WIN.test(result.text);
      item.classList.toggle('ct-seat-won', won);
      const badge = el('span', 'ct-result' + (won ? ' ct-result-won' : ''), result.text);
      badge.title = result.text;
      plate.append(badge);
    }
    item.append(avatar, plate);
    const spoken = [
      'Ghế ' + (seat.seat + 1), isDealer ? (mode === 'xiDach' ? 'Nhà cái' : 'Chia bài') : '', own ? 'Bạn' : seat.name,
      seat.chips === undefined ? '' : seat.chips + ' chip', seat.committed ? 'Đã vào pot ' + seat.committed : '',
      status && seat.chips === undefined ? status : '', turn ? 'Đang tới lượt' : '', result ? 'Kết quả: ' + result.text : '',
    ].filter(Boolean).join(' · ');
    item.setAttribute('aria-label', spoken);
    return item;
  }

  /** What sits on the felt in front of a seat: its bet, shown cards, or face-down count. */
  private front(view: CardTableView, seat: CardSeatView): HTMLElement | null {
    const { active, ownSeat } = view;
    const front = el('div', 'ct-front');
    front.dataset.seat = String(seat.seat);
    if (seat.revealed?.length) front.append(this.cards(seat.revealed, 'ct-mini'));
    else if (active && seat.count && seat.seat !== ownSeat && !seat.folded) {
      const backs = el('span', 'ct-backs');
      backs.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < Math.min(seat.count, 2); i++) backs.append(el('span', 'ct-back'));
      if (seat.count > 2) backs.append(el('span', 'ct-back-count', String(seat.count)));
      front.append(backs);
    }
    if (seat.committed && !seat.revealed?.length) {
      const bet = el('span', 'ct-bet');
      bet.append(el('span', 'ct-chip-dot'), document.createTextNode(String(seat.committed)));
      front.append(bet);
    }
    return front.childElementCount ? front : null;
  }

  private configure(view: CardTableView): HTMLElement {
    const wrap = el('div', 'card-table-actions ct-config');
    const occupied = view.seats.filter((seat) => seat.occupied).length;
    const mode = el('select', 'ct-select');
    mode.setAttribute('aria-label', 'Trò chơi');
    mode.dataset.focus = 'mode';
    for (const [key, config] of Object.entries(CARD_GAMES)) {
      const option = new Option(config.name, key, false, key === view.mode);
      option.disabled = config.max < occupied;
      mode.add(option);
    }
    const count = el('select', 'ct-select ct-select-narrow');
    count.setAttribute('aria-label', 'Số ghế');
    count.dataset.focus = 'count';
    const sizes = () => {
      const config = CARD_GAMES[mode.value as CardMode];
      count.replaceChildren();
      for (let size = Math.max(config.min, occupied); size <= config.max; size++) count.add(new Option(size + ' ghế', String(size)));
      if (mode.value === view.mode) count.value = String(view.capacity);
    };
    mode.addEventListener('change', sizes);
    sizes();
    const apply = this.button('Đổi bàn', () => this.act({ type: 'configure', mode: mode.value as CardMode, capacity: Number(count.value) }), false, 'ct-btn');
    apply.prepend(icon('swap'));
    apply.dataset.focus = 'configure';
    wrap.append(mode, count, apply);
    return wrap;
  }

  private hand(view: CardTableView): void {
    const { mode, active, options, round } = view;
    const choose = active && mode === 'tienLen' && options.actions.includes('play');
    const section = el('div', 'ct-hand');
    const label = el('div', 'ct-hand-label');
    label.append(el('span', 'ct-hand-title', 'Bài của bạn'));
    if (options.handName) label.append(el('span', 'ct-tag ct-tag-brass', options.handName + (options.total === undefined ? '' : ' · ' + options.total)));
    if (options.requiredCard !== undefined) label.append(el('span', 'ct-tag', 'Mở bài với ' + cardLabel(options.requiredCard)));
    if (choose && this.selected.size) {
      const cards = [...this.selected];
      const previous = tienCombo(round?.center ?? []);
      const chosen = legalTienCombo(cards, previous, options.requiredCard, view.ownSeat === round?.turn);
      const text = chosen ? COMBO_TEXT[chosen.kind] + (chosen.kind === 'pairs' ? ' ' + chosen.size / 2 : '')
        : options.requiredCard !== undefined && !cards.includes(options.requiredCard) ? 'Thiếu ' + cardLabel(options.requiredCard)
        : view.ownSeat !== round?.turn ? 'Cần bốn đôi thông'
        : tienCombo(cards) ? 'Chưa chặn được' : 'Bộ này không hợp lệ';
      label.append(el('span', 'ct-tag ' + (chosen ? 'ct-tag-ok' : 'ct-tag-warn'), text));
    }
    if (mode === 'xiDach' && options.actions.includes('hit')) {
      const canStand = options.actions.includes('stand');
      label.append(el('span', 'ct-tag', canStand ? 'Có thể dằn · Quá 21 sẽ quắc' : 'Cần 16 điểm để dằn'));
    }
    const fresh = view.hand.filter((card) => !this.seenHand.has(card));
    const row = this.cards(view.hand, 'ct-hand-cards', choose, fresh);
    const n = view.hand.length;
    row.style.setProperty('--n', String(n));
    const step = Math.min(5, 22 / Math.max(n - 1, 1));
    [...row.children].forEach((node, i) => {
      const offset = i - (n - 1) / 2;
      (node as HTMLElement).style.setProperty('--fr', (offset * step).toFixed(2) + 'deg');
      (node as HTMLElement).style.setProperty('--fy', (offset * offset * step * 0.09).toFixed(2) + 'px');
    });
    this.seenHand = new Set(view.hand);
    section.append(label, row);
    this.body.append(section);
  }

  private cards(cards: Card[], className: string, choose = false, fresh: Card[] = []): HTMLElement {
    const row = el('div', 'table-cards ' + className);
    for (const card of cards) {
      const label = cardLabel(card);
      const node = choose ? this.button('', () => {
        this.alert.textContent = '';
        if (!this.selected.delete(card)) this.selected.add(card);
        this.render();
      }) : el('span');
      node.classList.add('ct-card');
      node.classList.toggle('red-suit', suit(card) > 1);
      const index = el('span', 'ct-idx');
      index.append(el('span', 'ct-rank', RANKS[rank(card) - 2]), el('span', 'ct-suit', SUITS[suit(card)]));
      const pip = el('span', 'ct-pip', SUITS[suit(card)]);
      index.setAttribute('aria-hidden', 'true');
      pip.setAttribute('aria-hidden', 'true');
      node.append(index, pip);
      node.setAttribute('aria-label', label);
      if (!choose) node.setAttribute('role', 'img');
      const order = fresh.indexOf(card);
      if (order >= 0) {
        node.classList.add('ct-dealt');
        node.style.setProperty('--i', String(order));
      }
      if (choose) {
        node.setAttribute('aria-pressed', String(this.selected.has(card)));
        node.dataset.focus = 'card-' + card;
      }
      row.append(node);
    }
    return row;
  }

  private autoAction(call: number, chips: number): HTMLElement {
    const wrap = el('div', 'ct-actions ct-auto');
    if (this.autoLimit !== null) {
      const text = this.autoLimit ? 'Tự xem hoặc theo tối đa ' + this.autoLimit + ' chip' : 'Tự xem nếu không ai tố';
      wrap.append(el('span', '', text), this.button('Hủy', () => {
        this.clearAuto();
        this.render();
      }, false, 'ct-btn'));
    } else {
      const limit = el('input', 'ct-raise-input');
      limit.type = 'number';
      limit.min = String(call);
      limit.max = String(chips);
      limit.required = true;
      limit.inputMode = 'numeric';
      limit.valueAsNumber = this.draftLimit ?? call;
      limit.dataset.focus = 'auto-limit';
      const label = el('label', '', 'Giới hạn theo');
      label.append(limit);
      const queue = this.button('', () => {
        if (!limit.reportValidity() || this.pending) return;
        this.autoLimit = limit.valueAsNumber;
        this.alert.textContent = '';
        this.render();
      }, false, 'ct-btn');
      const update = () => {
        queue.textContent = limit.valueAsNumber < call ? 'Cần ' + call + ' chip' : limit.valueAsNumber > 0 ? 'Tự xem / theo' : 'Tự xem';
        queue.disabled = !limit.validity.valid;
      };
      limit.oninput = () => {
        this.draftLimit = Number.isFinite(limit.valueAsNumber) ? limit.valueAsNumber : null;
        update();
      };
      update();
      wrap.append(label, queue);
    }
    wrap.prepend(el('strong', '', 'Lượt kế tiếp'));
    return wrap;
  }

  private actions(view: CardTableView): void {
    const { options, round } = view;
    if (!options.actions.length) {
      if (view.mode === 'poker' && options.call !== undefined && view.ownSeat !== null) {
        this.body.append(this.autoAction(options.call, view.seats[view.ownSeat].chips!));
        return;
      }
      const waiting = round?.turn === null || round?.turn === undefined ? '' : 'Đang chờ ' + (view.seats[round.turn]?.name || 'ghế ' + (round.turn + 1)) + '…';
      if (waiting) this.body.append(el('p', 'ct-note ct-waiting', waiting));
      return;
    }
    const wrap = el('div', 'card-table-actions ct-actions');
    const cards = [...this.selected];
    const previous = tienCombo(round?.center ?? []);
    const inTurn = view.ownSeat === round?.turn;
    const valid = legalTienCombo(cards, previous, options.requiredCard, inTurn);
    if (options.actions.includes('play')) {
      const hint = this.button('Gợi ý', () => {
        const suggestion = suggestTien(view.hand, this.selected, previous, options.requiredCard, inTurn);
        if (!suggestion.length) {
          this.alert.textContent = this.selected.size ? 'Không ghép được · Bỏ chọn rồi thử lại' : 'Không có bộ nào chặn được';
          return;
        }
        this.alert.textContent = '';
        for (const card of suggestion) this.selected.add(card);
        this.render();
      }, !!valid, 'ct-btn');
      hint.dataset.focus = 'hint';
      wrap.append(hint);
      if (cards.length) wrap.append(this.button('Bỏ chọn', () => {
        this.selected.clear();
        this.alert.textContent = '';
        this.render();
      }, false, 'ct-btn'));
    }

    const raise = el('input', 'ct-raise-input');
    raise.type = 'number';
    raise.setAttribute('aria-label', 'Tổng chip sau khi tố');
    if (options.actions.includes('raise')) {
      raise.min = String(options.minRaise);
      raise.max = String(options.maxRaise);
      raise.value = raise.min;
      raise.dataset.focus = 'raise-amount';
      const slider = el('input', 'ct-raise-slider');
      slider.type = 'range';
      slider.min = raise.min;
      slider.max = raise.max;
      slider.value = raise.min;
      slider.setAttribute('aria-label', 'Kéo để chọn mức tố');
      slider.addEventListener('input', () => { raise.value = slider.value; raise.dispatchEvent(new Event('change')); });
      raise.addEventListener('input', () => { slider.value = raise.value; });
      const group = el('div', 'ct-raise');
      raise.required = true;
      group.append(el('span', 'ct-raise-label', 'Tổng tố'), slider, raise);
      const chips = view.seats[view.ownSeat!].chips!;
      const target = options.maxRaise! - chips + (options.call ?? 0);
      const potAfterCall = (round?.pot ?? 0) + (options.call ?? 0);
      for (const fraction of [0.5, 1]) {
        const amount = target + Math.round(potAfterCall * fraction);
        if (amount < options.minRaise! || amount > options.maxRaise!) continue;
        group.append(this.button(fraction === 1 ? 'Pot' : '½ pot', () => {
          raise.valueAsNumber = amount;
          raise.dispatchEvent(new Event('input'));
        }, false, 'ct-btn'));
      }
      wrap.append(group);
    }
    let raiseButton: HTMLButtonElement | null = null;
    const raiseWord = !options.call && options.minRaise === 2 ? 'Cược' : 'Tố';
    const syncRaise = () => { if (raiseButton) raiseButton.textContent = raiseWord + ' ' + raise.value; };
    raise.addEventListener('input', syncRaise);
    raise.addEventListener('change', syncRaise);

    const ordered = [...options.actions].sort((a, b) => MOVE_ORDER.indexOf(a) - MOVE_ORDER.indexOf(b));
    for (const type of ordered) {
      const label = type === 'raise' && !options.call && options.minRaise === 2 ? 'Cược' :
        MOVE_TEXT[type] + (type === 'call' ? ' ' + options.call : '');
      const tone = PRIMARY.has(type) ? ' ct-btn-primary' : type === 'fold' ? ' ct-btn-danger' : type === 'allIn' ? ' ct-btn-hot' : '';
      const button = this.button(label, () => {
        if (type === 'raise' && !raise.reportValidity()) return;
        const move: CardMove = type === 'play' ? { type, cards } : type === 'raise' ? { type, amount: raise.valueAsNumber } : { type };
        this.act({ type: 'move', revision: view.revision, move });
      }, type === 'play' && !valid, 'ct-btn' + tone);
      button.dataset.focus = 'act-' + type;
      if (type === 'raise') {
        raiseButton = button;
        syncRaise();
      }
      wrap.append(button);
    }
    this.body.append(wrap);
  }
}
