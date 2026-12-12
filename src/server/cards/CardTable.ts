import { CARD_GAMES, type CardMode, type CardSeatView, type CardTableView, type TableAction } from '../../shared/cardTable';
import { cardSeats, nearCardTable } from '../../shared/cardLayout';
import type { Ack, Member } from '../../shared/protocol';
import { Poker } from './poker';
import type { CardRound } from './round';
import { TienLen } from './tienLen';
import { XiDach } from './xiDach';

const BUY_IN = 100;
const TURN_MS = 35_000;
const RECONNECT_MS = 90_000;
type Occupant = { id: string | null; name: string; token?: string; reserve?: ReturnType<typeof setTimeout>; ready: boolean; chips: number; joined: number };
const error = (message: string): Ack => ({ ok: false, error: message });

export class CardTable {
  private mode: CardMode = 'poker';
  private capacity: number = CARD_GAMES.poker.min;
  private readonly occupants = new Map<number, Occupant>();
  private round: CardRound | null = null;
  private active = false;
  private revision = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private lastButton = -1;
  private lastDealer = -1;
  private joined = 0;
  private lastWinner: number | null = null;
  private resultNames = new Map<number, string>();

  constructor(private readonly changed: () => void) {}

  placements() {
    const layout = cardSeats(this.mode, this.capacity);
    return [...this.occupants].flatMap(([seat, occupant]) => occupant.id ? [[occupant.id, layout[seat]] as const] : []);
  }

  seatOf(id: string): number | null {
    for (const [seat, occupant] of this.occupants) if (occupant.id === id) return seat;
    return null;
  }

  snapshot(id: string): CardTableView {
    const ownSeat = this.seatOf(id);
    const round = this.round;
    const seats: CardSeatView[] = Array.from({ length: this.capacity }, (_, seat) => {
      const occupant = this.occupants.get(seat);
      const poker = round instanceof Poker ? round.players.get(seat) : undefined;
      const hand = round?.hands.get(seat) ?? [];
      return {
        seat, id: occupant?.id ?? null, name: occupant?.name ?? this.resultNames.get(seat) ?? '',
        occupied: Boolean(occupant), ready: occupant?.ready ?? false, count: hand.length,
        chips: this.mode === 'poker' ? (this.active ? poker?.chips : occupant?.chips ?? poker?.chips) : undefined,
        committed: poker?.total, folded: poker?.folded, revealed: round?.revealed.has(seat) ? [...hand] : undefined,
      };
    });
    return {
      mode: this.mode, capacity: this.capacity, revision: this.revision, seats,
      round: round?.view() ?? null, active: this.active, ownSeat,
      hand: ownSeat === null ? [] : [...(round?.hands.get(ownSeat) ?? [])],
      options: ownSeat === null || !this.active ? { actions: [] } : round!.options(ownSeat),
    };
  }

  act(member: Member, raw: unknown): Ack {
    if (!raw || typeof raw !== 'object') return error('Thao tác không hợp lệ');
    const action = raw as TableAction;
    const seat = this.seatOf(member.id);
    if (seat === null && !nearCardTable(member.x, member.z)) return error('Hãy đến gần bàn bài');
    switch (action.type) {
      case 'configure': {
        if (this.active || (seat === null && this.occupants.size)) return error('Chỉ đổi bàn giữa các ván');
        if (typeof action.mode !== 'string' || !Object.hasOwn(CARD_GAMES, action.mode)) return error('Trò chơi không hợp lệ');
        const config = CARD_GAMES[action.mode];
        if (!Number.isInteger(action.capacity) || action.capacity < config.min || action.capacity > config.max) return error('Số ghế không hợp lệ');
        if (action.capacity < this.occupants.size) return error('Bàn mới cần đủ ghế cho người đang ngồi');
        if (this.mode === action.mode && this.capacity === action.capacity) return { ok: true };
        const moved: Occupant[] = [];
        for (const [position, occupant] of this.occupants) {
          occupant.ready = false;
          if (position >= action.capacity) {
            this.occupants.delete(position);
            moved.push(occupant);
          }
        }
        for (let position = 0; position < action.capacity && moved.length; position++) {
          if (!this.occupants.has(position)) this.occupants.set(position, moved.shift()!);
        }
        this.mode = action.mode;
        this.capacity = action.capacity;
        this.lastButton = -1;
        this.lastDealer = -1;
        this.lastWinner = null;
        this.clearRound();
        break;
      }
      case 'sit':
        if (this.active || seat !== null || !Number.isInteger(action.seat) || action.seat < 0 ||
          action.seat >= this.capacity || this.occupants.has(action.seat)) return error('Ghế này không còn trống');
        // A new occupant must never inherit a prior occupant’s private cards.
        this.clearRound();
        this.occupants.set(action.seat, { id: member.id, name: member.name, ready: false, chips: BUY_IN, joined: this.joined++ });
        break;
      case 'leave':
        if (seat === null) return error('Bạn chưa ngồi');
        this.depart(member.id);
        return { ok: true };
      case 'ready': {
        if (this.active || seat === null) return error('Chưa thể sẵn sàng');
        const occupant = this.occupants.get(seat)!;
        occupant.ready = !occupant.ready;
        if (!occupant.chips) occupant.chips = BUY_IN;
        break;
      }
      case 'start':
        if (this.active || seat === null || this.occupants.size !== this.capacity ||
          [...this.occupants.values()].some((player) => !player.id || !player.ready)) return error('Chờ tất cả người chơi sẵn sàng');
        this.start();
        break;
      case 'move':
        if (!this.active || seat === null || action.revision !== this.revision || !action.move ||
          typeof action.move !== 'object' || !this.round!.move(seat, action.move)) return error('Nước đi không hợp lệ hoặc lượt đã đổi');
        break;
      default: return error('Thao tác không hợp lệ');
    }
    this.publish(action.type === 'move' || action.type === 'start');
    return { ok: true };
  }

