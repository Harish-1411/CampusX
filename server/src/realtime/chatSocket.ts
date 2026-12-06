import type { Server, Socket } from 'socket.io';
import { rooms } from '@campusx/shared';
import { env } from '../config/env';
import { User } from '../models';
import { accessibleConversationIds, loadConversation } from '../modules/chat/chat.access';
import { markDelivered } from '../modules/chat/messages.service';
import { getPreferences } from '../modules/notifications/preferences.service';
import type { AuthContext } from '../types/auth';
import { socketCountOf } from './bus';

type Ack = (r: { ok: boolean; error?: string; conversationIds?: string[] }) => void;
const OBJECT_ID = /^[a-fA-F0-9]{24}$/;
const noop: Ack = () => undefined;
const ackOf = (a: unknown): Ack => (typeof a === 'function' ? (a as Ack) : noop);

/** Tiny fixed-window limiter, one per socket: a misbehaving client is throttled without affecting anyone else. */
class SocketLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  allow(key: string, max: number, windowMs: number): boolean {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || now > h.reset) { this.hits.set(key, { n: 1, reset: now + windowMs }); return true; }
    h.n++;
    return h.n <= max;
  }
}

/** Presence bookkeeping shared by all sockets of this process. (Multi-node deployments need the Redis adapter — see docs/CHAT.md.) */
const offlineTimers = new Map<string, NodeJS.Timeout>();
const lastRooms = new Map<string, string[]>();
const MAX_PRESENCE_ROOM = 200;

async function broadcastPresence(io: Server, userId: string, online: boolean, roomNames: string[]) {
  const prefs = await getPreferences(userId);
  if (!prefs.privacy.showOnlineStatus) return;
  const targets = roomNames.filter((r) => (io.sockets.adapter.rooms.get(r)?.size ?? 0) <= MAX_PRESENCE_ROOM);
  if (targets.length === 0) return;
  io.to(targets).emit('presence:update', { userId, online, lastSeenAt: online || !prefs.privacy.showLastSeen ? null : new Date().toISOString() });
}

async function joinAccessibleRooms(socket: Socket, auth: AuthContext): Promise<string[]> {
  const ids = await accessibleConversationIds(auth);
  const wanted = new Set(ids.map(rooms.conversation));
  for (const r of socket.rooms) if (r.startsWith('conv:') && !wanted.has(r)) void socket.leave(r); // access ended while offline
  await socket.join([...wanted]);
  return ids;
}

export function registerChatHandlers(io: Server, socket: Socket): void {
  const auth = socket.data.auth as AuthContext;
  const limiter = new SocketLimiter();

  // --- connect: rooms + presence ------------------------------------------
  const ready = (async () => {
    try {
      await joinAccessibleRooms(socket, auth);
      const t = offlineTimers.get(auth.userId);
      if (t) { clearTimeout(t); offlineTimers.delete(auth.userId); }
      if (socketCountOf(auth.userId) === 1) await broadcastPresence(io, auth.userId, true, [...socket.rooms].filter((r) => r.startsWith('conv:')));
    } catch { /* the client can retry with chat:sync */ }
  })();
  socket.emit('chat:ready', { userId: auth.userId });

  socket.on('disconnecting', () => { lastRooms.set(auth.userId, [...socket.rooms].filter((r) => r.startsWith('conv:'))); });
  socket.on('disconnect', () => {
    if (socketCountOf(auth.userId) > 0) return; // another tab is still open
    const finish = async () => {
      offlineTimers.delete(auth.userId);
      try {
        if (socketCountOf(auth.userId) > 0) return;
        await User.updateOne({ _id: auth.userId }, { $set: { lastSeenAt: new Date() } });
        await broadcastPresence(io, auth.userId, false, lastRooms.get(auth.userId) ?? []);
      } catch { /* shutting down or database unavailable: presence is best-effort and must never raise */ }
      lastRooms.delete(auth.userId);
    };
    // A grace period keeps page reloads and network blips from flickering "offline".
    const t = setTimeout(() => void finish(), env.PRESENCE_GRACE_SECONDS * 1000);
    t.unref?.();
    offlineTimers.set(auth.userId, t);
  });

  // --- room management (validated: the client can only ask, the server decides) -------------
  socket.on('chat:join', async (conversationId: unknown, ack?: unknown) => {
    const reply = ackOf(ack);
    if (!limiter.allow('join', 30, 10_000)) return reply({ ok: false, error: 'RATE_LIMITED' });
    if (typeof conversationId !== 'string' || !OBJECT_ID.test(conversationId)) return reply({ ok: false, error: 'NOT_FOUND' });
    try {
      await loadConversation(auth, conversationId); // tenant + eligibility; throws 404 for anything the user may not see
      await socket.join(rooms.conversation(conversationId));
      reply({ ok: true });
    } catch (err: any) {
      reply({ ok: false, error: err?.status === 404 ? 'NOT_FOUND' : 'ERROR' });
    }
  });

  socket.on('chat:leave', (conversationId: unknown) => { if (typeof conversationId === 'string' && OBJECT_ID.test(conversationId)) void socket.leave(rooms.conversation(conversationId)); });

  /** After a reconnect: re-validate every room and acknowledge delivery of anything missed while offline. */
  socket.on('chat:sync', async (ack?: unknown) => {
    const reply = ackOf(ack);
    if (!limiter.allow('sync', 6, 10_000)) return reply({ ok: false, error: 'RATE_LIMITED' });
    try { await ready; reply({ ok: true, conversationIds: await joinAccessibleRooms(socket, auth) }); } catch { reply({ ok: false, error: 'ERROR' }); }
  });

  // --- typing (ephemeral: never persisted) ------------------------------------------------
  const typing = (isTyping: boolean) => (payload: unknown) => {
    const id = (payload as { conversationId?: unknown } | null)?.conversationId;
    if (typeof id !== 'string' || !OBJECT_ID.test(id)) return;
    const room = rooms.conversation(id);
    if (!socket.rooms.has(room)) return; // not validated into this room -> silently ignored
    if (!limiter.allow(`typing:${id}`, 12, 10_000)) return;
    socket.to(room).emit('typing', { conversationId: id, userId: auth.userId, name: auth.name, isTyping });
  };
  socket.on('typing:start', typing(true));
  socket.on('typing:stop', typing(false));

  // --- delivery acknowledgements -------------------------------------------------------------
  socket.on('message:delivered', async (payload: unknown, ack?: unknown) => {
    const reply = ackOf(ack);
    const { conversationId, seq } = (payload ?? {}) as { conversationId?: unknown; seq?: unknown };
    if (typeof conversationId !== 'string' || !OBJECT_ID.test(conversationId) || typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) return reply({ ok: false, error: 'BAD_REQUEST' });
    if (!socket.rooms.has(rooms.conversation(conversationId))) return reply({ ok: false, error: 'NOT_FOUND' });
    if (!limiter.allow('delivered', 120, 10_000)) return reply({ ok: false, error: 'RATE_LIMITED' });
    try { await markDelivered(auth.userId, conversationId, seq); reply({ ok: true }); } catch { reply({ ok: false, error: 'ERROR' }); }
  });
}
