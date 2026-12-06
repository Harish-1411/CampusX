import type { Request } from 'express';
import mongoose from 'mongoose';
import { CHAT_LIMITS, isValidEmoji, type MessageKind } from '@campusx/shared';
import { env } from '../../config/env';
import { ChatReaction, Conversation, ConversationParticipant, Message, MessageAttachment, Notification, User } from '../../models';
import { emitToConversation, emitToUser } from '../../realtime/bus';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { escapeRegex } from '../../utils/validation';
import { recordAudit } from '../audit/audit.service';
import { notify, type NotifyItem } from '../notifications/notify';
import { getPreferences } from '../notifications/preferences.service';
import { accessibleConversationIds, canPost, canReact, loadConversation, type Access } from './chat.access';
import { previewOf, sanitizeMessageBody } from './chat.sanitize';
import { chatStorage } from './chat.storage';
import { reactionCounts, toMessageDTO, toMessageDTOs, type MessageDTO } from './chat.serialize';

const isDup = (e: any) => e?.code === 11000;

// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------
export interface SendInput {
  body?: string;
  clientMessageId?: string;
  replyToId?: string;
  attachmentIds?: string[];
  kind?: MessageKind;
}

/**
 * Persists a message and fans it out. Guarantees:
 *  - ordering: `seq` comes from an atomic per-conversation counter, so concurrent senders never collide;
 *  - idempotency: a repeated `clientMessageId` returns the original message and delivers nothing twice;
 *  - persistence first, push second: a socket outage can never lose a message (offline users read it from the database).
 */
export async function sendMessage(auth: AuthContext, conversationId: string, input: SendInput, req?: Request): Promise<{ message: MessageDTO; duplicate: boolean }> {
  const access = await loadConversation(auth, conversationId);
  if (!canPost(access.level)) throw readOnlyError(access);
  const kind: MessageKind = input.kind ?? 'text';
  if (kind === 'announcement' && (!access.isModerator || access.conv.type === 'direct')) throw Errors.forbidden('Only organizers and admins can post announcements here');
  if (kind === 'system') throw Errors.forbidden();

  const body = sanitizeMessageBody(input.body ?? '');
  const attachmentIds = [...new Set(input.attachmentIds ?? [])];
  if (!body && attachmentIds.length === 0) throw Errors.badRequest('A message needs some text or an attachment');
  if (attachmentIds.length > CHAT_LIMITS.maxAttachmentsPerMessage) throw Errors.badRequest(`You can attach at most ${CHAT_LIMITS.maxAttachmentsPerMessage} files to one message`);

  if (input.clientMessageId) {
    const existing = await Message.findOne({ conversationId: access.conv._id, senderId: auth.userId, clientMessageId: input.clientMessageId });
    if (existing) return { message: await toMessageDTO(existing, auth.userId, { withReceipts: true }), duplicate: true };
  }

  // Attachments must be the sender's own pending uploads in THIS conversation.
  if (attachmentIds.length) {
    const ok = await MessageAttachment.countDocuments({ _id: { $in: attachmentIds }, uploaderId: auth.userId, conversationId: access.conv._id, status: 'pending' });
    if (ok !== attachmentIds.length) throw Errors.badRequest('One or more attachments are invalid or were already used', { code: 'INVALID_ATTACHMENT' });
  }

  let replyTo: Record<string, unknown> | undefined;
  if (input.replyToId) {
    if (!mongoose.isValidObjectId(input.replyToId)) throw Errors.badRequest('Invalid reply target');
    const target = await Message.findOne({ _id: input.replyToId, conversationId: access.conv._id, deletedAt: null });
    if (!target) throw Errors.notFound('The message you are replying to no longer exists');
    const who = await User.findById(target.senderId).select('name');
    replyTo = { messageId: target._id, senderId: target.senderId, senderName: who?.name ?? '', preview: previewOf(target.body || '📎 Attachment', 140) };
  }

  const seq = await nextSeq(access.conv._id);
  let message;
  try {
    message = await Message.create({
      conversationId: access.conv._id, collegeId: access.conv.collegeId ?? null, senderId: auth.userId, seq, kind, body,
      clientMessageId: input.clientMessageId, replyTo, attachmentIds,
    });
  } catch (err) {
    if (isDup(err) && input.clientMessageId) {
      // Two identical retries raced: the loser returns the winner's message.
      const existing = await Message.findOne({ conversationId: access.conv._id, senderId: auth.userId, clientMessageId: input.clientMessageId });
      if (existing) return { message: await toMessageDTO(existing, auth.userId, { withReceipts: true }), duplicate: true };
    }
    throw err;
  }

  if (attachmentIds.length) await MessageAttachment.updateMany({ _id: { $in: attachmentIds }, uploaderId: auth.userId, status: 'pending' }, { $set: { status: 'attached', messageId: message._id } });
  const preview = previewOf(body || '📎 Attachment', 140);
  await Promise.all([
    // Only ever move "last message" forward, so out-of-order completion under load cannot show a stale preview.
    Conversation.updateOne(
      { _id: access.conv._id, $or: [{ 'lastMessage.seq': { $lt: seq } }, { 'lastMessage.seq': { $exists: false } }] },
      { $set: { lastMessageAt: message.createdAt, lastMessage: { messageId: message._id, senderId: auth.userId, senderName: auth.name, preview, kind, seq } } },
    ),
    // Sending a message means you have seen everything before it.
    ConversationParticipant.updateOne({ conversationId: access.conv._id, userId: auth.userId }, { $max: { lastReadSeq: seq, lastDeliveredSeq: seq, lastReceiptSeq: seq } }),
  ]);

  const dto = await toMessageDTO(message, null);
  emitToConversation(access.conv._id, 'message:new', dto);
  await notifyRecipients(auth, access, message, preview);
  if (kind === 'announcement') await recordAudit({ req, actor: { userId: auth.userId, role: auth.role, email: auth.email }, collegeId: access.conv.collegeId ? String(access.conv.collegeId) : auth.collegeId, action: 'chat.announcement.post', entityType: 'Conversation', entityId: access.conv.id, metadata: { messageId: message.id } });
  return { message: { ...dto, receipt: { status: 'sent', delivered: 0, read: 0, total: null } }, duplicate: false };
}

