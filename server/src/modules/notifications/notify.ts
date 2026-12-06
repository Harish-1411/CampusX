import { categoryOfType, type NotificationCategory, type NotificationPreferences, type PreferenceCategory } from '@campusx/shared';
import { Notification, User } from '../../models';
import { sendMail } from '../../utils/mailer';
import { emitToUser } from '../../realtime/bus';
import { getPreferencesMap } from './preferences.service';

export type NotifyType =
  | 'registration_confirmed' | 'registration_waitlisted' | 'team_invitation' | 'event_approval'
  | 'attendance_checkin' | 'attendance_checkout' | 'attendance_update' | 'system'
  | 'chat_message' | 'chat_invite' | 'event_announcement' | 'college_announcement'
  | 'certificate_issued' | 'certificate_revoked' | 'achievement_earned';

export interface NotifyItem {
  userId: unknown;
  collegeId?: unknown;
  type: NotifyType;
  title: string;
  message: string;
  link?: string;
  /** Legacy: when set, the notification is also e-mailed (unless the recipient switched e-mail off for the category). */
  email?: string;
  /** Slice 5: look the address up and e-mail when the recipient's preferences ask for it. */
  emailable?: boolean;
  /** Permanent de-duplication: a second notification with the same key for the same user is silently dropped. */
  dedupeKey?: string;
  /** While a notification with this key is unread, further events fold into it (count++) instead of adding rows. */
  groupKey?: string;
  meta?: { conversationId?: unknown; messageId?: unknown; eventId?: unknown };
}

const isMuted = (prefs: NotificationPreferences, category: NotificationCategory) => category !== 'system' && !prefs.categories[category as PreferenceCategory].enabled;
const wantsEmail = (prefs: NotificationPreferences, category: NotificationCategory) => category === 'system' || prefs.categories[category as PreferenceCategory].email;

const pushPayload = (doc: any) => ({
  id: doc.id, type: doc.type, category: doc.category, title: doc.title, message: doc.message, link: doc.link ?? null,
  count: doc.count ?? 1, meta: doc.meta ? { conversationId: doc.meta.conversationId ? String(doc.meta.conversationId) : null, messageId: doc.meta.messageId ? String(doc.meta.messageId) : null } : null,
  createdAt: doc.createdAt, updatedAt: doc.updatedAt,
});

/**
 * Best-effort in-app notification (+ optional e-mail). Never throws: it must not break the action that triggered it.
 *  - honours each recipient's preferences (a switched-off category creates nothing; `system` always gets through),
 *  - never delivers the same `dedupeKey` twice,
 *  - folds repeated events with the same `groupKey` into one unread row,
 *  - pushes the result live to the recipient's open tabs.
 */
export async function notify(items: NotifyItem[]): Promise<void> {
  if (items.length === 0) return;
  try {
    const prefs = await getPreferencesMap(items.map((i) => i.userId));
    const delivered: { item: NotifyItem; doc: any; category: NotificationCategory; prefs: NotificationPreferences; fresh: boolean }[] = [];

    await Promise.all(items.map(async (raw) => {
      const category = categoryOfType(raw.type);
      const p = prefs.get(String(raw.userId))!;
      if (isMuted(p, category)) return;
      const item = { ...raw };
      if (item.groupKey && category === 'chat' && p.chatDelivery === 'every_message') item.groupKey = undefined; // user wants one notification per message
      const base = { userId: item.userId, collegeId: item.collegeId ?? null, type: item.type, category, title: item.title, message: item.message, link: item.link, meta: item.meta };
      try {
        if (item.groupKey) {
          const doc = await coalesce(base, item.groupKey);
          if (doc) delivered.push({ item, doc, category, prefs: p, fresh: doc.count === 1 });
        } else {
          const doc = await Notification.create({ ...base, ...(item.dedupeKey ? { dedupeKey: item.dedupeKey } : {}) });
          delivered.push({ item, doc, category, prefs: p, fresh: true });
        }
      } catch (err: any) {
        if (err?.code !== 11000) throw err; // 11000 on dedupeKey = already delivered: exactly what we want
      }
    }));

    for (const d of delivered) emitToUser(d.doc.userId, 'notification:new', pushPayload(d.doc));
    await deliverEmails(delivered);
  } catch (err) {
    console.error('[notify] failed to store notifications:', (err as Error).message);
  }
}

