import { Server } from 'socket.io';
import { expect, it } from 'vitest';
import { RoomManager } from '../../src/server/RoomManager';

it('keeps existing rooms available when the room limit is reached', () => {
  const rooms = new RoomManager(new Server(), 1);
  try {
    const first = rooms.getOrCreate('first');
    expect(first?.id).toBe('first');
    expect(rooms.getOrCreate('second')).toBeUndefined();
    expect(rooms.getOrCreate('first')).toBe(first);
    expect(rooms.stats().rooms).toBe(1);
  } finally {
    rooms.dispose();
  }
});
