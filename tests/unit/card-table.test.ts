import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AVATAR_RADIUS, hit, resolveMove, type Box } from '../../src/client/world/colliders';
import { CARD_TABLE_COLLIDERS } from '../../src/client/world/CardTableModel';
import { CardTable } from '../../src/server/cards/CardTable';
import { Deck } from '../../src/server/cards/deck';
import { Poker, pokerScore } from '../../src/server/cards/poker';
import { TienLen } from '../../src/server/cards/tienLen';
import { XiDach, xiHand } from '../../src/server/cards/xiDach';
import { Room } from '../../src/server/Room';
import { CARD_TABLE, cardSeats } from '../../src/shared/cardLayout';
import { CARD_GAMES, type CardMode } from '../../src/shared/cardTable';
import { BAR, ROOM, ROOM_BOUNDS, type Member } from '../../src/shared/protocol';
import { beatsTien, suggestTien, tienCombo } from '../../src/shared/tienLenRules';

const card = (rank: number, suit = 0) => (rank - 2) * 4 + suit;
function stacked(draws: number[]): Deck {
  const remaining = Array.from({ length: 52 }, (_, n) => n);
  return new Deck((size) => {
    const desired = draws[52 - size];
    const at = desired === undefined ? 0 : remaining.indexOf(desired);
    if (at === -1) throw new Error('Duplicate fixture card');
    remaining[at] = remaining[size - 1];
    remaining.length = size - 1;
    return at;
  });
}
const member = (i: number): Member => ({
  id: 'p' + i, name: 'Player ' + i, x: CARD_TABLE.x + 3, z: CARD_TABLE.z,
  look: { color: 0, hat: 'none', face: 'none', neck: 'none', back: 'none' }, joinedAt: 0, emote: null, hp: 100, mic: false, drink: null,
});
const layouts = (Object.entries(CARD_GAMES) as [CardMode, typeof CARD_GAMES[CardMode]][])
  .flatMap(([mode, { min, max }]) => Array.from({ length: max - min + 1 }, (_, i) => [mode, min + i] as const));
const disposables: { dispose(): void }[] = [];
afterEach(() => {
  for (const entry of disposables.splice(0)) entry.dispose();
  vi.useRealTimers();
});
const table = () => {
  const result = new CardTable(() => {});
  disposables.push(result);
  return result;
};

it('draws exactly 52 distinct cards and refuses a 53rd', () => {
  const deck = new Deck();
  expect(new Set(Array.from({ length: 52 }, () => deck.draw())).size).toBe(52);
  expect(() => deck.draw()).toThrow('exhausted');
});

