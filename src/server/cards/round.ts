import type { Card, CardMove, CardOptions, CardRoundView } from '../../shared/cardTable';
import { Deck } from './deck';

export abstract class CardRound {
  readonly hands = new Map<number, Card[]>();
  turn: number | null = null;
  dealer: number | null = null;
  phase = '';
  center: Card[] = [];
  result: CardRoundView['result'] = [];
  readonly revealed = new Set<number>();

  constructor(readonly seats: readonly number[], protected readonly deck = new Deck()) {
    for (const seat of seats) this.hands.set(seat, []);
  }

  protected deal(count: number, first: number): void {
    let seat = first;
    for (let i = 0; i < count * this.seats.length; i++) {
      this.hands.get(seat)!.push(this.deck.draw());
      seat = this.next(seat);
    }
  }

  next(after: number, accept: (seat: number) => boolean = () => true): number {
    return this.seats.find((seat) => seat > after && accept(seat)) ?? this.seats.find(accept) ?? -1;
  }

  view(): CardRoundView {
    return { phase: this.phase, turn: this.turn, dealer: this.dealer, center: [...this.center], result: [...this.result] };
  }

  protected finish(): void {
    this.turn = null;
    this.phase = 'Kết quả';
  }

  abstract options(seat: number): CardOptions;
  abstract move(seat: number, move: CardMove): boolean;
  abstract timeout(seat: number): void;
}
