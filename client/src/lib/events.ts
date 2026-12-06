import type { EventCategory, EventStatus } from '@campusx/shared';
import type { CatalogEvent } from '@/types/api';

export const CATEGORY_LABELS: Record<EventCategory, string> = {
  symposium: 'Symposium', hackathon: 'Hackathon', coding: 'Coding competition', workshop: 'Workshop', webinar: 'Webinar',
  paper_presentation: 'Paper presentation', exhibition: 'Project exhibition', ai_ml: 'AI & machine learning',
  cybersecurity: 'Cybersecurity', ui_ux: 'UI/UX design', innovation: 'Innovation challenge',
};

export const STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'Draft', pending_approval: 'Pending approval', approved: 'Approved', published: 'Published', registration_open: 'Registration open',
  ongoing: 'Ongoing', completed: 'Completed', results_published: 'Results published', certificates_issued: 'Certificates issued',
  rejected: 'Rejected', cancelled: 'Cancelled',
};

export const MODE_LABELS = { online: 'Online', offline: 'In person', hybrid: 'Hybrid' } as const;

export type Tone = 'success' | 'warning' | 'danger' | 'muted' | 'default';

export const STATUS_TONE: Record<EventStatus, Tone> = {
  draft: 'muted', pending_approval: 'warning', approved: 'default', published: 'default', registration_open: 'success', ongoing: 'success',
  completed: 'muted', results_published: 'muted', certificates_issued: 'muted', rejected: 'danger', cancelled: 'danger',
};

/** What a visitor should be told about an event's registration right now. */
export function registrationState(e: Pick<CatalogEvent, 'status' | 'registrationOpensAt' | 'registrationClosesAt' | 'isFull'>, now = new Date()): { label: string; tone: Tone } {
  if (e.status === 'ongoing') return { label: 'Ongoing', tone: 'default' };
  if (['completed', 'results_published', 'certificates_issued'].includes(e.status)) return { label: 'Completed', tone: 'muted' };
  if (e.status === 'published') return { label: 'Registration opens soon', tone: 'warning' };
  if (now < new Date(e.registrationOpensAt)) return { label: `Opens ${fmtDate(e.registrationOpensAt)}`, tone: 'warning' };
  if (now > new Date(e.registrationClosesAt)) return { label: 'Registration closed', tone: 'muted' };
  return e.isFull ? { label: 'Full · waitlist open', tone: 'warning' } : { label: 'Registration open', tone: 'success' };
}

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const fmtDateTime = (iso: string) => `${fmtDate(iso)}, ${fmtTime(iso)}`;

export function fmtRange(startIso: string, endIso: string) {
  const s = new Date(startIso);
  const e = new Date(endIso);
  return s.toDateString() === e.toDateString() ? `${fmtDate(startIso)} · ${fmtTime(startIso)} – ${fmtTime(endIso)}` : `${fmtDateTime(startIso)} → ${fmtDateTime(endIso)}`;
}

/** <input type="datetime-local"> works in local time without a zone. */
export const toLocalInput = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => new Date(v).toISOString();
