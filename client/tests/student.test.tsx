import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attendanceApi, notificationsApi } from '@/lib/attendance';
import * as apiLib from '@/lib/api';
import QRCode from 'qrcode';
import { fakeSocket } from './fakeSocket';
import { renderPage } from './utils';

vi.mock('@/lib/socket', async () => { const m = await import('./fakeSocket'); return { acquireSocket: () => m.fakeSocket, releaseSocket: () => undefined }; });
vi.mock('qrcode', () => ({ default: { toCanvas: vi.fn(), toDataURL: vi.fn() } }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), saveBlob: vi.fn() }));
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Asha Rao', role: 'student' } }) }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigateMock }));
const navigateMock = vi.fn();

import MyQrPass from '@/pages/attendance/MyQrPass';
import StudentAttendancePortal from '@/pages/attendance/StudentAttendancePortal';
import { NotificationBell } from '@/features/notifications/NotificationBell';

const TOKEN = 'cx1.' + 'Z'.repeat(43);
const pass = (over: Record<string, unknown> = {}) => ({
  id: 'p1', eventId: 'ev1', registrationId: 'r1', passCode: 'ABCD2345', passCodeDisplay: 'ABCD-2345', status: 'active' as const, version: 1,
  validFrom: '2026-11-21T08:00:00Z', expiresAt: '2026-11-21T20:00:00Z', revokeReason: null, revokedByOrganizer: false, regeneratedAt: null, token: TOKEN, ...over,
});
const myPass = (over: Record<string, unknown> = {}) => ({
  student: { name: 'Asha Rao', college: 'Alpha College', rollNumber: 'CS21B042' },
  event: { id: 'ev1', title: 'Hack Night', slug: 'hack-night', startAt: '2026-11-21T09:00:00Z', endAt: '2026-11-21T17:00:00Z', status: 'ongoing', venueName: 'Main Auditorium', mode: 'offline', organizer: 'Alpha College' },
  registration: { id: 'r1', status: 'confirmed', code: 'ABCD-2345' }, eligible: true, pass: pass(), ...over,
});
const mountPass = () => renderPage(<MyQrPass />, { path: '/app/attendance/:eventId/pass', route: '/app/attendance/ev1/pass' });

beforeEach(() => {
  fakeSocket.reset(); navigateMock.mockReset(); vi.mocked(apiLib.saveBlob).mockReset();
  // restoreMocks resets vi.fn() implementations before every test, so they are (re)installed here.
  vi.mocked(QRCode.toCanvas).mockResolvedValue(undefined as never);
  vi.mocked(QRCode.toDataURL).mockResolvedValue('data:image/png;base64,AAAA' as never);
});

