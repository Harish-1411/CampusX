import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { analyticsApi, reportsApi, type Summary, type SectionResult } from '@/lib/analytics';
import { collegesApi, departmentsApi, eventsApi } from '@/services';
import { renderPage } from './utils';

let role = 'college_admin';
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Admin', role } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock('@/features/analytics/LazyCharts', () => ({ TrendLines: ({ label }: { label: string }) => <div data-testid="trend-chart">{label}</div>, CompareBars: ({ label }: { label: string }) => <div data-testid="bar-chart">{label}</div> }));
import { toast } from 'sonner';
import AnalyticsDashboard from '@/pages/analytics/AnalyticsDashboard';
import MyAnalytics from '@/pages/analytics/MyAnalytics';
import EventAnalytics from '@/pages/analytics/EventAnalytics';

const card = (key: string, o: Record<string, unknown> = {}) => ({ key, label: key.replace(/_/g, ' '), section: 'events', kind: 'count', help: '', available: true, value: 0, previous: null, change: null, changePercent: null, ...o });
const summary = (cards: any[], o: Partial<Summary> = {}): Summary => ({ range: { from: '2026-11-04', to: '2026-12-03', days: 30 }, previousRange: null, scope: { level: 'college', collegeId: 'c1', departmentId: null, eventId: null, category: null }, generatedAt: '', cards, ...o });
const section = (o: Partial<SectionResult> = {}): SectionResult => ({ section: 'events', range: { from: '2026-11-04', to: '2026-12-03', days: 30 }, previousRange: null, granularity: 'day', scope: { level: 'college', collegeId: 'c1', departmentId: null, eventId: null, category: null }, generatedAt: '', available: true, totals: { created: 4, published: 3, completed: 2, cancelled: 1, registrations: { total: 20, confirmed: 15, waitlisted: 3 }, capacity: { utilizationPercent: null, eventsWithoutCapacity: 2 }, byStatus: [], byCategory: [] }, previousTotals: null, trend: [{ bucket: '2026-11-04', created: 1, published: 0, completed: 0, registrations: 2 }], extra: null, ...o });

beforeEach(() => {
  role = 'college_admin';
  vi.mocked(toast.success).mockClear(); vi.mocked(toast.error).mockClear(); vi.mocked(toast.warning).mockClear();
  vi.spyOn(departmentsApi, 'list').mockResolvedValue({ data: [{ id: 'd1', name: 'Computer Science' } as never], meta: { page: 1, limit: 100, total: 1, totalPages: 1 } });
  vi.spyOn(eventsApi, 'list').mockResolvedValue({ data: [{ id: 'e1', title: 'Hack Night' } as never], meta: { page: 1, limit: 100, total: 1, totalPages: 1 } });
  vi.spyOn(collegesApi, 'list').mockResolvedValue({ data: [{ id: 'c1', name: 'Alpha College' } as never, { id: 'c2', name: 'Beta College' } as never], meta: { page: 1, limit: 100, total: 2, totalPages: 1 } });
});