describe.each(layouts)('%s at %i seats', (mode, capacity) => {
  it('enforces capacity, serves private views, and completes with conserved cards/chips', () => {
    vi.useFakeTimers();
    const game = table();
    const people = Array.from({ length: capacity }, (_, i) => member(i));
    expect(game.act(people[0], { type: 'configure', mode, capacity: CARD_GAMES[mode].max + 1 }).ok).toBe(false);
    expect(game.act(people[0], { type: 'configure', mode, capacity }).ok).toBe(true);
    expect(game.act(member(99), { type: 'sit', seat: capacity }).ok).toBe(false);
    people.forEach((person, seat) => {
      expect(game.act(person, { type: 'sit', seat }).ok).toBe(true);
      expect(game.act(member(99), { type: 'sit', seat }).ok).toBe(false);
    });
    expect(game.act(people[0], { type: 'start' }).ok).toBe(false);
    people.forEach((person) => expect(game.act(person, { type: 'ready' }).ok).toBe(true));
    expect(game.act(people[0], { type: 'start' }).ok).toBe(true);
    const spectator = game.snapshot('p99');
    const all = people.flatMap((person) => game.snapshot(person.id).hand);
    expect(all).toHaveLength(capacity * (mode === 'tienLen' ? 13 : 2));
    expect(new Set(all).size).toBe(all.length);
    expect(spectator.hand).toEqual([]);
    expect(spectator.options.actions).toEqual([]);
    expect(game.act(member(99), { type: 'move', revision: spectator.revision, move: { type: 'fold' } }).ok).toBe(false);
    if (spectator.active) {
      expect(spectator.seats.every((seat) => seat.revealed === undefined)).toBe(true);
      expect(game.act(people[0], { type: 'configure', mode, capacity }).ok).toBe(false);
    }
    const placements = game.placements();
    for (let i = 0; i < 450 && game.snapshot('').active; i++) vi.advanceTimersToNextTimer();
    const final = game.snapshot('');
    expect(final.active).toBe(false);
    expect(final.round!.result.length).toBeGreaterThan(0);
    expect(game.placements()).toEqual(placements);
    if (mode === 'poker') expect(final.seats.reduce((sum, seat) => sum + seat.chips!, 0)).toBe(capacity * 100);
    if (mode === 'xiDach') expect(new Set(final.seats.flatMap((seat) => seat.revealed ?? [])).size)
      .toBe(final.seats.reduce((sum, seat) => sum + seat.count, 0));
  });

  it('keeps chairs, egress and the main aisle clear in the baked lounge', () => {
    const source = readFileSync(new URL('../../src/client/world/lounge.scene.bin', import.meta.url));
    const { layout } = JSON.parse(gunzipSync(source).toString()) as { layout: { colliders: Box[] } };
    const seats = cardSeats(mode, capacity);
    const boxes = seats.map(({ x, z, chairRadius }) => ({
      minX: x - chairRadius, maxX: x + chairRadius,
      minZ: z - chairRadius, maxZ: z + chairRadius,
    }));
    const furniture = [...layout.colliders, ...CARD_TABLE_COLLIDERS];
    const all = [...furniture, ...boxes];
    for (const [i, seat] of seats.entries()) {
      expect(seat.x).toBeGreaterThan(ROOM.minX + 1);
      expect(hit(furniture, seat.x, seat.z, seat.chairRadius)).toBe(false);
      expect(hit(boxes.filter((_, j) => j !== i), seat.x, seat.z, AVATAR_RADIUS)).toBe(false);
      expect(hit(all, seat.exitX, seat.exitZ)).toBe(false);
      expect(Math.sin(seat.facing) * (CARD_TABLE.x - seat.x) + Math.cos(seat.facing) * (CARD_TABLE.z - seat.z)).toBeGreaterThan(0);
    }
    const symmetric = (mirrorX: boolean) => seats.every((seat) => seats.some((other) =>
      Math.abs(other.x - (mirrorX ? 2 * CARD_TABLE.x - seat.x : seat.x)) < 0.001 &&
      Math.abs(other.z - (mirrorX ? seat.z : 2 * CARD_TABLE.z - seat.z)) < 0.001));
    expect(symmetric(true)).toBe(true);
    if (capacity % 2 === 0 && mode !== 'poker') expect(symmetric(false)).toBe(true);
    expect(CARD_TABLE.x + BAR.counterX).toBe(0);
    expect(CARD_TABLE.z).toBe(BAR.centerZ);
    for (let z = CARD_TABLE.z - 4.6; z <= CARD_TABLE.z + 4.6; z += 0.1) {
      const x = CARD_TABLE.x + 4;
      expect(resolveMove(all, x, z, x, z + 0.1).z).toBeCloseTo(z + 0.1, 8);
      if (z > CARD_TABLE.z - 4.25 && z < CARD_TABLE.z + 4.25)
        expect(hit(all, ROOM_BOUNDS.minX, z)).toBe(false);
    }
  });
});

it('keeps the former boxing area walkable in the prebuilt lounge', () => {
  const source = readFileSync(new URL('../../src/client/world/lounge.scene.bin', import.meta.url));
  const { layout } = JSON.parse(gunzipSync(source).toString()) as { layout: { colliders: Box[] } };
  const furniture = [...layout.colliders, ...CARD_TABLE_COLLIDERS];
  for (let x = -22; x <= -14; x += 0.25) {
    for (let z = -1; z <= 7; z += 0.25) {
      expect(hit(furniture, x, z)).toBe(false);
    }
  }
});

