export const ROLES = ['super_admin', 'college_admin', 'organizer', 'judge', 'student'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Platform Super Admin',
  college_admin: 'College Admin / HOD',
  organizer: 'Event Organizer',
  judge: 'Judge',
  student: 'Student',
};

/** Roles that must always belong to a college (tenant). Students may be external (no college). */
export const COLLEGE_BOUND_ROLES: readonly Role[] = ['college_admin', 'organizer', 'judge'];

export const USER_STATUSES = ['active', 'pending_approval', 'suspended', 'deactivated'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const COLLEGE_STATUSES = ['pending', 'active', 'rejected', 'suspended'] as const;
export type CollegeStatus = (typeof COLLEGE_STATUSES)[number];

export const COLLEGE_TYPES = ['engineering', 'arts_science', 'polytechnic', 'university', 'other'] as const;
export type CollegeType = (typeof COLLEGE_TYPES)[number];

export const EVENT_CATEGORIES = [
  'symposium', 'hackathon', 'coding', 'workshop', 'webinar', 'paper_presentation',
  'exhibition', 'ai_ml', 'cybersecurity', 'ui_ux', 'innovation',
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

/** Event lifecycle: Draft -> Approval -> Approved -> Published -> Registration Open -> Ongoing
 *  -> Completed -> Results Published -> Certificates Issued (plus two terminal side states). */
export const EVENT_STATUSES = [
  'draft', 'pending_approval', 'approved', 'published', 'registration_open', 'ongoing',
  'completed', 'results_published', 'certificates_issued', 'rejected', 'cancelled',
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const BADGES = ['coder', 'innovator', 'team_leader', 'presenter', 'cyber_defender', 'hackathon_winner'] as const;
export type Badge = (typeof BADGES)[number];

export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const EVENT_MODES = ['online', 'offline', 'hybrid'] as const;
export const REGISTRATION_STATUSES = ['confirmed', 'waitlisted', 'cancelled', 'rejected'] as const;

/** Lifecycle actions and the statuses they move an event between. Enforced on the server only. */
export const EVENT_ACTIONS = ['submit', 'withdraw', 'approve', 'reject', 'publish', 'open_registration', 'start', 'complete', 'cancel'] as const;
export type EventAction = (typeof EVENT_ACTIONS)[number];

export const EVENT_TRANSITIONS: Record<EventAction, { from: readonly EventStatus[]; to: EventStatus }> = {
  submit: { from: ['draft', 'rejected'], to: 'pending_approval' },
  withdraw: { from: ['pending_approval'], to: 'draft' },
  approve: { from: ['pending_approval'], to: 'approved' },
  reject: { from: ['pending_approval'], to: 'rejected' },
  publish: { from: ['approved'], to: 'published' },
  open_registration: { from: ['published'], to: 'registration_open' },
  start: { from: ['published', 'registration_open'], to: 'ongoing' },
  complete: { from: ['ongoing'], to: 'completed' },
  cancel: { from: ['draft', 'pending_approval', 'approved', 'published', 'registration_open', 'ongoing', 'rejected'], to: 'cancelled' },
};

/** Statuses in which an event is visible in the public catalogue. */
export const PUBLIC_EVENT_STATUSES: readonly EventStatus[] = [
  'published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued',
];

/** Actions only a college admin (the approver) may perform. */
export const APPROVER_ACTIONS: readonly EventAction[] = ['approve', 'reject'];

// ---------------------------------------------------------------------------
// Slice 3 — Hackathon Arena
// ---------------------------------------------------------------------------

/** Results publication is driven by the leaderboard service (it must snapshot first), never by the generic transition endpoint. */
export const RESULTS_TRANSITIONS = {
  publish_results: { from: ['completed'] as readonly EventStatus[], to: 'results_published' as EventStatus },
  unpublish_results: { from: ['results_published'] as readonly EventStatus[], to: 'completed' as EventStatus },
};

export const DEFAULT_JUDGING_CRITERIA = [
  { name: 'Innovation', weight: 25, maxScore: 10 },
  { name: 'Technical Implementation', weight: 25, maxScore: 10 },
  { name: 'Problem Solving', weight: 20, maxScore: 10 },
  { name: 'User Experience', weight: 15, maxScore: 10 },
  { name: 'Presentation', weight: 15, maxScore: 10 },
] as const;

/** Tie-break order (by criterion name) used when an organizer does not configure one. */
export const DEFAULT_TIE_BREAK_ORDER = ['Technical Implementation', 'Innovation', 'Problem Solving'] as const;

export const FILE_KINDS = ['presentation', 'screenshot', 'document'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const MB = 1024 * 1024;
export const UPLOAD_RULES: Record<FileKind, { maxBytes: number; maxCount: number; mimes: readonly string[]; label: string }> = {
  presentation: { maxBytes: 20 * MB, maxCount: 1, mimes: ['application/pdf'], label: 'Presentation (PDF)' },
  screenshot: { maxBytes: 5 * MB, maxCount: 10, mimes: ['image/png', 'image/jpeg', 'image/webp'], label: 'Screenshot (PNG, JPEG or WebP)' },
  document: {
    maxBytes: 10 * MB, maxCount: 5, label: 'Supporting document',
    mimes: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain', 'text/markdown',
    ],
  },
};

/** The only extensions accepted for each detected content type. */
export const MIME_EXTENSIONS: Record<string, readonly string[]> = {
  'application/pdf': ['pdf'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'text/plain': ['txt'],
  'text/markdown': ['md'],
};
