import { POKER_BLINDS, rank, suit, type Card, type CardMove, type CardOptions } from '../../shared/cardTable';
import { Deck } from './deck';
import { CardRound } from './round';

const BIG_BLIND: number = POKER_BLINDS.big;
const STREETS = ['Pre-flop', 'Flop', 'Turn', 'River'];
const HAND_NAMES = ['Mậu thầu', 'Một đôi', 'Hai đôi', 'Sám', 'Sảnh', 'Thùng', 'Cù lũ', 'Tứ quý', 'Thùng phá sảnh'];
function encode(category: number, ranks: number[]): number {
  return Array.from({ length: 5 }, (_, i) => ranks[i] ?? 0).reduce((score, value) => 15 * score + value, category);
}

function five(cards: Card[]): number {
  const counts = new Map<number, number>();
  for (const card of cards) counts.set(rank(card), (counts.get(rank(card)) ?? 0) + 1);
  const sorted = [...counts.keys()].sort((a, b) => b - a);
  const groups = [...sorted].sort((a, b) => counts.get(b)! - counts.get(a)!);
  const flush = cards.every((card) => suit(card) === suit(cards[0]));
  const straight = sorted.length === 5 && (sorted[0] - sorted[4] === 4 ? sorted[0] : sorted.join() === '14,5,4,3,2' ? 5 : 0);
  if (straight && flush) return encode(8, [straight]);
  if (counts.get(groups[0]) === 4) return encode(7, groups);
  if (counts.get(groups[0]) === 3 && counts.get(groups[1]) === 2) return encode(6, groups);
  if (flush) return encode(5, sorted);
  if (straight) return encode(4, [straight]);
  if (counts.get(groups[0]) === 3) return encode(3, groups);
  if (counts.get(groups[1]) === 2) return encode(2, groups);
  if (counts.get(groups[0]) === 2) return encode(1, groups);
  return encode(0, sorted);
}

export function pokerScore(cards: Card[]): number {
  let best = 0;
  for (let a = 0; a < cards.length - 4; a++)
    for (let b = a + 1; b < cards.length - 3; b++)
      for (let c = b + 1; c < cards.length - 2; c++)
        for (let d = c + 1; d < cards.length - 1; d++)
          for (let e = d + 1; e < cards.length; e++)
            best = Math.max(best, five([cards[a], cards[b], cards[c], cards[d], cards[e]]));
  return best;
}

type Player = { chips: number; street: number; total: number; folded: boolean; actedAt: number | null };
export class Poker extends CardRound {
  readonly players = new Map<number, Player>();
  private street = 0;
  private target = BIG_BLIND;
  private raiseBy = BIG_BLIND;
  private pot = 0;

  constructor(stacks: ReadonlyMap<number, number>, button: number, deck?: Deck) {
    super([...stacks.keys()], deck);
    this.dealer = button;
    this.phase = STREETS[0];
    for (const [seat, chips] of stacks) this.players.set(seat, { chips, street: 0, total: 0, folded: false, actedAt: null });
    const small = this.seats.length === 2 ? button : this.next(button);
    const big = this.next(small);
    this.deal(2, this.next(button));
    this.commit(this.players.get(small)!, POKER_BLINDS.small);
    this.commit(this.players.get(big)!, BIG_BLIND);
    this.advance(big);
  }

  override view() {
    return { ...super.view(), pot: this.pot };
  }

  private commit(player: Player, amount: number): void {
    const paid = Math.min(player.chips, amount);
    player.chips -= paid;
    player.street += paid;
    player.total += paid;
    this.pot += paid;
  }

  private live() {
    return this.seats.filter((seat) => !this.players.get(seat)!.folded);
  }

  options(seat: number): CardOptions {
    const player = this.players.get(seat);
    if (!player || player.folded || !player.chips || this.turn === null) return { actions: [] };
    const call = this.target - player.street;
    if (seat !== this.turn) return { actions: [], call: Math.min(player.chips, call) };
    const maxRaise = player.street + player.chips;
    const minRaise = this.target + this.raiseBy;
    const actions: CardOptions['actions'] = ['fold', call ? 'call' : 'check'];
    const canRaise = (player.actedAt === null || this.target - player.actedAt >= this.raiseBy)
      && this.live().some((other) => other !== seat && this.players.get(other)!.chips > 0);
    if (maxRaise >= minRaise && canRaise) actions.push('raise');
    if (maxRaise <= this.target || canRaise) actions.push('allIn');
    return { actions, call: Math.min(player.chips, call), minRaise, maxRaise };
  }

