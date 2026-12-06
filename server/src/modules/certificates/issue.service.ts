import { assertFeature, enforceInSession } from '../tenants/tenant.limits';
import crypto from 'node:crypto';
import type { Request } from 'express';
import { CERTIFICATE_TYPE_LABELS, ISSUABLE_CERTIFICATE_TYPES, renderTemplateText, type IssuableCertificateType } from '@campusx/shared';
import { Certificate, College, Event, User } from '../../models';
import { nextSequence } from '../../models/counter.model';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';
import { notify } from '../notifications/notify';
import { syncCertificates } from '../gamification/sync.service';
import { track } from '../gamification/tracker';
import { loadForStaff } from './access';
import { eligibilityFor, type EligibilityRow } from './eligibility.service';
import { renderCertificatePdf, sha256Hex } from './pdf.service';
import { loadTemplate, type TemplateView } from './templates.service';

/** Public verification code: 128 random bits, base64url (22 chars). Not derivable from any other certificate. */
export const newVerificationCode = () => crypto.randomBytes(16).toString('base64url');

const longDate = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' });

type Actor = { userId: string | null; role?: string; email?: string } | null;
export type IssueOutcome = { status: 'issued'; certificate: any } | { status: 'already_issued'; certificate: any | null };

async function certificateNumber(college: any, year: number) {
  const seq = await nextSequence(`cert:${college._id}:${year}`);
  return `CX-${year}-${String(college.code).toUpperCase()}-${String(seq).padStart(6, '0')}`;
}

/** Builds the immutable snapshot for a new certificate. Everything printed comes from server records (user, event, college, template). */
function snapshot(event: any, college: any, user: any, template: TemplateView, issuedAt: Date) {
  const vars = { recipient: user.name, event: event.title, college: college.name, date: longDate(issuedAt) };
  return {
    collegeId: event.collegeId, eventId: event._id, userId: user._id, type: template.type,
    achievementTitle: template.title, bodyText: renderTemplateText(template.bodyText, vars), accentColor: template.accentColor,
    recipientName: user.name, eventName: event.title, collegeName: college.name,
    signatoryName: template.signatoryName ?? college.signatoryName ?? undefined, signatoryTitle: template.signatoryTitle ?? college.signatoryTitle ?? undefined,
    issuedAt,
  };
}

/** Renders the PDF from the stored snapshot and records the outcome. A failure marks the certificate `failed` (it stays valid; download retries). */
export async function generatePdf(cert: any): Promise<Buffer | null> {
  const template = await loadTemplate(cert.eventId, (ISSUABLE_CERTIFICATE_TYPES as readonly string[]).includes(cert.type) ? cert.type : 'participation');
  try {
    const buf = await renderCertificatePdf({
      title: cert.achievementTitle, type: cert.type, recipientName: cert.recipientName, collegeName: cert.collegeName, eventName: cert.eventName,
      bodyText: cert.bodyText ?? renderTemplateText(template.bodyText, { recipient: cert.recipientName, event: cert.eventName, college: cert.collegeName, date: longDate(cert.issuedAt) }),
      footerText: template.footerText, signatoryName: cert.signatoryName, signatoryTitle: cert.signatoryTitle, accentColor: cert.accentColor,
      certificateNumber: cert.certificateNumber, verificationCode: cert.verificationCode, issuedAt: cert.issuedAt,
    });
    await Certificate.updateOne({ _id: cert._id }, { $set: { 'generation.status': 'ready', 'generation.generatedAt': new Date(), 'generation.byteLength': buf.length, 'generation.sha256': sha256Hex(buf) }, $unset: { 'generation.error': 1 }, $inc: { 'generation.attempts': 1 } });
    return buf;
  } catch (err) {
    await Certificate.updateOne({ _id: cert._id }, { $set: { 'generation.status': 'failed', 'generation.error': String((err as Error).message).slice(0, 200) }, $inc: { 'generation.attempts': 1 } });
    return null;
  }
}

interface IssueOptions { actor: Actor; req?: Request; reissueOf?: any; reissueReason?: string; basis: EligibilityRow['basis']; requireAttendance: boolean }

