import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { NOTIFICATION_CATEGORIES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

export const NOTIFICATION_TYPES = [
  'registration_confirmed', 'registration_waitlisted', 'event_reminder', 'team_invitation',
  'submission_deadline', 'result_published', 'certificate_issued', 'college_review',
  'event_approval', 'judge_assignment', 'submission_update', 'attendance_checkin', 'attendance_checkout', 'attendance_update', 'system',
  // Slice 5
  'chat_message', 'chat_invite', 'event_announcement', 'college_announcement',
  // Slice 7
  'certificate_revoked', 'achievement_earned',
] as const;

const notificationSchema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    /** Slice 5: derived from `type` by notify(); drives the centre's filters and the per-category preferences. */
    category: { type: String, enum: NOTIFICATION_CATEGORIES, default: 'system' },
    title: { type: String, required: true, maxlength: 150 },
    message: { type: String, required: true, maxlength: 1000 },
    link: { type: String, maxlength: 300 },
    readAt: { type: Date, default: null },
    /** Number of events folded into this row (several unread chat messages become one notification). */
    count: { type: Number, default: 1, min: 1 },
    /** Permanent de-duplication: the same logical notification (e.g. one announcement) is never delivered twice to a user. */
    dedupeKey: { type: String, maxlength: 120 },
    /** Coalescing key: while unread, new events fold into the same row. Removed when the row is read. */
    groupKey: { type: String, maxlength: 120 },
    meta: { conversationId: ref('Conversation'), messageId: ref('Message'), eventId: ref('Event') },
    /** Daily-digest e-mail state. */
    emailStatus: { type: String, enum: ['none', 'pending', 'sent'], default: 'none' },
  },
  { timestamps: true, toJSON: jsonOptions(['dedupeKey', 'groupKey', 'emailStatus']) },
);

notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, category: 1, createdAt: -1 });
// Slice 8: aggregate notification volume per college.
notificationSchema.index({ collegeId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, 'meta.conversationId': 1, readAt: 1 });
notificationSchema.index({ userId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
notificationSchema.index({ userId: 1, groupKey: 1 }, { unique: true, partialFilterExpression: { groupKey: { $type: 'string' } } });
notificationSchema.index({ emailStatus: 1, userId: 1 }, { partialFilterExpression: { emailStatus: 'pending' } });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 }); // auto-purge after 180 days

export type NotificationAttrs = InferSchemaType<typeof notificationSchema>;
export type NotificationDoc = HydratedDocument<NotificationAttrs>;
export const Notification = model('Notification', notificationSchema);
