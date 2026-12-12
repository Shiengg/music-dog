import { rank, type Card, type CardMove, type CardOptions } from '../../shared/cardTable';
import { Deck } from './deck';
import { CardRound } from './round';

const MAX_HAND = 5;
const ENOUGH = 16;

export function xiHand(cards: Card[]) {
  const aces = cards.filter((card) => rank(card) === 14).length;
  const low = cards.reduce((sum, card) => sum + (rank(card) === 14 ? 1 : Math.min(10, rank(card))), 0);
  let totals = [low];
  for (let i = 0; i < aces; i++) totals = totals.flatMap((total) => [total, total + 9, total + 10]);
  const total = Math.max(...totals.filter((value) => value <= 21), low);
  if (cards.length === 2 && aces === 2) return { total, score: 500, name: 'Xì bàn' };
  if (cards.length === 2 && aces === 1 && low === 11) return { total, score: 400, name: 'Xì dách' };
  if (cards.length === MAX_HAND && low <= 21) return { total: low, score: 300 - low, name: 'Ngũ linh' };
  if (total > 21) return { total, score: 100, name: 'Quắc' };
  if (total < ENOUGH) return { total, score: 0, name: 'Non' };
  return { total, score: 200 + total, name: 'Đủ tuổi' };
}

export class XiDach extends CardRound {
  constructor(seats: number[], dealer: number, deck?: Deck) {
    super(seats, deck);
    this.dealer = dealer;
    this.phase = 'Nhà con rút bài';
    this.deal(2, this.next(dealer));
    if (xiHand(this.hands.get(dealer)!).score >= 400) this.settle();
    else this.advance(dealer);
  }

  private advance(after: number): void {
    if (after === this.dealer && this.turn === this.dealer) return this.settle();
    let next = this.next(after);
    while (next !== this.dealer && xiHand(this.hands.get(next)!).score >= 400) next = this.next(next);
    this.turn = next;
    if (next === this.dealer) this.phase = 'Nhà cái rút bài';
  }

  options(seat: number): CardOptions {
    const hand = this.hands.get(seat);
    if (!hand) return { actions: [] };
    const value = xiHand(hand);
    return {
      actions: seat === this.turn ? (value.total >= ENOUGH ? ['hit', 'stand'] : ['hit']) : [],
      total: value.total, handName: value.name,
    };
  }

  move(seat: number, move: CardMove): boolean {
    if (!this.options(seat).actions.includes(move.type)) return false;
    if (move.type === 'hit') {
      const hand = this.hands.get(seat)!;
      hand.push(this.deck.draw());
      if (hand.length < MAX_HAND && xiHand(hand).total < 21) return true;
    }
    this.advance(seat);
    return true;
  }

  timeout(seat: number): void {
    // An absent player draws until they can legally stand or the hand is complete.
    while (this.turn === seat) this.move(seat, { type: this.options(seat).actions.includes('stand') ? 'stand' : 'hit' });
  }

  private settle(): void {
    const dealer = xiHand(this.hands.get(this.dealer!)!);
    this.result = this.seats.map((seat) => {
      this.revealed.add(seat);
      const hand = xiHand(this.hands.get(seat)!);
      const outcome = seat === this.dealer ? 'Nhà cái' : hand.score > dealer.score ? 'Thắng' : hand.score === dealer.score ? 'Hòa' : 'Thua';
      return { seat, text: outcome + ' · ' + hand.name + ' (' + hand.total + ')' };
    });
    this.finish();
  }
}