/**
 * Issues one certificate. Race-safe: the partial unique index (event, user, type, status=valid) lets exactly one of any number
 * of simultaneous requests win; the others report `already_issued`. The record, the optional revocation of a superseded
 * certificate and the audit entry commit in one transaction.
 */
export async function issueOne(event: any, college: any, user: any, template: TemplateView, opts: IssueOptions): Promise<IssueOutcome> {
  const type = template.type;
  await assertFeature(String(event.collegeId), 'certificates');
  if (!opts.reissueOf) {
    const existing = await Certificate.findOne({ eventId: event._id, userId: user._id, type, status: 'valid' });
    if (existing) return { status: 'already_issued', certificate: existing };
  }
  const issuedAt = new Date();
  for (let attempt = 0; attempt < 3; attempt++) {
    const number = await certificateNumber(college, issuedAt.getUTCFullYear());
    try {
      const cert = await withTransaction(async (session) => {
        let version = 1;
        if (opts.reissueOf) {
          version = (opts.reissueOf.version ?? 1) + 1;
          await Certificate.updateOne(
            { _id: opts.reissueOf._id, status: 'valid' },
            { $set: { status: 'revoked', revokedAt: issuedAt, revokedBy: opts.actor?.userId ?? null, revokeReason: `Reissued: ${opts.reissueReason}`.slice(0, 300) }, $push: { history: { action: 'superseded', by: opts.actor?.userId ?? null, at: issuedAt, note: opts.reissueReason } } },
            { session },
          );
        }
        // Slice 8: a reissue replaces a valid certificate (net zero), so only brand-new issues count against the limit.
        if (!opts.reissueOf) await enforceInSession(String(event.collegeId), 'maxCertificates', session);
        const [created] = await Certificate.create([{
          ...snapshot(event, college, user, template, issuedAt), certificateNumber: number, verificationCode: newVerificationCode(),
          issuedBy: opts.actor?.userId ?? event.createdBy, templateId: template.id, version, supersedes: opts.reissueOf?._id ?? null,
          basis: { ...opts.basis, requireAttendance: opts.requireAttendance }, generation: { status: 'pending', attempts: 0 },
          history: [{ action: opts.reissueOf ? 'reissued' : 'issued', by: opts.actor?.userId ?? null, at: issuedAt, note: opts.reissueReason ?? (opts.actor ? undefined : 'Automatic issue on event completion') }],
        }], { session });
        await recordAudit({
          req: opts.req, actor: opts.actor, collegeId: String(event.collegeId), action: opts.reissueOf ? 'certificate.reissue' : 'certificate.issue',
          entityType: 'Certificate', entityId: created!.id,
          metadata: { eventId: event.id, userId: user.id, type, certificateNumber: number, version, supersedes: opts.reissueOf?.id, reason: opts.reissueReason, automatic: !opts.actor },
          session,
        });
        return created!;
      });
      await generatePdf(cert);
      const fresh = (await Certificate.findById(cert._id))!;
      await notify([{
        userId: user._id, collegeId: event.collegeId, type: 'certificate_issued', emailable: true, dedupeKey: `cert:${fresh.id}`,
        title: opts.reissueOf ? 'Your certificate was reissued' : 'Your certificate is ready',
        message: `Your ${CERTIFICATE_TYPE_LABELS[type]} certificate for "${event.title}" ${opts.reissueOf ? 'was reissued' : 'has been issued'}. Number: ${number}.`,
        link: '/app/certificates', meta: { eventId: event._id },
      }]);
      track('certificate award', () => syncCertificates(String(user._id)));
      return { status: 'issued', certificate: fresh };
    } catch (err: any) {
      if (err?.code !== 11000 && !String(err?.message).includes('E11000')) throw err;
      const msg = String(err?.message ?? '');
      const pat = err?.keyPattern ?? {};
      if ('certificateNumber' in pat || 'verificationCode' in pat || msg.includes('certificateNumber') || msg.includes('verificationCode')) continue; // astronomically unlikely: draw a new number/code
      const winner = await Certificate.findOne({ eventId: event._id, userId: user._id, type, status: 'valid' });
      if (opts.reissueOf) throw Errors.conflict('A valid certificate of this type already exists for this student. Revoke it before reissuing.', 'CERTIFICATE_EXISTS');
      return { status: 'already_issued', certificate: winner };
    }
  }
  throw Errors.conflict('Could not allocate a unique certificate number. Please retry.', 'NUMBER_ALLOCATION_FAILED');
}

