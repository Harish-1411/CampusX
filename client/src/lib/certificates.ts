import { api, apiDownload, saveBlob } from '@/lib/api';
import type { EligibilityRules, IssuableCertificateType } from '@campusx/shared';
import type { PageMeta } from '@/types/api';

type Q = Record<string, unknown>;
const unwrap = async <T>(p: Promise<{ data: T }>) => (await p).data;
const paged = async <T>(p: Promise<{ data: T[]; meta?: PageMeta }>) => { const r = await p; return { data: r.data, meta: r.meta as PageMeta }; };
const C = '/certificates';

export interface CertificateRow {
  id: string; certificateNumber: string; type: string; typeLabel: string; title: string; recipientName: string;
  eventId: string; eventName: string; collegeName: string; issuedAt: string; status: 'valid' | 'revoked'; revokedAt: string | null; version: number;
  generation: { status: 'pending' | 'ready' | 'failed'; generatedAt: string | null };
  /** Staff only. */
  userId?: string; revokeReason?: string | null; supersedes?: string | null;
}
export interface CertificateDetail extends CertificateRow {
  verificationCode: string; verifyUrl: string; bodyText: string | null; accentColor: string | null; signatoryName: string | null; signatoryTitle: string | null;
  basis: { attendedSessions: number | null; totalSessions: number | null; attendancePercent: number | null; requireAttendance: boolean | null } | null;
  history?: { action: string; by: string | null; at: string; note: string | null }[];
}

export interface TemplateView {
  id: string | null; isDefault: boolean; eventId: string; type: IssuableCertificateType; active: boolean; title: string; bodyText: string;
  footerText: string | null; signatoryName: string | null; signatoryTitle: string | null; accentColor: string; eligibility: EligibilityRules; autoIssue: boolean;
}
export interface TemplateInput {
  active: boolean; title: string; bodyText: string; footerText?: string | null; signatoryName?: string | null; signatoryTitle?: string | null;
  accentColor: string; eligibility: EligibilityRules; autoIssue: boolean;
}

export interface RosterRow {
  userId: string; name: string; rollNumber: string | null; department: string | null; college: string | null;
  attendedSessions: number; totalSessions: number; attendancePercent: number; eligible: boolean; reasons: string[];
  certificate: { id: string; certificateNumber: string } | null;
}
export interface RosterSummary { registered: number; eligible: number; issued: number; pending: number }
export interface IssueResult {
  total: number; issued: number; alreadyIssued: number; ineligible: number; failed: number;
  results: { userId: string; status: 'issued' | 'already_issued' | 'ineligible' | 'failed'; certificateId?: string; reasons?: string[] }[];
}
export interface CertificateReport {
  totals: { valid: number; revoked: number; total: number; generationFailed: number };
  byType: { type: string; label: string; count: number }[];
  topEvents: { eventId: string; name: string; issued: number; revoked: number }[];
  last30Days: { date: string; count: number }[];
}

export type VerificationResult =
  | { status: 'valid'; certificateNumber: string; type: string; typeLabel: string; title: string; recipientName: string; eventName: string; collegeName: string; issuedAt: string }
  | { status: 'revoked'; certificateNumber: string; collegeName: string; revokedAt: string | null; message: string }
  | { status: 'not_found' };

export const certificatesApi = {
  mine: (query: Q = {}) => paged(api<CertificateRow[]>(`${C}/mine`, { query })),
  get: (id: string) => unwrap(api<CertificateDetail>(`${C}/${id}`)),
  download: async (id: string) => { const f = await apiDownload(`${C}/${id}/download`); saveBlob(f.blob, f.filename); return f.filename; },
  list: (query: Q) => paged(api<CertificateRow[]>(C, { query })),
  report: (query: Q = {}) => unwrap(api<CertificateReport>(`${C}/reports/summary`, { query })),
  template: (eventId: string, type: IssuableCertificateType) => unwrap(api<{ template: TemplateView; college: { name: string; signatoryName: string | null; signatoryTitle: string | null } }>(`${C}/events/${eventId}/template/${type}`)),
  saveTemplate: (eventId: string, type: IssuableCertificateType, body: TemplateInput) => unwrap(api<TemplateView>(`${C}/events/${eventId}/template/${type}`, { method: 'PUT', body })),
  previewSample: async (eventId: string, type: IssuableCertificateType) => { const f = await apiDownload(`${C}/events/${eventId}/template/${type}/preview.pdf`); saveBlob(f.blob, f.filename); },
  roster: async (eventId: string, query: Q) => {
    const r = await api<RosterRow[]>(`${C}/events/${eventId}/eligibility`, { query });
    return { data: r.data, meta: r.meta as PageMeta, summary: r.raw.summary as RosterSummary, template: r.raw.template as TemplateView };
  },
  issue: (eventId: string, body: { type: IssuableCertificateType; userIds?: string[]; all?: boolean }) => unwrap(api<IssueResult>(`${C}/events/${eventId}/issue`, { method: 'POST', body })),
  revoke: (id: string, reason: string) => unwrap(api<CertificateDetail>(`${C}/${id}/revoke`, { method: 'POST', body: { reason } })),
  reissue: (id: string, reason: string) => unwrap(api<CertificateDetail>(`${C}/${id}/reissue`, { method: 'POST', body: { reason } })),
};

/** Public check: 404 is a normal answer ("not found"), not an error. */
export async function verifyCertificate(code: string): Promise<VerificationResult> {
  const res = await fetch(`${(import.meta.env.VITE_API_URL as string | undefined) ?? '/api/v1'}/public/certificates/verify/${encodeURIComponent(code.trim())}`);
  if (res.status === 404 || res.status === 400) return { status: 'not_found' };
  if (res.status === 429) throw new Error('Too many checks. Please wait a minute and try again.');
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.data) throw new Error('Verification is unavailable right now. Please try again.');
  return json.data as VerificationResult;
}