  move(seat: number, move: CardMove): boolean {
    const options = this.options(seat);
    if (!options.actions.includes(move.type)) return false;
    const player = this.players.get(seat)!;
    switch (move.type) {
      case 'fold': player.folded = true; break;
      case 'check': break;
      case 'call': this.commit(player, options.call!); break;
      case 'raise':
        if (!Number.isSafeInteger(move.amount) || move.amount < options.minRaise! || move.amount > options.maxRaise!) return false;
        this.commit(player, move.amount - player.street);
        break;
      case 'allIn': this.commit(player, player.chips); break;
    }
    const increase = player.street - this.target;
    if (increase >= this.raiseBy) this.raiseBy = increase;
    this.target = Math.max(this.target, player.street);
    player.actedAt = this.target;
    this.advance(seat);
    return true;
  }

  timeout(seat: number): void {
    this.move(seat, { type: this.options(seat).actions.includes('check') ? 'check' : 'fold' });
  }

  forfeit(seat: number): void {
    const player = this.players.get(seat);
    if (this.turn === null || !player || player.folded || !player.chips) return;
    player.folded = true;
    this.advance(this.turn === seat ? seat : this.turn - 1);
  }

  private advance(after: number): void {
    const live = this.live();
    if (live.length === 1) return this.settle(live);
    const funded = live.filter((seat) => this.players.get(seat)!.chips > 0);
    const effectiveTarget = funded.length < 2 ? Math.max(...live.map((seat) => this.players.get(seat)!.street)) : this.target;
    if (funded.length < 2) this.target = effectiveTarget;
    const next = this.next(after, (seat) => {
      const p = this.players.get(seat)!;
      return funded.includes(seat) && (p.street < effectiveTarget || (funded.length >= 2 && p.actedAt === null));
    });
    if (next !== -1) {
      this.turn = next;
      return;
    }
    if (this.street === 3) return this.settle(live);
    this.street++;
    this.phase = STREETS[this.street];
    this.deck.draw();
    for (let i = 0; i < (this.street === 1 ? 3 : 1); i++) this.center.push(this.deck.draw());
    this.target = 0;
    this.raiseBy = BIG_BLIND;
    for (const player of this.players.values()) {
      player.street = 0;
      player.actedAt = null;
    }
    this.advance(this.dealer!);
  }

  private settle(live: number[]): void {
    const scores = new Map(live.map((seat) => [seat, live.length > 1 ? pokerScore([...this.hands.get(seat)!, ...this.center]) : 0]));
    if (live.length > 1) for (const seat of live) this.revealed.add(seat);
    const levels = [...new Set([...this.players.values()].map((player) => player.total))].sort((a, b) => a - b);
    const awards = new Map<number, number>();
    let previous = 0;
    for (const level of levels) {
      const contributors = this.seats.filter((seat) => this.players.get(seat)!.total >= level);
      const amount = (level - previous) * contributors.length;
      previous = level;
      if (!amount) continue;
      const eligible = contributors.filter((seat) => scores.has(seat));
      if (contributors.length === 1 || !eligible.length) {
        for (const seat of contributors) this.players.get(seat)!.chips += amount / contributors.length;
        continue;
      }
      const best = Math.max(...eligible.map((seat) => scores.get(seat)!));
      const winners = eligible.filter((seat) => scores.get(seat) === best)
        .sort((a, b) => Number(a <= this.dealer!) - Number(b <= this.dealer!) || a - b);
      winners.forEach((seat, index) => {
        const paid = Math.floor(amount / winners.length) + Number(index < amount % winners.length);
        awards.set(seat, (awards.get(seat) ?? 0) + paid);
        this.players.get(seat)!.chips += paid;
      });
    }
    this.result = [...awards].map(([seat, amount]) => ({
      seat, text: '+' + amount + (live.length > 1 ? ' · ' + HAND_NAMES[Math.floor(scores.get(seat)! / 15 ** 5)] : ''),
    }));
    this.finish();
  }
}
