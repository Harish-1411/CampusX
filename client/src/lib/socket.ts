import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from '@/lib/api';

/**
 * One shared Socket.IO connection per browser tab.
 * The auth payload is a function, so every (re)connect sends the CURRENT access token (they live 15 minutes).
 * If the server rejects a stale token, one refresh is attempted before giving up.
 */
let socket: Socket | null = null;
let refCount = 0;

export function acquireSocket(): Socket {
  if (!socket) {
    const url = (import.meta.env.VITE_SOCKET_URL as string | undefined) ?? window.location.origin;
    socket = io(url, {
      auth: (cb) => cb({ token: getAccessToken() ?? '' }),
      transports: ['websocket', 'polling'],
      reconnectionDelayMax: 10_000,
    });
    socket.on('connect_error', async (err) => {
      if (err.message === 'UNAUTHORIZED') {
        const s = await refreshSession();
        if (s && socket && !socket.connected) socket.connect();
      }
    });
  }
  refCount++;
  return socket;
}

export function releaseSocket() {
  refCount = Math.max(0, refCount - 1);
  if (refCount === 0 && socket) { socket.close(); socket = null; }
}
