/**
 * Slice 7 — Certificates & Gamification. Pure, dependency-free rules shared by the API and the web app.
 * The server is the only authority; the client uses these helpers purely for display and form validation.
 */

// ---------------------------------------------------------------------------
// Certificates
// ---------------------------------------------------------------------------

/** Types a Slice 7 template can issue. (Winner / runner-up / merit certificates belong to the unfinished Slice 3.) */
export const ISSUABLE_CERTIFICATE_TYPES = ['participation', 'completion'] as const;
export type IssuableCertificateType = (typeof ISSUABLE_CERTIFICATE_TYPES)[number];

export const CERTIFICATE_TYPE_LABELS: Record<string, string> = {
  participation: 'Participation', completion: 'Completion', winner: 'Winner', runner_up: 'Runner-up', merit: 'Merit', organizer: 'Organizer', judge: 'Judge',
};

export const CERTIFICATE_STATUSES = ['valid', 'revoked'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

/** Event statuses in which certificates may be issued (the event must actually be over). */
export const CERTIFICATE_EVENT_STATUSES = ['completed', 'results_published', 'certificates_issued'] as const;

export const GENERATION_STATUSES = ['pending', 'ready', 'failed'] as const;
export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

/** Public verification codes are 16 random bytes, base64url encoded (22 characters). */
export const VERIFICATION_CODE_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export interface EligibilityRules {
  /** When true the student needs verified attendance records (present or late). When false a confirmed registration is enough. */
  requireAttendance: boolean;
  /** Share of the event's sessions the student must have attended (0-100). Only used with requireAttendance. */
  minAttendancePercent: number;
  /** Absolute minimum number of attended sessions. Only used with requireAttendance. */
  minSessionsAttended: number;
  /** Do sessions the student arrived late for count as attended? */
  includeLate: boolean;
}

export const DEFAULT_ELIGIBILITY: Record<IssuableCertificateType, EligibilityRules> = {
  participation: { requireAttendance: true, minAttendancePercent: 0, minSessionsAttended: 1, includeLate: true },
  completion: { requireAttendance: true, minAttendancePercent: 75, minSessionsAttended: 1, includeLate: true },
};

export const DEFAULT_TEMPLATE_COPY: Record<IssuableCertificateType, { title: string; bodyText: string }> = {
  participation: { title: 'Certificate of Participation', bodyText: 'has actively participated in {{event}} organised by {{college}}.' },
  completion: { title: 'Certificate of Completion', bodyText: 'has successfully completed {{event}} organised by {{college}}, meeting all attendance requirements.' },
};

export const TEMPLATE_PLACEHOLDERS = ['{{recipient}}', '{{event}}', '{{college}}', '{{date}}'] as const;
export const DEFAULT_ACCENT_COLOR = '#1d4ed8';

/** Replaces the supported placeholders and nothing else (unknown `{{x}}` stay literal, so templates can never run code). */
export function renderTemplateText(text: string, vars: { recipient: string; event: string; college: string; date: string }): string {
  return text.replace(/\{\{(recipient|event|college|date)\}\}/g, (_m, k: keyof typeof vars) => vars[k]);
}

export interface EligibilityStats {
  registrationConfirmed: boolean;
  eventFinished: boolean;
  totalSessions: number;
  /** Sessions with a present record that was NOT late. */
  onTimeSessions: number;
  lateSessions: number;
}

export interface EligibilityVerdict { eligible: boolean; reasons: string[]; attendedSessions: number; totalSessions: number; attendancePercent: number }

/** Single source of truth for "may this student get this certificate?", used by the server and echoed in the UI. */
export function evaluateEligibility(rules: EligibilityRules, s: EligibilityStats): EligibilityVerdict {
  const total = Math.max(1, s.totalSessions);
  const attended = s.onTimeSessions + (rules.includeLate ? s.lateSessions : 0);
  const percent = Math.round((attended / total) * 1000) / 10;
  const reasons: string[] = [];
  if (!s.registrationConfirmed) reasons.push('No confirmed registration for this event');
  if (!s.eventFinished) reasons.push('The event has not been completed yet');
  if (rules.requireAttendance && s.registrationConfirmed) {
    if (attended === 0) reasons.push('No verified attendance');
    else {
      if (attended < Math.max(1, rules.minSessionsAttended)) reasons.push(`Attended ${attended} session${attended === 1 ? '' : 's'}; ${rules.minSessionsAttended} required`);
      if (percent < rules.minAttendancePercent) reasons.push(`Attendance ${percent}% is below the required ${rules.minAttendancePercent}%`);
    }
  }
  return { eligible: reasons.length === 0, reasons, attendedSessions: attended, totalSessions: total, attendancePercent: percent };
}

// ---------------------------------------------------------------------------
// Points
// ---------------------------------------------------------------------------

export const POINT_RULE_KEYS = [
  'attendance_verified', 'event_completion', 'certificate_earned',
  'career_resume_analysis', 'career_interview_completed', 'career_roadmap_created', 'career_job_match',
] as const;
export type PointRuleKey = (typeof POINT_RULE_KEYS)[number];

export interface PointRuleDef {
  label: string;
  /** What exactly is verified before points are awarded. Shown to students so the calculation is transparent. */
  description: string;
  defaultPoints: number;
  /** Lifetime cap per student (null = one award per qualifying item, no cap). Stops farming of repeatable activities. */
  defaultMaxPerUser: number | null;
  group: 'events' | 'career';
}

/**
 * The supported, server-verifiable activities. Organisers can change the points, the cap and switch a rule off,
 * but cannot invent new ones: an activity CampusX cannot verify can never earn points.
 */
export const POINT_RULE_CATALOG: Record<PointRuleKey, PointRuleDef> = {
  attendance_verified: {
    label: 'Verified event attendance', group: 'events', defaultPoints: 10, defaultMaxPerUser: null,
    description: 'Once per event, when an organiser-verified check-in (QR scan or manual check-in by staff) records you as present or late.',
  },
  event_completion: {
    label: 'Completed an event', group: 'events', defaultPoints: 20, defaultMaxPerUser: null,
    description: 'Once per event, when the event is marked completed and your verified attendance covers at least 75% of its sessions.',
  },
  certificate_earned: {
    label: 'Certificate earned', group: 'events', defaultPoints: 15, defaultMaxPerUser: null,
    description: 'Once per event and certificate type, when a valid certificate is issued to you.',
  },
  career_resume_analysis: {
    label: 'Resume analysed', group: 'career', defaultPoints: 10, defaultMaxPerUser: 3,
    description: 'When a resume analysis you started finishes successfully. Counts for your first completed analyses only.',
  },
  career_interview_completed: {
    label: 'Mock interview completed', group: 'career', defaultPoints: 15, defaultMaxPerUser: 5,
    description: 'When you finish a mock interview in which you answered at least half of the questions.',
  },
  career_roadmap_created: {
    label: 'Career roadmap created', group: 'career', defaultPoints: 10, defaultMaxPerUser: 1,
    description: 'When your first personalised career roadmap is generated.',
  },
  career_job_match: {
    label: 'Job match completed', group: 'career', defaultPoints: 5, defaultMaxPerUser: 3,
    description: 'When a resume-to-job match you requested finishes successfully.',
  },
};

/** Attendance share of an event's sessions needed for the `event_completion` rule. */
export const COMPLETION_ATTENDANCE_PERCENT = 75;
export const MAX_POINTS_PER_AWARD = 1000;

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

export const BADGE_METRICS = ['total_points', 'events_attended', 'certificates_earned', 'activity_count'] as const;
export type BadgeMetric = (typeof BADGE_METRICS)[number];

export const BADGE_METRIC_LABELS: Record<BadgeMetric, string> = {
  total_points: 'Total points earned',
  events_attended: 'Events with verified attendance',
  certificates_earned: 'Valid certificates held',
  activity_count: 'Completed activities of one kind',
};

export interface BadgeCriteria { metric: BadgeMetric; threshold: number; /** Required for `activity_count`: which point rule's awards are counted. */ ruleKey?: PointRuleKey }

/** Icons an admin can pick (rendered with the matching lucide icon on the client). */
export const BADGE_ICONS = ['award', 'trophy', 'star', 'medal', 'flame', 'rocket', 'target', 'zap', 'book-open', 'graduation-cap', 'sparkles', 'shield-check', 'users', 'calendar-check', 'crown', 'heart'] as const;
export type BadgeIcon = (typeof BADGE_ICONS)[number];

export function describeCriteria(c: BadgeCriteria): string {
  switch (c.metric) {
    case 'total_points': return `Earn ${c.threshold} points`;
    case 'events_attended': return `Attend ${c.threshold} event${c.threshold === 1 ? '' : 's'} (verified)`;
    case 'certificates_earned': return `Hold ${c.threshold} certificate${c.threshold === 1 ? '' : 's'}`;
    case 'activity_count': return `Complete “${c.ruleKey ? POINT_RULE_CATALOG[c.ruleKey].label : 'activity'}” ${c.threshold} time${c.threshold === 1 ? '' : 's'}`;
  }
}

export const DEFAULT_BADGES: { key: string; name: string; description: string; icon: BadgeIcon; criteria: BadgeCriteria }[] = [
  { key: 'first-steps', name: 'First Steps', description: 'Attended your first event with verified check-in.', icon: 'calendar-check', criteria: { metric: 'events_attended', threshold: 1 } },
  { key: 'regular', name: 'Regular', description: 'Attended five events.', icon: 'users', criteria: { metric: 'events_attended', threshold: 5 } },
  { key: 'certified', name: 'Certified', description: 'Earned your first certificate.', icon: 'graduation-cap', criteria: { metric: 'certificates_earned', threshold: 1 } },
  { key: 'point-collector', name: 'Point Collector', description: 'Reached 100 points.', icon: 'star', criteria: { metric: 'total_points', threshold: 100 } },
  { key: 'centurion', name: 'Centurion', description: 'Reached 500 points.', icon: 'trophy', criteria: { metric: 'total_points', threshold: 500 } },
  { key: 'career-ready', name: 'Career Ready', description: 'Had your resume analysed.', icon: 'rocket', criteria: { metric: 'activity_count', threshold: 1, ruleKey: 'career_resume_analysis' } },
];

// ---------------------------------------------------------------------------
// Leaderboards
// ---------------------------------------------------------------------------

export const LEADERBOARD_PERIODS = ['all_time', 'monthly', 'event'] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];

export const LEADERBOARD_VISIBILITY = ['visible', 'anonymous'] as const;
export type LeaderboardVisibility = (typeof LEADERBOARD_VISIBILITY)[number];

export const ANONYMOUS_NAME = 'Anonymous student';