it('drops a disconnected player from the table: the hand folds, the seat frees, and rejoining starts as a spectator', () => {
  const room = new Room('cards', () => {});
  disposables.push(room);
  const a = room.join('a', 'An', null);
  const b = room.join('b', 'Bình', null);
  const c = room.join('c', 'Chi', null);
  for (const m of [a, b, c]) room.move(m.id, CARD_TABLE.x + 3, CARD_TABLE.z);
  for (const [seat, m] of [a, b].entries()) {
    expect(room.cards.act(m, { type: 'sit', seat }).ok).toBe(true);
    room.cards.act(m, { type: 'ready' });
  }
  room.cards.act(a, { type: 'start' });
  const before = room.snapshot('a');
  room.move('a', 0, 0);
  expect(a.x).toBe(cardSeats('poker', 2)[0].x);
  room.leave('a');
  // Heads-up: An's hand folds, Bình takes the blinds, and seat 0 is free again straight away.
  const after = room.snapshot('b').cards!;
  expect(after.active).toBe(false);
  expect(after.seats[0].occupied).toBe(false);
  expect(after.round?.result).toEqual([{ seat: 1, text: '+2' }]);
  const gate = room.admit('a2', { token: before.rejoinToken });
  if (!gate.ok) throw new Error(gate.error);
  const a2 = room.join('a2', 'An', null);
  room.move(a2.id, CARD_TABLE.x + 3, CARD_TABLE.z);
  expect(room.snapshot('a2').cards!).toMatchObject({ ownSeat: null, hand: [] });
  expect(room.cards.act(a2, { type: 'sit', seat: 0 }).ok).toBe(true);
  room.cards.act(a2, { type: 'leave' });
  expect(room.snapshot('b').cards!.seats[0]).toEqual({ seat: 0, name: '', id: null, occupied: false, ready: false, count: 0 });
  room.cards.act(b, { type: 'leave' });
  expect(room.cards.act(c, { type: 'configure', mode: 'xiDach', capacity: 7 }).ok).toBe(true);
  expect(room.snapshot('c').cards!.round).toBeNull();
});

it('drops the stale connection when the same tab reconnects first, so its seat never hangs', () => {
  const room = new Room('cards', () => {});
  disposables.push(room);
  const a = room.join('a', 'An', null);
  const b = room.join('b', 'Bình', null);
  for (const m of [a, b]) room.move(m.id, CARD_TABLE.x + 3, CARD_TABLE.z);
  expect(room.cards.act(a, { type: 'sit', seat: 0 }).ok).toBe(true);
  // The old transport has not timed out yet when the tab's new socket presents its token.
  const gate = room.admit('a2', { token: room.snapshot('a').rejoinToken });
  expect(gate).toMatchObject({ ok: true, replaced: 'a' });
  expect(room.members.has('a')).toBe(false);
  expect(room.snapshot('b').cards!.seats[0].occupied).toBe(false);
});

it('switches idle modes with seated players and remaps only seats outside the new capacity', () => {
  const game = table();
  game.act(member(0), { type: 'configure', mode: 'poker', capacity: 10 });
  game.act(member(0), { type: 'sit', seat: 1 });
  game.act(member(1), { type: 'sit', seat: 8 });
  game.act(member(0), { type: 'ready' });
  expect(game.act(member(2), { type: 'configure', mode: 'xiDach', capacity: 2 }).ok).toBe(false);
  expect(game.act(member(0), { type: 'configure', mode: 'xiDach', capacity: 2 }).ok).toBe(true);
  expect(game.snapshot('p0')).toMatchObject({ ownSeat: 1, mode: 'xiDach', round: null });
  expect(game.snapshot('p1').ownSeat).toBe(0);
  expect(game.snapshot('').seats.every((seat) => !seat.ready)).toBe(true);
});

it('frees a departed seat at once and retires a departed hand without revealing it to a replacement', () => {
  const game = table();
  for (const i of [0, 1]) game.act(member(i), { type: 'sit', seat: i });
  game.depart('p0');
  expect(game.snapshot('').seats[0].occupied).toBe(false);
  game.act(member(2), { type: 'sit', seat: 0 });
  for (const i of [2, 1]) game.act(member(i), { type: 'ready' });
  game.act(member(2), { type: 'start' });
  game.depart('p2');
  expect(game.snapshot('').active).toBe(false);
  expect(game.act(member(3), { type: 'sit', seat: 0 }).ok).toBe(true);
  expect(game.snapshot('p3').hand).toEqual([]);
});

