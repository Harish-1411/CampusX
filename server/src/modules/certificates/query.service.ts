import type { Request } from 'express';
import mongoose from 'mongoose';
import { CERTIFICATE_TYPE_LABELS, ISSUABLE_CERTIFICATE_TYPES, renderTemplateText, type IssuableCertificateType } from '@campusx/shared';
import { Certificate, College, Department, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { escapeRegex } from '../../utils/validation';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';
import { loadForViewer, staffCertificateFilter } from './access';
import { eligibilityFor } from './eligibility.service';
import { generatePdf } from './issue.service';
import { renderCertificatePdf } from './pdf.service';
import { certificateView } from './serialize';
import { loadTemplate } from './templates.service';


type Page = { page: number; limit: number };

// ---------------------------------------------------------------------------
// Student: own certificates
// ---------------------------------------------------------------------------
export async function listMine(auth: AuthContext, q: Page & { status?: string }) {
  const filter: Record<string, unknown> = { userId: auth.userId };
  if (q.status) filter.status = q.status;
  const [items, total] = await Promise.all([
    Certificate.find(filter).sort({ issuedAt: -1, _id: -1 }).skip(toSkip(q)).limit(q.limit),
    Certificate.countDocuments(filter),
  ]);
  return { items: items.map((c) => certificateView(c)), meta: buildMeta(q.page, q.limit, total) };
}

export async function getCertificate(auth: AuthContext, id: string) {
  const { cert, staff } = await loadForViewer(auth, id);
  return certificateView(cert, { detail: true, staff });
}

/** PDF download for the holder (own certificate only) or staff of the issuing college. Revoked certificates are never served. */
export async function downloadPdf(auth: AuthContext, id: string, req: Request) {
  const { cert } = await loadForViewer(auth, id);
  if (cert.status !== 'valid') throw Errors.conflict('This certificate has been revoked and can no longer be downloaded', 'CERTIFICATE_REVOKED');
  const buffer = await generatePdf(cert);
  if (!buffer) throw Errors.conflict('The certificate PDF could not be generated right now. Please try again shortly.', 'GENERATION_FAILED');
  await recordAudit({ req, collegeId: String(cert.collegeId), action: 'certificate.download', entityType: 'Certificate', entityId: cert.id, metadata: { certificateNumber: cert.certificateNumber, byHolder: String(cert.userId) === auth.userId } });
  return { filename: `certificate-${cert.certificateNumber}.pdf`, contentType: 'application/pdf', body: buffer };
}

// ---------------------------------------------------------------------------
// Staff: search / filter
// ---------------------------------------------------------------------------
export interface StaffListQuery extends Page { eventId?: string; status?: string; type?: string; q?: string; from?: Date; to?: Date; collegeId?: string }

export async function listCertificates(auth: AuthContext, q: StaffListQuery) {
  const f: Record<string, any> = {};
  if (q.eventId) f.eventId = new mongoose.Types.ObjectId(q.eventId);
  if (q.status) f.status = q.status;
  if (q.type) f.type = q.type;
  if (q.from || q.to) f.issuedAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  if (q.q) {
    const term = escapeRegex(q.q.trim());
    f.$or = [{ certificateNumber: { $regex: `^${term}`, $options: 'i' } }, { recipientName: { $regex: term, $options: 'i' } }, { eventName: { $regex: term, $options: 'i' } }];
  }
  const filter = await staffCertificateFilter(auth, f, q.collegeId);
  const [items, total] = await Promise.all([
    Certificate.find(filter).sort({ issuedAt: -1, _id: -1 }).skip(toSkip(q)).limit(q.limit),
    Certificate.countDocuments(filter),
  ]);
  return { items: items.map((c) => certificateView(c, { staff: true })), meta: buildMeta(q.page, q.limit, total) };
}

export async function certificateReport(auth: AuthContext, collegeId?: string) {
  const filter = await staffCertificateFilter(auth, {}, collegeId);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [byStatus, byType, byEvent, daily, failed] = await Promise.all([
    Certificate.aggregate([{ $match: filter }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Certificate.aggregate([{ $match: { ...filter, status: 'valid' } }, { $group: { _id: '$type', n: { $sum: 1 } } }]),
    Certificate.aggregate([{ $match: filter }, { $group: { _id: '$eventId', name: { $first: '$eventName' }, issued: { $sum: 1 }, revoked: { $sum: { $cond: [{ $eq: ['$status', 'revoked'] }, 1, 0] } } } }, { $sort: { issued: -1 } }, { $limit: 10 }]),
    Certificate.aggregate([{ $match: { ...filter, issuedAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$issuedAt', timezone: 'UTC' } }, n: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Certificate.countDocuments({ ...filter, status: 'valid', 'generation.status': 'failed' }),
  ]);
  const n = (k: string) => byStatus.find((r) => r._id === k)?.n ?? 0;
  return {
    totals: { valid: n('valid'), revoked: n('revoked'), total: n('valid') + n('revoked'), generationFailed: failed },
    byType: byType.map((r) => ({ type: r._id, label: CERTIFICATE_TYPE_LABELS[r._id] ?? r._id, count: r.n })),
    topEvents: byEvent.map((r) => ({ eventId: String(r._id), name: r.name, issued: r.issued, revoked: r.revoked })),
    last30Days: daily.map((r) => ({ date: r._id, count: r.n })),
  };
}

// ---------------------------------------------------------------------------
// Staff: eligibility roster for one event
// ---------------------------------------------------------------------------
export interface RosterQuery extends Page { type: IssuableCertificateType; q?: string; filter?: 'all' | 'eligible' | 'pending' | 'issued' | 'ineligible' }

export async function eligibilityRoster(auth: AuthContext, eventId: string, q: RosterQuery) {
  const event = await loadManaged(auth, eventId);
  const template = await loadTemplate(event._id, q.type);
  const rows = await eligibilityFor(event, template.eligibility);
  const users = await User.find({ _id: { $in: rows.map((r) => r.userId) } }).select('name rollNumber departmentId collegeId').lean();
  const [depts, colleges] = await Promise.all([
    Department.find({ _id: { $in: users.map((u) => u.departmentId).filter(Boolean) } }).select('name').lean(),
    College.find({ _id: { $in: users.map((u) => u.collegeId).filter(Boolean) } }).select('name').lean(),
  ]);
  const deptName = new Map(depts.map((d) => [String(d._id), d.name])), collegeName = new Map(colleges.map((c) => [String(c._id), c.name]));
  const userBy = new Map(users.map((u) => [String(u._id), u]));
  const certs = await Certificate.find({ eventId: event._id, type: q.type, status: 'valid' }).select('userId certificateNumber').lean();
  const certBy = new Map(certs.map((c) => [String(c.userId), c]));

  let list = rows.map((r) => {
    const u = userBy.get(r.userId);
    const cert = certBy.get(r.userId);
    return {
      userId: r.userId, name: u?.name ?? 'Unknown', rollNumber: u?.rollNumber ?? null,
      department: u?.departmentId ? deptName.get(String(u.departmentId)) ?? null : null, college: u?.collegeId ? collegeName.get(String(u.collegeId)) ?? null : null,
      attendedSessions: r.verdict.attendedSessions, totalSessions: r.verdict.totalSessions, attendancePercent: r.verdict.attendancePercent,
      eligible: r.verdict.eligible, reasons: r.verdict.reasons, certificate: cert ? { id: String(cert._id), certificateNumber: cert.certificateNumber } : null,
    };
  });
  const summary = { registered: list.length, eligible: list.filter((r) => r.eligible).length, issued: list.filter((r) => r.certificate).length, pending: list.filter((r) => r.eligible && !r.certificate).length };
  if (q.q) { const t = q.q.trim().toLowerCase(); list = list.filter((r) => r.name.toLowerCase().includes(t) || (r.rollNumber ?? '').toLowerCase().includes(t)); }
  if (q.filter === 'eligible') list = list.filter((r) => r.eligible);
  if (q.filter === 'pending') list = list.filter((r) => r.eligible && !r.certificate);
  if (q.filter === 'issued') list = list.filter((r) => r.certificate);
  if (q.filter === 'ineligible') list = list.filter((r) => !r.eligible);
  list.sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
  const total = list.length;
  return { items: list.slice(toSkip(q), toSkip(q) + q.limit), meta: buildMeta(q.page, q.limit, total), summary, template, event: { id: event.id, title: event.title, status: event.status } };
}

/** A watermarked sample PDF of the template as configured (saved or default), so organisers can check the design before issuing. */
export async function previewTemplatePdf(auth: AuthContext, eventId: string, type: IssuableCertificateType) {
  if (!(ISSUABLE_CERTIFICATE_TYPES as readonly string[]).includes(type)) throw Errors.badRequest('Unsupported certificate type');
  const event = await loadManaged(auth, eventId);
  const college = await College.findById(event.collegeId);
  const t = await loadTemplate(event._id, type);
  const now = new Date();
  const body = await renderCertificatePdf({
    title: t.title, type, recipientName: 'Sample Student', collegeName: college?.name ?? '', eventName: event.title,
    bodyText: renderTemplateText(t.bodyText, { recipient: 'Sample Student', event: event.title, college: college?.name ?? '', date: now.toLocaleDateString('en-GB', { timeZone: 'UTC' }) }),
    footerText: t.footerText, signatoryName: t.signatoryName ?? college?.signatoryName, signatoryTitle: t.signatoryTitle ?? college?.signatoryTitle, accentColor: t.accentColor,
    certificateNumber: 'CX-SAMPLE-000000', verificationCode: 'SAMPLE-SAMPLE-SAMPLE-0', issuedAt: now, sample: true,
  });
  return { filename: `certificate-sample-${type}.pdf`, contentType: 'application/pdf', body };
}

