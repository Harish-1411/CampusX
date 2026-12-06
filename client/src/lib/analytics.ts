import { api, apiDownload, saveBlob } from '@/lib/api';
import type { AnalyticsReportType, AnalyticsSection, Granularity, TenantFeatureKey, TenantLimitKey, TenantInfoKey, UsageState } from '@campusx/shared';
import type { PageMeta } from '@/types/api';

type Q = Record<string, unknown>;
const unwrap = async <T>(p: Promise<{ data: T }>) => (await p).data;
const paged = async <T>(p: Promise<{ data: T[]; meta?: PageMeta }>) => { const r = await p; return { data: r.data, meta: r.meta! }; };

export interface Filters { from: string; to: string; compare: boolean; collegeId: string; departmentId: string; eventId: string; category: string; granularity?: Granularity | '' }
export interface RangeInfo { from: string; to: string; days: number }
export interface ScopeInfo { level: 'college' | 'platform'; collegeId: string | null; departmentId: string | null; eventId: string | null; category: string | null }
export interface Card { key: string; label: string; section: AnalyticsSection; kind: 'count' | 'percent' | 'decimal'; help: string; available: boolean; value: number | null; previous: number | null; change: number | null; changePercent: number | null }
export interface Summary { range: RangeInfo; previousRange: RangeInfo | null; scope: ScopeInfo; generatedAt: string; cards: Card[] }
export interface SectionResult<T = any> { section: AnalyticsSection; range: RangeInfo; previousRange: RangeInfo | null; granularity: Granularity; scope: ScopeInfo; generatedAt: string; available: boolean; reason?: string; totals: T | null; previousTotals: T | null; trend: Record<string, any>[]; extra: any }
export interface EventRow { eventId: string; title: string; category: string; status: string; startAt: string; department: string | null; capacity: number | null; confirmed: number; waitlisted: number; utilizationPercent: number | null; checkedIn: number; attendanceRate: number | null; certificatesValid: number; certificatesRevoked: number }
export interface CollegeRow { collegeId: string; name: string; code: string; students: number; eventsCreated: number; registrations: number; checkIns: number; certificatesIssued: number; aiRequests: number }
export interface MyAnalytics { range: RangeInfo; granularity: Granularity; totals: Record<string, number | null>; trend: { bucket: string; registrations: number; checkIns: number; points: number }[] }
export interface EventDrill {
  event: { id: string; title: string; category: string; status: string; startAt: string; endAt: string; department: string | null; college?: string | null };
  registrations: { confirmed: number; waitlisted: number; cancelled: number; rejected: number; total: number };
  capacity: { seats: number | null; taken: number; utilizationPercent: number | null };
  attendance: { enabled: boolean; ended: boolean; registered: number; checkedIn: number; late: number; absent: number | null; attendanceRate: number | null; sessions: { id: string; title: string; dayNumber: number | null; checkedIn: number; late: number; checkedOut: number; excused: number; checkInRate: number | null }[] };
  certificates: { valid: number; revoked: number; byType: { key: string; count: number }[] };
  gamification: { pointsAwarded: number; pointAwards: number; badgesAwarded: number };
  trends: { registrations: { day: string; registrations: number }[]; checkIns: { day: string; checkIns: number }[] };
}

const params = (f: Partial<Filters>) => ({ from: f.from, to: f.to, compare: f.compare ? 'true' : undefined, collegeId: f.collegeId, departmentId: f.departmentId, eventId: f.eventId, category: f.category, granularity: f.granularity });

export const analyticsApi = {
  summary: (f: Partial<Filters>) => unwrap(api<Summary>('/analytics/summary', { query: params(f) })),
  section: (s: AnalyticsSection, f: Partial<Filters>) => unwrap(api<SectionResult>(`/analytics/sections/${s}`, { query: params(f) })),
  events: (f: Partial<Filters>, page: number, limit = 10) => paged(api<EventRow[]>('/analytics/events', { query: { ...params(f), page, limit } })),
  event: (id: string) => unwrap(api<EventDrill>(`/analytics/events/${id}`)),
  colleges: (f: Partial<Filters>, page: number, search: string) => paged(api<CollegeRow[]>('/analytics/colleges', { query: { from: f.from, to: f.to, page, limit: 10, search } })),
  me: (f: Partial<Filters>) => unwrap(api<MyAnalytics>('/analytics/me', { query: { from: f.from, to: f.to } })),
};