  private clearRound(): void {
    this.round = null;
    this.resultNames.clear();
  }

  private start(): void {
    const seats = [...this.occupants.keys()].sort((a, b) => a - b);
    const next = seats.find((seat) => seat > this.lastButton) ?? seats[0];
    if (this.mode === 'poker') {
      const stacks = new Map(seats.map((seat) => [seat, this.occupants.get(seat)!.chips]));
      this.round = new Poker(stacks, next);
      this.lastButton = next;
    } else if (this.mode === 'tienLen') {
      this.round = new TienLen(seats, this.lastWinner, undefined, this.lastButton);
      this.lastButton = next;
    } else {
      const ordered = seats.map((seat) => ({ seat, joined: this.occupants.get(seat)!.joined })).sort((a, b) => a.joined - b.joined);
      const dealerSeat = this.lastDealer === -1 ? 0 : (ordered.find((entry) => entry.joined > this.lastDealer) ?? ordered[0]).seat;
      const dealer = this.occupants.get(dealerSeat)!;
      this.occupants.set(dealerSeat, this.occupants.get(0)!);
      this.occupants.set(0, dealer);
      this.lastDealer = dealer.joined;
      this.round = new XiDach(seats, 0);
    }
    this.resultNames = new Map(seats.map((seat) => [seat, this.occupants.get(seat)!.name]));
    this.active = true;
  }

  depart(id: string, token?: string): void {
    const seat = this.seatOf(id);
    if (seat === null) return;
    const occupant = this.occupants.get(seat)!;
    occupant.id = null;
    occupant.ready = false;
    if (token) {
      occupant.token = token;
      occupant.reserve = setTimeout(() => {
        occupant.token = undefined;
        occupant.reserve = undefined;
        const position = [...this.occupants].find(([, player]) => player === occupant)?.[0];
        if (position === undefined) return;
        if (!this.active) this.removeOccupant(position);
        this.handleDeparture(position);
      }, RECONNECT_MS);
      occupant.reserve.unref();
      this.publish(false);
    } else {
      if (!this.active) this.removeOccupant(seat);
      this.handleDeparture(seat);
    }
  }

  private handleDeparture(seat: number): void {
    const turn = this.round?.turn;
    if (this.active && this.round instanceof Poker) this.round.forfeit(seat);
    this.publish(turn === seat || this.round?.turn !== turn);
  }

  private removeOccupant(seat: number): void {
    this.occupants.delete(seat);
    if (this.lastWinner === seat) this.lastWinner = (seat + 1) % this.capacity;
  }

  rejoin(member: Member, token: string): void {
    const occupant = [...this.occupants.values()].find((player) => player.token === token && !player.id);
    if (!occupant) return;
    clearTimeout(occupant.reserve);
    occupant.reserve = undefined;
    occupant.token = undefined;
    occupant.id = member.id;
    occupant.name = member.name;
    this.publish(false);
  }

  private publish(resetTimer: boolean): void {
    if (this.active && this.round) {
      const round = this.round;
      // Explicit departures cannot stall a table while their former seats finish the hand.
      while (round.turn !== null) {
        const occupant = this.occupants.get(round.turn);
        if (occupant?.id || occupant?.token) break;
        round.timeout(round.turn);
      }
      if (round.turn === null) {
        this.active = false;
        if (round instanceof TienLen) this.lastWinner = round.winner;
        for (const [seat, occupant] of this.occupants) {
          occupant.ready = false;
          if (round instanceof Poker) occupant.chips = round.players.get(seat)!.chips;
          if (!occupant.id && !occupant.token) this.removeOccupant(seat);
        }
      }
    }
    if (resetTimer || !this.active) {
      clearTimeout(this.timer);
      this.timer = undefined;
      if (this.active) {
        this.timer = setTimeout(() => {
          const round = this.round!;
          if (round.turn !== null) round.timeout(round.turn);
          this.publish(true);
        }, TURN_MS);
        this.timer.unref();
      }
    }
    this.revision++;
    this.changed();
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const occupant of this.occupants.values()) clearTimeout(occupant.reserve);
  }
}
