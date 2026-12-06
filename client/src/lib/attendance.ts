export type * from './attendance-types';
import { api, apiDownload, saveBlob } from '@/lib/api';
import type { AttendeeCard, AttendeeDetail, AttendanceSettings, AttendanceSummary, HistoryDay, HistoryItem, MyAttendance, MyPass, PassView, RosterRow, ScanResult, SessionRow } from './attendance-types';
import type { PageMeta } from '@/types/api';
import type { NotificationCategory, NotificationPreferences, PreferenceCategory } from '@campusx/shared';

type Q = Record<string, unknown>;
const unwrap = async <T>(p: Promise<{ data: T }>) => (await p).data;
const A = '/attendance';

export const attendanceApi = {
  // passes
  issuePass: (eventId: string, body: Q = {}) => unwrap(api<{ issued: number; pass?: PassView }>(`${A}/events/${eventId}/qr`, { method: 'POST', body })),
  myPass: (eventId: string) => unwrap(api<MyPass>(`${A}/events/${eventId}/my-pass`)),
  revokePass: (id: string, reason: string) => unwrap(api<PassView>(`${A}/qr/${id}/revoke`, { method: 'POST', body: { reason } })),
  // scanning
  scan: (eventId: string, body: { token: string; mode: 'check_in' | 'check_out'; sessionId?: string; clientScanId?: string }) => unwrap(api<ScanResult>(`${A}/events/${eventId}/scan`, { method: 'POST', body })),
  manual: (eventId: string, mode: 'check_in' | 'check_out', body: { registrationId: string; sessionId?: string; reason: string }) =>
    unwrap(api<ScanResult>(`${A}/events/${eventId}/manual-${mode === 'check_in' ? 'check-in' : 'check-out'}`, { method: 'POST', body })),
  lookup: (eventId: string, q: string, sessionId?: string) => unwrap(api<(AttendeeCard & { passStatus: string; state: string | null })[]>(`${A}/events/${eventId}/lookup`, { query: { q, sessionId } })),
  // reads
  roster: async (eventId: string, query: Q) => { const r = await api<RosterRow[]>(`${A}/events/${eventId}`, { query }); return { data: r.data, meta: r.meta as PageMeta }; },
  summary: (eventId: string, query: Q = {}) => unwrap(api<AttendanceSummary>(`${A}/events/${eventId}/summary`, { query })),
  historyDays: (eventId: string, query: Q) => unwrap(api<{ days: HistoryDay[]; tz: string }>(`${A}/events/${eventId}/history`, { query })),
  historyItems: async (eventId: string, query: Q) => { const r = await api<HistoryItem[]>(`${A}/events/${eventId}/history`, { query }); return { data: r.data, meta: r.meta as PageMeta }; },
  detail: (eventId: string, registrationId: string) => unwrap(api<AttendeeDetail>(`${A}/events/${eventId}/attendees/${registrationId}`)),
  correct: (attendanceId: string, body: Q) => unwrap(api(`${A}/${attendanceId}/correction`, { method: 'PATCH', body })),
  // sessions & settings
  sessions: (eventId: string) => unwrap(api<SessionRow[]>(`${A}/events/${eventId}/sessions`)),
  createSession: (eventId: string, body: Q) => unwrap(api<SessionRow>(`${A}/events/${eventId}/sessions`, { method: 'POST', body })),
  updateSession: (id: string, body: Q) => unwrap(api<SessionRow>(`${A}/sessions/${id}`, { method: 'PATCH', body })),
  deleteSession: (id: string) => unwrap(api(`${A}/sessions/${id}`, { method: 'DELETE' })),
  settings: (eventId: string) => unwrap(api<AttendanceSettings>(`${A}/events/${eventId}/settings`)),
  updateSettings: (eventId: string, body: Partial<AttendanceSettings>) => unwrap(api<AttendanceSettings>(`${A}/events/${eventId}/settings`, { method: 'PATCH', body })),
  // student portal
  mine: () => unwrap(api<MyAttendance>(`${A}/my-attendance`)),
  // exports
  async download(eventId: string, query: Q) { const { blob, filename } = await apiDownload(`${A}/events/${eventId}/export`, query); saveBlob(blob, filename); },
  async downloadMine(format: 'csv' | 'pdf', tz: string) { const { blob, filename } = await apiDownload(`${A}/my-attendance/export`, { format, tz }); saveBlob(blob, filename); },
};

export const notificationsApi = {
  list: async (query: Q = {}): Promise<NotificationList> => { const r = await api<NotificationItem[]>('/notifications', { query }); return { items: r.data, unread: r.summary?.unread ?? 0, summary: (r.summary ?? {}) as Record<string, number>, meta: r.meta as PageMeta | undefined }; },
  read: (id: string) => api(`/notifications/${id}/read`, { method: 'POST' }),
  readAll: (category?: string) => api('/notifications/read-all', { method: 'POST', query: { category } }),
  preferences: async () => (await api<NotificationPreferences>('/notifications/preferences')).data,
  updatePreferences: async (patch: PreferencesPatch) => (await api<NotificationPreferences>('/notifications/preferences', { method: 'PATCH', body: patch })).data,
};
/** `summary` (unread per category) and `meta` (pagination) are additive in Slice 5; Slice 4 callers only use items + unread. */
export interface NotificationList { items: NotificationItem[]; unread: number; summary?: Record<string, number>; meta?: PageMeta }
export interface NotificationItem {
  id: string; type: string; category?: NotificationCategory; title: string; message: string; link?: string | null; readAt?: string | null; createdAt: string; updatedAt?: string; count?: number;
  meta?: { conversationId?: string | null; messageId?: string | null } | null;
}
export type PreferencesPatch = {
  categories?: Partial<Record<PreferenceCategory, { enabled?: boolean; email?: boolean }>>;
  browser?: { enabled?: boolean; previews?: boolean };
  soundEnabled?: boolean; emailFrequency?: NotificationPreferences['emailFrequency']; chatDelivery?: NotificationPreferences['chatDelivery'];
  privacy?: Partial<NotificationPreferences['privacy']>;
};

export const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
