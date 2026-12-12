import { rank, type Card, type CardMove, type CardOptions } from '../../shared/cardTable';
import { Deck } from './deck';
import { CardRound } from './round';

import { beatsTien, groups, strength, tienCombo } from '../../shared/tienLenRules';

type Combo = NonNullable<ReturnType<typeof tienCombo>>;
function pairRun(counts: number[], n: number, low?: number): boolean {
  return counts.some((count, rank) => count >= 2 && rank >= 3 && (low === undefined || low === rank) &&
    rank + n <= counts.length && counts.slice(rank, rank + n).every((amount) => amount >= 2));
}

function immediate(hand: Card[], fresh: boolean): string | undefined {
  const counts = groups(hand);
  if (fresh) {
    if (hand.includes(4) && (counts[3] === 4 || pairRun(counts, 3, 3))) return 'Tới trắng · bộ có 3♠';
    return;
  }
  if (counts[2] === 4) return 'Tới trắng · tứ quý heo';
  if (counts.reduce((total, count) => total + Math.floor(count / 2), 0) === 6) return 'Tới trắng · sáu đôi';
  if (counts.slice(3).every(Boolean)) return 'Tới trắng · sảnh rồng';
  if (pairRun(counts, 5)) return 'Tới trắng · năm đôi thông';
}

export class TienLen extends CardRound {
  private passed = new Set<number>();
  private played = new Set<number>();
  private lockedOut = new Set<number>();
  private placements: number[] = [];
  private last: number | null = null;
  private combo: Combo | null = null;
  private required?: Card;
  winner: number | null = null;

  constructor(seats: number[], previousWinner: number | null, deck?: Deck, previousDeal = -1) {
    super(seats, deck);
    this.dealer = this.next(previousDeal);
    this.deal(13, this.next(this.dealer));
    for (const hand of this.hands.values()) hand.sort((a, b) => strength(a) - strength(b));
    for (const [seat, hand] of this.hands) {
      const text = immediate(hand, previousWinner === null);
      if (text) {
        this.result.push({ seat, text });
        this.revealed.add(seat);
      }
    }
    this.phase = 'Đang đánh';
    if (this.result.length) {
      this.winner = this.result[0].seat;
      this.finish();
      return;
    }
    if (previousWinner !== null && this.hands.has(previousWinner)) this.turn = previousWinner;
    else if (previousWinner !== null) this.turn = this.next(previousWinner);
    else {
      const lead = seats.reduce((a, b) => strength(this.hands.get(a)![0]) < strength(this.hands.get(b)![0]) ? a : b);
      this.turn = lead;
      this.required = this.hands.get(lead)![0];
    }
  }

  options(seat: number): CardOptions {
    if (seat === this.turn) return { actions: this.combo ? ['play', 'pass'] : ['play'], requiredCard: this.required };
    // A passed player may use four consecutive pairs while a chop target is still live.
    const hand = this.hands.get(seat);
    if (this.turn !== null && hand && this.passed.has(seat) && this.combo && pairRun(groups(hand), 4)) {
      const target = this.combo;
      if ((rank(target.high) === 2 && ['single', 'pair'].includes(target.kind)) ||
        target.kind === 'four' || target.kind === 'pairs') return { actions: ['play'] };
    }
    return { actions: [] };
  }

  move(seat: number, move: CardMove): boolean {
    if (!this.options(seat).actions.includes(move.type)) return false;
    if (move.type === 'pass') this.passed.add(seat);
    else if (move.type === 'play') {
      const hand = this.hands.get(seat)!;
      if (!Array.isArray(move.cards) || move.cards.length > hand.length || !move.cards.every((card) => hand.includes(card))) return false;
      if (this.required !== undefined && !move.cards.includes(this.required)) return false;
      const combo = tienCombo(move.cards);
      if (!combo || (this.combo && !beatsTien(combo, this.combo))) return false;
      if (seat !== this.turn && (combo.kind !== 'pairs' || combo.size !== 8)) return false;
      this.required = undefined;
      this.center = [...move.cards].sort((a, b) => strength(a) - strength(b));
      this.combo = combo;
      this.last = seat;
      this.passed.delete(seat);
      this.played.add(seat);
      this.hands.set(seat, hand.filter((card) => !move.cards.includes(card)));
      if (!this.hands.get(seat)!.length) {
        this.placements.push(seat);
        if (this.winner === null) {
          this.winner = seat;
          for (const other of this.seats) if (!this.played.has(other)) this.lockedOut.add(other);
        }
      }
    }
    const hasCards = (other: number) => this.hands.get(other)!.length > 0;
    if (this.placements.length === this.seats.length - 1) {
      const last = this.seats.find(hasCards)!;
      this.placements.push(last);
      this.result = this.placements.map((who, i) => {
        const hand = this.hands.get(who)!;
        const counts = groups(hand);
        const flags = [
          this.lockedOut.has(who) ? 'Cóng' : '',
          counts[2] ? 'Thối heo ×' + counts[2] : '',
          counts.slice(3).includes(4) ? 'Thối tứ quý' : '',
          pairRun(counts, 4) ? 'Thối 4 đôi thông' : pairRun(counts, 3) ? 'Thối 3 đôi thông' : '',
        ].filter(Boolean);
        return { seat: who, text: [i === 0 ? 'Về nhất' : 'Hạng ' + (i + 1), ...flags].join(' · ') };
      });
      this.finish();
      return true;
    }
    const next = this.next(seat, (other) => other !== this.last && hasCards(other) && !this.passed.has(other));
    if (next !== -1) this.turn = next;
    else {
      this.turn = hasCards(this.last!) ? this.last : this.next(this.last!, hasCards);
      this.passed.clear();
      this.combo = null;
      this.center = [];
    }
    return true;
  }

  timeout(seat: number): void {
    if (this.combo) this.move(seat, { type: 'pass' });
    else this.move(seat, { type: 'play', cards: [this.required ?? this.hands.get(seat)![0]] });
  }
}
