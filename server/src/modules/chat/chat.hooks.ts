import type { EventAction } from '@campusx/shared';
import { Conversation, ConversationParticipant, Event, Registration, User } from '../../models';
import { emitToConversation, emitToUser, evictFromConversationExcept, removeUserFromConversation } from '../../realtime/bus';
import { canManage } from '../events/manage';
import { CHAT_EVENT_STATUSES, eventLevel } from './chat.access';
import { ensureEventConversation } from './conversations.service';

/**
 * Lifecycle hooks called by the events / registrations modules AFTER their own transaction committed.
 * They never throw: chat housekeeping must not break event management. Authorization does not depend on them
 * (access is re-evaluated on every request); they exist to cut live sockets off immediately.
 */
export async function onEventTransition(event: any, action: EventAction): Promise<void> {
  try {
    if (action === 'cancel') return void (await reconcileEventConversation(event._id));
    if ((CHAT_EVENT_STATUSES as readonly string[]).includes(event.status)) await ensureEventConversation(event);
    if (event.status === 'completed') await reconcileEventConversation(event._id);
  } catch (err) { console.error('[chat] event hook failed:', (err as Error).message); }
}

/** Removes live access (socket rooms) from everybody who no longer qualifies for an event's chat. */
export async function reconcileEventConversation(eventId: unknown): Promise<void> {
  try {
    const conv = await Conversation.findOne({ type: 'event', eventId });
    if (!conv) return;
    const event = await Event.findById(eventId).select('status endAt collegeId createdBy organizerIds');
    if (!event) return;
    const rows = await ConversationParticipant.find({ conversationId: conv._id, status: 'active' }).select('userId').lean();
    const users = await User.find({ _id: { $in: rows.map((r) => r.userId) } }).select('role collegeId departmentId email name').lean();
    const regs = await Registration.find({ eventId, userId: { $in: rows.map((r) => r.userId) } }).select('userId status').lean();
    const regBy = new Map(regs.map((r) => [String(r.userId), r]));
    const keep: string[] = [];
    for (const u of users) {
      const viewer = { userId: String(u._id), role: u.role as any, collegeId: u.collegeId ? String(u.collegeId) : null, departmentId: null, email: '', name: '' };
      if (canManage(viewer, event) || eventLevel(conv, event, viewer, regBy.get(String(u._id)) ?? null, true).level) keep.push(String(u._id));
      else { removeUserFromConversation(u._id, conv._id); emitToUser(u._id, 'conversation:removed', { conversationId: conv.id, reason: 'access_ended' }); }
    }
    evictFromConversationExcept(conv._id, keep);
    emitToConversation(conv._id, 'conversation:update', { conversationId: conv.id, reason: 'settings' });
  } catch (err) { console.error('[chat] reconcile failed:', (err as Error).message); }
}