describe('analytics dashboard', () => {
  it('shows a loading state and then summary cards, with dashes (not 0%) for undefined rates', async () => {
    let release!: (s: Summary) => void;
    vi.spyOn(analyticsApi, 'summary').mockReturnValue(new Promise((r) => { release = r; }));
    renderPage(<AnalyticsDashboard />);
    expect(screen.getByLabelText('Loading metrics')).toBeInTheDocument();
    release(summary([card('events_created', { value: 4 }), card('attendance_rate', { kind: 'percent', value: null, section: 'attendance' }), card('capacity_utilization', { kind: 'percent', value: 70 }), card('ai_requests', { available: false, value: null, section: 'ai' })]));
    expect(await screen.findByTestId('card-events_created')).toHaveTextContent('4');
    expect(screen.getByTestId('card-attendance_rate')).toHaveTextContent('—');
    expect(screen.getByTestId('card-capacity_utilization')).toHaveTextContent('70%');
    expect(screen.getByTestId('card-ai_requests')).toHaveTextContent('Not available with these filters');
  });

  it('shows an error with retry', async () => {
    const s = vi.spyOn(analyticsApi, 'summary').mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something broke')).mockResolvedValue(summary([card('events_created', { value: 1 })]));
    renderPage(<AnalyticsDashboard />);
    expect(await screen.findByText(/Something broke/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByTestId('card-events_created')).toBeInTheDocument();
    expect(s).toHaveBeenCalledTimes(2);
  });

  it('re-queries with the chosen dates, department and comparison, and shows comparison deltas', async () => {
    const s = vi.spyOn(analyticsApi, 'summary').mockResolvedValue(summary([card('registrations', { value: 10, previous: 5, change: 5, changePercent: 100 })], { previousRange: { from: '2026-10-05', to: '2026-11-03', days: 30 } }));
    renderPage(<AnalyticsDashboard />);
    await screen.findByTestId('card-registrations');
    expect(s.mock.calls[0]![0]).toMatchObject({ compare: false, departmentId: '', eventId: '' });
    await userEvent.click(screen.getByLabelText('Compare with previous period'));
    await waitFor(() => expect(s).toHaveBeenLastCalledWith(expect.objectContaining({ compare: true })));
    expect(await screen.findByText('+100%')).toBeInTheDocument();
    expect(screen.getByText(/vs 5 before/)).toBeInTheDocument();
    await userEvent.selectOptions(await screen.findByLabelText('Department'), 'd1');
    await waitFor(() => expect(s).toHaveBeenLastCalledWith(expect.objectContaining({ departmentId: 'd1' })));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-10' } });
    await waitFor(() => expect(s).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-11-10' })));
  });

  it('refuses to query an impossible date range and says why', async () => {
    const s = vi.spyOn(analyticsApi, 'summary').mockResolvedValue(summary([card('events_created')]));
    renderPage(<AnalyticsDashboard />);
    await screen.findByTestId('card-events_created');
    s.mockClear();
    fireEvent.change(screen.getByLabelText('To (inclusive)'), { target: { value: '2026-10-01' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/start date must be on or before/i);
    expect(screen.getByText('Fix the date range above to load analytics.')).toBeInTheDocument();
    expect(s).not.toHaveBeenCalled();
  });

  it('opens a section with its numbers, trend chart and an empty state when nothing happened', async () => {
    vi.spyOn(analyticsApi, 'summary').mockResolvedValue(summary([card('events_created', { value: 4 })]));
    const sec = vi.spyOn(analyticsApi, 'section').mockResolvedValue(section());
    vi.spyOn(analyticsApi, 'events').mockResolvedValue({ data: [{ eventId: 'e1', title: 'Hack Night', category: 'hackathon', status: 'completed', startAt: '2026-11-10T09:00:00Z', department: null, capacity: 10, confirmed: 7, waitlisted: 0, utilizationPercent: 70, checkedIn: 5, attendanceRate: 71.4, certificatesValid: 4, certificatesRevoked: 1 }], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    renderPage(<AnalyticsDashboard />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Events' }));
    expect(await screen.findByTestId('trend-chart')).toHaveTextContent('Events trend');
    expect(screen.getByText(/2 event\(s\) held in this period have no seat capacity/)).toBeInTheDocument();
    expect(screen.getByText('Capacity utilization').closest('div')).toHaveTextContent('—');
    expect(await screen.findByRole('link', { name: 'Hack Night' })).toHaveAttribute('href', '/app/analytics/events/e1');
    sec.mockResolvedValue(section({ section: 'certificates', totals: { issued: 0, revoked: 0, validNow: 0, recipients: 0, revocationRate: null, byType: [], topEvents: [] }, trend: [{ bucket: '2026-11-04', issued: 0, revoked: 0 }] }));
    await userEvent.click(screen.getByRole('tab', { name: 'Certificates' }));
    expect(await screen.findByText('No activity in this period')).toBeInTheDocument();
  });

  it('explains when a section cannot honour the chosen filters', async () => {
    vi.spyOn(analyticsApi, 'summary').mockResolvedValue(summary([]));
    vi.spyOn(analyticsApi, 'section').mockResolvedValue(section({ section: 'ai', available: false, reason: 'AI usage is not recorded per event, department or category, so it cannot be filtered that way.', totals: null, trend: [] }));
    renderPage(<AnalyticsDashboard />);
    await userEvent.click(await screen.findByRole('tab', { name: 'AI usage' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/cannot be filtered that way/);
  });

  it('withholds small AI cohorts and never lists prompts or people', async () => {
    vi.spyOn(analyticsApi, 'summary').mockResolvedValue(summary([]));
    vi.spyOn(analyticsApi, 'section').mockResolvedValue(section({ section: 'ai', totals: { requests: 5, tokens: 900, errors: 0, errorRate: 0, averageLatencyMs: 210, activeUsers: null, activeUsersWithheld: true, limitHits: 0, blocked: 0, byFeature: [{ key: 'chat', requests: 5, tokens: 900, errors: 0 }] }, trend: [{ bucket: '2026-11-04', requests: 5, tokens: 900, errors: 0 }] }));
    renderPage(<AnalyticsDashboard />);
    await userEvent.click(await screen.findByRole('tab', { name: 'AI usage' }));
    expect(await screen.findByText(/fewer than 3 students used AI/)).toBeInTheDocument();
    expect(screen.getByText('Active students').closest('div')).toHaveTextContent('—');
  });

  it('downloads a CSV and reports the row count, warning when the export limit was hit', async () => {
    vi.spyOn(analyticsApi, 'summary').mockResolvedValue(summary([card('events_created')]));
    const dl = vi.spyOn(reportsApi, 'download').mockResolvedValueOnce({ rows: 31, truncated: false, filename: 'x.csv' }).mockResolvedValueOnce({ rows: 10000, truncated: true, filename: 'x.csv' }).mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'Nope'));
    renderPage(<AnalyticsDashboard />);
    const btn = await screen.findByRole('button', { name: /Export events trend/ });
    await userEvent.click(btn);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Downloaded 31 rows'));
    expect(dl).toHaveBeenCalledWith('events_trend', expect.objectContaining({ from: expect.any(String) }));
    await userEvent.click(btn);
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    await userEvent.click(btn);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nope'));
  });

  it('gives platform administrators a college picker and the colleges comparison', async () => {
    role = 'super_admin';
    const s = vi.spyOn(analyticsApi, 'summary').mockResolvedValue(summary([card('events_created')], { scope: { level: 'platform', collegeId: null, departmentId: null, eventId: null, category: null } }));
    vi.spyOn(analyticsApi, 'colleges').mockResolvedValue({ data: [{ collegeId: 'c2', name: 'Beta College', code: 'BETA', students: 9, eventsCreated: 3, registrations: 11, checkIns: 8, certificatesIssued: 2, aiRequests: 4 }], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    renderPage(<AnalyticsDashboard />);
    expect(await screen.findByText(/Platform-wide aggregates across every college/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Department')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Colleges' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Beta College' }));
    await waitFor(() => expect(s).toHaveBeenLastCalledWith(expect.objectContaining({ collegeId: 'c2' })));
  });
});

describe('student analytics', () => {
  it('shows only the student’s own figures and an empty state for a quiet period', async () => {
    role = 'student';
    const me = vi.spyOn(analyticsApi, 'me').mockResolvedValue({ range: { from: '2026-11-04', to: '2026-12-03', days: 30 }, granularity: 'day', totals: { registrations: 0, confirmed: 0, waitlisted: 0, cancelled: 0, eventsAttended: 0, eventsEnded: 0, attendanceRate: null, pointsEarned: 0, pointsTotal: 120, badgesEarned: 0, certificatesIssued: 0, certificatesValid: 2, aiRequests: 0 }, trend: [{ bucket: '2026-11-04', registrations: 0, checkIns: 0, points: 0 }] });
    renderPage(<MyAnalytics />);
    expect(await screen.findByText('Nothing in this period')).toBeInTheDocument();
    expect(screen.getByText('Attendance rate').closest('div')).toHaveTextContent('—');
    expect(screen.getByText('120 in total')).toBeInTheDocument();
    expect(screen.queryByLabelText('Department')).not.toBeInTheDocument();
    expect(me).toHaveBeenCalled();
  });

  it('explains when the college has switched student analytics off', async () => {
    role = 'student';
    vi.spyOn(analyticsApi, 'me').mockRejectedValue(new ApiError(403, 'FEATURE_DISABLED', 'Student analytics are switched off for your college.'));
    renderPage(<MyAnalytics />);
    expect(await screen.findByText(/switched off for your college/)).toBeInTheDocument();
  });
});

describe('event drill-down', () => {
  it('shows counts for one event and no individual people', async () => {
    vi.spyOn(analyticsApi, 'event').mockResolvedValue({
      event: { id: 'e1', title: 'Hack Night', category: 'hackathon', status: 'completed', startAt: '2026-11-10T09:00:00Z', endAt: '2026-11-10T17:00:00Z', department: 'Computer Science' },
      registrations: { confirmed: 8, waitlisted: 1, cancelled: 2, rejected: 0, total: 11 }, capacity: { seats: 10, taken: 8, utilizationPercent: 80 },
      attendance: { enabled: true, ended: true, registered: 8, checkedIn: 6, late: 1, absent: 2, attendanceRate: 75, sessions: [{ id: 's1', title: 'Main', dayNumber: null, checkedIn: 6, late: 1, checkedOut: 5, excused: 0, checkInRate: 75 }] },
      certificates: { valid: 5, revoked: 1, byType: [] }, gamification: { pointsAwarded: 120, pointAwards: 6, badgesAwarded: 2 }, trends: { registrations: [{ day: '2026-11-01', registrations: 3 }], checkIns: [{ day: '2026-11-10', checkIns: 6 }] },
    });
    renderPage(<EventAnalytics />, { route: '/app/analytics/events/e1', path: '/app/analytics/events/:id' });
    expect(await screen.findByRole('heading', { name: 'Hack Night' })).toBeInTheDocument();
    expect(screen.getByText('Seat utilization').closest('div')).toHaveTextContent('80%');
    expect(screen.getByText('Attendance rate').closest('div')).toHaveTextContent('75%');
    expect(within(screen.getByRole('table')).getByText('Main')).toBeInTheDocument();
  });

  it('shows not-found as an error state', async () => {
    vi.spyOn(analyticsApi, 'event').mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Not found'));
    renderPage(<EventAnalytics />, { route: '/app/analytics/events/zzz', path: '/app/analytics/events/:id' });
    expect(await screen.findByText(/Not found/)).toBeInTheDocument();
  });
});
