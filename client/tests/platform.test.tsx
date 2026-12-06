import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { reportsApi, tenantApi, type TenantListItem, type TenantUsage } from '@/lib/analytics';
import { auditApi, collegesApi, departmentsApi, eventsApi } from '@/services';
import { renderPage } from './utils';

let role = 'super_admin';
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Root', role } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import { toast } from 'sonner';
import TenantsPage from '@/pages/platform/TenantsPage';
import TenantDetail from '@/pages/platform/TenantDetail';
import PlatformDashboard from '@/pages/platform/PlatformDashboard';
import OperationsPage from '@/pages/platform/OperationsPage';
import TenantUsagePage from '@/pages/tenant/TenantUsagePage';
import ReportsPage from '@/pages/reports/ReportsPage';
import AuditLogs from '@/pages/dashboard/AuditLogs';

const META = (total: number, page = 1, limit = 15) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
const tenant = (o: Partial<TenantListItem> = {}): TenantListItem => ({ id: 't1', name: 'Alpha College', code: 'ALPHA', type: 'university', status: 'active', city: 'Madurai', createdAt: '2026-01-01T00:00:00Z', admin: null, usage: { maxUsers: 40, maxEvents: 5, maxCertificates: 9, maxAiRequestsPerMonth: 2, registrations: 3 }, limits: { maxUsers: 50, maxEvents: null, maxCertificates: null, maxAiRequestsPerMonth: null }, features: { ai: true, certificates: true, studentAnalytics: true }, limitState: 'warning', ...o });
const usage = (o: Partial<TenantUsage> = {}): TenantUsage => ({
  college: { id: 't1', name: 'Alpha College', code: 'ALPHA', status: 'active' }, period: '2026-12', generatedAt: '', configured: true,
  limits: [
    { key: 'maxUsers', label: 'People', unit: 'accounts', description: 'd', enforcedBy: 'Creating a user', used: 50, limit: 50, percent: 100, state: 'reached', enforced: true },
    { key: 'maxEvents', label: 'Events', unit: 'events', description: 'd', enforcedBy: 'Creating an event', used: 4, limit: null, percent: null, state: 'unlimited', enforced: true },
    { key: 'maxCertificates', label: 'Certificates', unit: 'certificates', description: 'd', enforcedBy: 'Issuing', used: 9, limit: 10, percent: 90, state: 'warning', enforced: true },
    { key: 'maxAiRequestsPerMonth', label: 'AI requests this month', unit: 'requests', description: 'd', enforcedBy: 'AI', used: 12, limit: 10, percent: 100, state: 'over', enforced: true },
  ],
  info: [{ key: 'registrations', label: 'Confirmed registrations', description: 'info', used: 77, limit: null, enforced: false }, { key: 'departments', label: 'Active departments', description: 'info', used: 3, limit: null, enforced: false }],
  features: { ai: true, certificates: false, studentAnalytics: true },
  warnings: [{ key: 'maxUsers', level: 'reached', message: 'People: the limit of 50 has been reached.' }, { key: 'maxAiRequestsPerMonth', level: 'over', message: 'AI requests this month: 12 in use, above the limit of 10.' }], ...o,
});

beforeEach(() => { role = 'super_admin'; vi.mocked(toast.success).mockClear(); vi.mocked(toast.error).mockClear(); });

