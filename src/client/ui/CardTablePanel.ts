import { CARD_GAMES, cardLabel, suit, type Card, type CardMode, type CardMove, type CardTableView, type TableAction } from '../../shared/cardTable';
import type { Ack } from '../../shared/protocol';
import { beatsTien, tienCombo } from '../../shared/tienLenRules';

const MOVE_TEXT: Record<CardMove['type'], string> = {
  fold: 'Bỏ bài', check: 'Xem', call: 'Theo', raise: 'Tố', allIn: 'Tất tay',
  play: 'Đánh bài', pass: 'Bỏ lượt', hit: 'Rút bài', stand: 'Dằn',
};

export class CardTablePanel {
  private readonly root = document.createElement('section');
  private readonly body = document.createElement('div');
  private readonly alert = document.createElement('p');
  private readonly selected = new Set<Card>();
  private view: CardTableView | null = null;
  private pending = false;

  constructor(private readonly send: (action: TableAction, done: (result: Ack) => void) => void) {
    this.root.id = 'card-table-panel';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Bàn bài');
    const header = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = 'Bàn bài';
    const close = this.button('×', () => this.close());
    close.setAttribute('aria-label', 'Đóng bàn bài');
    header.append(title, close);
    this.alert.setAttribute('role', 'status');
    this.alert.className = 'card-table-error';
    this.root.append(header, this.alert, this.body);
    document.body.append(this.root);
    window.addEventListener('keydown', (event) => {
      if (this.root.hidden || event.code !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.close();
    }, true);
  }

  open(): void {
    this.root.hidden = false;
    this.alert.textContent = '';
    this.render();
    this.root.querySelector('button')?.focus({ preventScroll: true });
  }

  close(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.selected.clear();
    const prompt = document.querySelector<HTMLButtonElement>('#interact');
    if (prompt && !prompt.hidden) prompt.focus({ preventScroll: true });
  }

  sync(view: CardTableView | null): void {
    this.view = view;
    for (const card of this.selected) if (!view?.hand.includes(card)) this.selected.delete(card);
    if (!this.root.hidden) this.render();
  }

  private button(label: string, run: () => void, disabled = false): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener('click', run);
    return button;
  }

  private act(action: TableAction): void {
    if (this.pending) return;
    this.pending = true;
    this.alert.textContent = '';
    this.send(action, (ack) => {
      this.pending = false;
      this.alert.textContent = ack.ok ? '' : ack.error;
      if (ack.ok && action.type === 'move') this.selected.clear();
      if (!this.root.hidden && ack.ok && action.type === 'move') this.render();
    });
  }

  private help(text: string, parent: HTMLElement = this.body): void {
    const line = document.createElement('p');
    line.textContent = text;
    parent.append(line);
  }

  private render(): void {
    const view = this.view;
    const focus = document.activeElement instanceof HTMLElement && this.body.contains(document.activeElement)
      ? document.activeElement.getAttribute('data-focus') : null;
    this.body.replaceChildren();
    if (!view) return this.help('Đang kết nối…');
    const { mode, seats, ownSeat, active, round } = view;
    const occupied = seats.filter((seat) => seat.id).length;
    this.help(CARD_GAMES[mode].name + ' · ' + occupied + '/' + view.capacity + ' ghế' + (ownSeat === null ? ' · Đang xem' : ''));
    if (round) {
      const turn = round.turn === null ? '' : ' · Lượt ' + (round.turn === ownSeat ? 'của bạn' : seats[round.turn].name);
      this.help(round.phase + turn + (round.pot === undefined ? '' : ' · Pot ' + round.pot));
      if (round.center.length) this.body.append(this.cards(round.center));
    }
    if (!active && (ownSeat !== null || seats.every((seat) => !seat.occupied))) this.configure(view);
    const seatList = document.createElement('ol');
    seatList.className = 'card-seat-list';
    for (const seat of seats) {
      const isDealer = (round?.dealer ?? (mode === 'xiDach' ? 0 : -1)) === seat.seat;
      const row = document.createElement('li');
      row.classList.toggle('card-seat-active', active && round?.turn === seat.seat);
      const label = ['Ghế ' + (seat.seat + 1), isDealer ? (mode === 'xiDach' ? 'Nhà cái' : 'Chia bài') : '', seat.seat === ownSeat ? 'Bạn' : seat.name].filter(Boolean).join(' · ');
      const info = [
        seat.name && !seat.id ? (active ? 'Mất kết nối' : 'Vắng mặt') : '',
        seat.chips === undefined ? '' : seat.chips + ' chip',
        seat.committed ? 'Đã vào pot ' + seat.committed : '',
        active && seat.folded ? 'Đã bỏ' : '',
        active && seat.count ? seat.count + ' lá' : '',
        !active && seat.id ? (seat.ready ? 'Sẵn sàng' : 'Đang chờ') : '',
      ].filter(Boolean);
      if (seat.occupied || active || ownSeat !== null) this.help([label, !seat.name ? 'Trống' : '', ...info].filter(Boolean).join(' · '), row);
      else {
        const button = this.button(label + ' · Ngồi', () => this.act({ type: 'sit', seat: seat.seat }));
        button.dataset.focus = 'seat-' + seat.seat;
        row.append(button);
      }
      if (seat.revealed?.length) row.append(this.cards(seat.revealed));
      const result = round?.result.find((entry) => entry.seat === seat.seat);
      if (result) {
        const outcome = document.createElement('strong');
        outcome.textContent = result.text;
        row.append(outcome);
      }
      seatList.append(row);
    }
    this.body.append(seatList);
    if (view.hand.length && ownSeat !== null) {
      this.body.append(this.cards(view.hand, active && mode === 'tienLen' && view.options.actions.includes('play')));
      if (view.options.requiredCard !== undefined) this.help('Mở bài với ' + cardLabel(view.options.requiredCard));
      if (view.options.handName) this.help(view.options.handName + ' · ' + view.options.total);
    }
    if (ownSeat !== null) {
      if (active) this.actions(view);
      else {
        const controls = document.createElement('div');
        controls.className = 'card-table-actions';
        const readyLabel = seats[ownSeat].chips === 0 ? 'Nhận chip và sẵn sàng' : seats[ownSeat].ready ? 'Hủy sẵn sàng' : 'Sẵn sàng';
        controls.append(
          this.button(readyLabel, () => this.act({ type: 'ready' })),
          this.button('Chia bài', () => this.act({ type: 'start' }), occupied < view.capacity || seats.some((seat) => !seat.ready)),
        );
        this.body.append(controls);
      }
      this.body.append(this.button('Rời ghế', () => this.act({ type: 'leave' })));
    }
    if (focus) [...this.body.querySelectorAll<HTMLElement>('[data-focus]')]
      .find((item) => item.dataset.focus === focus)?.focus({ preventScroll: true });
  }