export interface BulkResult {
  /** Slice 8: set when the college's certificate limit stopped the run. */
  limitReached?: boolean; limitMessage?: string;
  total: number; issued: number; alreadyIssued: number; ineligible: number; failed: number;
  results: { userId: string; status: 'issued' | 'already_issued' | 'ineligible' | 'failed'; certificateId?: string; reasons?: string[] }[];
}

async function runIssue(event: any, type: IssuableCertificateType, userIds: string[] | null, actor: Actor, req?: Request): Promise<BulkResult> {
  const template = await loadTemplate(event._id, type);
  const college = await College.findById(event.collegeId);
  if (!college) throw Errors.notFound('College not found');
  const rows = await eligibilityFor(event, template.eligibility, userIds ?? undefined);
  const out: BulkResult = { total: rows.length, issued: 0, alreadyIssued: 0, ineligible: 0, failed: 0, results: [] };
  const users = new Map((await User.find({ _id: { $in: rows.map((r) => r.userId) } })).map((u) => [u.id, u]));
  const queue = [...rows];
  let limitError: Error | null = null;
  const worker = async () => {
    while (queue.length) {
      const row = queue.shift()!;
      const push = (r: BulkResult['results'][number]) => { if (out.results.length < 200) out.results.push(r); };
      if (!row.verdict.eligible) { out.ineligible++; push({ userId: row.userId, status: 'ineligible', reasons: row.verdict.reasons }); continue; }
      const user = users.get(row.userId);
      if (!user) { out.failed++; push({ userId: row.userId, status: 'failed', reasons: ['Student not found'] }); continue; }
      try {
        const r = await issueOne(event, college, user, template, { actor, req, basis: row.basis, requireAttendance: template.eligibility.requireAttendance });
        if (r.status === 'issued') out.issued++; else out.alreadyIssued++;
        push({ userId: row.userId, status: r.status, certificateId: r.certificate?.id });
      } catch (err) {
        out.failed++; push({ userId: row.userId, status: 'failed', reasons: [(err as Error).message] });
        if ((err as any)?.code === 'TENANT_LIMIT_REACHED') { out.limitReached = true; out.limitMessage = (err as Error).message; limitError = err as Error; queue.length = 0; } // nobody else can be issued either
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, rows.length)) }, worker));
  if (limitError) (out as any)._limitError = limitError;
  return out;
}

export const MAX_BULK_ISSUE = 500;

export async function issueCertificates(auth: AuthContext, eventId: string, type: IssuableCertificateType, target: { userIds?: string[]; all?: boolean }, req: Request): Promise<BulkResult> {
  const event = await loadManaged(auth, eventId);
  const template = await loadTemplate(event._id, type);
  if (!template.active) throw Errors.conflict('This certificate template is switched off. Enable it before issuing.', 'TEMPLATE_DISABLED');
  if (!target.all && !target.userIds?.length) throw Errors.badRequest('Choose the students to issue to, or issue to all eligible students');
  if (target.userIds && target.userIds.length > MAX_BULK_ISSUE) throw Errors.badRequest(`Choose at most ${MAX_BULK_ISSUE} students at a time`);
  const result = await runIssue(event, type, target.all ? null : [...new Set(target.userIds)], { userId: auth.userId, role: auth.role, email: auth.email }, req);
  if (result.total > 1 || target.all) {
    await recordAudit({ req, collegeId: String(event.collegeId), action: 'certificate.issue.bulk', entityType: 'Event', entityId: event.id, metadata: { type, all: !!target.all, total: result.total, issued: result.issued, alreadyIssued: result.alreadyIssued, ineligible: result.ineligible, failed: result.failed } });
  }
  // Asking for one certificate that the college's limit forbids is an error, not a 200 with a failed row.
  if (!target.all && target.userIds!.length === 1 && (result as any)._limitError) throw (result as any)._limitError;
  delete (result as any)._limitError;
  // A single request for ONE ineligible student is an error the organiser must see; bulk runs report per-student outcomes instead.
  if (!target.all && target.userIds!.length === 1 && result.ineligible === 1) {
    throw Errors.conflict(result.results[0]?.reasons?.join('; ') || 'This student is not eligible', 'NOT_ELIGIBLE');
  }
  return result;
}

