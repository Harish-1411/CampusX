import type { Request } from 'express';
import { DEFAULT_ACCENT_COLOR, DEFAULT_ELIGIBILITY, DEFAULT_TEMPLATE_COPY, type EligibilityRules, type IssuableCertificateType } from '@campusx/shared';
import { CertificateTemplate, College } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';

export interface TemplateView {
  id: string | null;
  /** True while nothing has been saved: the built-in defaults apply. */
  isDefault: boolean;
  eventId: string;
  type: IssuableCertificateType;
  active: boolean;
  title: string;
  bodyText: string;
  footerText: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
  accentColor: string;
  eligibility: EligibilityRules;
  autoIssue: boolean;
}

/** The template that will actually be used: the saved one, or the built-in default for the type. */
export function templateView(eventId: string, type: IssuableCertificateType, doc: any | null): TemplateView {
  const copy = DEFAULT_TEMPLATE_COPY[type];
  const elig = { ...DEFAULT_ELIGIBILITY[type], ...(doc?.eligibility ? {
    requireAttendance: doc.eligibility.requireAttendance, minAttendancePercent: doc.eligibility.minAttendancePercent,
    minSessionsAttended: doc.eligibility.minSessionsAttended, includeLate: doc.eligibility.includeLate,
  } : {}) };
  return {
    id: doc?.id ?? null, isDefault: !doc, eventId, type, active: doc ? !!doc.active : true,
    title: doc?.title ?? copy.title, bodyText: doc?.bodyText ?? copy.bodyText, footerText: doc?.footerText ?? null,
    signatoryName: doc?.signatoryName ?? null, signatoryTitle: doc?.signatoryTitle ?? null,
    accentColor: doc?.accentColor ?? DEFAULT_ACCENT_COLOR, eligibility: elig, autoIssue: !!doc?.autoIssue,
  };
}

export async function loadTemplate(eventId: unknown, type: IssuableCertificateType): Promise<TemplateView> {
  const doc = await CertificateTemplate.findOne({ eventId, type });
  return templateView(String(eventId), type, doc);
}

export async function getTemplate(auth: AuthContext, eventId: string, type: IssuableCertificateType) {
  const event = await loadManaged(auth, eventId);
  const college = await College.findById(event.collegeId).select('signatoryName signatoryTitle name');
  return { template: await loadTemplate(event._id, type), college: { name: college?.name ?? '', signatoryName: college?.signatoryName ?? null, signatoryTitle: college?.signatoryTitle ?? null } };
}

export interface TemplateInput {
  active?: boolean; title: string; bodyText: string; footerText?: string | null; signatoryName?: string | null; signatoryTitle?: string | null;
  accentColor?: string; eligibility: EligibilityRules; autoIssue?: boolean;
}

export async function saveTemplate(auth: AuthContext, eventId: string, type: IssuableCertificateType, input: TemplateInput, req: Request) {
  const event = await loadManaged(auth, eventId);
  if (['cancelled', 'rejected'].includes(event.status)) throw Errors.conflict('Certificates cannot be configured for a cancelled or rejected event', 'EVENT_NOT_ELIGIBLE');
  const before = await CertificateTemplate.findOne({ eventId: event._id, type });
  const set = {
    collegeId: event.collegeId, active: input.active ?? true, title: input.title, bodyText: input.bodyText,
    footerText: input.footerText || undefined, signatoryName: input.signatoryName || undefined, signatoryTitle: input.signatoryTitle || undefined,
    accentColor: input.accentColor ?? DEFAULT_ACCENT_COLOR, eligibility: input.eligibility, autoIssue: !!input.autoIssue, updatedBy: auth.userId,
  };
  const doc = await CertificateTemplate.findOneAndUpdate({ eventId: event._id, type }, { $set: set, $setOnInsert: { eventId: event._id, type } }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true });
  const changed = Object.keys(set).filter((k) => !['collegeId', 'updatedBy'].includes(k) && JSON.stringify((before as any)?.[k] ?? null) !== JSON.stringify((doc as any)[k] ?? null));
  await recordAudit({ req, collegeId: String(event.collegeId), action: before ? 'certificate.template.update' : 'certificate.template.create', entityType: 'CertificateTemplate', entityId: doc!.id, metadata: { eventId: event.id, type, changed } });
  return templateView(event.id, type, doc);
}
