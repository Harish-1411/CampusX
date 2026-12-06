import type { Request } from 'express';
import mongoose from 'mongoose';
import { CHAT_LIMITS, type ChannelAudience, type ChannelKind, type MuteOption, type PostingPolicy } from '@campusx/shared';
import { Conversation, ConversationParticipant, Department, Event, Registration, User, type ConversationDoc } from '../../models';
import { emitToConversation, emitToUser, joinUserToConversation, removeUserFromConversation } from '../../realtime/bus';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { idOf } from '../../utils/ids';
import { buildMeta } from '../../utils/response';
import { escapeRegex } from '../../utils/validation';
import { recordAudit } from '../audit/audit.service';
import { canManage } from '../events/manage';
import { notify } from '../notifications/notify';
import { presenceFor } from './presence.service';
import {
  ACTIVE_REGISTRATION, CHAT_EVENT_STATUSES, directKeyOf, directVerdict, ensureParticipant, eventLevel, evaluate, filterAccessibleEventChats, loadConversation,
  type Access,
} from './chat.access';
import { postSystemMessage } from './messages.service';

const collegeOf = (a: AuthContext) => (a.collegeId ? new mongoose.Types.ObjectId(a.collegeId) : null);
const asAuth = (u: any): AuthContext => ({ userId: String(u._id ?? u.id), role: u.role, collegeId: u.collegeId ? String(u.collegeId) : null, departmentId: u.departmentId ? String(u.departmentId) : null, email: u.email ?? '', name: u.name ?? '' });

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------
export interface ConversationDTO {
  id: string;
  type: 'direct' | 'event' | 'channel';
  name: string;
  description: string | null;
  channelKind: string | null;
  audience: string | null;
  postingPolicy: string;
  status: string;
  level: 'write' | 'react' | 'read';
  isModerator: boolean;
  unread: number;
  lastMessage: { preview: string; senderName: string; kind: string; at: string; seq: number } | null;
  lastMessageAt: string;
  mutedUntil: string | null;
  archived: boolean;
  messageSeq: number;
  lastReadSeq: number;
  direct: { userId: string; name: string; role: string } | null;
  event: { id: string; title: string; slug: string; status: string; startAt: string; endAt: string; mode: string; venue: string | null } | null;
  eventPolicy: { allowWaitlisted: boolean; postCancel: string; lockAfterDays: number | null } | null;
  departmentId: string | null;
  memberCount?: number;
}

function present(conv: ConversationDoc, p: any, level: Access['level'], isModerator: boolean, extra: { event?: any; other?: any; memberCount?: number } = {}): ConversationDTO {
  const unread = Math.max(0, conv.messageSeq - Math.max(p.lastReadSeq ?? 0, p.joinedSeq ?? 0));
  const ev = extra.event;
  const name = conv.type === 'direct' ? extra.other?.name ?? 'Conversation' : conv.type === 'event' ? ev?.title ?? conv.name ?? 'Event chat' : conv.name ?? 'Channel';
  return {
    id: conv.id, type: conv.type as any, name, description: conv.description ?? null, channelKind: conv.channelKind ?? null, audience: conv.audience ?? null,
    postingPolicy: conv.postingPolicy, status: conv.status, level, isModerator, unread,
    lastMessage: conv.lastMessage?.seq ? { preview: conv.lastMessage.preview ?? '', senderName: conv.lastMessage.senderName ?? '', kind: conv.lastMessage.kind ?? 'text', at: conv.lastMessageAt.toISOString(), seq: conv.lastMessage.seq } : null,
    lastMessageAt: conv.lastMessageAt.toISOString(),
    mutedUntil: p.mutedUntil && p.mutedUntil > new Date() ? p.mutedUntil.toISOString() : null,
    archived: !!p.archived, messageSeq: conv.messageSeq, lastReadSeq: p.lastReadSeq ?? 0,
    direct: conv.type === 'direct' && extra.other ? { userId: extra.other.id, name: extra.other.name, role: extra.other.role } : null,
    event: ev ? { id: idOf(ev._id), title: ev.title, slug: ev.slug, status: ev.status, startAt: new Date(ev.startAt).toISOString(), endAt: new Date(ev.endAt).toISOString(), mode: ev.mode, venue: ev.venue?.name ?? null } : null,
    eventPolicy: conv.type === 'event' ? { allowWaitlisted: !!conv.eventPolicy?.allowWaitlisted, postCancel: conv.eventPolicy?.postCancel ?? 'revoke', lockAfterDays: conv.eventPolicy?.lockAfterDays ?? null } : null,
    departmentId: conv.departmentId ? String(conv.departmentId) : null,
    ...(extra.memberCount !== undefined ? { memberCount: extra.memberCount } : {}),
  };
}

