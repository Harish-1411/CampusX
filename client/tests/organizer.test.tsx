import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attendanceApi } from '@/lib/attendance';
import { fakeSocket } from './fakeSocket';
import { EVENT, SUMMARY, renderPage } from './utils';

vi.mock('@/lib/socket', async () => { const m = await import('./fakeSocket'); return { acquireSocket: () => m.fakeSocket, releaseSocket: () => undefined }; });
const auth = vi.hoisted(() => ({ role: 'organizer' }));
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'o1', name: 'Org', role: auth.role } }) }));
import AttendeeManagement from '@/pages/attendance/AttendeeManagement';
import AttendanceReports from '@/pages/attendance/AttendanceReports';

const row = (i: number, over: Record<string, unknown> = {}) => ({
  registrationId: `r${i}`, userId: `u${i}`, name: `Student ${i}`, email: `s${i}@x.test`, rollNumber: `R${i}`, avatarUrl: null, college: 'Alpha College', collegeId: 'c1', department: 'CSE', departmentId: 'd1', team: null,
  state: 'pending', isLate: false, manuallyUpdated: false, sessionsAttended: 0, firstCheckInAt: null, lastCheckOutAt: null, pass: null, ...over,
});
const meta = (total: number, page = 1) => ({ total, page, limit: 25, totalPages: Math.ceil(total / 25) });
const mountList = (status = 'ongoing') => renderPage(<AttendeeManagement />, { outlet: { event: { ...EVENT, status } } });

beforeEach(() => {
  fakeSocket.reset(); auth.role = 'organizer';
  vi.spyOn(attendanceApi, 'sessions').mockResolvedValue([{ id: 's1', title: 'Day 1' }] as never);
  vi.spyOn(attendanceApi, 'summary').mockResolvedValue(SUMMARY({ byCollege: [{ id: 'c1', name: 'Alpha', registered: 5, attended: 1, late: 0, percentage: 20 }, { id: 'c2', name: 'Beta', registered: 3, attended: 1, late: 0, percentage: 33 }] }) as never);
});

describe('attendee management', () => {
  it('lists attendees with status, pass state and context-appropriate actions', async () => {
    vi.spyOn(attendanceApi, 'roster').mockResolvedValue({ data: [row(1), row(2, { state: 'checked_in', isLate: true, firstCheckInAt: '2026-11-21T10:00:00Z', pass: { id: 'p', status: 'active', passCode: 'AAAA-BBBB' } }), row(3, { state: 'checked_out', manuallyUpdated: true })] as never, meta: meta(3) });
    mountList();
    expect(await screen.findByText('Student 1')).toBeInTheDocument();
    const r1 = screen.getByText('Student 1').closest('tr')!, r2 = screen.getByText('Student 2').closest('tr')!, r3 = screen.getByText('Student 3').closest('tr')!;
    expect(within(r1).getByRole('button', { name: 'Check in' })).toBeInTheDocument();
    expect(within(r1).queryByRole('button', { name: 'Check out' })).not.toBeInTheDocument();
    expect(within(r2).getByRole('button', { name: 'Check out' })).toBeInTheDocument();
    expect(within(r2).getByText('Late')).toBeInTheDocument();
    expect(within(r2).getByText('Active')).toBeInTheDocument();
    expect(within(r3).getByText('Manual')).toBeInTheDocument();
    expect(within(r3).queryByRole('button', { name: /check (in|out)/i })).not.toBeInTheDocument();
  });

  it('hides manual attendance actions unless the event is ongoing', async () => {
    vi.spyOn(attendanceApi, 'roster').mockResolvedValue({ data: [row(1)] as never, meta: meta(1) });
    mountList('published');
    await screen.findByText('Student 1');
    expect(screen.queryByRole('button', { name: /check in/i })).not.toBeInTheDocument();
  });

  it('applies the search and status filters server-side and resets to page 1', async () => {
    const roster = vi.spyOn(attendanceApi, 'roster').mockResolvedValue({ data: [row(1)] as never, meta: meta(60) });
    mountList();
    await screen.findByText('Student 1');
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(roster).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ page: 2 })));
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'late');
    await waitFor(() => expect(roster).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ page: 1, state: 'late' })));
    await userEvent.type(screen.getByLabelText('Search attendees'), 'asha');
    await waitFor(() => expect(roster).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ search: 'asha', state: 'late' })), { timeout: 2000 });
  });

  it('filters by college only when several colleges take part', async () => {
    const roster = vi.spyOn(attendanceApi, 'roster').mockResolvedValue({ data: [row(1)] as never, meta: meta(1) });
    mountList();
    await userEvent.selectOptions(await screen.findByLabelText('College'), 'c2');
    await waitFor(() => expect(roster).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ collegeId: 'c2' })));
  });

  it('shows empty and error states', async () => {
    const roster = vi.spyOn(attendanceApi, 'roster').mockResolvedValueOnce({ data: [], meta: meta(0) }).mockRejectedValueOnce(new Error('nope'));
    const { client } = mountList();
    expect(await screen.findByText('No attendees match')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'absent');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(roster).toHaveBeenCalledTimes(2);
    void client;
  });
});

