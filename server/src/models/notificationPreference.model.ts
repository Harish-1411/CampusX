import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { CHAT_DELIVERY_MODES, DEFAULT_NOTIFICATION_PREFERENCES as D, EMAIL_FREQUENCIES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const cat = (k: keyof typeof D.categories) => ({
  enabled: { type: Boolean, default: D.categories[k].enabled },
  email: { type: Boolean, default: D.categories[k].email },
});

/** One document per user. A missing document means "all defaults" (see preferences.service). */
const notificationPreferenceSchema = new Schema(
  {
    userId: ref('User', { required: true }),
    categories: {
      chat: cat('chat'), event: cat('event'), attendance: cat('attendance'), team: cat('team'), announcement: cat('announcement'),
    },
    browser: { enabled: { type: Boolean, default: D.browser.enabled }, previews: { type: Boolean, default: D.browser.previews } },
    soundEnabled: { type: Boolean, default: D.soundEnabled },
    emailFrequency: { type: String, enum: EMAIL_FREQUENCIES, default: D.emailFrequency },
    chatDelivery: { type: String, enum: CHAT_DELIVERY_MODES, default: D.chatDelivery },
    privacy: {
      showOnlineStatus: { type: Boolean, default: true },
      showLastSeen: { type: Boolean, default: true },
      readReceipts: { type: Boolean, default: true },
    },
    lastDigestAt: { type: Date, default: null },
  },
  { timestamps: true, toJSON: jsonOptions(['userId', 'lastDigestAt']) },
);

notificationPreferenceSchema.index({ userId: 1 }, { unique: true });

export type NotificationPreferenceAttrs = InferSchemaType<typeof notificationPreferenceSchema>;
export type NotificationPreferenceDoc = HydratedDocument<NotificationPreferenceAttrs>;
export const NotificationPreference = model('NotificationPreference', notificationPreferenceSchema);
