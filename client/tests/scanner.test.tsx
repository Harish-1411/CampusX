import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { attendanceApi } from '@/lib/attendance';
import { eventsApi } from '@/services';
import { fakeSocket } from './fakeSocket';
import { EVENT, SUMMARY, renderPage } from './utils';

vi.mock('@/lib/socket', async () => { const m = await import('./fakeSocket'); return { acquireSocket: () => m.fakeSocket, releaseSocket: () => undefined }; });
// The real camera is exercised in camera.test.tsx; here a stub "scans" a code when its button is pressed.
vi.mock('@/components/attendance/CameraScanner', () => ({
  CameraScanner: ({ onDecode }: { onDecode: (t: string) => void }) => <button onClick={() => onDecode('cx1.' + 'A'.repeat(43))}>simulate scan</button>,
}));
import ScannerPage from '@/pages/attendance/ScannerPage';

const attendee = { registrationId: 'r1', userId: 'u1', name: 'Asha Rao', rollNumber: 'CS21B042', college: 'Alpha College', department: 'Computer Science', avatarUrl: null, passCode: 'ABCD-2345' };
const record = { id: 'a1', sessionId: 's1', status: 'present', state: 'checked_in', method: 'qr', checkOutMethod: null, checkedInAt: '2026-11-21T10:00:00Z', checkedOutAt: null, isLate: false, lateByMinutes: 0, manuallyUpdated: false } as const;
const ok = (mode: 'check_in' | 'check_out' = 'check_in') => ({ result: 'success' as const, mode, attendee, session: { id: 's1', title: 'Day 1' }, record: { ...record } });
const sessions = [{ id: 's1', title: 'Day 1', status: 'scheduled', isDefault: true, dayNumber: 1, phase: 'open', recordCount: 0 } as never];

const page = (status = 'ongoing') => renderPage(<ScannerPage />, { outlet: { event: { ...EVENT, status } } });
beforeEach(() => {
  fakeSocket.reset();
  vi.spyOn(attendanceApi, 'sessions').mockResolvedValue(sessions);
  vi.spyOn(attendanceApi, 'summary').mockResolvedValue(SUMMARY({}, { checkedIn: 4, registered: 10 }) as never);
});