describe('reports', () => {
  const mount = () => renderPage(<AttendanceReports />, { outlet: { event: EVENT } });
  beforeEach(() => { vi.spyOn(attendanceApi, 'sessions').mockResolvedValue([{ id: 's1', title: 'Day 1' }, { id: 's2', title: 'Day 2' }] as never); });

  it('offers every report type in CSV and PDF and downloads with the right parameters', async () => {
    const dl = vi.spyOn(attendanceApi, 'download').mockResolvedValue();
    mount();
    for (const t of ['Event attendance', 'Check-in / check-out log', 'Session-wise participation', 'College-wise', 'Department-wise', 'Late arrivals', 'Absentees']) expect(screen.getByRole('heading', { name: t })).toBeInTheDocument();
    const card = screen.getByRole('heading', { name: 'Late arrivals' }).closest('div')!;
    await userEvent.click(within(card).getByRole('button', { name: 'PDF' }));
    expect(dl).toHaveBeenCalledWith('ev1', expect.objectContaining({ type: 'late', format: 'pdf', tz: expect.any(String) }));
    await userEvent.click(within(screen.getByRole('heading', { name: 'Absentees' }).closest('div')!).getByRole('button', { name: 'CSV' }));
    expect(dl).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ type: 'absentees', format: 'csv' }));
  });

  it('limits a report to the chosen session, except the session report which always covers all', async () => {
    const dl = vi.spyOn(attendanceApi, 'download').mockResolvedValue();
    mount();
    await userEvent.selectOptions(await screen.findByLabelText('Limit reports to a session'), 's2');
    await userEvent.click(within(screen.getByRole('heading', { name: 'Event attendance' }).closest('div')!).getByRole('button', { name: 'CSV' }));
    expect(dl).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ type: 'event', sessionId: 's2' }));
    await userEvent.click(within(screen.getByRole('heading', { name: 'Session-wise participation' }).closest('div')!).getByRole('button', { name: 'CSV' }));
    expect(dl.mock.lastCall![1]).not.toHaveProperty('sessionId', 's2');
  });

  it('shows the email option to college admins only', async () => {
    mount();
    expect(screen.queryByLabelText(/Include email addresses/)).not.toBeInTheDocument();
    auth.role = 'college_admin';
    const dl = vi.spyOn(attendanceApi, 'download').mockResolvedValue();
    mount();
    await userEvent.click(await screen.findByLabelText(/Include email addresses/));
    await userEvent.click(within(screen.getAllByRole('heading', { name: 'Event attendance' })[1]!.closest('div')!).getByRole('button', { name: 'CSV' }));
    expect(dl).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ includeEmail: 'true' }));
  });
});