export async function getConversation(auth: AuthContext, id: string): Promise<ConversationDTO> {
  const a = await loadConversation(auth, id);
  const memberCount = await ConversationParticipant.countDocuments({ conversationId: a.conv._id, status: 'active' });
  return present(a.conv, a.participant, a.level, a.isModerator, { event: a.event, other: a.other, memberCount });
}

// ---------------------------------------------------------------------------
// Audience channels: lazily enrol people who match a channel's audience (new students, new joiners).
// ---------------------------------------------------------------------------
async function syncAudienceMemberships(auth: AuthContext) {
  if (!auth.collegeId) return;
  const audiences: ChannelAudience[] = ['college'];
  if (auth.departmentId) audiences.push('department');
  if (auth.role === 'organizer' || auth.role === 'college_admin') audiences.push('organizers');
  const channels = await Conversation.find({
    collegeId: auth.collegeId, type: 'channel', status: 'active', audience: { $in: audiences },
    $or: [{ audience: { $ne: 'department' } }, { departmentId: auth.departmentId }],
  }).select('messageSeq').lean();
  if (channels.length === 0) return;
  const have = new Set((await ConversationParticipant.find({ userId: auth.userId, conversationId: { $in: channels.map((c) => c._id) } }).select('conversationId').lean()).map((r) => String(r.conversationId)));
  for (const c of channels) if (!have.has(String(c._id))) await ensureParticipant(c as any, { id: auth.userId, collegeId: auth.collegeId });
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------
export async function listConversations(auth: AuthContext, q: { page: number; limit: number; type?: string; archived?: boolean; q?: string; muted?: boolean }) {
  await syncAudienceMemberships(auth);
  const rows = await ConversationParticipant.find({ userId: auth.userId, status: 'active', archived: q.archived ? true : { $ne: true } }).limit(1000).lean();
  const convs = await Conversation.find({ _id: { $in: rows.map((r) => r.conversationId) }, ...(q.type ? { type: q.type } : {}) });
  const pById = new Map(rows.map((r) => [String(r.conversationId), r]));
  const eventAccess = await filterAccessibleEventChats(auth, convs);

  // Direct chats: load the other party in two batched queries.
  const directs = convs.filter((c) => c.type === 'direct');
  const otherRows = directs.length ? await ConversationParticipant.find({ conversationId: { $in: directs.map((c) => c._id) }, userId: { $ne: auth.userId } }).select('conversationId userId').lean() : [];
  const otherUsers = otherRows.length ? await User.find({ _id: { $in: otherRows.map((r) => r.userId) } }).select('name role status').lean() : [];
  const userById = new Map(otherUsers.map((u) => [String(u._id), u]));
  const otherByConv = new Map(otherRows.map((r) => { const u = userById.get(String(r.userId)); return [String(r.conversationId), u ? { id: String(u._id), name: u.name, role: u.role, active: u.status === 'active' } : null] as const; }));

  const out: ConversationDTO[] = [];
  for (const c of convs) {
    const p = pById.get(c.id)!;
    if (c.type === 'channel' && String(c.collegeId) !== auth.collegeId) continue; // tenant wall
    if (c.type === 'event') {
      const e = eventAccess.get(c.id);
      if (!e) continue;
      out.push(present(c, p, e.level, e.manager, { event: e.event }));
    } else if (c.type === 'direct') {
      const other = otherByConv.get(c.id);
      if (!other) continue;
      out.push(present(c, p, 'write', false, { other }));
    } else {
      const admin = auth.role === 'college_admin';
      const mod = admin || p.role === 'owner' || p.role === 'moderator';
      const level = c.status === 'closed' || (p.silencedUntil && p.silencedUntil > new Date()) ? 'read' : c.postingPolicy === 'admins_only' && !mod ? 'react' : 'write';
      out.push(present(c, p, level, mod));
    }
  }
  let filtered = out;
  if (q.q) { const needle = q.q.toLowerCase(); filtered = filtered.filter((c) => c.name.toLowerCase().includes(needle) || (c.lastMessage?.preview ?? '').toLowerCase().includes(needle)); }
  if (q.muted) filtered = filtered.filter((c) => !!c.mutedUntil);
  filtered.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  const total = filtered.length;
  const unreadTotal = filtered.filter((c) => !c.mutedUntil).reduce((n, c) => n + c.unread, 0);
  const unreadConversations = filtered.filter((c) => c.unread > 0 && !c.mutedUntil).length;
  return { items: filtered.slice((q.page - 1) * q.limit, q.page * q.limit), meta: buildMeta(q.page, q.limit, total), summary: { unread: unreadTotal, unreadConversations } };
}

/** Unread count across non-archived, non-muted conversations (sidebar badge). */
export async function unreadSummary(auth: AuthContext) {
  const { summary } = await listConversations(auth, { page: 1, limit: 1 });
  return summary;
}

// ---------------------------------------------------------------------------
// Direct chats
// ---------------------------------------------------------------------------
export async function openDirect(auth: AuthContext, targetUserId: string, req?: Request): Promise<ConversationDTO> {
  if (!mongoose.isValidObjectId(targetUserId)) throw Errors.notFound('Person not found');
  const target = await User.findById(targetUserId).select('name role status collegeId departmentId email');
  if (!target || target.status !== 'active') throw Errors.notFound('Person not found');
  if (target.id === auth.userId) throw Errors.badRequest('You cannot message yourself');
  const verdict = await directVerdict(auth, asAuth(target));
  if (!verdict.ok) throw Errors.notFound('Person not found'); // do not reveal people outside the caller's reach

  const directKey = directKeyOf(auth.userId, target.id);
  let conv = await Conversation.findOne({ directKey, type: 'direct' });
  if (!conv) {
    try {
      conv = await Conversation.create({ type: 'direct', directKey, collegeId: verdict.collegeId, createdBy: auth.userId, lastMessageAt: new Date() });
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      conv = (await Conversation.findOne({ directKey, type: 'direct' }))!; // double-click / simultaneous open from both sides
    }
  }
  await Promise.all([ensureParticipant(conv, { id: auth.userId, collegeId: auth.collegeId }), ensureParticipant(conv, { id: target.id, collegeId: target.collegeId })]);
  // A person who previously left/archived is re-activated by opening the chat again.
  await ConversationParticipant.updateOne({ conversationId: conv._id, userId: auth.userId }, { $set: { status: 'active', archived: false } });
  void req;
  return getConversation(auth, conv.id);
}

// ---------------------------------------------------------------------------
// Event chats
// ---------------------------------------------------------------------------
/** Idempotent: creates the event's chat (and enrols its organizers) the first time it is needed. */
export async function ensureEventConversation(event: any): Promise<ConversationDoc> {
  let conv = await Conversation.findOne({ type: 'event', eventId: event._id });
  if (!conv) {
    try {
      conv = await Conversation.create({ type: 'event', eventId: event._id, collegeId: event.collegeId, name: event.title, createdBy: event.createdBy, lastMessageAt: new Date() });
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      conv = (await Conversation.findOne({ type: 'event', eventId: event._id }))!;
    }
  }
  const managerIds = [...new Set([idOf(event.createdBy), ...(event.organizerIds ?? []).map(idOf)])];
  for (const id of managerIds) await ensureParticipant(conv, { id, collegeId: event.collegeId }, 'moderator');
  if (conv.name !== event.title) await Conversation.updateOne({ _id: conv._id }, { $set: { name: event.title } });
  return conv;
}

/** Student/manager "join event chat". Qualification is checked against the live registration, not remembered. */
export async function joinEventConversation(auth: AuthContext, eventId: string, req?: Request): Promise<ConversationDTO> {
  if (!mongoose.isValidObjectId(eventId)) throw Errors.notFound();
  const event = await Event.findById(eventId);
  if (!event) throw Errors.notFound();
  const manager = canManage(auth, event);
  if (!manager && auth.role !== 'student') throw Errors.notFound();
  const existing = await Conversation.findOne({ type: 'event', eventId: event._id });
  const chatOpen = (CHAT_EVENT_STATUSES as readonly string[]).includes(event.status) || (!!existing && event.status === 'cancelled');
  if (!chatOpen) throw Errors.conflict('The chat for this event is not open yet', 'CHAT_NOT_AVAILABLE');
  if (!manager) {
    // Same private-event rule as registration: students of other colleges can only be here through a qualifying registration.
    const reg = await Registration.findOne({ eventId: event._id, userId: auth.userId }).select('status').lean();
    const probe = existing ?? { status: 'active', postingPolicy: 'everyone', eventPolicy: {} };
    if (!eventLevel(probe as any, event, auth, reg).level) throw Errors.forbidden('Only registered participants can join this chat');
  }
  const conv = existing ?? (await ensureEventConversation(event));
  const row = await ensureParticipant(conv, { id: auth.userId, collegeId: auth.collegeId }, manager ? 'moderator' : 'member');
  if (row.status === 'left') await ConversationParticipant.updateOne({ _id: row._id }, { $set: { status: 'active', joinedSeq: conv.messageSeq, lastReadSeq: conv.messageSeq } });
  else if (row.status === 'removed' && !manager) throw Errors.forbidden('You were removed from this chat by the organizers');
  joinUserToConversation(auth.userId, conv.id);
  void req;
  return getConversation(auth, conv.id);
}

/** Events the caller could chat in (registered student or manager), with whether they have joined. */
export async function availableEventChats(auth: AuthContext) {
  let events: any[] = [];
  if (auth.role === 'student') {
    const regs = await Registration.find({ userId: auth.userId, status: { $in: ACTIVE_REGISTRATION as unknown as string[] } }).select('eventId').lean();
    events = await Event.find({ _id: { $in: regs.map((r) => r.eventId) }, status: { $in: CHAT_EVENT_STATUSES as unknown as string[] } }).select('title slug status startAt endAt collegeId').sort({ startAt: -1 }).limit(100).lean();
  } else if (auth.role === 'organizer' || auth.role === 'college_admin') {
    const filter: Record<string, unknown> = { collegeId: auth.collegeId, status: { $in: CHAT_EVENT_STATUSES as unknown as string[] } };
    if (auth.role === 'organizer') filter.$or = [{ createdBy: auth.userId }, { organizerIds: auth.userId }];
    events = await Event.find(filter).select('title slug status startAt endAt collegeId').sort({ startAt: -1 }).limit(100).lean();
  }
  if (events.length === 0) return [];
  const convs = await Conversation.find({ type: 'event', eventId: { $in: events.map((e) => e._id) } }).select('eventId').lean();
  const convByEvent = new Map(convs.map((c) => [String(c.eventId), String(c._id)]));
  const joined = new Set((await ConversationParticipant.find({ userId: auth.userId, status: 'active', conversationId: { $in: convs.map((c) => c._id) } }).select('conversationId').lean()).map((r) => String(r.conversationId)));
  return events.map((e) => {
    const conversationId = convByEvent.get(String(e._id)) ?? null;
    return { eventId: String(e._id), title: e.title, slug: e.slug, status: e.status, startAt: e.startAt, endAt: e.endAt, conversationId, joined: !!conversationId && joined.has(conversationId) };
  });
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------
export interface ChannelInput {
  name: string; description?: string; channelKind: ChannelKind; audience?: ChannelAudience; departmentId?: string; postingPolicy?: PostingPolicy; memberIds?: string[];
}

const DEFAULT_AUDIENCE: Record<ChannelKind, ChannelAudience> = { announcement: 'college', general: 'college', department: 'department', organizers: 'organizers', custom: 'invite' };

async function audienceUserIds(collegeId: string, audience: ChannelAudience, departmentId: string | null): Promise<string[]> {
  const filter: Record<string, unknown> = { collegeId, status: 'active' };
  if (audience === 'department') filter.departmentId = departmentId;
  else if (audience === 'organizers') filter.role = { $in: ['organizer', 'college_admin'] };
  else if (audience === 'invite') return [];
  return (await User.find(filter).select('_id').limit(20_000).lean()).map((u) => String(u._id));
}

async function enrol(conv: ConversationDoc, userIds: string[], collegeId: string | null) {
  const BATCH = 500;
  for (let i = 0; i < userIds.length; i += BATCH) {
    const chunk = userIds.slice(i, i + BATCH);
    await ConversationParticipant.bulkWrite(chunk.map((userId) => ({
      updateOne: {
        filter: { conversationId: conv._id, userId },
        update: { $setOnInsert: { collegeId: collegeId as any, role: 'member', status: 'active', joinedAt: new Date(), joinedSeq: conv.messageSeq, lastReadSeq: conv.messageSeq, lastReceiptSeq: conv.messageSeq, lastDeliveredSeq: conv.messageSeq } },
        upsert: true,
      },
    })), { ordered: false });
  }
  for (const userId of userIds) { joinUserToConversation(userId, conv.id); emitToUser(userId, 'conversation:update', { conversationId: conv.id, reason: 'added' }); }
}

export async function createChannel(auth: AuthContext, input: ChannelInput, req?: Request): Promise<ConversationDTO> {
  if (auth.role !== 'college_admin' || !auth.collegeId) throw Errors.forbidden('Only a college admin can create channels');
  const audience = input.audience ?? DEFAULT_AUDIENCE[input.channelKind];
  let departmentId: string | null = null;
  if (audience === 'department' || input.channelKind === 'department') {
    if (!input.departmentId || !mongoose.isValidObjectId(input.departmentId)) throw Errors.validation([{ path: 'departmentId', message: 'Choose a department for a department channel' }]);
    const dept = await Department.findOne({ _id: input.departmentId, collegeId: auth.collegeId });
    if (!dept) throw Errors.validation([{ path: 'departmentId', message: 'Department not found in your college' }]);
    departmentId = dept.id;
  }
  const name = input.name.trim();
  const postingPolicy: PostingPolicy = input.postingPolicy ?? (input.channelKind === 'announcement' ? 'admins_only' : 'everyone');

  let conv: ConversationDoc;
  try {
    conv = await Conversation.create({
      type: 'channel', collegeId: auth.collegeId, name, nameKey: name.toLowerCase(), description: input.description, channelKind: input.channelKind,
      audience: departmentId ? 'department' : audience, departmentId, postingPolicy, createdBy: auth.userId, lastMessageAt: new Date(),
    });
  } catch (err: any) {
    if (err?.code === 11000) throw Errors.conflict('A channel with this name already exists in your college', 'CHANNEL_EXISTS');
    throw err;
  }
  await ensureParticipant(conv, { id: auth.userId, collegeId: auth.collegeId }, 'owner');
  const initial = new Set(await audienceUserIds(auth.collegeId, conv.audience as ChannelAudience, departmentId));
  if (input.memberIds?.length) {
    const valid = await User.find({ _id: { $in: input.memberIds.filter((i) => mongoose.isValidObjectId(i)) }, collegeId: auth.collegeId, status: 'active' }).select('_id').lean();
    valid.forEach((u) => initial.add(String(u._id)));
  }
  initial.delete(auth.userId);
  await enrol(conv, [...initial], auth.collegeId);
  joinUserToConversation(auth.userId, conv.id);
  await recordAudit({ req, collegeId: auth.collegeId, action: 'chat.channel.create', entityType: 'Conversation', entityId: conv.id, metadata: { name, kind: input.channelKind, audience: conv.audience, members: initial.size + 1 } });
  return getConversation(auth, conv.id);
}

export interface ConversationPatch {
  name?: string; description?: string; postingPolicy?: PostingPolicy; status?: 'active' | 'closed';
  eventPolicy?: { allowWaitlisted?: boolean; postCancel?: 'revoke' | 'read_only'; lockAfterDays?: number | null };
}

export async function updateConversation(auth: AuthContext, id: string, patch: ConversationPatch, req?: Request): Promise<ConversationDTO> {
  const a = await loadConversation(auth, id);
  if (a.conv.type === 'direct' || !a.isModerator) throw Errors.forbidden();
  const $set: Record<string, unknown> = {};
  if (a.conv.type === 'channel') {
    if (patch.name !== undefined) {
      if (!a.isAdmin && a.participant.role !== 'owner') throw Errors.forbidden('Only the channel owner or a college admin can rename it');
      $set.name = patch.name.trim(); $set.nameKey = patch.name.trim().toLowerCase();
    }
  } else if (patch.name !== undefined) throw Errors.badRequest('An event chat takes its name from the event');
  if (patch.description !== undefined) $set.description = patch.description;
  if (patch.postingPolicy !== undefined) $set.postingPolicy = patch.postingPolicy;
  if (patch.status !== undefined) $set.status = patch.status;
  if (patch.eventPolicy) {
    if (a.conv.type !== 'event') throw Errors.badRequest('Access policy only applies to event chats');
    for (const [k, v] of Object.entries(patch.eventPolicy)) if (v !== undefined) $set[`eventPolicy.${k}`] = v;
  }
  if (Object.keys($set).length === 0) return getConversation(auth, id);
  try { await Conversation.updateOne({ _id: a.conv._id }, { $set }); } catch (err: any) { if (err?.code === 11000) throw Errors.conflict('A channel with this name already exists in your college', 'CHANNEL_EXISTS'); throw err; }
  await recordAudit({ req, collegeId: a.conv.collegeId ? String(a.conv.collegeId) : auth.collegeId, action: 'chat.conversation.update', entityType: 'Conversation', entityId: a.conv.id, metadata: { changes: patch } });
  const { reconcileEventConversation } = await import('./chat.hooks');
  if (a.conv.type === 'event' && a.conv.eventId) await reconcileEventConversation(a.conv.eventId);
  emitToConversation(a.conv._id, 'conversation:update', { conversationId: a.conv.id, reason: 'settings' });
  return getConversation(auth, id);
}

/** Per-user state: notification mute and archive. Affects only the caller. */
export async function updateMyState(auth: AuthContext, id: string, patch: { mute?: MuteOption; archived?: boolean }): Promise<ConversationDTO> {
  const a = await loadConversation(auth, id);
  const $set: Record<string, unknown> = {};
  if (patch.mute !== undefined) {
    const until = { off: null, '1h': new Date(Date.now() + 3_600_000), '8h': new Date(Date.now() + 8 * 3_600_000), '1w': new Date(Date.now() + 7 * 86_400_000), forever: new Date('9999-12-31T00:00:00Z') }[patch.mute];
    $set.mutedUntil = until;
  }
  if (patch.archived !== undefined) $set.archived = patch.archived;
  if (Object.keys($set).length) await ConversationParticipant.updateOne({ _id: a.participant._id }, { $set });
  emitToUser(auth.userId, 'conversation:update', { conversationId: a.conv.id, reason: 'preferences' });
  return getConversation(auth, id);
}

export async function leaveConversation(auth: AuthContext, id: string) {
  const a = await loadConversation(auth, id);
  if (a.conv.type === 'direct') throw Errors.badRequest('Archive a direct chat instead of leaving it');
  if (a.isAdmin && a.conv.type === 'event') throw Errors.badRequest('Event organizers cannot leave their own event chat');
  await ConversationParticipant.updateOne({ _id: a.participant._id }, { $set: { status: 'left' } });
  removeUserFromConversation(auth.userId, a.conv.id);
  emitToUser(auth.userId, 'conversation:removed', { conversationId: a.conv.id, reason: 'left' });
  if (a.conv.type === 'channel') await postSystemMessage(a.conv, auth.userId, `${auth.name} left the channel`);
  return { left: true };
}

/** A person who left an audience channel can come back (unless a moderator removed them). */
export async function rejoinChannel(auth: AuthContext, id: string) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const conv = await Conversation.findOne({ _id: id, type: 'channel', collegeId: auth.collegeId, status: 'active' });
  if (!conv) throw Errors.notFound();
  const row = await ConversationParticipant.findOne({ conversationId: conv._id, userId: auth.userId });
  if (row?.status === 'removed') throw Errors.forbidden('A moderator removed you from this channel');
  if (!row && conv.audience === 'invite' && auth.role !== 'college_admin') throw Errors.notFound();
  if (row?.status === 'active') return getConversation(auth, conv.id);
  if (row) await ConversationParticipant.updateOne({ _id: row._id }, { $set: { status: 'active', joinedSeq: conv.messageSeq, lastReadSeq: conv.messageSeq } });
  else await ensureParticipant(conv, { id: auth.userId, collegeId: auth.collegeId });
  joinUserToConversation(auth.userId, conv.id);
  return getConversation(auth, conv.id);
}

/** Public (same-college) channels the caller could join: audience channels they left, or that predate them. */
export async function discoverChannels(auth: AuthContext) {
  if (!auth.collegeId) return [];
  const mine = new Set((await ConversationParticipant.find({ userId: auth.userId, status: 'active' }).select('conversationId').lean()).map((r) => String(r.conversationId)));
  const channels = await Conversation.find({ type: 'channel', collegeId: auth.collegeId, status: 'active', audience: { $ne: 'invite' } }).select('name description channelKind audience departmentId').sort({ name: 1 }).limit(100).lean();
  const removed = new Set((await ConversationParticipant.find({ userId: auth.userId, status: 'removed', conversationId: { $in: channels.map((c) => c._id) } }).select('conversationId').lean()).map((r) => String(r.conversationId)));
  return channels
    .filter((c) => !mine.has(String(c._id)) && !removed.has(String(c._id)))
    .filter((c) => c.audience !== 'department' || String(c.departmentId) === auth.departmentId)
    .filter((c) => c.audience !== 'organizers' || ['organizer', 'college_admin'].includes(auth.role))
    .map((c) => ({ id: String(c._id), name: c.name, description: c.description ?? null, channelKind: c.channelKind, audience: c.audience }));
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------
export async function listParticipants(auth: AuthContext, id: string, q: { page: number; limit: number; q?: string }) {
  const a = await loadConversation(auth, id);
  const base: Record<string, unknown> = { conversationId: a.conv._id, status: 'active' };
  if (q.q) {
    const users = await User.find({ name: { $regex: escapeRegex(q.q), $options: 'i' }, _id: { $in: await ConversationParticipant.distinct('userId', base) } }).select('_id').lean();
    base.userId = { $in: users.map((u) => u._id) };
  }
  const [rows, total] = await Promise.all([
    ConversationParticipant.find(base).sort({ role: 1, joinedAt: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    ConversationParticipant.countDocuments(base),
  ]);
  const users = await User.find({ _id: { $in: rows.map((r) => r.userId) } }).select('name role collegeId departmentId avatarUrl').lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const presence = await presenceFor(auth.userId, rows.map((r) => String(r.userId)));
  const colleges = new Set(a.conv.collegeId ? [String(a.conv.collegeId)] : []);
  const items = rows.map((r) => {
    const u = byId.get(String(r.userId));
    return {
      userId: String(r.userId), name: u?.name ?? 'Former member', userRole: u?.role ?? 'student', role: r.role, joinedAt: r.joinedAt,
      silenced: !!r.silencedUntil && r.silencedUntil > new Date(), external: !!u && (!u.collegeId || (colleges.size > 0 && !colleges.has(String(u.collegeId)))),
      online: presence.get(String(r.userId))?.online ?? false, lastSeenAt: presence.get(String(r.userId))?.lastSeenAt ?? null, isMe: String(r.userId) === auth.userId,
    };
  });
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

export async function addParticipants(auth: AuthContext, id: string, userIds: string[], req?: Request) {
  const a = await loadConversation(auth, id);
  if (!a.isModerator || a.conv.type === 'direct') throw Errors.forbidden();
  if (a.conv.status === 'closed') throw Errors.conflict('This conversation is closed', 'CONVERSATION_CLOSED');
  const ids = [...new Set(userIds)].filter((u) => mongoose.isValidObjectId(u)).slice(0, CHAT_LIMITS.maxInviteBatch);
  let users = await User.find({ _id: { $in: ids }, status: 'active' }).select('name role collegeId departmentId email');
  if (a.conv.type === 'channel') users = users.filter((u) => String(u.collegeId) === String(a.conv.collegeId)); // channels never cross the tenant wall
  else {
    // Event chats: only people who qualify (registered student / the event's managers) can be (re)added.
    const regs = await Registration.find({ eventId: a.conv.eventId, userId: { $in: users.map((u) => u._id) } }).select('userId status').lean();
    const regBy = new Map(regs.map((r) => [String(r.userId), r]));
    users = users.filter((u) => !!eventLevel(a.conv as any, a.event, asAuth(u), regBy.get(u.id) ?? null).level);
  }
  if (users.length === 0) throw Errors.notFound('None of those people can be added to this conversation');

  const added: string[] = [];
  for (const u of users) {
    const existing = await ConversationParticipant.findOne({ conversationId: a.conv._id, userId: u.id });
    if (existing?.status === 'active') continue; // already a member
    if (existing) await ConversationParticipant.updateOne({ _id: existing._id }, { $set: { status: 'active', removedBy: null, joinedSeq: a.conv.messageSeq, lastReadSeq: a.conv.messageSeq, silencedUntil: null } });
    else await ensureParticipant(a.conv, u);
    added.push(u.id);
    joinUserToConversation(u.id, a.conv.id);
    emitToUser(u.id, 'conversation:update', { conversationId: a.conv.id, reason: 'added' });
  }
  if (added.length) {
    emitToConversation(a.conv._id, 'member:update', { conversationId: a.conv.id, action: 'added', userIds: added });
    await notify(added.map((userId) => ({ userId, collegeId: a.conv.collegeId, type: 'chat_invite' as const, title: `You were added to ${a.conv.type === 'event' ? a.event?.title : a.conv.name}`, message: `${auth.name} added you to the conversation.`, link: `/app/messages/${a.conv.id}`, dedupeKey: `invite:${a.conv.id}:${userId}:${a.conv.messageSeq}`, meta: { conversationId: a.conv._id } })));
    await recordAudit({ req, collegeId: a.conv.collegeId ? String(a.conv.collegeId) : auth.collegeId, action: 'chat.member.add', entityType: 'Conversation', entityId: a.conv.id, metadata: { userIds: added } });
    if (a.conv.type === 'channel') await postSystemMessage(a.conv, auth.userId, `${auth.name} added ${added.length} ${added.length === 1 ? 'person' : 'people'}`);
  }
  return { added: added.length };
}

async function loadTarget(a: Access, userId: string) {
  if (!mongoose.isValidObjectId(userId)) throw Errors.notFound();
  const row = await ConversationParticipant.findOne({ conversationId: a.conv._id, userId });
  if (!row || row.status !== 'active') throw Errors.notFound();
  return row;
}

async function assertCanActOn(a: Access, row: any) {
  if (a.conv.type === 'direct') throw Errors.forbidden();
  const target = await User.findById(row.userId).select('role collegeId');
  const targetIsAdmin = a.conv.type === 'event' ? !!target && canManage({ userId: String(target._id), role: target.role as any, collegeId: target.collegeId ? String(target.collegeId) : null }, a.event) : target?.role === 'college_admin';
  if (targetIsAdmin || row.role === 'owner') throw Errors.forbidden('Admins and channel owners cannot be removed or muted');
  if (row.role === 'moderator' && !a.isAdmin && a.participant.role !== 'owner') throw Errors.forbidden('Only an admin can act on another moderator');
}

export async function removeParticipant(auth: AuthContext, id: string, userId: string, req?: Request) {
  const a = await loadConversation(auth, id);
  if (!a.isModerator) throw Errors.forbidden();
  if (userId === auth.userId) throw Errors.badRequest('Use "Leave" to remove yourself');
  const row = await loadTarget(a, userId);
  await assertCanActOn(a, row);
  await ConversationParticipant.updateOne({ _id: row._id }, { $set: { status: 'removed', removedBy: auth.userId } });
  removeUserFromConversation(userId, a.conv.id);
  emitToUser(userId, 'conversation:removed', { conversationId: a.conv.id, reason: 'removed' });
  emitToConversation(a.conv._id, 'member:update', { conversationId: a.conv.id, action: 'removed', userIds: [userId] });
  await recordAudit({ req, collegeId: a.conv.collegeId ? String(a.conv.collegeId) : auth.collegeId, action: 'chat.member.remove', entityType: 'Conversation', entityId: a.conv.id, metadata: { userId } });
  if (a.conv.type === 'channel') await postSystemMessage(a.conv, auth.userId, 'A member was removed');
  return { removed: true };
}

export async function setParticipantRole(auth: AuthContext, id: string, userId: string, role: 'moderator' | 'member', req?: Request) {
  const a = await loadConversation(auth, id);
  if (a.conv.type !== 'channel' || (!a.isAdmin && a.participant.role !== 'owner')) throw Errors.forbidden('Only the channel owner or a college admin can change roles');
  const row = await loadTarget(a, userId);
  if (row.role === 'owner') throw Errors.forbidden('The channel owner role cannot be changed');
  await ConversationParticipant.updateOne({ _id: row._id }, { $set: { role } });
  emitToConversation(a.conv._id, 'member:update', { conversationId: a.conv.id, action: 'role', userIds: [userId], role });
  await recordAudit({ req, collegeId: a.conv.collegeId ? String(a.conv.collegeId) : auth.collegeId, action: 'chat.member.role', entityType: 'Conversation', entityId: a.conv.id, metadata: { userId, role } });
  return { role };
}

export async function silenceParticipant(auth: AuthContext, id: string, userId: string, minutes: number | null, req?: Request) {
  const a = await loadConversation(auth, id);
  if (!a.isModerator) throw Errors.forbidden();
  const row = await loadTarget(a, userId);
  await assertCanActOn(a, row);
  const until = minutes === null ? null : new Date(Date.now() + minutes * 60_000);
  await ConversationParticipant.updateOne({ _id: row._id }, { $set: { silencedUntil: until } });
  emitToUser(userId, 'conversation:update', { conversationId: a.conv.id, reason: 'settings' });
  emitToConversation(a.conv._id, 'member:update', { conversationId: a.conv.id, action: minutes === null ? 'unsilenced' : 'silenced', userIds: [userId] });
  await recordAudit({ req, collegeId: a.conv.collegeId ? String(a.conv.collegeId) : auth.collegeId, action: minutes === null ? 'chat.member.unsilence' : 'chat.member.silence', entityType: 'Conversation', entityId: a.conv.id, metadata: { userId, minutes } });
  return { silencedUntil: until };
}

// ---------------------------------------------------------------------------
// Directory: who can I start a conversation with?
// ---------------------------------------------------------------------------
export async function searchDirectory(auth: AuthContext, q: { q?: string; eventId?: string; limit: number }) {
  const nameFilter = q.q ? { name: { $regex: escapeRegex(q.q), $options: 'i' } } : {};
  const pick = (users: any[]) => users.filter((u) => String(u._id) !== auth.userId).map((u) => ({ id: String(u._id), name: u.name, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : null, sameCollege: !!auth.collegeId && String(u.collegeId) === auth.collegeId }));
  const select = 'name role collegeId departmentId';

  if (q.eventId) {
    if (!mongoose.isValidObjectId(q.eventId)) throw Errors.notFound();
    const event = await Event.findById(q.eventId).select('collegeId createdBy organizerIds status');
    if (!event) throw Errors.notFound();
    if (canManage(auth, event)) {
      const regs = await Registration.find({ eventId: event._id, status: { $in: ACTIVE_REGISTRATION as unknown as string[] } }).select('userId').limit(5000).lean();
      return pick(await User.find({ _id: { $in: regs.map((r) => r.userId) }, status: 'active', ...nameFilter }).select(select).sort({ name: 1 }).limit(q.limit).lean());
    }
    const mine = auth.role === 'student' ? await Registration.findOne({ eventId: event._id, userId: auth.userId, status: { $in: ACTIVE_REGISTRATION as unknown as string[] } }).lean() : null;
    if (!mine) throw Errors.notFound();
    const managerIds = [idOf(event.createdBy), ...(event.organizerIds ?? []).map(idOf)];
    const managers = await User.find({ _id: { $in: managerIds }, status: 'active', ...nameFilter }).select(select).lean();
    let peers: any[] = [];
    if (q.q && q.q.length >= 3) { // co-participants are only discoverable by name, never browsable
      const regs = await Registration.find({ eventId: event._id, status: 'confirmed', userId: { $ne: auth.userId } }).select('userId').limit(5000).lean();
      peers = await User.find({ _id: { $in: regs.map((r) => r.userId) }, status: 'active', ...nameFilter }).select(select).limit(q.limit).lean();
    }
    const seen = new Set<string>();
    return pick([...managers, ...peers].filter((u) => !seen.has(String(u._id)) && !!seen.add(String(u._id)))).slice(0, q.limit);
  }

  if (!auth.collegeId) return auth.role === 'super_admin' ? pick(await User.find({ role: { $in: ['college_admin', 'super_admin'] }, status: 'active', ...nameFilter }).select(select).sort({ name: 1 }).limit(q.limit).lean()) : [];
  return pick(await User.find({ collegeId: collegeOf(auth), status: 'active', ...nameFilter }).select(select).sort({ name: 1 }).limit(q.limit + 1).lean()).slice(0, q.limit);
}

export { evaluate };