describe('Hold’em', () => {
  it('orders wheel, higher straight and full house and uses the best of seven', () => {
    const wheel = [card(14), card(2, 1), card(3), card(4, 2), card(5)];
    const six = [card(6), ...wheel];
    const house = [card(4), card(4, 1), card(4, 2), card(5), card(5, 1)];
    expect(pokerScore(six)).toBeGreaterThan(pokerScore(wheel));
    expect(pokerScore(house)).toBeGreaterThan(pokerScore(six));
  });
  it('deals two cards, builds side pots, runs out an all-in and returns chips', () => {
    const draws = [card(12), card(13), card(14), card(12, 1), card(13, 1), card(14, 1),
      card(8), card(2), card(4, 1), card(6, 2), card(9), card(10, 3), card(11), card(3)];
    const poker = new Poker(new Map([[0, 5], [1, 10], [2, 20]]), 0, stacked(draws));
    expect(poker.turn).toBe(0);
    expect(poker.move(0, { type: 'raise', amount: 3 })).toBe(false);
    expect(poker.move(0, { type: 'allIn' })).toBe(true);
    expect(poker.move(1, { type: 'allIn' })).toBe(true);
    expect(poker.move(2, { type: 'call' })).toBe(true);
    expect(poker.turn).toBeNull();
    expect(poker.center).toHaveLength(5);
    expect([...poker.players.values()].map((p) => p.chips)).toEqual([15, 0, 20]);
  });
  it('sends an odd chip clockwise from the button and hides the folded hand', () => {
    const draws = [card(2), card(3), card(4), card(5), card(6), card(7),
      card(8), card(10, 2), card(11, 2), card(12, 2), card(9), card(13, 2), card(10), card(14, 2)];
    const poker = new Poker(new Map([[0, 20], [1, 20], [2, 20]]), 0, stacked(draws));
    poker.move(0, { type: 'call' });
    poker.move(1, { type: 'fold' });
    poker.move(2, { type: 'check' });
    expect(poker.turn).toBe(2);
    while (poker.turn !== null) poker.timeout(poker.turn);
    expect([...poker.players.values()].map((p) => p.chips)).toEqual([20, 19, 21]);
    expect([...poker.revealed]).toEqual([0, 2]);
  });
  it('folds departing players while preserving the active turn and an already all-in hand', () => {
    const poker = new Poker(new Map([[0, 20], [1, 20], [2, 2], [3, 20]]), 0);
    expect(poker.turn).toBe(3);
    poker.forfeit(1);
    expect(poker.players.get(1)!.folded).toBe(true);
    expect(poker.turn).toBe(3);
    poker.forfeit(2);
    expect(poker.players.get(2)!.folded).toBe(false);
    poker.forfeit(3);
    expect(poker.turn).toBe(0);
  });
  it('assigns heads-up blinds and prevents a short raise reopening until a full raise is faced', () => {
    const duel = new Poker(new Map([[0, 20], [1, 20]]), 0);
    expect(duel.turn).toBe(0);
    expect(duel.players.get(0)!.street).toBe(1);
    duel.move(0, { type: 'call' });
    duel.move(1, { type: 'check' });
    expect(duel.turn).toBe(1);
    const poker = new Poker(new Map([[0, 30], [1, 5], [2, 30]]), 0);
    poker.move(0, { type: 'raise', amount: 4 });
    poker.move(1, { type: 'allIn' });
    poker.move(2, { type: 'call' });
    expect(poker.options(0).actions).toEqual(['fold', 'call']);
  });
});

describe('Tiến Lên Miền Nam', () => {
  it('orders suits, rejects 2 in straights, and applies all major chop tiers', () => {
    const one = (value: number, s = 0) => tienCombo([card(value, s)])!;
    const pair = (value: number) => [card(value), card(value, 1)];
    const three = tienCombo([3, 4, 5].flatMap(pair))!;
    const four = tienCombo([3, 4, 5, 6].flatMap(pair))!;
    const quad = tienCombo([0, 1, 2, 3].map((s) => card(7, s)))!;
    expect(beatsTien(one(3, 3), one(3, 2))).toBe(true);
    expect(tienCombo([card(13), card(14), card(2)])).toBeNull();
    expect(beatsTien(three, one(2))).toBe(true);
    expect(beatsTien(three, tienCombo(pair(2))!)).toBe(false);
    expect(beatsTien(quad, three)).toBe(true);
    expect(beatsTien(quad, tienCombo(pair(2))!)).toBe(true);
    expect(beatsTien(four, quad)).toBe(true);
    expect(beatsTien(four, one(14))).toBe(false);
  });
  it('requires the opening card, locks passes until a new trick, and permits the previous winner to lead', () => {
    const game = new TienLen([0, 1, 2, 3], null, stacked([card(3), card(7), card(8), card(9), card(10)]));
    const lead = game.turn!;
    expect(game.options(lead).requiredCard).toBe(card(3));
    expect(game.move(lead, { type: 'play', cards: [card(10)] })).toBe(false);
    expect(game.move(lead, { type: 'play', cards: [card(3)] })).toBe(true);
    expect(game.move(game.turn!, { type: 'pass' })).toBe(true);
    expect(game.move(game.turn!, { type: 'pass' })).toBe(true);
    expect(game.move(game.turn!, { type: 'pass' })).toBe(true);
    expect(game.turn).toBe(lead);
    expect(game.center).toEqual([]);
    const shortHand = (start: number) => [...Array.from({ length: 12 }, (_, i) => card(start + Math.floor(i / 3), i % 3)), card(start + 4)];
    const left = shortHand(3);
    const right = shortHand(9);
    const next = new TienLen([0, 1], 1, stacked(left.flatMap((value, i) => [value, right[i]])));
    expect(next.turn).toBe(1);
    expect(next.options(1).requiredCard).toBeUndefined();
  });
  it('awards tới trắng when the opening hand contains all four threes', () => {
    const game = new TienLen([0, 1], null, stacked([card(3), card(8), card(3, 1), card(9), card(3, 2), card(10), card(3, 3)]));
    expect(game.turn).toBeNull();
    expect(game.result[0].text).toMatch(/Tới trắng/);
    expect(game.revealed.size).toBe(1);
  });
});