describe('scanner page', () => {
  it('records a check-in and shows the attendee with a clear success message', async () => {
    const scan = vi.spyOn(attendanceApi, 'scan').mockResolvedValue(ok());
    page();
    await userEvent.click(await screen.findByText('simulate scan'));
    const box = await screen.findByTestId('scan-feedback');
    expect(box).toHaveAttribute('data-kind', 'success');
    expect(within(box).getByText('Checked in')).toBeInTheDocument();
    expect(within(box).getByText('Asha Rao')).toBeInTheDocument();
    expect(scan).toHaveBeenCalledWith('ev1', expect.objectContaining({ token: 'cx1.' + 'A'.repeat(43), mode: 'check_in', clientScanId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) }));
  });

  it('switches to check-out mode', async () => {
    const scan = vi.spyOn(attendanceApi, 'scan').mockResolvedValue(ok('check_out'));
    page();
    await userEvent.click(screen.getByRole('button', { name: /^Check out$/ }));
    expect(screen.getByRole('button', { name: /^Check out$/ })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(await screen.findByText('simulate scan'));
    await screen.findByText('Checked out');
    expect(scan).toHaveBeenCalledWith('ev1', expect.objectContaining({ mode: 'check_out' }));
  });

  it('shows duplicate scans as a warning with who and when, not as a success', async () => {
    vi.spyOn(attendanceApi, 'scan').mockRejectedValue(new ApiError(409, 'DUPLICATE_CHECK_IN', 'Already checked in for this session', { attendee, record }));
    page();
    await userEvent.click(await screen.findByText('simulate scan'));
    const box = await screen.findByTestId('scan-feedback');
    expect(box).toHaveAttribute('data-kind', 'warning');
    expect(within(box).getByText('Already checked in')).toBeInTheDocument();
    expect(within(box).getByText(/First checked in at/)).toBeInTheDocument();
    expect(within(box).getByText('Asha Rao')).toBeInTheDocument();
  });

  it.each([
    ['INVALID_PASS', 422, 'Not a valid CampusX pass'],
    ['WRONG_EVENT', 422, 'This pass is for a different event'],
    ['PASS_REVOKED', 422, 'Pass revoked'],
    ['PASS_EXPIRED', 422, 'Pass expired'],
    ['CHECKIN_CLOSED', 409, 'Check-in has closed'],
    ['RATE_LIMITED', 429, 'Too many scans. Slow down a moment.'],
  ])('shows %s as an error', async (code, status, title) => {
    vi.spyOn(attendanceApi, 'scan').mockRejectedValue(new ApiError(status, code, 'server message'));
    page();
    await userEvent.click(await screen.findByText('simulate scan'));
    const box = await screen.findByTestId('scan-feedback');
    expect(box).toHaveAttribute('data-kind', 'error');
    expect(within(box).getByText(title)).toBeInTheDocument();
  });

  it('asks the organizer to pick a session when several are open', async () => {
    vi.spyOn(attendanceApi, 'scan').mockRejectedValue(new ApiError(409, 'SESSION_REQUIRED', 'Several sessions', { sessions: [] }));
    page();
    await userEvent.click(await screen.findByText('simulate scan'));
    expect(await screen.findByText(/Pick the session above/)).toBeInTheDocument();
  });

  it('ignores a second code while the first is still being verified', async () => {
    let release!: (v: ReturnType<typeof ok>) => void;
    const scan = vi.spyOn(attendanceApi, 'scan').mockReturnValue(new Promise((r) => { release = r; }));
    page();
    const btn = await screen.findByText('simulate scan');
    await userEvent.click(btn); await userEvent.click(btn);
    expect(scan).toHaveBeenCalledTimes(1);
    release(ok());
    await screen.findByText('Checked in');
  });

  it('shows the live count and updates it when another scanner checks someone in', async () => {
    const summary = vi.mocked(attendanceApi.summary);
    page();
    await waitFor(() => expect(screen.getByTestId('live-count')).toHaveTextContent('4'));
    summary.mockResolvedValue(SUMMARY({}, { checkedIn: 5, registered: 10 }) as never);
    fakeSocket.trigger('attendance:update', { type: 'check_in', eventId: 'ev1', sessionId: 's1', at: new Date().toISOString(), attendee: { registrationId: 'r9', name: 'Ravi', state: 'checked_in', isLate: false, method: 'qr' } });
    await waitFor(() => expect(screen.getByTestId('live-count')).toHaveTextContent('5'), { timeout: 3000 });
  });

  it('offers to start an event that has not started, and then opens check-in', async () => {
    const start = vi.spyOn(eventsApi, 'transition').mockResolvedValue({} as never);
    page('published');
    expect(await screen.findByText(/check-in is closed/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /mark event as ongoing/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as ongoing' }));
    await waitFor(() => expect(start).toHaveBeenCalledWith('ev1', 'start'));
  });

  it('does not offer a start button for events that cannot be started', async () => {
    page('completed');
    expect(await screen.findByText(/only available while the event is ongoing/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark event as ongoing/i })).not.toBeInTheDocument();
  });

  it('supports manual lookup and a reasoned manual check-in as a fallback', async () => {
    const lookup = vi.spyOn(attendanceApi, 'lookup').mockResolvedValue([{ ...attendee, passStatus: 'active', state: 'pending' }]);
    const manual = vi.spyOn(attendanceApi, 'manual').mockResolvedValue(ok());
    page();
    await userEvent.type(screen.getByLabelText(/Pass code, registration ID/), 'ABCD2345');
    await userEvent.click(screen.getByRole('button', { name: /find/i }));
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(lookup).toHaveBeenCalledWith('ev1', 'ABCD2345', undefined);
    await userEvent.click(within(screen.getByText('Asha Rao').closest('li')!).getByRole('button', { name: 'Check in' }));
    const dialog = await screen.findByRole('dialog');
    const reason = within(dialog).getByLabelText(/Reason/);
    expect(reason).toHaveValue('Manual entry at the gate (QR unavailable)');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(manual).toHaveBeenCalledWith('ev1', 'check_in', { registrationId: 'r1', reason: 'Manual entry at the gate (QR unavailable)', sessionId: 's1' }));
  });

  it('says so when nobody matches the lookup', async () => {
    vi.spyOn(attendanceApi, 'lookup').mockResolvedValue([]);
    page();
    await userEvent.type(screen.getByLabelText(/Pass code, registration ID/), 'nobody');
    await userEvent.click(screen.getByRole('button', { name: /find/i }));
    expect(await screen.findByText(/No confirmed participant matches/)).toBeInTheDocument();
  });
});
