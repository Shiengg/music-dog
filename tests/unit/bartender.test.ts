import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Room } from '../../src/server/Room';
import { BAR_STOOLS, CHEERS, type Cheers } from '../../src/shared/protocol';

describe('bartender cheers', () => {
  const completed: Cheers[] = [];
  let room: Room;

  beforeEach(() => {
    vi.useFakeTimers();
    completed.length = 0;
    room = new Room('bar', (event, ...args) => {
      if (event === 'cheers:go') completed.push(args[0] as Cheers);
    });
    room.join('a', 'An', { color: 0, hat: 'none' });
    room.move('a', BAR_STOOLS.x, BAR_STOOLS.z[2]);
    room.setDrink('a', 'coffee');
    room.emote('a', 'sit');
  });

  afterEach(() => {
    room.dispose();
    vi.useRealTimers();
  });

  it('clinks with a lone seated guest even if someone else is in the room', () => {
    room.join('b', 'Bình', { color: 0, hat: 'none' });
    room.cheersStart('a');
    vi.advanceTimersByTime(CHEERS.countdownMs);
    expect(completed).toMatchObject([{ members: ['a'], bartender: true }]);
  });

  it('leaves an existing group toast to its guests', () => {
    room.join('b', 'Bình', { color: 0, hat: 'none' });
    room.move('b', BAR_STOOLS.x, BAR_STOOLS.z[3]);
    room.setDrink('b', 'soda');
    room.cheersStart('a');
    room.cheersStart('b');
    vi.advanceTimersByTime(CHEERS.countdownMs);
    expect(completed).toMatchObject([{ members: ['a', 'b'] }]);
    expect(completed[0].bartender).toBeUndefined();
  });

  it('does not join when another guest sits down during the countdown', () => {
    room.join('b', 'Bình', { color: 0, hat: 'none' });
    room.cheersStart('a');
    room.move('b', BAR_STOOLS.x, BAR_STOOLS.z[3]);
    room.emote('b', 'sit');
    vi.advanceTimersByTime(CHEERS.countdownMs);
    expect(completed[0].bartender).toBeUndefined();
  });

  it('does not join if the guest stands before the clink', () => {
    room.cheersStart('a');
    room.emote('a', null);
    vi.advanceTimersByTime(CHEERS.countdownMs);
    expect(completed[0].bartender).toBeUndefined();
  });
});
