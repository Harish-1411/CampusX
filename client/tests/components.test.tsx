import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { StateBadge } from '@/components/attendance/StateBadge';
import { ScanFeedback } from '@/components/attendance/ScanFeedback';
import { CorrectionDialog } from '@/components/attendance/dialogs';
import { attendanceApi } from '@/lib/attendance';
import { newClient } from './utils';

const attendee = { registrationId: 'r1', userId: 'u1', name: 'Asha Rao', rollNumber: 'CS21B042', college: 'Alpha College', department: 'Computer Science', avatarUrl: null, passCode: 'ABCD-2345' };

describe('StateBadge', () => {
  it('shows the state label plus late and manual flags', () => {
    render(<StateBadge state="checked_in" late manual />);
    expect(screen.getByText('Checked in')).toBeInTheDocument();
    expect(screen.getByText('Late')).toBeInTheDocument();
    expect(screen.getByText('Manual')).toBeInTheDocument();
  });
  it.each([['pending', 'Not checked in'], ['checked_out', 'Checked out'], ['absent', 'Absent'], ['excused', 'Excused']] as const)('labels %s', (s, label) => {
    render(<StateBadge state={s} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe('ScanFeedback', () => {
  it('shows an empty prompt before any scan', () => {
    render(<ScanFeedback feedback={null} />);
    expect(screen.getByText('Waiting for the first scan.')).toBeInTheDocument();
  });
  it('shows a clear success with the attendee’s identity', () => {
    render(<ScanFeedback feedback={{ kind: 'success', mode: 'check_in', attendee, session: 'Day 1', late: false, replayed: false, at: 1 }} />);
    const box = screen.getByTestId('scan-feedback');
    expect(box).toHaveAttribute('data-kind', 'success');
    expect(screen.getByText('Checked in')).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText(/CS21B042/)).toBeInTheDocument();
  });
  it('flags late arrivals and check-outs distinctly', () => {
    const { rerender } = render(<ScanFeedback feedback={{ kind: 'success', mode: 'check_in', attendee, session: 'S', late: true, replayed: false, at: 1 }} />);
    expect(screen.getByText('Checked in (late)')).toBeInTheDocument();
    rerender(<ScanFeedback feedback={{ kind: 'success', mode: 'check_out', attendee, session: 'S', late: false, replayed: false, at: 2 }} />);
    expect(screen.getByText('Checked out')).toBeInTheDocument();
  });
  it('distinguishes a duplicate (warning) from an invalid pass (error) in text and data-kind', () => {
    const { rerender } = render(<ScanFeedback feedback={{ kind: 'warning', code: 'DUPLICATE_CHECK_IN', title: 'Already checked in', message: 'First checked in at 10:02.', attendee, at: 1 }} />);
    expect(screen.getByTestId('scan-feedback')).toHaveAttribute('data-kind', 'warning');
    expect(screen.getByText('Already checked in')).toBeInTheDocument();
    expect(screen.getByText('First checked in at 10:02.')).toBeInTheDocument();
    rerender(<ScanFeedback feedback={{ kind: 'error', code: 'INVALID_PASS', title: 'Not a valid CampusX pass', message: 'This pass is not recognised', at: 2 }} />);
    expect(screen.getByTestId('scan-feedback')).toHaveAttribute('data-kind', 'error');
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument(); // nothing about unknown owners
  });
});

describe('CorrectionDialog', () => {
  const target = { attendanceId: 'a1', name: 'Asha Rao', sessionTitle: 'Day 1', status: 'late', checkedInAt: '2026-11-21T09:40:00Z', checkedOutAt: null };
  const open = () => render(<QueryClientProvider client={newClient()}><CorrectionDialog eventId="ev1" target={target} onClose={() => undefined} /></QueryClientProvider>);

  it('cannot be saved without a reason of at least 5 characters', async () => {
    open();
    const save = screen.getByRole('button', { name: 'Save correction' });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason/), 'abc');
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason/), 'de');
    expect(save).toBeEnabled();
  });

  it('sends only what changed, together with the reason', async () => {
    const spy = vi.spyOn(attendanceApi, 'correct').mockResolvedValue({});
    open();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'present');
    await userEvent.type(screen.getByLabelText(/Reason/), 'Scanner clock was wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Save correction' }));
    expect(spy).toHaveBeenCalledWith('a1', { reason: 'Scanner clock was wrong', status: 'present' });
  });

  it('hides time fields for absent records', async () => {
    open();
    expect(screen.getByLabelText('Checked in at')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'absent');
    expect(screen.queryByLabelText('Checked in at')).not.toBeInTheDocument();
  });
});