/** Called when an event completes: issues to every eligible student for each template with auto-issue switched on (system actor). */
export async function autoIssueForEvent(event: any): Promise<void> {
  const { CertificateTemplate } = await import('../../models');
  const templates = await CertificateTemplate.find({ eventId: event._id, active: true, autoIssue: true });
  if (templates.length) {
    try { await assertFeature(String(event.collegeId), 'certificates'); } catch {
      await recordAudit({ actor: null, collegeId: String(event.collegeId), action: 'certificate.issue.auto', outcome: 'denied', entityType: 'Event', entityId: event.id, metadata: { reason: 'feature_disabled' } });
      return;
    }
  }
  for (const t of templates) {
    const result = await runIssue(event, t.type as IssuableCertificateType, null, null);
    await recordAudit({ actor: null, collegeId: String(event.collegeId), action: 'certificate.issue.auto', entityType: 'Event', entityId: event.id, metadata: { type: t.type, total: result.total, issued: result.issued, ineligible: result.ineligible, failed: result.failed } });
  }
}

export async function revokeCertificate(auth: AuthContext, id: string, reason: string, req: Request) {
  const cert = await loadForStaff(auth, id);
  const now = new Date();
  const revoked = await withTransaction(async (session) => {
    const r = await Certificate.findOneAndUpdate(
      { _id: cert._id, status: 'valid' }, // atomic: concurrent revocations cannot both succeed
      { $set: { status: 'revoked', revokedAt: now, revokedBy: auth.userId, revokeReason: reason }, $push: { history: { action: 'revoked', by: auth.userId, at: now, note: reason } } },
      { new: true, session },
    );
    if (!r) throw Errors.conflict('This certificate has already been revoked', 'ALREADY_REVOKED');
    await recordAudit({ req, collegeId: String(cert.collegeId), action: 'certificate.revoke', entityType: 'Certificate', entityId: r.id, metadata: { certificateNumber: r.certificateNumber, userId: String(r.userId), eventId: String(r.eventId), reason }, session });
    return r;
  });
  await notify([{ userId: revoked.userId, collegeId: revoked.collegeId, type: 'certificate_revoked', emailable: true, dedupeKey: `certrev:${revoked.id}`, title: 'A certificate was revoked', message: `Your certificate ${revoked.certificateNumber} for "${revoked.eventName}" is no longer valid. Contact your college if you think this is a mistake.`, link: '/app/certificates', meta: { eventId: revoked.eventId } }]);
  return revoked;
}

/** Administrator-only: replaces a certificate with a fresh one (new number and verification code), e.g. after a name correction. */
export async function reissueCertificate(auth: AuthContext, id: string, reason: string, req: Request) {
  if (auth.role !== 'college_admin') {
    await recordAudit({ req, action: 'certificate.reissue', outcome: 'denied', entityType: 'Certificate', entityId: id });
    throw Errors.forbidden('Only a college administrator can reissue a certificate');
  }
  const old = await loadForStaff(auth, id);
  if (!(ISSUABLE_CERTIFICATE_TYPES as readonly string[]).includes(old.type)) throw Errors.badRequest('Only participation and completion certificates can be reissued here');
  const event = await Event.findById(old.eventId);
  const college = await College.findById(old.collegeId);
  const user = await User.findById(old.userId);
  if (!event || !college || !user) throw Errors.notFound('The event, college or student of this certificate no longer exists');
  const template = await loadTemplate(event._id, old.type as IssuableCertificateType);
  const out = await issueOne(event, college, user, template, {
    actor: { userId: auth.userId, role: auth.role, email: auth.email }, req, reissueOf: old, reissueReason: reason,
    basis: { attendedSessions: old.basis?.attendedSessions ?? 0, totalSessions: old.basis?.totalSessions ?? 0, attendancePercent: old.basis?.attendancePercent ?? 0 }, requireAttendance: old.basis?.requireAttendance ?? true,
  });
  return out.certificate;
}

