import mongoose from 'mongoose';
import { Conversation, ConversationParticipant, Event, Registration, User, type ConversationDoc, type ParticipantDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { idOf } from '../../utils/ids';
import { canManage } from '../events/manage';

/**
 * AUTHORISATION MODEL (the only place chat access is decided — REST routes and Socket.IO handlers both call it)
 *
 *  level   meaning
 *  ------  ---------------------------------------------------------------------------
 *  write   can read, post, react
 *  react   can read and react but not post (announcement-only channels, "organizers only" event chats)
 *  read    can read only (closed / locked / cancelled-with-archive / moderation-silenced)
 *  (none)  the conversation does not exist for this person: always a plain 404, never a 403, so existence never leaks
 *
 * Tenant isolation: a channel is visible only to members of its college; an event chat only to that event's managers
 * and to students whose registration currently qualifies; a direct chat only to its two participants. Eligibility is
 * re-evaluated on EVERY access, so cancelling a registration or an event takes effect immediately.
 */
export type Level = 'write' | 'react' | 'read';
export const LEVEL_RANK: Record<Level, number> = { read: 0, react: 1, write: 2 };
export const canPost = (l: Level) => l === 'write';
export const canReact = (l: Level) => l === 'write' || l === 'react';

/** Event statuses in which a chat exists / can be created. */
export const CHAT_EVENT_STATUSES = ['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'] as const;
export const ACTIVE_REGISTRATION = ['confirmed', 'waitlisted'] as const;

export interface Access {
  conv: ConversationDoc;
  participant: ParticipantDoc;
  level: Level;
  /** May moderate: delete others' messages, remove/silence members, change settings. */
  isModerator: boolean;
  /** Event chats: manages the event. Channels: college admin of the owning college. */
  isAdmin: boolean;
  event: any | null;
  /** Direct chats: the other person. */
  other: { id: string; name: string; role: string; collegeId: string | null } | null;
}

const toViewer = (u: any): AuthContext => ({ userId: String(u._id ?? u.id), role: u.role, collegeId: u.collegeId ? String(u.collegeId) : null, departmentId: u.departmentId ? String(u.departmentId) : null, email: u.email ?? '', name: u.name ?? '' });

// ---------------------------------------------------------------------------
// Direct messages
// ---------------------------------------------------------------------------
/** Students (of any college) who share an active registration with `a`, or managers of an event `a` is registered for. */
async function sharesEventContext(a: AuthContext, b: AuthContext): Promise<boolean> {
  const students = [a, b].filter((u) => u.role === 'student');
  if (students.length === 0) return false;
  const regsOf = async (userId: string) => (await Registration.find({ userId, status: { $in: ACTIVE_REGISTRATION as unknown as string[] } }).select('eventId').lean()).map((r) => String(r.eventId));
  if (students.length === 2) {
    const [ra, rb] = await Promise.all([regsOf(a.userId), regsOf(b.userId)]);
    const set = new Set(ra);
    return rb.some((id) => set.has(id));
  }
  const student = students[0]!;
  const manager = student === a ? b : a;
  if (!['organizer', 'college_admin'].includes(manager.role) || !manager.collegeId) return false;
  const eventIds = await regsOf(student.userId);
  if (eventIds.length === 0) return false;
  const events = await Event.find({ _id: { $in: eventIds }, collegeId: manager.collegeId, status: { $nin: ['cancelled', 'rejected', 'draft'] } }).select('collegeId createdBy organizerIds').lean();
  return events.some((e) => canManage(manager, e));
}

export type DirectVerdict = { ok: true; collegeId: string | null } | { ok: false };

/**
 * May `a` and `b` exchange direct messages?
 *  - same college (any roles)                       -> yes, the chat belongs to that college
 *  - platform admin <-> college admin / platform admin -> yes (support channel)
 *  - otherwise only through a shared event: two co-registered students, or a registered student and a manager of that event.
 */
export async function directVerdict(a: AuthContext, b: AuthContext): Promise<DirectVerdict> {
  if (a.userId === b.userId) return { ok: false };
  if (a.role === 'super_admin' || b.role === 'super_admin') {
    const other = a.role === 'super_admin' ? b : a;
    return ['college_admin', 'super_admin'].includes(other.role) ? { ok: true, collegeId: null } : { ok: false };
  }
  if (a.collegeId && a.collegeId === b.collegeId) return { ok: true, collegeId: a.collegeId };
  return (await sharesEventContext(a, b)) ? { ok: true, collegeId: null } : { ok: false };
}

export const directKeyOf = (a: string, b: string) => [a, b].sort().join(':');

// ---------------------------------------------------------------------------
// Event chats
// ---------------------------------------------------------------------------
/**
 * `isMember` = the viewer already joined this chat. Needed because cancelling an event also cancels every registration,
 * so after a cancellation the only way to honour a "keep a read-only archive" policy is prior membership.
 */
export function eventLevel(conv: { status?: string | null; postingPolicy?: string | null; eventPolicy?: any }, event: any, viewer: AuthContext, reg: { status: string } | null, isMember = false, now = new Date()): { level: Level | null; manager: boolean } {
  const manager = canManage(viewer, event);
  const closed = conv.status === 'closed';
  if (manager) return { level: event.status === 'cancelled' || closed ? 'read' : 'write', manager: true };
  if (viewer.role !== 'student') return { level: null, manager: false };

  const policy = conv.eventPolicy ?? {};
  if (event.status === 'cancelled') return { level: policy.postCancel === 'read_only' && isMember ? 'read' : null, manager: false };
  const qualifies = !!reg && (reg.status === 'confirmed' || (reg.status === 'waitlisted' && !!policy.allowWaitlisted));
  if (!qualifies) return { level: null, manager: false };
  if (!(CHAT_EVENT_STATUSES as readonly string[]).includes(event.status)) return { level: null, manager: false };
  if (closed) return { level: 'read', manager: false };
  const lock = policy.lockAfterDays;
  if (lock !== null && lock !== undefined && event.endAt && now.getTime() > new Date(event.endAt).getTime() + lock * 86_400_000) return { level: 'read', manager: false };
  return { level: conv.postingPolicy === 'admins_only' ? 'react' : 'write', manager: false };
}

// ---------------------------------------------------------------------------
// Membership rows
// ---------------------------------------------------------------------------
/** Creates the membership row if it does not exist (never revives a left/removed row). Safe under concurrent calls. */
export async function ensureParticipant(conv: { _id: unknown; messageSeq: number }, user: { id?: unknown; _id?: unknown; collegeId?: unknown }, role: 'owner' | 'moderator' | 'member' = 'member'): Promise<ParticipantDoc> {
  const userId = idOf(user.id ?? user._id);
  const seq = conv.messageSeq ?? 0;
  const run = () => ConversationParticipant.findOneAndUpdate(
    { conversationId: conv._id, userId },
    { $setOnInsert: { collegeId: user.collegeId ?? null, role, status: 'active', joinedAt: new Date(), joinedSeq: seq, lastReadSeq: seq, lastReceiptSeq: seq, lastDeliveredSeq: seq } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  try { return (await run())!; } catch (err: any) { if (err?.code === 11000) return (await ConversationParticipant.findOne({ conversationId: conv._id, userId }))!; throw err; }
}

// ---------------------------------------------------------------------------
// The loader
// ---------------------------------------------------------------------------
export async function loadConversation(auth: AuthContext, id: string): Promise<Access> {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const conv = await Conversation.findById(id);
  if (!conv) throw Errors.notFound();
  const access = await evaluate(auth, conv);
  if (!access) throw Errors.notFound();
  return access;
}

/** Null when the viewer has no access at all. */
export async function evaluate(auth: AuthContext, conv: ConversationDoc): Promise<Access | null> {
  if (conv.type === 'direct') return evaluateDirect(auth, conv);
  if (conv.type === 'event') return evaluateEvent(auth, conv);
  return evaluateChannel(auth, conv);
}

async function evaluateDirect(auth: AuthContext, conv: ConversationDoc): Promise<Access | null> {
  const mine = await ConversationParticipant.findOne({ conversationId: conv._id, userId: auth.userId, status: 'active' });
  if (!mine) return null;
  const otherRow = await ConversationParticipant.findOne({ conversationId: conv._id, userId: { $ne: auth.userId } });
  const otherUser = otherRow ? await User.findById(otherRow.userId).select('name role status collegeId departmentId email') : null;
  if (!otherUser) return { conv, participant: mine, level: 'read', isModerator: false, isAdmin: false, event: null, other: null };
  const other = { id: otherUser.id, name: otherUser.name, role: otherUser.role, collegeId: otherUser.collegeId ? String(otherUser.collegeId) : null };
  let level: Level = 'read';
  if (otherUser.status === 'active') {
    const verdict = await directVerdict(auth, toViewer(otherUser));
    if (verdict.ok) level = 'write';
  }
  return { conv, participant: mine, level, isModerator: false, isAdmin: false, event: null, other };
}

async function evaluateEvent(auth: AuthContext, conv: ConversationDoc): Promise<Access | null> {
  const event = await Event.findById(conv.eventId).select('title slug status startAt endAt collegeId createdBy organizerIds venue mode');
  if (!event) return null;
  const reg = auth.role === 'student' ? await Registration.findOne({ eventId: event._id, userId: auth.userId }).select('status').lean() : null;
  let participant = await ConversationParticipant.findOne({ conversationId: conv._id, userId: auth.userId });
  const { level, manager } = eventLevel(conv, event, auth, reg, participant?.status === 'active');
  if (!level) return null;
  if (!participant) {
    if (!manager) return null; // students must join explicitly
    participant = await ensureParticipant(conv, { id: auth.userId, collegeId: auth.collegeId }, 'moderator');
  }
  if (participant.status !== 'active') {
    if (!manager) return null; // students who left or were removed must rejoin explicitly (and still qualify)
    participant.status = 'active'; // managers can never be locked out of their own event
    await participant.save();
  }
  const silenced = !!participant.silencedUntil && participant.silencedUntil > new Date();
  const finalLevel: Level = silenced && !manager ? 'read' : level;
  return { conv, participant, level: finalLevel, isModerator: manager, isAdmin: manager, event, other: null };
}

async function evaluateChannel(auth: AuthContext, conv: ConversationDoc): Promise<Access | null> {
  if (!auth.collegeId || String(conv.collegeId) !== auth.collegeId) return null; // tenant wall (also excludes platform admins)
  const admin = auth.role === 'college_admin';
  let participant = await ConversationParticipant.findOne({ conversationId: conv._id, userId: auth.userId });
  if (!participant) {
    if (!admin) return null;
    participant = await ensureParticipant(conv, { id: auth.userId, collegeId: auth.collegeId }, 'moderator');
  }
  if (participant.status !== 'active') return null;
  const isModerator = admin || participant.role === 'owner' || participant.role === 'moderator';
  const silenced = !!participant.silencedUntil && participant.silencedUntil > new Date();
  let level: Level = 'write';
  if (conv.status === 'closed' || silenced) level = 'read';
  else if (conv.postingPolicy === 'admins_only' && !isModerator) level = 'react';
  return { conv, participant, level, isModerator, isAdmin: admin, event: null, other: null };
}

/** Conversation ids (and rooms) a socket may auto-join: the user's active memberships that still pass the access check. */
export async function accessibleConversationIds(auth: AuthContext, limit = 500): Promise<string[]> {
  const rows = await ConversationParticipant.find({ userId: auth.userId, status: 'active' }).sort({ updatedAt: -1 }).limit(limit).select('conversationId').lean();
  if (rows.length === 0) return [];
  const convs = await Conversation.find({ _id: { $in: rows.map((r) => r.conversationId) } });
  const checks = await Promise.all(convs.map(async (c) => ((await evaluate(auth, c)) ? c.id : null)));
  return checks.filter((x): x is string => !!x);
}

/** Memberships of event chats re-checked in bulk (list endpoints). Returns the ids that still qualify. */
export async function filterAccessibleEventChats(auth: AuthContext, convs: ConversationDoc[], memberOf: Set<string> = new Set(convs.map((c) => c.id))): Promise<Map<string, { level: Level; event: any; manager: boolean }>> {
  const out = new Map<string, { level: Level; event: any; manager: boolean }>();
  const eventConvs = convs.filter((c) => c.type === 'event' && c.eventId);
  if (eventConvs.length === 0) return out;
  const events = await Event.find({ _id: { $in: eventConvs.map((c) => c.eventId) } }).select('title slug status startAt endAt collegeId createdBy organizerIds venue mode').lean();
  const eventById = new Map(events.map((e) => [String(e._id), e]));
  const regs = auth.role === 'student' ? await Registration.find({ userId: auth.userId, eventId: { $in: events.map((e) => e._id) } }).select('eventId status').lean() : [];
  const regByEvent = new Map(regs.map((r) => [String(r.eventId), r]));
  for (const c of eventConvs) {
    const ev = eventById.get(String(c.eventId));
    if (!ev) continue;
    const { level, manager } = eventLevel(c, ev, auth, regByEvent.get(String(ev._id)) ?? null, memberOf.has(c.id));
    if (level) out.set(c.id, { level, event: ev, manager });
  }
  return out;
}
