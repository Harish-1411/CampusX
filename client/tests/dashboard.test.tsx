import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attendanceApi } from '@/lib/attendance';
import { fakeSocket } from './fakeSocket';
import { EVENT, SUMMARY, renderPage } from './utils';

vi.mock('@/lib/socket', async () => { const m = await import('./fakeSocket'); return { acquireSocket: () => m.fakeSocket, releaseSocket: () => undefined }; });
import AttendanceDashboard from '@/pages/attendance/AttendanceDashboard';

// The stat card comes first in the DOM; later matches (e.g. a state badge in recent activity) are not the card.
const card = (label: string) => screen.getAllByText(label)[0]!.closest('div')!;
const mount = (status = 'ongoing') => renderPage(<AttendanceDashboard />, { outlet: { event: { ...EVENT, status } } });

beforeEach(() => {
  fakeSocket.reset();
  vi.spyOn(attendanceApi, 'sessions').mockResolvedValue([{ id: 's1', title: 'Day 1' } as never]);
});

describe('live attendance dashboard', () => {
  it('shows every headline figure, college-wise and department-wise attendance', async () => {
    vi.spyOn(attendanceApi, 'summary').mockResolvedValue(SUMMARY({ recentActivity: [{ id: 'a1', name: 'Asha Rao', rollNumber: 'CS1', session: 'Day 1', state: 'checked_in', at: '2026-11-21T10:00:00Z', isLate: true, method: 'qr', manuallyUpdated: false }] }) as never);
    mount();
    expect(await screen.findByText('Registered')).toBeInTheDocument();
    expect(within(card('Registered')).getByText('10')).toBeInTheDocument();
    expect(within(card('Checked in')).getByText('3')).toBeInTheDocument();
    expect(within(card('Checked out')).getByText('1')).toBeInTheDocument();
    expect(within(card('Pending')).getByText('7')).toBeInTheDocument();
    expect(within(card('Late')).getByText('1')).toBeInTheDocument();
    expect(within(card('Absent')).getByText('0')).toBeInTheDocument();
    expect(within(card('Attendance')).getByText('30%')).toBeInTheDocument();
    expect(screen.getByText('Alpha College')).toBeInTheDocument();
    expect(screen.getByText('Computer Science')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Alpha College attendance' })).toHaveAttribute('aria-valuenow', '30');
    expect(screen.getByText('Asha Rao')).toBeInTheDocument(); // recent activity
  });

  it('updates the numbers when a scan happens, without a page refresh', async () => {
    const summary = vi.spyOn(attendanceApi, 'summary').mockResolvedValue(SUMMARY({}, { checkedIn: 3, pending: 7 }) as never);
    mount();
    await waitFor(() => expect(within(card('Checked in')).getByText('3')).toBeInTheDocument());
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(fakeSocket.emit).toHaveBeenCalledWith('attendance:subscribe', 'ev1', expect.any(Function));

    summary.mockResolvedValue(SUMMARY({}, { checkedIn: 4, pending: 6, percentage: 40 }) as never);
    fakeSocket.trigger('attendance:update', { type: 'check_in', eventId: 'ev1', sessionId: 's1', at: new Date().toISOString(), attendee: { registrationId: 'r2', name: 'Ravi', state: 'checked_in', isLate: false, method: 'qr' } });
    await waitFor(() => expect(within(card('Checked in')).getByText('4')).toBeInTheDocument(), { timeout: 3000 });
    expect(within(card('Pending')).getByText('6')).toBeInTheDocument();
    expect(within(card('Attendance')).getByText('40%')).toBeInTheDocument();
  });

  it('ignores updates that belong to a different event', async () => {
    const summary = vi.spyOn(attendanceApi, 'summary').mockResolvedValue(SUMMARY() as never);
    mount();
    await screen.findByText('Registered');
    const calls = summary.mock.calls.length;
    fakeSocket.trigger('attendance:update', { type: 'check_in', eventId: 'OTHER', sessionId: 's1', at: '', attendee: {} });
    await new Promise((r) => setTimeout(r, 700));
    expect(summary.mock.calls.length).toBe(calls);
  });

  it('shows when the live connection drops, and recovers on reconnect', async () => {
    vi.spyOn(attendanceApi, 'summary').mockResolvedValue(SUMMARY() as never);
    mount();
    expect(await screen.findByText('Live')).toBeInTheDocument();
    fakeSocket.trigger('disconnect');
    expect(await screen.findByText('Reconnecting…')).toBeInTheDocument();
    fakeSocket.trigger('connect');
    expect(await screen.findByText('Live')).toBeInTheDocument();
  });

  it('shows a friendly empty chart state and a prompt when the event has not started', async () => {
    vi.spyOn(attendanceApi, 'summary').mockResolvedValue(SUMMARY({}, { registered: 0, checkedIn: 0, pending: 0, late: 0, checkedOut: 0, percentage: 0 }) as never);
    mount('published');
    expect(await screen.findByText('No check-ins yet')).toBeInTheDocument();
    expect(screen.getByText(/Check-in opens once the event is marked as ongoing/)).toBeInTheDocument();
  });

  it('shows an error with a retry when the summary cannot be loaded', async () => {
    const summary = vi.spyOn(attendanceApi, 'summary').mockRejectedValueOnce(new Error('boom')).mockResolvedValue(SUMMARY() as never);
    mount();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    screen.getByRole('button', { name: /try again/i }).click();
    expect(await screen.findByText('Registered')).toBeInTheDocument();
    expect(summary).toHaveBeenCalledTimes(2);
  });
});