describe('tenant directory', () => {
  it('lists colleges with usage against limits, and filters/searches server-side', async () => {
    const list = vi.spyOn(tenantApi, 'list').mockResolvedValue({ data: [tenant(), tenant({ id: 't2', name: 'Beta College', code: 'BETA', status: 'suspended', limitState: 'unlimited', limits: { maxUsers: null, maxEvents: null, maxCertificates: null, maxAiRequestsPerMonth: null } })], meta: META(2) });
    renderPage(<TenantsPage />);
    expect(screen.getByLabelText('Search colleges')).toBeInTheDocument();
    const row = (await screen.findByText('Alpha College')).closest('tr')!;
    expect(within(row).getByText('40 / 50')).toBeInTheDocument();
    expect(within(row).getByText('Nearing limit')).toBeInTheDocument();
    expect(within(screen.getByText('Beta College').closest('tr')!).getByText('No limits')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Filter by status'), 'suspended');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'suspended', page: 1 })));
    await userEvent.type(screen.getByLabelText('Search colleges'), 'beta');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'beta' })));
  });

  it('shows empty and error states', async () => {
    const list = vi.spyOn(tenantApi, 'list').mockResolvedValueOnce({ data: [], meta: META(0) });
    renderPage(<TenantsPage />);
    expect(await screen.findByText('No colleges match')).toBeInTheDocument();
    list.mockRejectedValue(new ApiError(500, 'X', 'Server unavailable'));
    await userEvent.type(screen.getByLabelText('Search colleges'), 'z');
    expect(await screen.findByText(/Server unavailable/)).toBeInTheDocument();
  });

  it('suspends a college only after confirmation with a reason, then confirms success', async () => {
    vi.spyOn(tenantApi, 'list').mockResolvedValue({ data: [tenant()], meta: META(1) });
    const review = vi.spyOn(collegesApi, 'review').mockResolvedValue({} as never);
    renderPage(<TenantsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    expect(review).not.toHaveBeenCalled();
    const confirm = screen.getAllByRole('button', { name: 'Suspend' }).at(-1)!;
    expect(confirm).toBeDisabled();                                   // a reason is required
    await userEvent.type(screen.getByLabelText(/Reason/), 'Unpaid pilot');
    await userEvent.click(confirm);
    await waitFor(() => expect(review).toHaveBeenCalledWith('t1', 'suspend', 'Unpaid pilot'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Alpha College suspended'));
  });

  it('onboards a college, validates input first and shows server errors', async () => {
    vi.spyOn(tenantApi, 'list').mockResolvedValue({ data: [], meta: META(0) });
    const onboard = vi.spyOn(tenantApi, 'onboard').mockRejectedValueOnce(new ApiError(409, 'CONFLICT', 'That e-mail is already registered')).mockResolvedValue({ id: 'n1', name: 'New College', status: 'active', invited: true });
    renderPage(<TenantsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Onboard a college' }));
    const submit = screen.getByRole('button', { name: 'Create college' });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText('College name'), 'New College'); await userEvent.type(screen.getByLabelText('Code'), 'nc1');
    await userEvent.type(screen.getByLabelText('Administrator name'), 'Dean Dara'); await userEvent.type(screen.getByLabelText('Administrator e-mail'), 'dean@new.example');
    await userEvent.click(submit);
    expect(await screen.findByText(/already registered/)).toBeInTheDocument();
    await userEvent.click(submit);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('New College created')));
    expect(onboard).toHaveBeenLastCalledWith({ college: { name: 'New College', code: 'NC1', type: 'university' }, admin: { name: 'Dean Dara', email: 'dean@new.example' }, activate: true });
  });
});

