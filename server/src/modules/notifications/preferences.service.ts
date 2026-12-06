import { DEFAULT_NOTIFICATION_PREFERENCES, PREFERENCE_CATEGORIES, type NotificationPreferences } from '@campusx/shared';
import { NotificationPreference } from '../../models';

const D = DEFAULT_NOTIFICATION_PREFERENCES;

/** Fills every gap with defaults, so callers always get a complete object. */
function normalize(doc: any | null): NotificationPreferences {
  const categories = {} as NotificationPreferences['categories'];
  for (const c of PREFERENCE_CATEGORIES) {
    categories[c] = { enabled: doc?.categories?.[c]?.enabled ?? D.categories[c].enabled, email: doc?.categories?.[c]?.email ?? D.categories[c].email };
  }
  return {
    categories,
    browser: { enabled: doc?.browser?.enabled ?? D.browser.enabled, previews: doc?.browser?.previews ?? D.browser.previews },
    soundEnabled: doc?.soundEnabled ?? D.soundEnabled,
    emailFrequency: doc?.emailFrequency ?? D.emailFrequency,
    chatDelivery: doc?.chatDelivery ?? D.chatDelivery,
    privacy: {
      showOnlineStatus: doc?.privacy?.showOnlineStatus ?? D.privacy.showOnlineStatus,
      showLastSeen: doc?.privacy?.showLastSeen ?? D.privacy.showLastSeen,
      readReceipts: doc?.privacy?.readReceipts ?? D.privacy.readReceipts,
    },
  };
}

export async function getPreferences(userId: unknown): Promise<NotificationPreferences> {
  return normalize(await NotificationPreference.findOne({ userId }).lean());
}

export async function getPreferencesMap(userIds: unknown[]): Promise<Map<string, NotificationPreferences>> {
  const ids = [...new Set(userIds.map(String))];
  const docs = ids.length ? await NotificationPreference.find({ userId: { $in: ids } }).lean() : [];
  const byUser = new Map(docs.map((d) => [String(d.userId), d]));
  return new Map(ids.map((id) => [id, normalize(byUser.get(id) ?? null)]));
}

export type PreferencesPatch = {
  categories?: Partial<Record<(typeof PREFERENCE_CATEGORIES)[number], { enabled?: boolean; email?: boolean }>>;
  browser?: { enabled?: boolean; previews?: boolean };
  soundEnabled?: boolean;
  emailFrequency?: NotificationPreferences['emailFrequency'];
  chatDelivery?: NotificationPreferences['chatDelivery'];
  privacy?: Partial<NotificationPreferences['privacy']>;
};

/** Dotted `$set` so a partial patch never wipes sibling settings. Upsert: the first save creates the document. */
export async function updatePreferences(userId: unknown, patch: PreferencesPatch): Promise<NotificationPreferences> {
  const $set: Record<string, unknown> = {};
  for (const [cat, v] of Object.entries(patch.categories ?? {})) for (const [k, val] of Object.entries(v ?? {})) if (val !== undefined) $set[`categories.${cat}.${k}`] = val;
  for (const [k, val] of Object.entries(patch.browser ?? {})) if (val !== undefined) $set[`browser.${k}`] = val;
  for (const [k, val] of Object.entries(patch.privacy ?? {})) if (val !== undefined) $set[`privacy.${k}`] = val;
  for (const k of ['soundEnabled', 'emailFrequency', 'chatDelivery'] as const) if (patch[k] !== undefined) $set[k] = patch[k];
  const doc = await NotificationPreference.findOneAndUpdate({ userId }, { $set, $setOnInsert: { userId } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  return normalize(doc);
}
