import { CERTIFICATE_TYPE_LABELS } from '@campusx/shared';
import { verifyUrlFor } from './pdf.service';

/**
 * Certificate JSON. `detail` adds the verification code/URL (only the holder and staff ever receive it);
 * `staff` adds the internal reason a certificate was revoked and its history. Raw database ids of other records are never exposed.
 */
export function certificateView(c: any, opts: { detail?: boolean; staff?: boolean } = {}) {
  const base = {
    id: c.id, certificateNumber: c.certificateNumber, type: c.type, typeLabel: CERTIFICATE_TYPE_LABELS[c.type] ?? c.type, title: c.achievementTitle,
    recipientName: c.recipientName, eventId: String(c.eventId), eventName: c.eventName, collegeName: c.collegeName,
    issuedAt: c.issuedAt, status: c.status, revokedAt: c.revokedAt ?? null, version: c.version ?? 1,
    generation: { status: c.generation?.status ?? 'pending', generatedAt: c.generation?.generatedAt ?? null },
    ...(opts.staff ? { userId: String(c.userId), revokeReason: c.revokeReason ?? null, issuedBy: c.issuedBy ? String(c.issuedBy._id ?? c.issuedBy) : null, supersedes: c.supersedes ? String(c.supersedes) : null } : {}),
  };
  if (!opts.detail) return base;
  return {
    ...base,
    verificationCode: c.verificationCode, verifyUrl: verifyUrlFor(c.verificationCode),
    bodyText: c.bodyText ?? null, accentColor: c.accentColor ?? null, signatoryName: c.signatoryName ?? null, signatoryTitle: c.signatoryTitle ?? null,
    basis: c.basis ? { attendedSessions: c.basis.attendedSessions ?? null, totalSessions: c.basis.totalSessions ?? null, attendancePercent: c.basis.attendancePercent ?? null, requireAttendance: c.basis.requireAttendance ?? null } : null,
    ...(opts.staff ? { history: (c.history ?? []).map((h: any) => ({ action: h.action, by: h.by ? String(h.by) : null, at: h.at, note: h.note ?? null })) } : {}),
  };
}
