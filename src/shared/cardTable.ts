export const CARD_GAMES = {
  poker: { name: "Texas Hold’em", min: 2, max: 10 },
  tienLen: { name: 'Tiến Lên Miền Nam', min: 2, max: 4 },
  xiDach: { name: 'Xì Dách', min: 2, max: 7 },
} as const;

/** Texas Hold'em forced bets, shared so the table UI shows what the server charges. */
export const POKER_BLINDS = { small: 1, big: 2 } as const;

export type CardMode = keyof typeof CARD_GAMES;
export type Card = number;
export const rank = (card: Card) => Math.floor(card / 4) + 2;
export const suit = (card: Card) => card % 4;
const RANK_LABELS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const cardLabel = (card: Card) => RANK_LABELS[rank(card) - 2] + '♠♣♦♥'[suit(card)];

export type CardMove =
  | { type: 'fold' | 'check' | 'call' | 'allIn' | 'pass' | 'hit' | 'stand' }
  | { type: 'raise'; amount: number }
  | { type: 'play'; cards: Card[] };

export type TableAction =
  | { type: 'configure'; mode: CardMode; capacity: number }
  | { type: 'sit'; seat: number }
  | { type: 'leave' | 'ready' | 'start' }
  | { type: 'move'; revision: number; move: CardMove };

export type CardSeatView = {
  seat: number; id: string | null; name: string; occupied: boolean; ready: boolean; count: number;
  reserved?: boolean; chips?: number; committed?: number; folded?: boolean; revealed?: Card[];
};
export type CardRoundView = {
  phase: string; turn: number | null; dealer: number | null; center: Card[];
  result: { seat: number; text: string }[];
  pot?: number;
};
export type CardOptions = {
  actions: CardMove['type'][];
  minRaise?: number; maxRaise?: number; call?: number; requiredCard?: Card;
  total?: number; handName?: string;
};
export type CardTableView = {
  mode: CardMode; capacity: number; revision: number; seats: CardSeatView[];
  round: CardRoundView | null; active: boolean; ownSeat: number | null;
  hand: Card[]; options: CardOptions;
};
