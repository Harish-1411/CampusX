import type { Server } from 'socket.io';
import { rooms } from '@campusx/shared';

/** Dependency-free emit helpers. Safe to import anywhere; a no-op until the Socket.IO server is attached. */
let io: Server | null = null;
export const setIo = (s: Server | null) => { io = s; };
export const getIo = () => io;
export const emitToEvent = (eventId: unknown, name: string, payload: unknown): void => { io?.to(`event:${String(eventId)}`).emit(name, payload); };
export const emitToUser = (userId: unknown, name: string, payload: unknown): void => { io?.to(rooms.user(String(userId))).emit(name, payload); };

// --- Slice 5: conversations -------------------------------------------------
// Only the server decides who sits in a `conv:` room. Clients ask to join (`chat:join`) and are validated first.
export const emitToConversation = (conversationId: unknown, name: string, payload: unknown): void => { io?.to(rooms.conversation(String(conversationId))).emit(name, payload); };

/** Puts every open tab of a user into a conversation room (after the user was added / became eligible). */
export const joinUserToConversation = (userId: unknown, conversationId: unknown): void => { io?.in(rooms.user(String(userId))).socketsJoin(rooms.conversation(String(conversationId))); };

/** Removes every open tab of a user from a conversation room (removed, left, lost eligibility). */
export const removeUserFromConversation = (userId: unknown, conversationId: unknown): void => { io?.in(rooms.user(String(userId))).socketsLeave(rooms.conversation(String(conversationId))); };

/** Empties a room except for the listed users (e.g. an event was cancelled: only managers keep their read-only access). */
export const evictFromConversationExcept = (conversationId: unknown, keepUserIds: string[]): void => {
  if (!io) return;
  const room = rooms.conversation(String(conversationId));
  const keep = new Set(keepUserIds);
  for (const [, socket] of io.sockets.sockets) {
    if (socket.rooms.has(room) && !keep.has(String(socket.data?.auth?.userId))) void socket.leave(room);
  }
};

/** Used by tests / presence: how many sockets a user currently has open. */
export const socketCountOf = (userId: unknown): number => io?.sockets.adapter.rooms.get(rooms.user(String(userId)))?.size ?? 0;
