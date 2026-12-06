// ---------------------------------------------------------------------------
// Slice 5 — Messaging & notification contract (shared by API and web client)
// ---------------------------------------------------------------------------

export const CONVERSATION_TYPES = ['direct', 'event', 'channel'] as const;
export type ConversationType = (typeof CONVERSATION_TYPES)[number];

/** What a college channel is for. `audience` decides who is a member automatically. */
export const CHANNEL_KINDS = ['announcement', 'general', 'department', 'organizers', 'custom'] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export const CHANNEL_AUDIENCES = ['college', 'department', 'organizers', 'invite'] as const;
export type ChannelAudience = (typeof CHANNEL_AUDIENCES)[number];

export const POSTING_POLICIES = ['everyone', 'admins_only'] as const;
export type PostingPolicy = (typeof POSTING_POLICIES)[number];

export const PARTICIPANT_ROLES = ['owner', 'moderator', 'member'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const MESSAGE_KINDS = ['text', 'announcement', 'system'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const MUTE_OPTIONS = ['off', '1h', '8h', '1w', 'forever'] as const;
export type MuteOption = (typeof MUTE_OPTIONS)[number];

export const CHAT_LIMITS = {
  maxMessageLength: 4000,
  maxAttachmentsPerMessage: 5,
  maxReactionsPerMessage: 20,
  maxReactionsPerUserPerMessage: 6,
  maxChannelNameLength: 80,
  maxDescriptionLength: 500,
  messagePageSize: 30,
  /** Delivery/read receipts are tracked for every member up to this size; larger channels show "sent" only. */
  receiptMemberLimit: 200,
  /** In channels bigger than this only announcements raise notifications (regular chatter would flood everyone). */
  notifyMemberLimit: 200,
  maxInviteBatch: 100,
} as const;

const MB = 1024 * 1024;
export const CHAT_UPLOAD_RULES = {
  image: { maxBytes: 5 * MB, mimes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as readonly string[] },
  document: {
    maxBytes: 10 * MB,
    mimes: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain', 'text/csv',
    ] as readonly string[],
  },
} as const;

/** The only extensions accepted per detected content type (an extension/content mismatch is rejected). */
export const CHAT_MIME_EXTENSIONS: Record<string, readonly string[]> = {
  'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/webp': ['webp'], 'image/gif': ['gif'],
  'application/pdf': ['pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'text/plain': ['txt', 'log', 'md'], 'text/csv': ['csv'],
};

export const CHAT_MAX_UPLOAD_BYTES = Math.max(CHAT_UPLOAD_RULES.image.maxBytes, CHAT_UPLOAD_RULES.document.maxBytes);

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export const NOTIFICATION_CATEGORIES = ['chat', 'event', 'attendance', 'team', 'announcement', 'system'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** Categories a user may switch off. `system` (cancellations, removals, security) is always delivered. */
export const PREFERENCE_CATEGORIES = ['chat', 'event', 'attendance', 'team', 'announcement'] as const;
export type PreferenceCategory = (typeof PREFERENCE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  chat: 'Messages', event: 'Events', attendance: 'Attendance', team: 'Teams', announcement: 'Announcements', system: 'System',
};

export const EMAIL_FREQUENCIES = ['instant', 'daily_digest'] as const;
export type EmailFrequency = (typeof EMAIL_FREQUENCIES)[number];

export const CHAT_DELIVERY_MODES = ['summary', 'every_message'] as const;
export type ChatDeliveryMode = (typeof CHAT_DELIVERY_MODES)[number];

/** Notification type -> category. Keep in sync with NOTIFICATION_TYPES in the Notification model. */
export const NOTIFICATION_TYPE_CATEGORY: Record<string, NotificationCategory> = {
  registration_confirmed: 'event', registration_waitlisted: 'event', event_reminder: 'event', submission_deadline: 'event',
  result_published: 'event', certificate_issued: 'event', certificate_revoked: 'event', achievement_earned: 'event', college_review: 'event', event_approval: 'event', judge_assignment: 'event',
  submission_update: 'event',
  team_invitation: 'team',
  attendance_checkin: 'attendance', attendance_checkout: 'attendance', attendance_update: 'attendance',
  chat_message: 'chat', chat_invite: 'chat',
  event_announcement: 'announcement', college_announcement: 'announcement',
  system: 'system',
};
export const categoryOfType = (type: string): NotificationCategory => NOTIFICATION_TYPE_CATEGORY[type] ?? 'system';

export interface NotificationPreferences {
  categories: Record<PreferenceCategory, { enabled: boolean; email: boolean }>;
  browser: { enabled: boolean; previews: boolean };
  soundEnabled: boolean;
  emailFrequency: EmailFrequency;
  chatDelivery: ChatDeliveryMode;
  privacy: { showOnlineStatus: boolean; showLastSeen: boolean; readReceipts: boolean };
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  categories: {
    chat: { enabled: true, email: false },
    event: { enabled: true, email: true },
    attendance: { enabled: true, email: true },
    team: { enabled: true, email: true },
    announcement: { enabled: true, email: true },
  },
  browser: { enabled: false, previews: true },
  soundEnabled: true,
  emailFrequency: 'instant',
  chatDelivery: 'summary',
  privacy: { showOnlineStatus: true, showLastSeen: true, readReceipts: true },
};

/** Emoji validation shared by composer and API: pictographs, joiners, variation selectors, skin tones, keycaps, flags. */
export const EMOJI_PATTERN = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u200d\ufe0f\u20e3#*0-9])+$/u;
export const isValidEmoji = (s: unknown): s is string =>
  typeof s === 'string' && s.length > 0 && s.length <= 16 && EMOJI_PATTERN.test(s) && /\p{Emoji}/u.test(s) && !/^[0-9#*]+$/.test(s);

/** Socket.IO room names (server-side authority; the client never builds rooms). */
export const rooms = { user: (id: string) => `user:${id}`, conversation: (id: string) => `conv:${id}` };
