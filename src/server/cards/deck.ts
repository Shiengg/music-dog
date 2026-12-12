import { randomInt } from 'node:crypto';
import type { Card } from '../../shared/cardTable';

export class Deck {
  private readonly cards = Array.from({ length: 52 }, (_, i) => i);

  constructor(pick: (limit: number) => number = randomInt) {
    for (let i = this.cards.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
    }
  }

  draw(): Card {
    const card = this.cards.pop();
    if (card === undefined) throw new Error('Card deck exhausted');
    return card;
  }
}
