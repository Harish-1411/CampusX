import type http from 'node:http';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { PERMISSIONS, can } from '@campusx/shared';
import { env } from '../config/env';
import { Event } from '../models';
import { resolveAuthFromToken } from '../middleware/authenticate';
import { canManage } from '../modules/events/events.service';
import type { AuthContext } from '../types/auth';
import { getIo, setIo } from './bus';
import { registerChatHandlers } from './chatSocket';

export { emitToConversation, emitToEvent, emitToUser } from './bus';

/**
 * Socket.IO is a push channel ONLY. It never mutates data and never replaces authorization:
 *  - the handshake runs the same DB-backed identity check as the REST API,
 *  - organizers may join an event room only if `canManage` says so (same rule as REST),
 *  - each connection is closed when its access token expires, so suspensions take effect within minutes.
 * Emitting is a no-op until `initRealtime` runs, so unit/integration tests that use supertest are unaffected.
 */
export function initRealtime(server: http.Server): Server {
  const io = new Server(server, {
    serveClient: false,
    cors: {
      origin(origin, cb) {
        if (!origin || env.clientOrigins.includes(origin)) return cb(null, true);
        cb(new Error('CORS_ORIGIN_NOT_ALLOWED'));
      },
      credentials: true,
    },
  });

  setIo(io);
  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
      if (typeof token !== 'string' || token.length < 10 || token.length > 2000) return next(new Error('UNAUTHORIZED'));
      const { auth, exp } = await resolveAuthFromToken(token);
      socket.data.auth = auth;
      if (exp) {
        const ms = Math.max(0, exp * 1000 - Date.now());
        const t = setTimeout(() => socket.disconnect(true), ms);
        t.unref?.();
        socket.on('disconnect', () => clearTimeout(t));
      }
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const auth = socket.data.auth as AuthContext;
    void socket.join(`user:${auth.userId}`);
    registerChatHandlers(io, socket); // Slice 5: conversations, typing, presence, delivery receipts

    socket.on('attendance:subscribe', async (eventId: unknown, ack?: (r: { ok: boolean; error?: string }) => void) => {
      const reply = typeof ack === 'function' ? ack : () => undefined;
      try {
        if (typeof eventId !== 'string' || !mongoose.isValidObjectId(eventId)) return reply({ ok: false, error: 'NOT_FOUND' });
        if (!can(auth.role, PERMISSIONS.ATTENDANCE_SCAN)) return reply({ ok: false, error: 'FORBIDDEN' });
        const event = await Event.findById(eventId).select('collegeId createdBy organizerIds');
        if (!event || !canManage(auth, event)) return reply({ ok: false, error: 'NOT_FOUND' }); // never reveal other tenants' events
        await socket.join(`event:${eventId}`);
        reply({ ok: true });
      } catch {
        reply({ ok: false, error: 'ERROR' });
      }
    });

    socket.on('attendance:unsubscribe', (eventId: unknown) => {
      if (typeof eventId === 'string') void socket.leave(`event:${eventId}`);
    });
  });
  return io;
}

export async function closeRealtime(): Promise<void> {
  const s = getIo();
  if (!s) return;
  setIo(null);
  await new Promise<void>((resolve) => s.close(() => resolve()));
}
