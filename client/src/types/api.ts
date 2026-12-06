import type { CollegeStatus, Role, UserStatus } from '@campusx/shared';

export interface PageMeta { page: number; limit: number; total: number; totalPages: number }
export interface Paged<T> { data: T[]; meta: PageMeta }

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: UserStatus;
  collegeId: string | { id: string; name: string; code: string } | null;
  departmentId: string | { id: string; name: string; code: string } | null;
  phone?: string;
  rollNumber?: string;
  yearOfStudy?: number;
  bio?: string;
  skills: string[];
  interests: string[];
  githubUrl?: string;
  linkedinUrl?: string;
  profileVisibility: 'private' | 'public';
  points: number;
  lastLoginAt?: string;
  createdAt: string;
}

export interface CollegeSummary { id: string; name: string; code: string; status: CollegeStatus; logoUrl?: string; signatoryName?: string; signatoryTitle?: string }

export interface College extends CollegeSummary {
  type: string;
  website?: string;
  emailDomain?: string;
  address?: { line1?: string; city?: string; state?: string; country?: string; postalCode?: string };
  contactEmail?: string;
  contactPhone?: string;
  statusReason?: string;
  adminUserId?: { id: string; name: string; email: string; status: string } | null;
  createdAt: string;
}

export interface PublicCollege { id: string; name: string; code: string; type: string; address?: { city?: string; state?: string }; logoUrl?: string; website?: string }

export interface Department {
  id: string;
  name: string;
  code: string;
  description?: string;
  isActive: boolean;
  hodUserId?: { id: string; name: string; email: string } | null;
}

export interface AuditEntry {
  id: string;
  action: string;
  outcome: 'success' | 'failure' | 'denied';
  actorEmail?: string;
  actorRole?: string;
  actorId?: { id: string; name: string; email: string } | null;
  collegeId?: string | null;
  /** Slice 8, platform administrators only. */
  tenant?: { id: string; name: string; code: string } | null;
  entityType?: string;
  entityId?: string;
  ip?: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface Overview {
  scope: 'platform' | 'college';
  colleges?: Record<string, number>;
  users: { total: number; byRole: Record<string, number> };
  departments?: { total: number; active: number };
  events?: { total: number; byStatus: Record<string, number> };
  auditEvents7d: number;
}

// ---------------------------------------------------------------------------
// Events, registrations and teams (Slice 2)
// ---------------------------------------------------------------------------
import type { EventCategory, EventStatus } from '@campusx/shared';

export interface CatalogEvent {
  id: string;
  slug: string;
  title: string;
  category: EventCategory;
  mode: 'online' | 'offline' | 'hybrid';
  visibility: 'public' | 'private';
  status: EventStatus;
  startAt: string;
  endAt: string;
  registrationOpensAt: string;
  registrationClosesAt: string;
  venueName: string | null;
  capacity: number | null;
  confirmedCount: number;
  waitlistCount: number;
  spotsLeft: number | null;
  isFull: boolean;
  participationType: 'individual' | 'team';
  teamSize: { min: number; max: number } | null;
  bannerUrl: string | null;
  tags: string[];
  allowExternalColleges: boolean;
  college: { id: string; name: string; code: string; logoUrl: string | null } | null;
}

export interface Eligibility { ok: boolean; code?: string; message?: string }

export interface EventDetail extends CatalogEvent {
  description: string;
  venue: { name: string | null; address: string | null };
  meetingUrl: string | null;
  eligibleColleges: { id: string; name: string; code: string }[];
  viewer: {
    canManage: boolean;
    eligibility: Eligibility;
    registration: { id: string; status: 'confirmed' | 'waitlisted' | 'cancelled' | 'rejected'; waitlistPosition: number | null; teamId: string | null } | null;
    team: { id: string; name: string; status: string; isLeader: boolean } | null;
  };
}

export interface ManagedEvent {
  id: string;
  slug: string;
  title: string;
  description?: string;
  category: EventCategory;
  mode: 'online' | 'offline' | 'hybrid';
  visibility: 'public' | 'private';
  status: EventStatus;
  statusHistory: { from: string | null; to: string; at: string; note?: string }[];
  rejectionReason?: string;
  startAt: string;
  endAt: string;
  registrationOpensAt: string;
  registrationClosesAt: string;
  venue?: { name?: string; address?: string };
  meetingUrl?: string;
  bannerUrl?: string;
  capacity?: number;
  participationType: 'individual' | 'team';
  teamSize: { min: number; max: number };
  allowExternalColleges: boolean;
  eligibleCollegeIds: ({ id: string; name: string; code: string } | string)[];
  departmentId?: { id: string; name: string } | string | null;
  organizerIds: ({ id: string; name: string; email: string } | string)[];
  tags: string[];
  confirmedCount: number;
  waitlistCount: number;
  createdAt: string;
}

export interface RegistrationRow {
  id: string;
  status: 'confirmed' | 'waitlisted' | 'cancelled' | 'rejected';
  registeredAt: string;
  cancellationReason: string | null;
  waitlistPosition: number | null;
  team: { id: string; name: string } | null;
  user: { id: string; name: string; email: string; rollNumber: string | null; college: string | null } | null;
}

export interface MyRegistration {
  id: string;
  status: 'confirmed' | 'waitlisted' | 'cancelled' | 'rejected';
  registeredAt: string;
  cancellationReason: string | null;
  waitlistPosition: number | null;
  team: { id: string; name: string } | null;
  event: { id: string; slug: string; title: string; category: EventCategory; mode: string; startAt: string; endAt: string; status: EventStatus; venueName: string | null; participationType: string; college: { name: string; code: string } | null };
}

export interface TeamView {
  id: string;
  name: string;
  status: 'forming' | 'ready' | 'disbanded';
  isLeader: boolean;
  myStatus: 'accepted' | 'invited' | 'declined' | 'removed' | null;
  leader: { id: string; name: string } | null;
  acceptedCount: number;
  joinCode: string | null;
  members: { userId: string; name: string | null; email: string | null; status: 'accepted' | 'invited' | 'declined' | 'removed' }[];
  event: { id: string; slug?: string; title?: string; status?: string; startAt?: string; registrationClosesAt?: string; teamSize?: { min: number; max: number } | null };
}

export interface Conflict { id: string; slug: string; title: string; startAt: string; endAt: string }

export interface OrganizerOverview {
  scope: 'organizer';
  events: { total: number; byStatus: Record<string, number> };
  registrations: Record<string, number>;
  upcoming: { id: string; slug: string; title: string; status: string; startAt: string; capacity?: number; confirmedCount: number; waitlistCount: number }[];
}