async function nextSeq(conversationId: unknown): Promise<number> {
  const c = await Conversation.findOneAndUpdate({ _id: conversationId }, { $inc: { messageSeq: 1 } }, { new: true, projection: { messageSeq: 1 } });
  if (!c) throw Errors.notFound();
  return c.messageSeq;
}

function readOnlyError(access: Access) {
  const { conv, level } = access;
  if (conv.type === 'direct') return Errors.forbidden('You can no longer message this person');
  if (conv.status === 'closed') return Errors.conflict('This conversation is closed', 'CONVERSATION_CLOSED');
  if (level === 'react') return Errors.forbidden('Only organizers and admins can post in this conversation');
  if (access.participant.silencedUntil && access.participant.silencedUntil > new Date()) return Errors.forbidden('You have been muted by a moderator');
  return Errors.forbidden('This conversation is read-only');
}

/** Notifies the other members. Muted members get nothing; huge channels only notify for announcements. */
async function notifyRecipients(auth: AuthContext, access: Access, message: any, preview: string) {
  try {
    const { conv } = access;
    const announcement = message.kind === 'announcement';
    const now = new Date();
    const filter: Record<string, unknown> = { conversationId: conv._id, status: 'active', userId: { $ne: auth.userId }, $or: [{ mutedUntil: null }, { mutedUntil: { $lt: now } }] };
    if (!announcement && conv.type !== 'direct') {
      const members = await ConversationParticipant.countDocuments({ conversationId: conv._id, status: 'active' });
      if (members > CHAT_LIMITS.notifyMemberLimit) return;
    }
    const recipients = await ConversationParticipant.find(filter).select('userId collegeId').lean();
    if (recipients.length === 0) return;
    const title = announcement ? `📣 ${conv.name ?? 'Announcement'}` : conv.type === 'direct' ? auth.name : `${auth.name} in ${conv.name}`;
    const link = `/app/messages/${conv.id}`;
    const items: NotifyItem[] = recipients.map((r) => announcement
      ? { userId: r.userId, collegeId: conv.collegeId, type: conv.type === 'event' ? 'event_announcement' : 'college_announcement', title, message: preview, link, dedupeKey: `ann:${message.id}`, meta: { conversationId: conv._id, messageId: message._id, eventId: conv.eventId ?? undefined }, emailable: true }
      : { userId: r.userId, collegeId: conv.collegeId, type: 'chat_message', title, message: preview, link, groupKey: `chat:${conv.id}`, dedupeKey: `msg:${message.id}`, meta: { conversationId: conv._id, messageId: message._id }, emailable: true });
    await notify(items);
  } catch (err) {
    console.error('[chat] notification fan-out failed:', (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Edit / delete
// ---------------------------------------------------------------------------
async function loadMessage(auth: AuthContext, messageId: string) {
  if (!mongoose.isValidObjectId(messageId)) throw Errors.notFound();
  const message = await Message.findById(messageId);
  if (!message) throw Errors.notFound();
  const access = await loadConversation(auth, String(message.conversationId)); // tenant + eligibility check for the parent conversation
  return { message, access };
}

export async function editMessage(auth: AuthContext, messageId: string, input: { body: string }): Promise<MessageDTO> {
  const { message, access } = await loadMessage(auth, messageId);
  if (String(message.senderId) !== auth.userId) throw Errors.forbidden('You can only edit your own messages'); // ownership: moderators may delete, never rewrite
  if (message.deletedAt) throw Errors.conflict('This message was deleted', 'MESSAGE_DELETED');
  if (message.kind === 'system') throw Errors.forbidden();
  if (!canPost(access.level)) throw readOnlyError(access);
  if (env.CHAT_EDIT_WINDOW_MINUTES > 0 && Date.now() - message.createdAt.getTime() > env.CHAT_EDIT_WINDOW_MINUTES * 60_000) {
    throw Errors.conflict('Messages can only be edited for a limited time after they were sent', 'EDIT_WINDOW_CLOSED');
  }
  const body = sanitizeMessageBody(input.body);
  if (!body && message.attachmentIds.length === 0) throw Errors.badRequest('A message cannot be empty. Delete it instead.');
  if (body === message.body) return toMessageDTO(message, auth.userId, { withReceipts: true });

  message.body = body;
  message.editedAt = new Date();
  message.editCount = (message.editCount ?? 0) + 1;
  await message.save();
  if (access.conv.lastMessage?.seq === message.seq) await Conversation.updateOne({ _id: access.conv._id, 'lastMessage.seq': message.seq }, { $set: { 'lastMessage.preview': previewOf(body || '📎 Attachment') } });
  const dto = await toMessageDTO(message, null);
  emitToConversation(access.conv._id, 'message:updated', dto);
  return toMessageDTO(message, auth.userId, { withReceipts: true });
}

export async function deleteMessage(auth: AuthContext, messageId: string, req?: Request): Promise<{ deleted: true }> {
  const { message, access } = await loadMessage(auth, messageId);
  const own = String(message.senderId) === auth.userId;
  if (!own && !access.isModerator) throw Errors.forbidden('You can only delete your own messages');
  if (message.deletedAt) return { deleted: true }; // idempotent
  if (message.kind === 'system' && !access.isModerator) throw Errors.forbidden();

  const claimed = await Message.findOneAndUpdate({ _id: message._id, deletedAt: null }, { $set: { deletedAt: new Date(), deletedBy: auth.userId, body: '' } }, { new: false });
  if (!claimed) return { deleted: true };
  const atts = await MessageAttachment.find({ messageId: message._id, status: 'attached' }).select('storageKey');
  if (atts.length) {
    await MessageAttachment.updateMany({ messageId: message._id }, { $set: { status: 'deleted' } });
    await Promise.all(atts.map((a) => chatStorage.remove(a.storageKey)));
  }
  await ChatReaction.deleteMany({ messageId: message._id });
  if (access.conv.lastMessage?.seq === message.seq) await Conversation.updateOne({ _id: access.conv._id, 'lastMessage.seq': message.seq }, { $set: { 'lastMessage.preview': 'Message deleted' } });
  emitToConversation(access.conv._id, 'message:deleted', { id: message.id, conversationId: access.conv.id, seq: message.seq, deletedBy: auth.userId });
  if (!own) {
    await recordAudit({ req, collegeId: access.conv.collegeId ? String(access.conv.collegeId) : auth.collegeId, action: 'chat.message.delete_moderated', entityType: 'Message', entityId: message.id, metadata: { conversationId: access.conv.id, authorId: String(message.senderId) } });
  }
  return { deleted: true };
}

// ---------------------------------------------------------------------------
// Reactions
// ---------------------------------------------------------------------------
async function broadcastReactions(access: Access, messageId: unknown, actor: string, emoji: string, action: 'add' | 'remove') {
  emitToConversation(access.conv._id, 'reaction:update', { conversationId: access.conv.id, messageId: String(messageId), userId: actor, emoji, action, reactions: await reactionCounts(messageId) });
}

export async function addReaction(auth: AuthContext, messageId: string, emoji: string) {
  if (!isValidEmoji(emoji)) throw Errors.badRequest('That is not a valid emoji');
  const { message, access } = await loadMessage(auth, messageId);
  if (!canReact(access.level)) throw Errors.forbidden('You cannot react in this conversation');
  if (message.deletedAt) throw Errors.conflict('This message was deleted', 'MESSAGE_DELETED');
  if (message.kind === 'system') throw Errors.badRequest('System messages cannot be reacted to');

  const [mine, distinct] = await Promise.all([
    ChatReaction.countDocuments({ messageId: message._id, userId: auth.userId }),
    ChatReaction.distinct('emoji', { messageId: message._id }),
  ]);
  const already = await ChatReaction.exists({ messageId: message._id, userId: auth.userId, emoji });
  if (!already) {
    if (mine >= CHAT_LIMITS.maxReactionsPerUserPerMessage) throw Errors.conflict('You have reached the reaction limit for this message', 'REACTION_LIMIT');
    if (!distinct.includes(emoji) && distinct.length >= CHAT_LIMITS.maxReactionsPerMessage) throw Errors.conflict('This message has too many different reactions', 'REACTION_LIMIT');
    try { await ChatReaction.create({ messageId: message._id, conversationId: access.conv._id, userId: auth.userId, emoji }); } catch (err) { if (!isDup(err)) throw err; }
    await broadcastReactions(access, message._id, auth.userId, emoji, 'add');
  }
  return { reactions: (await toMessageDTO(message, auth.userId)).reactions };
}

export async function removeReaction(auth: AuthContext, messageId: string, emoji: string) {
  if (!isValidEmoji(emoji)) throw Errors.badRequest('That is not a valid emoji');
  const { message, access } = await loadMessage(auth, messageId);
  const out = await ChatReaction.deleteOne({ messageId: message._id, userId: auth.userId, emoji });
  if (out.deletedCount) await broadcastReactions(access, message._id, auth.userId, emoji, 'remove');
  return { reactions: (await toMessageDTO(message, auth.userId)).reactions };
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------
export async function listMessages(auth: AuthContext, conversationId: string, q: { before?: number; after?: number; limit: number }) {
  const access = await loadConversation(auth, conversationId);
  const filter: Record<string, unknown> = { conversationId: access.conv._id };
  // Policy: history is visible to every current member, including messages from before they joined (documented in docs/CHAT.md).
  if (q.before !== undefined) filter.seq = { $lt: q.before };
  if (q.after !== undefined) filter.seq = { ...(filter.seq as object | undefined), $gt: q.after };
  const forward = q.after !== undefined;
  const rows = await Message.find(filter).sort({ seq: forward ? 1 : -1 }).limit(q.limit + 1);
  const hasMore = rows.length > q.limit;
  const page = rows.slice(0, q.limit);
  if (!forward) page.reverse();
  const items = await toMessageDTOs(page, auth.userId, { withReceipts: true });
  if (items.length) await markDelivered(auth.userId, access.conv.id, Math.max(...items.map((m) => m.seq)));
  return { items, hasMore, nextBefore: !forward && items.length ? items[0]!.seq : null, lastSeq: access.conv.messageSeq, limit: q.limit };
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------
/** Delivery acknowledgement. Never moves backwards and never exceeds what exists. */
export async function markDelivered(userId: string, conversationId: string, seq: number): Promise<boolean> {
  const conv = await Conversation.findById(conversationId).select('messageSeq');
  if (!conv) return false;
  const upTo = Math.min(seq, conv.messageSeq);
  const out = await ConversationParticipant.updateOne({ conversationId, userId, status: 'active', lastDeliveredSeq: { $lt: upTo } }, { $max: { lastDeliveredSeq: upTo } });
  if (out.modifiedCount) emitToConversation(conversationId, 'receipt:update', { conversationId, userId, kind: 'delivered', seq: upTo });
  return out.modifiedCount > 0;
}

export async function markRead(auth: AuthContext, conversationId: string, upToSeq?: number) {
  const access = await loadConversation(auth, conversationId);
  const prefs = await getPreferences(auth.userId);
  const seq = Math.min(upToSeq ?? access.conv.messageSeq, access.conv.messageSeq);
  const $max: Record<string, number> = { lastReadSeq: seq, lastDeliveredSeq: seq };
  if (prefs.privacy.readReceipts) $max.lastReceiptSeq = seq;
  await ConversationParticipant.updateOne({ conversationId: access.conv._id, userId: auth.userId }, { $max, $set: { lastReadAt: new Date() } });
  // Whatever notified the user about this conversation is now stale.
  await Notification.updateMany({ userId: auth.userId, category: 'chat', 'meta.conversationId': access.conv._id, readAt: null }, { $set: { readAt: new Date() }, $unset: { groupKey: 1 } });
  emitToUser(auth.userId, 'conversation:read', { conversationId: access.conv.id, seq });
  if (prefs.privacy.readReceipts) emitToConversation(access.conv._id, 'receipt:update', { conversationId: access.conv.id, userId: auth.userId, kind: 'read', seq });
  const fresh = await ConversationParticipant.findOne({ conversationId: access.conv._id, userId: auth.userId }).select('lastReadSeq');
  return { lastReadSeq: fresh?.lastReadSeq ?? seq, unread: Math.max(0, access.conv.messageSeq - (fresh?.lastReadSeq ?? seq)) };
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
/** Substring search across (or within) the conversations the caller can access right now. Deleted messages never match. */
export async function searchMessages(auth: AuthContext, q: { q: string; conversationId?: string; page: number; limit: number }) {
  let conversationIds: string[];
  if (q.conversationId) conversationIds = [(await loadConversation(auth, q.conversationId)).conv.id];
  else conversationIds = await accessibleConversationIds(auth);
  if (conversationIds.length === 0) return { items: [], meta: buildMeta(q.page, q.limit, 0) };

  const filter = { conversationId: { $in: conversationIds.map((id) => new mongoose.Types.ObjectId(id)) }, deletedAt: null, kind: { $ne: 'system' }, body: { $regex: escapeRegex(q.q), $options: 'i' } };
  const [rows, total] = await Promise.all([
    Message.find(filter).sort({ createdAt: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    Message.countDocuments(filter),
  ]);
  const convs = await Conversation.find({ _id: { $in: [...new Set(rows.map((r) => String(r.conversationId)))] } }).select('type name eventId').lean();
  const convById = new Map(convs.map((c) => [String(c._id), c]));
  const dtos = await toMessageDTOs(rows, auth.userId);
  return { items: dtos.map((m) => ({ ...m, conversation: { id: m.conversationId, type: convById.get(m.conversationId)?.type, name: convById.get(m.conversationId)?.name ?? null } })), meta: buildMeta(q.page, q.limit, total) };
}

/** Appends a neutral "X joined / was removed" line. Authored by the actor, kind=system, no notifications. */
export async function postSystemMessage(conv: { _id: unknown; collegeId?: unknown }, actorId: string, body: string) {
  const seq = await nextSeq(conv._id);
  const message = await Message.create({ conversationId: conv._id, collegeId: conv.collegeId ?? null, senderId: actorId, seq, kind: 'system', body });
  await Conversation.updateOne({ _id: conv._id, $or: [{ 'lastMessage.seq': { $lt: seq } }, { 'lastMessage.seq': { $exists: false } }] }, { $set: { lastMessageAt: message.createdAt, lastMessage: { messageId: message._id, senderId: actorId, senderName: '', preview: previewOf(body), kind: 'system', seq } } });
  emitToConversation(conv._id, 'message:new', await toMessageDTO(message, null));
}
