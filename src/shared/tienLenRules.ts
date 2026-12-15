import { rank, suit, type Card } from './cardTable';

export const strength = (card: Card) => 4 * (rank(card) === 2 ? 15 : rank(card)) + suit(card);
type Combo = { kind: 'single' | 'pair' | 'triple' | 'four' | 'straight' | 'pairs'; size: number; high: Card };
export function groups(cards: Card[]): number[] {
  const counts = Array<number>(15).fill(0);
  for (const card of cards) counts[rank(card)]++;
  return counts;
}

export function tienCombo(cards: Card[]): Combo | null {
  if (!cards.length || cards.some((card) => !Number.isInteger(card) || card < 0 || card > 51) || new Set(cards).size !== cards.length) return null;
  const high = cards.reduce((a, b) => strength(a) > strength(b) ? a : b);
  const size = cards.length;
  if (cards.every((card) => rank(card) === rank(high)) && size <= 4) {
    return { kind: (['single', 'pair', 'triple', 'four'] as const)[size - 1], size, high };
  }
  const counts = groups(cards);
  const ranks = counts.flatMap((count, value) => count ? [value] : []);
  if (ranks[0] === 2 || ranks.length < 3 || ranks.at(-1)! - ranks[0] !== ranks.length - 1) return null;
  if (ranks.length === size) return { kind: 'straight', size, high };
  if ((size === 6 || size === 8) && ranks.every((value) => counts[value] === 2)) return { kind: 'pairs', size, high };
  return null;
}

export function beatsTien(next: Combo, previous: Combo): boolean {
  if (next.kind === previous.kind && next.size === previous.size) return strength(next.high) > strength(previous.high);
  const fourPairs = next.kind === 'pairs' && next.size === 8;
  if (rank(previous.high) === 2 && previous.kind === 'single') return next.kind === 'pairs' || next.kind === 'four';
  if (rank(previous.high) === 2 && previous.kind === 'pair') return fourPairs || next.kind === 'four';
  if (previous.kind === 'pairs' && previous.size === 6) return fourPairs || next.kind === 'four';
  return previous.kind === 'four' && fourPairs;
}

export function legalTienCombo(cards: Card[], previous: Combo | null, required: Card | undefined, inTurn: boolean) {
  if (required !== undefined && !cards.includes(required)) return null;
  const combo = tienCombo(cards);
  if (!combo || (!inTurn && !(combo.kind === 'pairs' && combo.size === 8))) return null;
  return previous && !beatsTien(combo, previous) ? null : combo;
}

// A 13-card hand has at most 8191 subsets. Search only on request, preferring
// plays that complete the selection and save higher cards for later.
export function suggestTien(hand: Card[], selected: Set<Card>, previous: Combo | null, required: Card | undefined, inTurn: boolean) {
  const rest = hand.filter(card => !selected.has(card));
  let best: Card[] = [];
  let lowest = Infinity;
  for (let mask = 0; mask < 1 << rest.length; mask++) {
    const cards = [...selected];
    for (let i = 0; i < rest.length; i++) {
      if (mask & (1 << i)) cards.push(rest[i]);
    }
    const combo = legalTienCombo(cards, previous, required, inTurn);
    if (!combo) continue;
    if (cards.length === hand.length) return cards;
    const score = cards.length * 64 + strength(combo.high);
    if (score < lowest) {
      best = cards;
      lowest = score;
    }
  }
  return best;
}
