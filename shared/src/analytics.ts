/**
 * Slice 8 — analytics, tenant configuration & limits. Shared by the server (validation, enforcement)
 * and the client (labels, usage states) so both always agree on the vocabulary.
 */

export const ANALYTICS_SECTIONS = ['events', 'attendance', 'students', 'certificates', 'gamification', 'ai', 'communications'] as const;
export type AnalyticsSection = (typeof ANALYTICS_SECTIONS)[number];

export const ANALYTICS_SECTION_LABELS: Record<AnalyticsSection, string> = {
  events: 'Events',
  attendance: 'Attendance',
  students: 'Students',
  certificates: 'Certificates',
  gamification: 'Gamification',
  ai: 'AI usage',
  communications: 'Notifications & chat',
};

/** Longest date range a single analytics request may cover (days, inclusive). Keeps every trend chart below ~400 points. */
export const ANALYTICS_MAX_RANGE_DAYS = 366;
export const ANALYTICS_DEFAULT_RANGE_DAYS = 30;
export const GRANULARITIES = ['day', 'week', 'month'] as const;
export type Granularity = (typeof GRANULARITIES)[number];

/** Notifications are auto-purged after this many days (see the Notification model), so older periods are incomplete by design. */
export const NOTIFICATION_RETENTION_DAYS = 180;

// ---------------------------------------------------------------------------
// Tenant limits & feature switches
// ---------------------------------------------------------------------------
/** Every limit here is enforced on the server by the endpoint named in `enforcedBy` (see docs/ANALYTICS_AND_TENANCY.md). */
export const TENANT_LIMIT_KEYS = ['maxUsers', 'maxEvents', 'maxCertificates', 'maxAiRequestsPerMonth'] as const;
export type TenantLimitKey = (typeof TENANT_LIMIT_KEYS)[number];

export const TENANT_LIMIT_META: Record<TenantLimitKey, { label: string; unit: string; description: string; enforcedBy: string }> = {
  maxUsers: { label: 'People', unit: 'accounts', description: 'Active, pending and suspended accounts of the college (deactivated accounts do not count).', enforcedBy: 'Creating a user, student self-registration into the college' },
  maxEvents: { label: 'Events', unit: 'events', description: 'Every event of the college that has not been cancelled.', enforcedBy: 'Creating an event' },
  maxCertificates: { label: 'Certificates', unit: 'certificates', description: 'Valid (not revoked) certificates of the college.', enforcedBy: 'Issuing a certificate' },
  maxAiRequestsPerMonth: { label: 'AI requests this month', unit: 'requests', description: 'AI provider calls made by the college’s students in the current UTC month.', enforcedBy: 'Every AI feature request' },
};

/** Tracked for information only — there is no limit that can be configured for these. */
export const TENANT_INFO_KEYS = ['registrations', 'departments'] as const;
export type TenantInfoKey = (typeof TENANT_INFO_KEYS)[number];
export const TENANT_INFO_META: Record<TenantInfoKey, { label: string; description: string }> = {
  registrations: { label: 'Confirmed registrations', description: 'Confirmed registrations for the college’s events. Informational: seat capacity is already enforced per event.' },
  departments: { label: 'Active departments', description: 'Informational only.' },
};

export const TENANT_FEATURE_KEYS = ['ai', 'certificates', 'studentAnalytics'] as const;
export type TenantFeatureKey = (typeof TENANT_FEATURE_KEYS)[number];
export const TENANT_FEATURE_META: Record<TenantFeatureKey, { label: string; description: string }> = {
  ai: { label: 'AI career tools', description: 'When off, every AI request of this college’s students is refused. Saved data is untouched.' },
  certificates: { label: 'Certificate issuing', description: 'When off, new certificates cannot be issued or reissued. Existing certificates stay valid and verifiable.' },
  studentAnalytics: { label: 'Student analytics', description: 'When off, students of this college do not see the “My analytics” page.' },
};

export const TENANT_LIMIT_MAX = 10_000_000;
/** Usage at or above this share of a limit is flagged as a warning. */
export const USAGE_WARN_RATIO = 0.8;

export type UsageState = 'unlimited' | 'ok' | 'warning' | 'reached' | 'over';

/** `reached` = exactly at the limit (nothing more can be created); `over` = existing data already exceeds a limit that was lowered later. */
export function usageState(used: number, limit: number | null | undefined): UsageState {
  if (limit === null || limit === undefined) return 'unlimited';
  if (used > limit) return 'over';
  if (used === limit) return 'reached';
  if (limit > 0 && used / limit >= USAGE_WARN_RATIO) return 'warning';
  return 'ok';
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
export const ANALYTICS_REPORT_TYPES = [
  'events_trend', 'events_table', 'attendance_trend', 'attendance_by_event', 'students_trend', 'certificates_trend', 'gamification_trend',
  'ai_trend', 'communications_trend', 'tenant_usage', 'tenant_directory', 'audit_log',
] as const;
export type AnalyticsReportType = (typeof ANALYTICS_REPORT_TYPES)[number];

export const ANALYTICS_REPORT_LABELS: Record<AnalyticsReportType, string> = {
  events_trend: 'Events — trend', events_table: 'Events — per event', attendance_trend: 'Attendance — trend', attendance_by_event: 'Attendance — per event',
  students_trend: 'Students — engagement trend', certificates_trend: 'Certificates — trend', gamification_trend: 'Gamification — trend', ai_trend: 'AI usage — trend',
  communications_trend: 'Notifications & chat — trend', tenant_usage: 'Tenant usage vs limits', tenant_directory: 'Tenant directory (platform)', audit_log: 'Audit log',
};

export const EXPORT_MAX_ROWS = 10_000;

/** Percentage with one decimal, or null when the denominator is zero (an undefined rate is NOT zero). */
export function rate(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}
