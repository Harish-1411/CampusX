import { NOTIFICATION_RETENTION_DAYS, rate, type Granularity } from '@campusx/shared';
import { Message, Notification } from '../../models';
import { MIN_COHORT } from './ai.metrics';
import { bucketExpr, fillSeries, inRange, type Range } from './range';
import { collegeFilter, type Scope } from './scope';

/** Notifications can be narrowed to an event (they carry `meta.eventId`); chat and departments cannot be, so those make parts unavailable. */
export const commsAvailable = (scope: Scope) => ({ notifications: !scope.departmentId && !scope.category, chat: !scope.eventId && !scope.departmentId && !scope.category });

const notifMatch = (scope: Scope, range: Range) => ({ ...collegeFilter(scope), ...(scope.eventId ? { 'meta.eventId': scope.eventId } : {}), createdAt: inRange(range) });
/** Chat volume = messages people wrote (system notices and deleted messages excluded). Message TEXT is never read: only counted. */
const chatMatch = (scope: Scope, range: Range) => ({ ...collegeFilter(scope), kind: { $in: ['text', 'announcement'] }, deletedAt: null, createdAt: inRange(range) });

export async function commsTotals(scope: Scope, range: Range, now = new Date()) {
  const avail = commsAvailable(scope);
  const [n, byCategory, announcements, chat, senders, convs] = await Promise.all([
    avail.notifications ? Notification.aggregate([{ $match: notifMatch(scope, range) }, { $group: { _id: null, sent: { $sum: 1 }, read: { $sum: { $cond: [{ $eq: [{ $type: '$readAt' }, 'date'] }, 1, 0] } } } }]) : Promise.resolve([]),
    avail.notifications ? Notification.aggregate([{ $match: notifMatch(scope, range) }, { $group: { _id: '$category', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }]) : Promise.resolve([]),
    avail.notifications ? Notification.countDocuments({ ...notifMatch(scope, range), type: { $in: ['event_announcement', 'college_announcement'] } }) : Promise.resolve(0),
    avail.chat ? Message.countDocuments(chatMatch(scope, range)) : Promise.resolve(0),
    avail.chat ? Message.aggregate([{ $match: chatMatch(scope, range) }, { $group: { _id: '$senderId' } }, { $count: 'n' }]) : Promise.resolve([]),
    avail.chat ? Message.aggregate([{ $match: chatMatch(scope, range) }, { $group: { _id: '$conversationId' } }, { $count: 'n' }]) : Promise.resolve([]),
  ]);
  const sent = (n as any[])[0]?.sent ?? 0, read = (n as any[])[0]?.read ?? 0;
  const activeSenders = (senders as any[])[0]?.n ?? 0;
  const retentionStart = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 86_400_000);
  return {
    available: avail,
    notifications: { sent, read, readRate: rate(read, sent), announcements, byCategory: (byCategory as any[]).map((r) => ({ key: r._id as string, count: r.count as number })) },
    /** Notifications are deleted after 180 days, so a range reaching further back is only partly covered. */
    coverage: { notificationRetentionDays: NOTIFICATION_RETENTION_DAYS, partial: range.from < retentionStart },
    chat: { messages: chat as number, activeConversations: (convs as any[])[0]?.n ?? 0, activeSenders: activeSenders >= MIN_COHORT ? activeSenders : null, activeSendersWithheld: activeSenders > 0 && activeSenders < MIN_COHORT },
  };
}

export async function commsTrend(scope: Scope, range: Range, g: Granularity, buckets: string[]) {
  const avail = commsAvailable(scope);
  const [n, c] = await Promise.all([
    avail.notifications ? Notification.aggregate([{ $match: notifMatch(scope, range) }, { $group: { _id: bucketExpr('createdAt', g), notifications: { $sum: 1 } } }]) : Promise.resolve([]),
    avail.chat ? Message.aggregate([{ $match: chatMatch(scope, range) }, { $group: { _id: bucketExpr('createdAt', g), messages: { $sum: 1 } } }]) : Promise.resolve([]),
  ]);
  const a = fillSeries(buckets, n as any[], ['notifications'] as const), b = fillSeries(buckets, c as any[], ['messages'] as const);
  return a.map((row, i) => ({ ...row, messages: b[i]!.messages }));
}
