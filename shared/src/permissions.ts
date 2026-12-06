import type { Role } from './constants';

/** Central permission catalogue. The server enforces these; the client only uses them to hide UI. */
export const PERMISSIONS = {
  COLLEGE_READ_ALL: 'college:read_all',
  COLLEGE_REVIEW: 'college:review',
  COLLEGE_UPDATE_OWN: 'college:update_own',
  DEPARTMENT_READ: 'department:read',
  DEPARTMENT_MANAGE: 'department:manage',
  USER_READ: 'user:read',
  USER_MANAGE: 'user:manage',
  AUDIT_READ_ALL: 'audit:read_all',
  AUDIT_READ_COLLEGE: 'audit:read_college',
  STATS_PLATFORM: 'stats:platform',
  STATS_COLLEGE: 'stats:college',
  STATS_ORGANIZER: 'stats:organizer',
  EVENT_MANAGE: 'event:manage',
  EVENT_APPROVE: 'event:approve',
  EVENT_REGISTER: 'event:register',
  JUDGING: 'judging:evaluate',
  SUBMISSION_AUTHOR: 'submission:author',
  RESULTS_PUBLISH: 'hackathon:publish_results',
  ATTENDANCE_SCAN: 'attendance:scan',
  ATTENDANCE_MANAGE: 'attendance:manage',
  ATTENDANCE_VIEW_OWN: 'attendance:view_own',
  /** Slice 6: the AI career platform (assistant, resume analyzer, interview prep...). Personal to the student. */
  AI_USE: 'ai:use',
  /** Slice 6: aggregate (never per-conversation) AI usage numbers for one's own college. */
  AI_USAGE_COLLEGE: 'ai:usage_college',
  /** Slice 7: issue, revoke and configure certificates for events the caller manages. */
  CERTIFICATE_MANAGE: 'certificate:manage',
  /** Slice 7: read-only view of every college's certificates (platform admin). */
  CERTIFICATE_READ_ALL: 'certificate:read_all',
  /** Slice 7: a student's own certificates. */
  CERTIFICATE_VIEW_OWN: 'certificate:view_own',
  /** Slice 7: a student's own points, badges and achievement history. */
  GAMIFICATION_VIEW_OWN: 'gamification:view_own',
  /** Slice 7: configure point rules and badges, read award history and reports of one's own college. */
  GAMIFICATION_MANAGE: 'gamification:manage',
  /** Slice 7: college-scoped leaderboards. */
  LEADERBOARD_VIEW: 'leaderboard:view',
  /** Slice 8: analytics dashboards and exports of one's own college. */
  ANALYTICS_COLLEGE: 'analytics:college',
  /** Slice 8: platform-wide analytics (aggregates only) and the optional per-college view. */
  ANALYTICS_PLATFORM: 'analytics:platform',
  /** Slice 8: a student's own analytics. */
  ANALYTICS_OWN: 'analytics:own',
  /** Slice 8: tenant directory, onboarding, limits and feature switches (platform administrators). */
  TENANT_MANAGE: 'tenant:manage',
  /** Slice 8: read one's own college's usage versus limits. */
  TENANT_USAGE_VIEW: 'tenant:usage_view',
  /** Slice 8: operational status checks. */
  OPS_VIEW: 'ops:view',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
const P = PERMISSIONS;

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  super_admin: [
    P.COLLEGE_READ_ALL, P.COLLEGE_REVIEW, P.COLLEGE_UPDATE_OWN, P.DEPARTMENT_READ,
    P.USER_READ, P.USER_MANAGE, P.AUDIT_READ_ALL, P.STATS_PLATFORM, P.CERTIFICATE_READ_ALL, P.LEADERBOARD_VIEW,
    P.ANALYTICS_PLATFORM, P.TENANT_MANAGE, P.OPS_VIEW,
  ],
  college_admin: [
    P.COLLEGE_UPDATE_OWN, P.DEPARTMENT_READ, P.DEPARTMENT_MANAGE, P.USER_READ, P.USER_MANAGE,
    P.AUDIT_READ_COLLEGE, P.STATS_COLLEGE, P.EVENT_MANAGE, P.EVENT_APPROVE,
    P.RESULTS_PUBLISH, P.ATTENDANCE_SCAN, P.ATTENDANCE_MANAGE, P.AI_USAGE_COLLEGE,
    P.CERTIFICATE_MANAGE, P.GAMIFICATION_MANAGE, P.LEADERBOARD_VIEW, P.ANALYTICS_COLLEGE, P.TENANT_USAGE_VIEW,
  ],
  organizer: [P.DEPARTMENT_READ, P.EVENT_MANAGE, P.STATS_ORGANIZER, P.RESULTS_PUBLISH, P.ATTENDANCE_SCAN, P.ATTENDANCE_MANAGE, P.CERTIFICATE_MANAGE, P.LEADERBOARD_VIEW],
  judge: [P.DEPARTMENT_READ, P.JUDGING],
  student: [P.DEPARTMENT_READ, P.EVENT_REGISTER, P.SUBMISSION_AUTHOR, P.ATTENDANCE_VIEW_OWN, P.AI_USE, P.CERTIFICATE_VIEW_OWN, P.GAMIFICATION_VIEW_OWN, P.LEADERBOARD_VIEW, P.ANALYTICS_OWN],
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

/** Which roles an actor may create / assign. Prevents privilege escalation. */
export const ASSIGNABLE_ROLES: Record<Role, readonly Role[]> = {
  super_admin: ['super_admin', 'college_admin', 'organizer', 'judge', 'student'],
  college_admin: ['organizer', 'judge', 'student'],
  organizer: [],
  judge: [],
  student: [],
};