describe('QR pass page', () => {
  it('shows everything the pass must show: student, college, event, registration ID, status, date, venue and the QR', async () => {
    vi.spyOn(attendanceApi, 'myPass').mockResolvedValue(myPass() as never);
    mountPass();
    expect(await screen.findByRole('heading', { name: 'Hack Night' })).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getAllByText('Alpha College').length).toBeGreaterThan(0);
    expect(screen.getByTestId('pass-code')).toHaveTextContent('ABCD-2345');
    expect(screen.getByText('confirmed')).toBeInTheDocument();
    expect(screen.getByText('Main Auditorium')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /QR pass for Hack Night/ })).toBeInTheDocument();
  });

  it('never prints the secret token as text', async () => {
    vi.spyOn(attendanceApi, 'myPass').mockResolvedValue(myPass() as never);
    const { container } = mountPass();
    await screen.findByRole('img', { name: /QR pass/ });
    expect(container.textContent).not.toContain(TOKEN);
  });

  it('downloads the QR code as a PNG named after the event', async () => {
    vi.spyOn(attendanceApi, 'myPass').mockResolvedValue(myPass() as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: async () => new Blob(['x'], { type: 'image/png' }) }));
    mountPass();
    await userEvent.click(await screen.findByRole('button', { name: /download qr code/i }));
    await waitFor(() => expect(apiLib.saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'campusx-pass-hack-night.png'));
    vi.unstubAllGlobals();
  });

  it('creates the pass on first visit, then shows it', async () => {
    const get = vi.spyOn(attendanceApi, 'myPass').mockResolvedValueOnce(myPass({ pass: null }) as never).mockResolvedValue(myPass() as never);
    const issue = vi.spyOn(attendanceApi, 'issuePass').mockResolvedValue({ issued: 1 });
    mountPass();
    expect(await screen.findByRole('img', { name: /QR pass/ })).toBeInTheDocument();
    expect(issue).toHaveBeenCalledTimes(1);
    expect(issue).toHaveBeenCalledWith('ev1');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('shows a revoked pass without a QR code or download option', async () => {
    vi.spyOn(attendanceApi, 'myPass').mockResolvedValue(myPass({ pass: pass({ status: 'revoked', token: null, revokeReason: 'Disciplinary hold' }) }) as never);
    mountPass();
    expect(await screen.findByText('This pass has been revoked')).toBeInTheDocument();
    expect(screen.getByText(/Disciplinary hold/)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /QR pass/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /download/i })).not.toBeInTheDocument();
  });

  it('explains why there is no pass for a cancelled registration', async () => {
    vi.spyOn(attendanceApi, 'myPass').mockResolvedValue(myPass({ eligible: false, pass: null, registration: { id: 'r1', status: 'cancelled', code: null } }) as never);
    mountPass();
    expect(await screen.findByText('No pass available')).toBeInTheDocument();
    expect(screen.getByText(/registration is cancelled/i)).toBeInTheDocument();
  });

  it('shows an error state when the pass cannot be loaded', async () => {
    vi.spyOn(attendanceApi, 'myPass').mockRejectedValue(new apiLib.ApiError(404, 'NOT_FOUND', 'You are not registered for this event'));
    mountPass();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

const mine = {
  overall: { events: 2, sessionsHeld: 3, sessionsAttended: 2, percentage: 66.7 },
  items: [
    { registrationId: 'r1', event: { id: 'ev1', title: 'Hack Night', slug: 'hack-night', startAt: '2026-11-21T09:00:00Z', endAt: '2026-11-22T17:00:00Z', status: 'ongoing', venueName: 'Hall A' }, pass: { status: 'active', passCode: 'ABCD-2345', expiresAt: '2026-11-23T00:00:00Z' }, qrEnabled: true, sessionsHeld: 2, sessionsAttended: 2, percentage: 100,
      sessions: [{ sessionId: 's1', title: 'Day 1', dayNumber: 1, startAt: '2026-11-21T09:00:00Z', endAt: '2026-11-21T17:00:00Z', state: 'checked_out', checkedInAt: '2026-11-21T09:05:00Z', checkedOutAt: '2026-11-21T16:30:00Z', isLate: false },
                 { sessionId: 's2', title: 'Day 2', dayNumber: 2, startAt: '2026-11-22T09:00:00Z', endAt: '2026-11-22T17:00:00Z', state: 'checked_in', checkedInAt: '2026-11-22T09:40:00Z', checkedOutAt: null, isLate: true }] },
    { registrationId: 'r2', event: { id: 'ev2', title: 'Robo Race', slug: 'robo-race', startAt: '2026-10-01T09:00:00Z', endAt: '2026-10-01T17:00:00Z', status: 'completed', venueName: null }, pass: null, qrEnabled: false, sessionsHeld: 1, sessionsAttended: 0, percentage: 0,
      sessions: [{ sessionId: null, title: 'Event attendance', dayNumber: 1, startAt: '2026-10-01T09:00:00Z', endAt: '2026-10-01T17:00:00Z', state: 'absent', checkedInAt: null, checkedOutAt: null, isLate: false }] },
  ],
};

describe('student attendance portal', () => {
  it('shows overall attendance, event-wise and session-wise status, and passes only for events that can still use them', async () => {
    vi.spyOn(attendanceApi, 'mine').mockResolvedValue(mine as never);
    renderPage(<StudentAttendancePortal />, { path: '/app/attendance', route: '/app/attendance' });
    expect(await screen.findByText('66.7%')).toBeInTheDocument();
    expect(screen.getByText('2/3')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'My QR passes' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /show pass/i })).toHaveLength(1); // the completed event offers no pass
    expect(screen.getByText('Day 2')).toBeInTheDocument();
    expect(screen.getByText('Checked out')).toBeInTheDocument();
    expect(screen.getByText('Late')).toBeInTheDocument();
    expect(screen.getByText('Absent')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Hack Night attendance' })).toHaveAttribute('aria-valuenow', '100');
  });

  it('lists check-in history, newest first', async () => {
    vi.spyOn(attendanceApi, 'mine').mockResolvedValue(mine as never);
    renderPage(<StudentAttendancePortal />, { path: '/app/attendance', route: '/app/attendance' });
    await userEvent.click(await screen.findByRole('tab', { name: /History/ }));
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Day 2');
    expect(rows[1]).toHaveTextContent('Day 1');
  });

  it('downloads the personal report as PDF and CSV', async () => {
    vi.spyOn(attendanceApi, 'mine').mockResolvedValue(mine as never);
    const dl = vi.spyOn(attendanceApi, 'downloadMine').mockResolvedValue();
    renderPage(<StudentAttendancePortal />, { path: '/app/attendance', route: '/app/attendance' });
    await userEvent.click(await screen.findByRole('button', { name: /pdf report/i }));
    expect(dl).toHaveBeenCalledWith('pdf', expect.any(String));
    await userEvent.click(screen.getByRole('button', { name: /csv/i }));
    expect(dl).toHaveBeenCalledWith('csv', expect.any(String));
  });

  it('refreshes by itself when a notification arrives (e.g. you were just checked in)', async () => {
    const mineSpy = vi.spyOn(attendanceApi, 'mine').mockResolvedValue(mine as never);
    renderPage(<StudentAttendancePortal />, { path: '/app/attendance', route: '/app/attendance' });
    await screen.findByText('66.7%');
    fakeSocket.trigger('notification:new', { type: 'attendance_checkin', title: 'You are checked in', message: 'ok' });
    await waitFor(() => expect(mineSpy.mock.calls.length).toBeGreaterThan(1));
  });

  it('shows an empty state for a student with no events', async () => {
    vi.spyOn(attendanceApi, 'mine').mockResolvedValue({ items: [], overall: { events: 0, sessionsHeld: 0, sessionsAttended: 0, percentage: 0 } });
    renderPage(<StudentAttendancePortal />, { path: '/app/attendance', route: '/app/attendance' });
    expect(await screen.findByText('No events yet')).toBeInTheDocument();
  });
});

const note = (over: Record<string, unknown> = {}) => ({ id: 'n1', type: 'attendance_checkin', title: 'You are checked in', message: 'Your attendance for "Hack Night" was recorded.', link: '/app/attendance', readAt: null, createdAt: '2026-11-21T10:00:00Z', ...over });

describe('notification centre', () => {
  it('shows an unread badge, lists notifications and marks one read when opened', async () => {
    const list = vi.spyOn(notificationsApi, 'list').mockResolvedValue({ items: [note(), note({ id: 'n2', title: 'Older', readAt: '2026-11-20T00:00:00Z' })] as never, unread: 1 });
    const read = vi.spyOn(notificationsApi, 'read').mockResolvedValue({} as never);
    renderPage(<NotificationBell />);
    expect(await screen.findByTestId('unread-count')).toHaveTextContent('1');
    await userEvent.click(screen.getByRole('button', { name: /notifications, 1 unread/i }));
    await userEvent.click(await screen.findByText('You are checked in'));
    expect(read).toHaveBeenCalledWith('n1');
    expect(navigateMock).toHaveBeenCalledWith('/app/attendance');
    expect(list).toHaveBeenCalled();
  });

  it('marks everything read', async () => {
    vi.spyOn(notificationsApi, 'list').mockResolvedValue({ items: [note()] as never, unread: 1 });
    const all = vi.spyOn(notificationsApi, 'readAll').mockResolvedValue({} as never);
    renderPage(<NotificationBell />);
    await userEvent.click(await screen.findByRole('button', { name: /notifications, 1 unread/i }));
    await userEvent.click(await screen.findByRole('button', { name: /mark all read/i }));
    expect(all).toHaveBeenCalled();
  });

  it('refreshes when a live notification is pushed', async () => {
    const list = vi.spyOn(notificationsApi, 'list').mockResolvedValue({ items: [], unread: 0 });
    renderPage(<NotificationBell />);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    list.mockResolvedValue({ items: [note()] as never, unread: 1 });
    fakeSocket.trigger('notification:new', { title: 'You are checked in', message: 'x' });
    expect(await screen.findByTestId('unread-count')).toHaveTextContent('1');
  });

  it('shows an empty message when there is nothing', async () => {
    vi.spyOn(notificationsApi, 'list').mockResolvedValue({ items: [], unread: 0 });
    renderPage(<NotificationBell />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText(/all caught up/i)).toBeInTheDocument();
  });
});
