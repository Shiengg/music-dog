import type { Server } from 'socket.io';
import { LIMITS, type ClientToServerEvents, type ServerToClientEvents } from '../shared/protocol';
import { probeLive } from './search';
import { Room } from './Room';
import type { LinkAudioProvider } from './LinkAudio';

export const ROOM_ID = /^[A-Za-z0-9_-]{4,32}$/;

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly flushTimer: ReturnType<typeof setInterval>;
  private readonly gcTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly io: Server<ClientToServerEvents, ServerToClientEvents>,
    private readonly maxRooms = 64,
    private readonly linkAudio?: LinkAudioProvider,
  ) {
    this.flushTimer = setInterval(() => {
      for (const room of this.rooms.values()) room.flushPositions();
    }, 1000 / LIMITS.broadcastHz);
    this.gcTimer = setInterval(() => this.collect(), 60_000);
  }

  getOrCreate(roomId: string): Room | undefined {
    let room = this.rooms.get(roomId);
    if (!room) {
      if (this.rooms.size >= this.maxRooms) return undefined;
      room = new Room(
        roomId,
        (event, ...args) => {
          this.io.to(roomId).emit(event, ...args);
        },
        Date.now,
        {
          isLive: async (videoId) => (await probeLive(videoId))?.live ?? null,
          watchMedia: (memberId, media) => {
            this.io.to(memberId).emit('watch:media', media);
          },
          kick: (memberId) => {
            const socket = this.io.sockets.sockets.get(memberId);
            if (!socket) return;
            socket.emit('kicked');
            void socket.leave(roomId);
            (socket.data as { roomId?: string }).roomId = undefined;
            // Give the 'kicked' message a moment to arrive before hanging up.
            setTimeout(() => socket.disconnect(true), 300);
          },
          cardState: (socketId, view) => this.io.sockets.sockets.get(socketId)?.emit('cards:state', view),
          send: (socketId, event, payload) => {
            this.io.to(socketId).emit(event, payload as never);
          },
          linkAudio: this.linkAudio,
        },
      );
      this.rooms.set(roomId, room);
    }
    return room;
  }

  get(roomId: string | undefined): Room | undefined {
    return roomId ? this.rooms.get(roomId) : undefined;
  }

  stats() {
    let people = 0;
    for (const r of this.rooms.values()) people += r.members.size;
    return { rooms: this.rooms.size, people };
  }

  private collect(): void {
    const now = Date.now();
    for (const [id, room] of this.rooms) {
      if (room.members.size === 0 && room.emptySince !== null && now - room.emptySince > LIMITS.emptyRoomTtlMs) {
        room.dispose();
        this.rooms.delete(id);
      }
    }
  }

  dispose(): void {
    clearInterval(this.flushTimer);
    clearInterval(this.gcTimer);
    for (const room of this.rooms.values()) room.dispose();
    this.rooms.clear();
  }
}
