import { ConversationParticipant, User } from '../../models';
import { socketCountOf } from '../../realtime/bus';
import { getPreferencesMap } from '../notifications/preferences.service';

export interface Presence { online: boolean; lastSeenAt: string | null }

/**
 * Online / last-seen for the given people, as seen by `viewerId`.
 * Privacy: only people who share an active conversation with the viewer are revealed, and each person's own
 * "show online status" / "show last seen" settings are honoured (hidden people simply look offline with no timestamp).
 */
export async function presenceFor(viewerId: string, userIds: string[]): Promise<Map<string, Presence>> {
  const out = new Map<string, Presence>();
  const ids = [...new Set(userIds)].slice(0, 500);
  if (ids.length === 0) return out;
  const mine = (await ConversationParticipant.find({ userId: viewerId, status: 'active' }).select('conversationId').limit(1000).lean()).map((r) => r.conversationId);
  const shared = new Set((await ConversationParticipant.distinct('userId', { conversationId: { $in: mine }, status: 'active', userId: { $in: ids } })).map(String));
  shared.add(viewerId);
  const visible = ids.filter((id) => shared.has(id));
  const [prefs, users] = await Promise.all([getPreferencesMap(visible), User.find({ _id: { $in: visible } }).select('lastSeenAt').lean()]);
  const seen = new Map(users.map((u) => [String(u._id), u.lastSeenAt ?? null]));
  for (const id of visible) {
    const p = prefs.get(id)!.privacy;
    const self = id === viewerId;
    const online = socketCountOf(id) > 0;
    out.set(id, {
      online: online && (self || p.showOnlineStatus),
      lastSeenAt: !online && (self || (p.showOnlineStatus && p.showLastSeen)) && seen.get(id) ? new Date(seen.get(id)!).toISOString() : null,
    });
  }
  return out;
}