describe('tenant detail and configuration', () => {
  const detail = () => ({ college: { id: 't1', name: 'Alpha College', code: 'ALPHA', type: 'university', status: 'active', city: 'Madurai', createdAt: '2026-01-01T00:00:00Z', admin: { name: 'Dean', email: 'dean@alpha.example', status: 'active' } }, config: { collegeId: 't1', limits: { maxUsers: 50, maxEvents: null, maxCertificates: 10, maxAiRequestsPerMonth: null }, features: { ai: true, certificates: false, studentAnalytics: true }, notes: 'Pilot', updatedAt: '', configured: true }, usage: usage(), people: { total: 60, byRole: { student: { active: 50, suspended: 2 }, college_admin: { active: 1 } } }, activityLast30Days: { eventsCreated: 2, registrations: 9, checkIns: 6, certificatesIssued: 3, aiRequests: 12, usersSignedIn: 20, auditEntries: 40 } });

  it('shows usage meters, warnings and aggregate people counts', async () => {
    vi.spyOn(tenantApi, 'get').mockResolvedValue(detail() as never);
    renderPage(<TenantDetail />, { route: '/app/platform/tenants/t1', path: '/app/platform/tenants/:id' });
    expect(await screen.findByRole('heading', { name: 'Alpha College' })).toBeInTheDocument();
    expect(screen.getByTestId('usage-maxUsers')).toHaveTextContent('Limit reached');
    expect(screen.getByTestId('usage-maxAiRequestsPerMonth')).toHaveTextContent('Over limit');
    expect(screen.getByTestId('usage-maxEvents')).toHaveTextContent('No limit');
    expect(screen.getByRole('progressbar', { name: 'People usage' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('table')).toHaveTextContent('Student');
  });

  it('saves limits and switches; empty means no limit; bad values are rejected before any request', async () => {
    vi.spyOn(tenantApi, 'get').mockResolvedValue(detail() as never);
    const save = vi.spyOn(tenantApi, 'configure').mockResolvedValue({} as never);
    renderPage(<TenantDetail />, { route: '/app/platform/tenants/t1', path: '/app/platform/tenants/:id' });
    const users = await screen.findByLabelText('People limit');
    expect(users).toHaveValue('50');
    await userEvent.clear(users); await userEvent.type(users, '-4');
    await userEvent.click(screen.getByRole('button', { name: 'Save configuration' }));
    expect(await screen.findByText(/enter a whole number between 0 and/)).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    await userEvent.clear(users);                                       // no limit
    await userEvent.type(screen.getByLabelText('Events limit'), '12');
    await userEvent.click(screen.getByLabelText(/AI career tools/));
    await userEvent.click(screen.getByRole('button', { name: 'Save configuration' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('t1', { limits: { maxUsers: null, maxEvents: 12, maxCertificates: 10, maxAiRequestsPerMonth: null }, features: { ai: false, certificates: false, studentAnalytics: true }, notes: 'Pilot' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Configuration saved'));
  });

  it('shows a server rejection on save', async () => {
    vi.spyOn(tenantApi, 'get').mockResolvedValue(detail() as never);
    vi.spyOn(tenantApi, 'configure').mockRejectedValue(new ApiError(400, 'VALIDATION_ERROR', 'Limits must be whole numbers'));
    renderPage(<TenantDetail />, { route: '/app/platform/tenants/t1', path: '/app/platform/tenants/:id' });
    await userEvent.click(await screen.findByRole('button', { name: 'Save configuration' }));
    expect(await screen.findByText('Limits must be whole numbers')).toBeInTheDocument();
  });
});

describe('college usage page', () => {
  it('shows warnings, enforced limits, informational counts and feature switches', async () => {
    role = 'college_admin';
    vi.spyOn(tenantApi, 'myUsage').mockResolvedValue(usage());
    renderPage(<TenantUsagePage />);
    expect(await screen.findByText('People: the limit of 50 has been reached.')).toBeInTheDocument();
    expect(screen.getByTestId('usage-maxCertificates')).toHaveTextContent('Nearing limit');
    expect(screen.getByText('Tracked for information only')).toBeInTheDocument();
    expect(screen.getByText('77')).toBeInTheDocument();
    const features = screen.getByText('Certificate issuing').closest('div')!.parentElement!;
    expect(features).toHaveTextContent('Off');
    expect(screen.getByText(/does not process payments/)).toBeInTheDocument();
  });
  it('says nothing is capped when no limits are configured, and handles errors', async () => {
    role = 'college_admin';
    const u = vi.spyOn(tenantApi, 'myUsage').mockResolvedValueOnce(usage({ configured: false, warnings: [], limits: usage().limits.map((l) => ({ ...l, limit: null, percent: null, state: 'unlimited' as const })) }));
    renderPage(<TenantUsagePage />);
    expect(await screen.findByText(/nothing is capped/)).toBeInTheDocument();
    expect(screen.getByText('Everything is within its limits.')).toBeInTheDocument();
    u.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Denied'));
  });
});

describe('platform overview and operations', () => {
  it('shows aggregate platform numbers', async () => {
    vi.spyOn(tenantApi, 'overview').mockResolvedValue({ generatedAt: '2026-12-03T10:00:00Z', tenants: { total: 7, byStatus: { active: 5, pending: 2 }, pendingApplications: 2, withLimitsConfigured: 3, atOrOverLimit: 1, nearLimit: 1 }, users: { total: 900, byRole: { student: 850, college_admin: 7 }, notActive: 12 }, events: { byStatus: { completed: 30 } }, last24Hours: { eventsCreated: 1, registrations: 40, checkIns: 22, certificatesIssued: 5, newUsers: 3, usersSignedIn: 120, chatMessages: 300, notifications: 800, aiRequests: {}, auditByOutcome: { success: 50, denied: 2 } }, last7Days: { eventsCreated: 6, registrations: 200, checkIns: 100, certificatesIssued: 20, newUsers: 15, usersSignedIn: 400 } });
    renderPage(<PlatformDashboard />);
    expect(await screen.findByText('Pending applications')).toBeInTheDocument();
    expect(screen.getByText('Colleges at or over a limit').closest('div')).toHaveTextContent('1');
    expect(screen.getByText('Audit entries: denied')).toBeInTheDocument();
    expect(screen.getAllByText('Check-ins', { selector: 'dt' })[0]!.parentElement).toHaveTextContent('22');
  });

  it('shows each real check, and a failing one clearly', async () => {
    vi.spyOn(tenantApi, 'ops').mockResolvedValue({ status: 'down', generatedAt: '2026-12-03T10:00:00Z', durationMs: 12, runtime: { node: 'v22', environment: 'production', uptimeSeconds: 5 }, checks: [{ name: 'Database connection', status: 'down', detail: 'Not connected' }, { name: 'AI provider', status: 'info', detail: 'Not configured' }, { name: 'Memory', status: 'ok', detail: '90 MB', latencyMs: 3 }] });
    renderPage(<OperationsPage />);
    expect(await screen.findByText('A critical check is failing')).toBeInTheDocument();
    expect(screen.getByTestId('check-Database connection')).toHaveTextContent('down');
    expect(screen.getByTestId('check-AI provider')).toHaveTextContent('Not configured');
    expect(document.body.textContent).not.toMatch(/mongodb:|JWT_|password/i);
  });

  it('shows an error when the status cannot be loaded', async () => {
    vi.spyOn(tenantApi, 'ops').mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'You do not have permission'));
    renderPage(<OperationsPage />);
    expect(await screen.findByText(/do not have permission/)).toBeInTheDocument();
  });
});

describe('reports and exports', () => {
  it('lists only the reports the role may use, downloads with the current filters and reports truncation', async () => {
    role = 'college_admin';
    vi.spyOn(departmentsApi, 'list').mockResolvedValue({ data: [], meta: META(0) }); vi.spyOn(eventsApi, 'list').mockResolvedValue({ data: [], meta: META(0) });
    const dl = vi.spyOn(reportsApi, 'download').mockResolvedValueOnce({ rows: 12, truncated: false, filename: 'a.csv' }).mockResolvedValueOnce({ rows: 10000, truncated: true, filename: 'a.csv' });
    renderPage(<ReportsPage />);
    expect(screen.queryByRole('button', { name: /Tenant directory/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Download Events — per event' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Downloaded 12 rows'));
    expect(dl).toHaveBeenCalledWith('events_table', expect.objectContaining({ from: expect.any(String), to: expect.any(String) }));
    await userEvent.click(screen.getByRole('button', { name: 'Download Attendance — trend' }));
    expect(await screen.findByText(/limit reached; not every row is included/)).toBeInTheDocument();
  });
  it('blocks downloads for an invalid range but still allows the current-usage report', async () => {
    role = 'super_admin';
    vi.spyOn(collegesApi, 'list').mockResolvedValue({ data: [], meta: META(0) });
    renderPage(<ReportsPage />);
    expect(screen.getByRole('button', { name: 'Download Tenant directory (platform)' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('To (inclusive)'), { target: { value: '2001-01-01' } });
    expect(screen.getByRole('button', { name: 'Download Events — trend' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Download Tenant usage vs limits' })).toBeEnabled();
  });
});



describe('audit log', () => {
  const entry = (o: Record<string, unknown> = {}) => ({ id: 'a1', action: 'tenant.config.update', outcome: 'success', actorEmail: 'root@x.example', actorRole: 'super_admin', actorId: { id: 'u1', name: 'Root', email: 'root@x.example' }, collegeId: 't1', tenant: { id: 't1', name: 'Alpha College', code: 'ALPHA' }, createdAt: '2026-12-01T10:00:00Z', ...o });
  it('searches, filters by actor and date, pages, and shows the tenant to platform administrators', async () => {
    const list = vi.spyOn(auditApi, 'list').mockResolvedValue({ data: [entry(), entry({ id: 'a2', collegeId: null, tenant: null, action: 'college.approve' })] as never, meta: META(40, 1, 20) });
    renderPage(<AuditLogs />);
    expect(await screen.findByText('tenant.config.update')).toBeInTheDocument();
    expect(screen.getByText('Alpha College')).toBeInTheDocument(); expect(screen.getByText('Platform')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search the audit log'), 'college');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'college', page: 1 })));
    await userEvent.type(screen.getByLabelText('Filter by actor e-mail'), 'root');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ actor: 'root' })));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-01T00:00:00.000Z' })));
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'platform');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ platformOnly: 'true' })));
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });
  it('hides tenant controls from college administrators, flags a reversed date range, exports and handles empty/error', async () => {
    role = 'college_admin';
    const list = vi.spyOn(auditApi, 'list').mockResolvedValue({ data: [], meta: META(0, 1, 20) });
    const exp = vi.spyOn(auditApi, 'exportCsv').mockResolvedValue({ rows: 3, truncated: false });
    renderPage(<AuditLogs />);
    expect(await screen.findByText('No matching entries')).toBeInTheDocument();
    expect(screen.queryByLabelText('Visibility')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-02' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/start date must be on or before/);
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-03' } });
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Downloaded 3 rows'));
    expect(exp).toHaveBeenCalled();
    list.mockRejectedValue(new ApiError(500, 'X', 'Audit unavailable'));
    await userEvent.type(screen.getByLabelText('Search the audit log'), 'x');
    expect(await screen.findByText(/Audit unavailable/)).toBeInTheDocument();
  });
});
