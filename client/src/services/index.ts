import type { Role } from '@campusx/shared';
import { apiDownload, saveBlob, api } from '@/lib/api';
import type { AuditEntry, College, CollegeSummary, Conflict, Department, EventDetail, CatalogEvent, ManagedEvent, MyRegistration, Overview, OrganizerOverview, PublicCollege, RegistrationRow, TeamView, User } from '@/types/api';

type Q = Record<string, unknown>;
const unwrap = async <T>(p: Promise<{ data: T }>) => (await p).data;
const paged = async <T>(p: Promise<{ data: T[]; meta?: any }>) => { const r = await p; return { data: r.data, meta: r.meta! }; };

export const authApi = {
  login: (body: { email: string; password: string }) => unwrap(api<{ accessToken: string; user: User }>('/auth/login', { method: 'POST', body })),
  register: (body: Q) => unwrap(api<{ accessToken: string; user: User }>('/auth/register', { method: 'POST', body })),
  me: () => unwrap(api<{ user: User; college: CollegeSummary | null }>('/auth/me')),
  logout: () => api('/auth/logout', { method: 'POST', retry: false }),
  logoutAll: () => api('/auth/logout-all', { method: 'POST' }),
  forgot: (email: string) => api('/auth/forgot-password', { method: 'POST', body: { email } }),
  reset: (body: { token: string; newPassword: string }) => api('/auth/reset-password', { method: 'POST', body }),
  changePassword: (body: { currentPassword: string; newPassword: string }) => unwrap(api<{ accessToken: string }>('/auth/change-password', { method: 'POST', body })),
};

export const collegesApi = {
  apply: (body: Q) => unwrap(api<{ id: string; message: string }>('/colleges/apply', { method: 'POST', body })),
  publicList: (query: Q) => paged(api<PublicCollege[]>('/colleges/public', { query })),
  list: (query: Q) => paged(api<College[]>('/colleges', { query })),
  get: (id: string) => unwrap(api<College>(`/colleges/${id}`)),
  update: (id: string, body: Q) => unwrap(api<College>(`/colleges/${id}`, { method: 'PATCH', body })),
  review: (id: string, action: 'approve' | 'reject' | 'suspend' | 'reactivate', reason?: string) =>
    unwrap(api<College>(`/colleges/${id}/${action}`, { method: 'POST', body: reason ? { reason } : {} })),
};

export const departmentsApi = {
  list: (query: Q) => paged(api<Department[]>('/departments', { query })),
  create: (body: Q) => unwrap(api<Department>('/departments', { method: 'POST', body })),
  update: (id: string, body: Q) => unwrap(api<Department>(`/departments/${id}`, { method: 'PATCH', body })),
  archive: (id: string) => unwrap(api<Department>(`/departments/${id}`, { method: 'DELETE' })),
};

export const usersApi = {
  list: (query: Q) => paged(api<User[]>('/users', { query })),
  create: (body: Q) => unwrap(api<User>('/users', { method: 'POST', body })),
  changeRole: (id: string, role: Role) => unwrap(api<User>(`/users/${id}/role`, { method: 'PATCH', body: { role } })),
  suspend: (id: string, reason?: string) => unwrap(api<User>(`/users/${id}/suspend`, { method: 'POST', body: reason ? { reason } : {} })),
  reactivate: (id: string) => unwrap(api<User>(`/users/${id}/reactivate`, { method: 'POST' })),
  updateProfile: (body: Q) => unwrap(api<User>('/users/me', { method: 'PATCH', body })),
};

export const auditApi = {
  list: (query: Q) => paged(api<AuditEntry[]>('/audit-logs', { query })),
  /** Slice 8: the filtered log as CSV (identities only — no metadata). */
  async exportCsv(query: Q) { const r = await apiDownload('/reports/export', { ...query, type: 'audit_log' }); saveBlob(r.blob, r.filename); return { truncated: r.headers.get('X-Export-Truncated') === 'true', rows: Number(r.headers.get('X-Export-Rows') ?? 0) }; },
};
export const statsApi = { overview: () => unwrap(api<Overview | OrganizerOverview>('/stats/overview')) };

export const catalogApi = {
  list: (query: Q) => paged(api<CatalogEvent[]>('/catalog/events', { query })),
  get: (key: string) => unwrap(api<EventDetail>(`/catalog/events/${key}`)),
};

export const eventsApi = {
  list: (query: Q) => paged(api<ManagedEvent[]>('/events', { query })),
  get: (id: string) => unwrap(api<ManagedEvent>(`/events/${id}`)),
  create: (body: Q) => unwrap(api<ManagedEvent>('/events', { method: 'POST', body })),
  update: (id: string, body: Q) => unwrap(api<ManagedEvent>(`/events/${id}`, { method: 'PATCH', body })),
  remove: (id: string) => api(`/events/${id}`, { method: 'DELETE' }),
  transition: (id: string, action: string, note?: string) => unwrap(api<ManagedEvent>(`/events/${id}/transition`, { method: 'POST', body: { action, ...(note ? { note } : {}) } })),
  registrations: async (id: string, query: Q) => {
    const r = await api<RegistrationRow[]>(`/events/${id}/registrations`, { query });
    return { data: r.data, meta: r.meta!, summary: r.summary ?? {} };
  },
  removeRegistration: (id: string, regId: string, reason?: string) => unwrap(api(`/events/${id}/registrations/${regId}/remove`, { method: 'POST', body: reason ? { reason } : {} })),
  teams: (id: string) => unwrap(api<TeamView[]>(`/events/${id}/teams`)),
};

export const registrationsApi = {
  register: (eventId: string) => unwrap(api<{ outcome: 'confirmed' | 'waitlisted'; waitlistPosition: number | null; conflicts: Conflict[] }>('/registrations', { method: 'POST', body: { eventId } })),
  mine: () => unwrap(api<MyRegistration[]>('/registrations/mine')),
  cancel: (id: string) => unwrap(api<{ cancelled: boolean }>(`/registrations/${id}/cancel`, { method: 'POST' })),
};

export const teamsApi = {
  mine: () => unwrap(api<TeamView[]>('/teams')),
  create: (body: { eventId: string; name: string }) => unwrap(api<TeamView>('/teams', { method: 'POST', body })),
  join: (code: string) => unwrap(api<{ team: TeamView; outcome: 'confirmed' | 'waitlisted' }>('/teams/join', { method: 'POST', body: { code } })),
  invite: (id: string, email: string) => unwrap(api(`/teams/${id}/invite`, { method: 'POST', body: { email } })),
  respond: (id: string, accept: boolean) => unwrap(api(`/teams/${id}/respond`, { method: 'POST', body: { accept } })),
  leave: (id: string) => unwrap(api(`/teams/${id}/leave`, { method: 'POST' })),
  disband: (id: string) => unwrap(api(`/teams/${id}/disband`, { method: 'POST' })),
  removeMember: (id: string, userId: string) => unwrap(api(`/teams/${id}/members/${userId}`, { method: 'DELETE' })),
  regenerateCode: (id: string) => unwrap(api<{ joinCode: string }>(`/teams/${id}/regenerate-code`, { method: 'POST' })),
};
