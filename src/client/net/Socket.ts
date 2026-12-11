import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/protocol';

export type LoungeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export function connectSocket(): LoungeSocket {
  const backendOrigin = import.meta.env.VITE_BACKEND_ORIGIN;
  const backend = backendOrigin ? new URL(backendOrigin) : undefined;

  return io({
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelayMax: 4000,
    ...(backend && {
      // Vercel proxies polling at /socket.io. WebSocket upgrades go straight to the backend.
      addTrailingSlash: false,
      tryAllTransports: true,
      transportOptions: {
        websocket: {
          hostname: backend.hostname,
          port: backend.port || '443',
          secure: true,
          path: '/socket.io/',
        },
      },
    }),
  });
}
