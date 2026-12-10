import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/protocol';

export type LoungeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export function connectSocket(): LoungeSocket {
  return io({ transports: ['websocket', 'polling'], reconnection: true, reconnectionDelayMax: 4000 });
}