export interface UsageRow { key: TenantLimitKey; label: string; unit: string; description: string; enforcedBy: string; used: number; limit: number | null; percent: number | null; state: UsageState; enforced: true }
export interface InfoRow { key: TenantInfoKey; label: string; description: string; used: number; limit: null; enforced: false }
export interface TenantUsage { college: { id: string; name: string; code: string; status: string }; period: string; generatedAt: string; limits: UsageRow[]; info: InfoRow[]; features: Record<TenantFeatureKey, boolean>; configured: boolean; warnings: { key: string; level: 'warning' | 'reached' | 'over'; message: string }[] }
export interface TenantConfig { collegeId: string; limits: Record<TenantLimitKey, number | null>; features: Record<TenantFeatureKey, boolean>; notes: string | null; updatedAt: string | null; configured: boolean }
export interface TenantListItem { id: string; name: string; code: string; type: string; status: string; city: string | null; createdAt: string; admin: { name: string; email: string; status: string } | null; usage: Record<string, number>; limits: Record<TenantLimitKey, number | null>; features: Record<TenantFeatureKey, boolean>; limitState: UsageState }
export interface TenantDetail { college: Record<string, any>; config: TenantConfig; usage: TenantUsage; people: { total: number; byRole: Record<string, Record<string, number>> }; activityLast30Days: Record<string, number> }
export interface PlatformOverview { generatedAt: string; tenants: { total: number; byStatus: Record<string, number>; pendingApplications: number; withLimitsConfigured: number; atOrOverLimit: number; nearLimit: number }; users: { total: number; byRole: Record<string, number>; notActive: number }; events: { byStatus: Record<string, number> }; last24Hours: Record<string, any>; last7Days: Record<string, number> }
export interface OpsStatus { status: 'ok' | 'degraded' | 'down'; generatedAt: string; durationMs: number; checks: { name: string; status: 'ok' | 'degraded' | 'down' | 'info'; detail: string; latencyMs?: number }[]; runtime: { node: string; environment: string; uptimeSeconds: number } }
export type ConfigPatch = { limits?: Partial<Record<TenantLimitKey, number | null>>; features?: Partial<Record<TenantFeatureKey, boolean>>; notes?: string | null };

export const tenantApi = {
  myUsage: () => unwrap(api<TenantUsage>('/tenant/usage')),
  list: (query: Q) => paged(api<TenantListItem[]>('/platform/tenants', { query })),
  get: (id: string) => unwrap(api<TenantDetail>(`/platform/tenants/${id}`)),
  configure: (id: string, body: ConfigPatch) => unwrap(api<TenantConfig>(`/platform/tenants/${id}/config`, { method: 'PATCH', body })),
  onboard: (body: Q) => unwrap(api<{ id: string; name: string; status: string; invited: boolean }>('/platform/tenants', { method: 'POST', body })),
  overview: () => unwrap(api<PlatformOverview>('/platform/overview')),
  ops: () => unwrap(api<OpsStatus>('/ops/status')),
};

export const reportsApi = {
  async download(type: AnalyticsReportType, f: Partial<Filters> & { status?: string; search?: string }) {
    const r = await apiDownload('/reports/export', { type, ...params(f), compare: undefined, status: f.status, search: f.search });
    saveBlob(r.blob, r.filename);
    return { rows: Number(r.headers.get('X-Export-Rows') ?? 0), truncated: r.headers.get('X-Export-Truncated') === 'true', filename: r.filename };
  },
};

// ---------- helpers ----------
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export function presetRange(days: number, now = new Date()): { from: string; to: string } {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { from: isoDay(new Date(to.getTime() - (days - 1) * 86_400_000)), to: isoDay(to) };
}
export const defaultFilters = (): Filters => ({ ...presetRange(30), compare: false, collegeId: '', departmentId: '', eventId: '', category: '', granularity: '' });
/** Rates can legitimately be undefined (nothing to divide): show a dash, never a misleading 0%. */
export const fmtValue = (v: number | null | undefined, kind: 'count' | 'percent' | 'decimal' = 'count') => (v === null || v === undefined ? '—' : kind === 'percent' ? `${v}%` : v.toLocaleString('en-US', { maximumFractionDigits: kind === 'decimal' ? 1 : 0 }));
export const fmtDelta = (c: Pick<Card, 'change' | 'changePercent' | 'kind'>) => (c.change === null ? null : c.kind === 'percent' ? `${c.change > 0 ? '+' : ''}${c.change} pts` : c.changePercent !== null ? `${c.change > 0 ? '+' : ''}${c.changePercent}%` : `${c.change > 0 ? '+' : ''}${c.change}`);