/** Upsert on (userId, groupKey): atomic even when many messages arrive at once. A lost race retries as a plain update. */
async function coalesce(base: Record<string, unknown>, groupKey: string) {
  const run = () => Notification.findOneAndUpdate(
    { userId: base.userId, groupKey, readAt: null },
    // userId / groupKey / readAt:null come from the filter on insert. Mongoose's own insert-defaults are disabled: its `count: 1` default would clash with $inc.
    { $set: { title: base.title, message: base.message, link: base.link, meta: base.meta }, $inc: { count: 1 }, $setOnInsert: { collegeId: base.collegeId, type: base.type, category: base.category, emailStatus: 'none' } },
    { upsert: true, new: true, setDefaultsOnInsert: false },
  );
  try { return await run(); } catch (err: any) { if (err?.code === 11000) return run(); throw err; }
}

async function deliverEmails(delivered: { item: NotifyItem; doc: any; category: NotificationCategory; prefs: NotificationPreferences; fresh: boolean }[]) {
  const candidates = delivered.filter((d) => d.fresh && (d.item.email || d.item.emailable) && wantsEmail(d.prefs, d.category));
  if (candidates.length === 0) return;
  const missing = candidates.filter((d) => !d.item.email).map((d) => d.item.userId);
  const users = missing.length ? await User.find({ _id: { $in: missing } }).select('email') : [];
  const address = new Map(users.map((u) => [u.id, u.email]));
  await Promise.all(candidates.map(async (d) => {
    const to = d.item.email ?? address.get(String(d.item.userId));
    if (!to) return;
    if (d.prefs.emailFrequency === 'daily_digest' && d.category !== 'system') {
      await Notification.updateOne({ _id: d.doc._id }, { $set: { emailStatus: 'pending' } });
      return;
    }
    await sendMail({ to, subject: d.item.title, text: d.item.message });
  }));
}

/** Sends one e-mail per user summarising notifications queued by "daily digest" recipients. Run by the maintenance loop. */
export async function sendDigests(now = new Date()): Promise<number> {
  const pending = await Notification.aggregate([
    { $match: { emailStatus: 'pending' } },
    { $group: { _id: '$userId', ids: { $push: '$_id' }, titles: { $push: '$title' }, oldest: { $min: '$createdAt' } } },
    { $limit: 500 },
  ]);
  let sent = 0;
  for (const g of pending) {
    if (now.getTime() - new Date(g.oldest).getTime() < 20 * 3_600_000) continue; // at most about one digest a day
    const user = await User.findById(g._id).select('email name');
    if (user) {
      const lines = (g.titles as string[]).slice(0, 25).map((t) => `• ${t}`).join('\n');
      await sendMail({ to: user.email, subject: `CampusX daily digest: ${g.ids.length} update${g.ids.length === 1 ? '' : 's'}`, text: `Hi ${user.name},\n\nHere is what happened on CampusX:\n\n${lines}${g.ids.length > 25 ? `\n…and ${g.ids.length - 25} more` : ''}\n\nOpen CampusX to see everything.` });
      sent++;
    }
    await Notification.updateMany({ _id: { $in: g.ids } }, { $set: { emailStatus: 'sent' } });
  }
  return sent;
}

/** One-off upgrade for rows written before categories existed. Idempotent and cheap once everything is migrated. */
export async function backfillNotificationCategories(): Promise<void> {
  const types = await Notification.distinct('type', { category: { $exists: false } });
  for (const t of types) await Notification.updateMany({ type: t, category: { $exists: false } }, { $set: { category: categoryOfType(t) } });
}