describe('Xì Dách', () => {
  it('uses Vietnamese Ace values and ranks double aces, natural, five-card, ordinary, bust and non', () => {
    expect(xiHand([card(14), card(11)]).name).toBe('Xì dách');
    expect(xiHand([card(14), card(14, 1)]).score).toBeGreaterThan(xiHand([card(14), card(11)]).score);
    expect(xiHand([card(14), card(6), card(5)]).total).toBe(21);
    expect(xiHand([card(14), card(2), card(6)]).total).toBe(19);
    expect(xiHand([card(2), card(3), card(4), card(5), card(7)]).name).toBe('Ngũ linh');
    expect(xiHand([card(14), card(2), card(3), card(4), card(5)]).score)
      .toBeGreaterThan(xiHand([card(2), card(3), card(4), card(5), card(7)]).score);
    expect(xiHand([card(10), card(11), card(12)]).name).toBe('Quắc');
    expect(xiHand([card(2), card(3)]).name).toBe('Non');
  });
  it('requires đủ tuổi, handles distinct dealer comparisons and ties', () => {
    const game = new XiDach([0, 1, 2], 0, stacked([card(5), card(8), card(8, 1), card(6), card(9), card(9, 1), card(10)]));
    expect(game.turn).toBe(1);
    expect(game.move(1, { type: 'stand' })).toBe(false);
    expect(game.move(1, { type: 'hit' })).toBe(true);
    expect(game.turn).toBe(2);
    expect(game.move(2, { type: 'stand' })).toBe(true);
    expect(game.phase).toBe('Nhà cái rút bài');
    expect(game.move(0, { type: 'stand' })).toBe(true);
    expect(game.result.map((r) => r.text.split(' · ')[0])).toEqual(['Nhà cái', 'Thắng', 'Hòa']);
  });
  it('rotates through the roster while keeping dealer position at seat zero', () => {
    vi.useFakeTimers();
    const game = table();
    game.act(member(0), { type: 'configure', mode: 'xiDach', capacity: 4 });
    const ids = [0, 1, 2, 3];
    ids.forEach((i) => game.act(member(i), { type: 'sit', seat: i }));
    const dealers: string[] = [];
    for (let round = 0; round < 5; round++) {
      ids.forEach((i) => game.act(member(i), { type: 'ready' }));
      game.act(member(0), { type: 'start' });
      const started = game.snapshot('');
      expect(started.round!.dealer).toBe(0);
      dealers.push(started.seats[0].id!);
      for (let i = 0; i < 10 && game.snapshot('').active; i++) vi.advanceTimersToNextTimer();
    }
    expect(dealers).toEqual(['p0', 'p1', 'p2', 'p3', 'p0']);
  });
});

it('suggests legal Tiến Lên plays for an opener, a partial pair and an out-of-turn chop', () => {
  const hand = [4, 5, 8, 9, 12, 13, 16, 17, 22];
  expect(suggestTien(hand, new Set(), null, 8, true)).toEqual([8]);
  expect(suggestTien(hand, new Set([12]), tienCombo([8, 9]), undefined, true)).toEqual([12, 13]);
  expect(suggestTien(hand, new Set(), tienCombo([0]), undefined, false)).toEqual(hand.slice(0, 8));
  expect(suggestTien(hand, new Set([22]), tienCombo([8, 9]), undefined, true)).toEqual([]);
});