  private configure(view: CardTableView): void {
    const wrap = document.createElement('div');
    wrap.className = 'card-table-actions';
    const mode = document.createElement('select');
    mode.setAttribute('aria-label', 'Trò chơi');
    const occupied = view.seats.filter((seat) => seat.occupied).length;
    for (const [key, config] of Object.entries(CARD_GAMES)) {
      const option = new Option(config.name, key, false, key === view.mode);
      option.disabled = config.max < occupied;
      mode.add(option);
    }
    const count = document.createElement('select');
    count.setAttribute('aria-label', 'Số ghế');
    const sizes = () => {
      const config = CARD_GAMES[mode.value as CardMode];
      count.replaceChildren();
      for (let size = Math.max(config.min, occupied); size <= config.max; size++) count.add(new Option(size + ' ghế', String(size)));
      if (mode.value === view.mode) count.value = String(view.capacity);
    };
    mode.addEventListener('change', sizes);
    sizes();
    wrap.append(mode, count, this.button('Đổi bàn', () => this.act({ type: 'configure', mode: mode.value as CardMode, capacity: Number(count.value) })));
    this.body.append(wrap);
  }

  private cards(cards: Card[], choose = false): HTMLElement {
    const row = document.createElement('div');
    row.className = 'table-cards';
    for (const card of cards) {
      const label = cardLabel(card);
      const node = choose ? this.button(label, () => {
        if (!this.selected.delete(card)) this.selected.add(card);
        this.render();
      }) : document.createElement('span');
      node.textContent = label;
      node.classList.toggle('red-suit', suit(card) > 1);
      if (choose) {
        node.setAttribute('aria-pressed', String(this.selected.has(card)));
        node.dataset.focus = 'card-' + card;
      }
      row.append(node);
    }
    return row;
  }

  private actions(view: CardTableView): void {
    const { options, round } = view;
    const wrap = document.createElement('div');
    wrap.className = 'card-table-actions';
    const cards = [...this.selected];
    const chosen = tienCombo(cards);
    const previous = tienCombo(round?.center ?? []);
    const valid = chosen && (!previous || beatsTien(chosen, previous)) &&
      (view.ownSeat === round?.turn || chosen.kind === 'pairs' && chosen.size === 8) &&
      (options.requiredCard === undefined || cards.includes(options.requiredCard));
    const raise = document.createElement('input');
    raise.type = 'number';
    raise.setAttribute('aria-label', 'Tổng chip sau khi tố');
    if (options.actions.includes('raise')) {
      raise.min = String(options.minRaise);
      raise.max = String(options.maxRaise);
      raise.value = raise.min;
      wrap.append(raise);
    }
    for (const type of options.actions) {
      const label = type === 'raise' && !options.call && options.minRaise === 2 ? 'Cược' :
        MOVE_TEXT[type] + (type === 'call' ? ' ' + options.call : '');
      const button = this.button(label, () => {
        if (type === 'raise' && !raise.reportValidity()) return;
        const move: CardMove = type === 'play' ? { type, cards } : type === 'raise' ? { type, amount: raise.valueAsNumber } : { type };
        this.act({ type: 'move', revision: view.revision, move });
      }, type === 'play' && !valid);
      wrap.append(button);
    }
    if (options.actions.length) this.body.append(wrap);
  }
}
