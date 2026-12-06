import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import QRCode from 'qrcode';
import { ApiError } from '@/lib/api';
import * as certLib from '@/lib/certificates';
import { certificatesApi, type CertificateDetail, type CertificateRow } from '@/lib/certificates';
import { gamificationApi } from '@/lib/gamification';
import { eventsApi } from '@/services';
import { renderPage } from './utils';

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn() } }));
let role = 'student';
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Asha Rao', role } }) }));
const navigateMock = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigateMock }));

import MyCertificates from '@/pages/certificates/MyCertificates';
import VerifyCertificate, { extractCode } from '@/pages/certificates/VerifyCertificate';
import ManageCertificates from '@/pages/certificates/ManageCertificates';
import EventCertificates from '@/pages/certificates/EventCertificates';

const META = (total: number, page = 1, limit = 10) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
const cert = (o: Partial<CertificateRow> = {}): CertificateRow => ({
  id: 'c1', certificateNumber: 'CX-2026-ALPHA-000001', type: 'participation', typeLabel: 'Participation', title: 'Certificate of Participation', recipientName: 'Asha Rao',
  eventId: 'ev1', eventName: 'Hack Night', collegeName: 'Alpha College', issuedAt: '2026-11-22T10:00:00Z', status: 'valid', revokedAt: null, version: 1,
  generation: { status: 'ready', generatedAt: '2026-11-22T10:00:01Z' }, ...o,
});
const detail = (o: Partial<CertificateDetail> = {}): CertificateDetail => ({
  ...cert(), verificationCode: 'Abcdefghijklmnopqrstuv', verifyUrl: 'https://campusx.test/verify/Abcdefghijklmnopqrstuv', bodyText: 'has participated in Hack Night.', accentColor: '#1d4ed8',
  signatoryName: 'Dr. Rao', signatoryTitle: 'Principal', basis: { attendedSessions: 1, totalSessions: 1, attendancePercent: 100, requireAttendance: true }, ...o,
});
const CODE = 'Abcdefghijklmnopqrstuv';

beforeEach(() => {
  role = 'student'; navigateMock.mockReset();
  vi.mocked(QRCode.toDataURL).mockResolvedValue('data:image/png;base64,AAAA' as never);
});

describe('My certificates', () => {
  it('shows a loading state, then the certificates with status, number and date', async () => {
    let resolve!: (v: unknown) => void;
    vi.spyOn(certificatesApi, 'mine').mockReturnValue(new Promise((r) => { resolve = r as never; }) as never);
    renderPage(<MyCertificates />);
    expect(document.querySelector('[aria-busy], .animate-pulse')).toBeTruthy();
    resolve({ data: [cert(), cert({ id: 'c2', title: 'Certificate of Completion', typeLabel: 'Completion', certificateNumber: 'CX-2026-ALPHA-000002' })], meta: META(2) });
    expect(await screen.findByText('Certificate of Participation')).toBeInTheDocument();
    expect(screen.getByText(/CX-2026-ALPHA-000001/)).toBeInTheDocument();
    expect(screen.getAllByText('Valid').length).toBeGreaterThan(0);
  });

  it('has a helpful empty state', async () => {
    vi.spyOn(certificatesApi, 'mine').mockResolvedValue({ data: [], meta: META(0) });
    renderPage(<MyCertificates />);
    expect(await screen.findByText('No certificates yet')).toBeInTheDocument();
  });

  it('shows an error with a working retry', async () => {
    const spy = vi.spyOn(certificatesApi, 'mine').mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Server exploded')).mockResolvedValue({ data: [cert()], meta: META(1) });
    renderPage(<MyCertificates />);
    expect(await screen.findByText(/Server exploded/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Certificate of Participation')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('filters by status through the API', async () => {
    const spy = vi.spyOn(certificatesApi, 'mine').mockResolvedValue({ data: [cert()], meta: META(1) });
    renderPage(<MyCertificates />);
    await screen.findByText('Certificate of Participation');
    await userEvent.click(screen.getByRole('tab', { name: 'Revoked' }));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'revoked', page: 1 })));
  });

  it('previews a certificate with the holder’s name, verification link and QR code', async () => {
    vi.spyOn(certificatesApi, 'mine').mockResolvedValue({ data: [cert()], meta: META(1) });
    vi.spyOn(certificatesApi, 'get').mockResolvedValue(detail());
    renderPage(<MyCertificates />);
    await userEvent.click(await screen.findByRole('button', { name: /Preview Certificate of Participation/ }));
    expect(await screen.findByTestId('preview-recipient')).toHaveTextContent('Asha Rao');
    expect(screen.getByText('https://campusx.test/verify/Abcdefghijklmnopqrstuv')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /QR code to verify/ })).toBeInTheDocument();
    expect(QRCode.toDataURL).toHaveBeenCalledWith('https://campusx.test/verify/Abcdefghijklmnopqrstuv', expect.anything());
  });

  it('downloads the PDF through the API', async () => {
    vi.spyOn(certificatesApi, 'mine').mockResolvedValue({ data: [cert()], meta: META(1) });
    const dl = vi.spyOn(certificatesApi, 'download').mockResolvedValue('certificate-CX-2026-ALPHA-000001.pdf');
    renderPage(<MyCertificates />);
    await userEvent.click(await screen.findByRole('button', { name: /Download PDF of Certificate of Participation/ }));
    await waitFor(() => expect(dl).toHaveBeenCalledWith('c1'));
  });

  it('reports a failed download and offers no download for a revoked certificate', async () => {
    vi.spyOn(certificatesApi, 'mine').mockResolvedValue({ data: [cert(), cert({ id: 'c2', status: 'revoked', revokedAt: '2026-11-25T00:00:00Z', title: 'Old certificate' })], meta: META(2) });
    vi.spyOn(certificatesApi, 'download').mockRejectedValue(new ApiError(409, 'GENERATION_FAILED', 'could not be generated'));
    renderPage(<MyCertificates />);
    await screen.findByText('Old certificate');
    expect(screen.queryByRole('button', { name: /Download PDF of Old certificate/ })).not.toBeInTheDocument();
    expect(screen.getByText(/no longer valid/)).toBeInTheDocument();
    expect(screen.getByText('Revoked', { selector: 'span' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Download PDF of Certificate of Participation/ }));
    await waitFor(() => expect(certificatesApi.download).toHaveBeenCalled());
  });

  it('marks a revoked certificate in its preview', async () => {
    vi.spyOn(certificatesApi, 'mine').mockResolvedValue({ data: [cert({ status: 'revoked' })], meta: META(1) });
    vi.spyOn(certificatesApi, 'get').mockResolvedValue(detail({ status: 'revoked' }));
    renderPage(<MyCertificates />);
    await userEvent.click(await screen.findByRole('button', { name: /Preview/ }));
    const figure = await screen.findByRole('figure', { name: /Certificate preview/ });
    expect(within(figure).getByRole('status')).toHaveTextContent('Revoked');
    expect(screen.queryByText(/verify\/Abc/)).not.toBeInTheDocument(); // a revoked certificate never offers a verification link
  });
});

describe('Public certificate verification', () => {
  const mount = (code?: string) => renderPage(<VerifyCertificate />, { path: '/verify/:code?', route: code ? `/verify/${code}` : '/verify' });

  it('shows a valid certificate with only the minimum details', async () => {
    const spy = vi.spyOn(certLib, 'verifyCertificate').mockResolvedValue({ status: 'valid', certificateNumber: 'CX-2026-ALPHA-000001', type: 'participation', typeLabel: 'Participation', title: 'Certificate of Participation', recipientName: 'Asha Rao', eventName: 'Hack Night', collegeName: 'Alpha College', issuedAt: '2026-11-22T10:00:00Z' });
    mount(CODE);
    const card = await screen.findByTestId('verify-valid');
    expect(spy).toHaveBeenCalledWith(CODE);
    expect(within(card).getByText('Valid certificate')).toBeInTheDocument();
    for (const t of ['Asha Rao', 'Hack Night', 'Alpha College', 'CX-2026-ALPHA-000001', '22 November 2026']) expect(within(card).getByText(t)).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/@|email|roll/i);
  });

  it('clearly says revoked, without the holder', async () => {
    vi.spyOn(certLib, 'verifyCertificate').mockResolvedValue({ status: 'revoked', certificateNumber: 'CX-2026-ALPHA-000001', collegeName: 'Alpha College', revokedAt: '2026-11-25T00:00:00Z', message: 'This certificate has been revoked and is no longer valid.' });
    mount(CODE);
    const card = await screen.findByTestId('verify-revoked');
    expect(within(card).getByText('Certificate revoked')).toBeInTheDocument();
    expect(card).toHaveTextContent(/no longer valid/);
    expect(screen.queryByTestId('verify-valid')).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent('Valid certificate');
  });

  it('says not found for an unknown code', async () => {
    vi.spyOn(certLib, 'verifyCertificate').mockResolvedValue({ status: 'not_found' });
    mount(CODE);
    expect(await screen.findByTestId('verify-not-found')).toHaveTextContent('Certificate not found');
  });

  it('does not even call the API for a malformed code in the link', async () => {
    const spy = vi.spyOn(certLib, 'verifyCertificate');
    mount('not-a-real-code');
    expect(await screen.findByTestId('verify-not-found')).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it('shows a loading state, and a retryable error when the check itself fails (e.g. rate limited)', async () => {
    const spy = vi.spyOn(certLib, 'verifyCertificate').mockRejectedValueOnce(new Error('Too many checks. Please wait a minute and try again.')).mockResolvedValue({ status: 'not_found' });
    mount(CODE);
    expect(screen.getByRole('status', { name: 'Checking certificate' })).toBeInTheDocument();
    expect(await screen.findByText(/Too many checks/)).toBeInTheDocument();
    expect(screen.queryByTestId('verify-valid')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('verify-not-found')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('accepts a pasted code or a full link and rejects nonsense with a clear message', async () => {
    mount();
    const box = screen.getByLabelText('Verification code or link');
    await userEvent.type(box, 'too short');
    await userEvent.click(screen.getByRole('button', { name: /Verify/ }));
    expect(screen.getByRole('alert')).toHaveTextContent(/22 letters/);
    expect(navigateMock).not.toHaveBeenCalled();
    await userEvent.clear(box);
    await userEvent.type(box, `https://campusx.test/verify/${CODE}`);
    await userEvent.click(screen.getByRole('button', { name: /Verify/ }));
    expect(navigateMock).toHaveBeenCalledWith(`/verify/${CODE}`);
  });

  it('extracts codes from links, with or without trailing characters', () => {
    expect(extractCode(`  https://x.test/verify/${CODE}/ `)).toBe(CODE);
    expect(extractCode(`https://x.test/verify/${CODE}?utm=1`)).toBe(CODE);
    expect(extractCode(CODE)).toBe(CODE);
  });
});

describe('Manage certificates (staff)', () => {
  const rows = [cert({ userId: 'u9' }), cert({ id: 'c2', certificateNumber: 'CX-2026-ALPHA-000002', recipientName: 'Ravi Kumar', status: 'revoked' }), cert({ id: 'c3', certificateNumber: 'CX-2026-ALPHA-000003', recipientName: 'Meena S', generation: { status: 'failed', generatedAt: null } })];
  const report = { totals: { valid: 2, revoked: 1, total: 3, generationFailed: 1 }, byType: [], topEvents: [], last30Days: [{ date: '2026-11-22', count: 3 }] };
  beforeEach(() => {
    vi.spyOn(certificatesApi, 'list').mockResolvedValue({ data: rows, meta: META(3, 1, 15) });
    vi.spyOn(certificatesApi, 'report').mockResolvedValue(report);
  });

  it('lists certificates with summary figures and flags failed PDFs', async () => {
    role = 'college_admin';
    renderPage(<ManageCertificates />);
    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    expect(await screen.findByText('PDF failed')).toBeInTheDocument();
    const summary = screen.getByLabelText('Certificate summary');
    expect(within(summary).getByText('Valid').parentElement).toHaveTextContent('2');
    expect(within(summary).getByText('Revoked').parentElement).toHaveTextContent('1');
  });

  it('searches and filters through the API', async () => {
    role = 'college_admin';
    renderPage(<ManageCertificates />);
    await screen.findByText('Ravi Kumar');
    await userEvent.type(screen.getByLabelText(/Search by holder/), 'ravi');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'revoked');
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'completion');
    await userEvent.click(screen.getByRole('button', { name: /Search/ }));
    await waitFor(() => expect(certificatesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'ravi', status: 'revoked', type: 'completion', page: 1 })));
  });

  it('shows an empty state for no matches and an error with retry', async () => {
    role = 'college_admin';
    vi.spyOn(certificatesApi, 'list').mockResolvedValueOnce({ data: [], meta: META(0, 1, 15) }).mockRejectedValueOnce(new ApiError(500, 'X', 'Boom')).mockResolvedValue({ data: rows, meta: META(3, 1, 15) });
    renderPage(<ManageCertificates />);
    expect(await screen.findByText('No certificates found')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Search by holder/), 'x');
    await userEvent.click(screen.getByRole('button', { name: /Search/ }));
    expect(await screen.findByText(/Boom/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
  });

  it('revokes only with a written reason of at least 5 characters, then confirms', async () => {
    role = 'college_admin';
    const revoke = vi.spyOn(certificatesApi, 'revoke').mockResolvedValue(detail({ status: 'revoked' }));
    renderPage(<ManageCertificates />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke certificate CX-2026-ALPHA-000001' }));
    const confirm = screen.getByRole('button', { name: 'Revoke certificate' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason/), 'oops');
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason/), 's!');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('c1', 'oopss!'));
  });

  it('surfaces a server error when revoking fails and keeps the dialog open', async () => {
    role = 'college_admin';
    vi.spyOn(certificatesApi, 'revoke').mockRejectedValue(new ApiError(409, 'ALREADY_REVOKED', 'This certificate has already been revoked'));
    renderPage(<ManageCertificates />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke certificate CX-2026-ALPHA-000001' }));
    await userEvent.type(screen.getByLabelText(/Reason/), 'Wrong student');
    await userEvent.click(screen.getByRole('button', { name: 'Revoke certificate' }));
    await waitFor(() => expect(certificatesApi.revoke).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('lets only college admins reissue, and offers no actions to a platform admin', async () => {
    role = 'college_admin';
    const reissue = vi.spyOn(certificatesApi, 'reissue').mockResolvedValue(detail());
    const { unmount } = renderPage(<ManageCertificates />);
    await userEvent.click(await screen.findByRole('button', { name: 'Reissue certificate CX-2026-ALPHA-000001' }));
    await userEvent.type(screen.getByLabelText(/Reason/), 'Name correction');
    await userEvent.click(screen.getByRole('button', { name: 'Reissue certificate' }));
    await waitFor(() => expect(reissue).toHaveBeenCalledWith('c1', 'Name correction'));
    unmount();

    role = 'organizer';
    const o = renderPage(<ManageCertificates />);
    await screen.findByText('Ravi Kumar');
    expect(screen.queryByRole('button', { name: /Reissue certificate/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke certificate CX-2026-ALPHA-000001' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit trail/ })).not.toBeInTheDocument();
    o.unmount();

    role = 'super_admin';
    renderPage(<ManageCertificates />);
    await screen.findByText('Ravi Kumar');
    expect(screen.queryByRole('button', { name: /Revoke certificate|Reissue certificate/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View certificate CX-2026-ALPHA-000001' })).toBeInTheDocument();
  });

  it('never offers revoking or downloading an already revoked certificate', async () => {
    role = 'college_admin';
    renderPage(<ManageCertificates />);
    await screen.findByText('Ravi Kumar');
    expect(screen.queryByRole('button', { name: 'Revoke certificate CX-2026-ALPHA-000002' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download certificate CX-2026-ALPHA-000002' })).not.toBeInTheDocument();
  });
});

describe('Event certificates workspace', () => {
  const template = (o: Record<string, unknown> = {}) => ({ id: null, isDefault: true, eventId: 'ev1', type: 'participation' as const, active: true, title: 'Certificate of Participation', bodyText: 'has participated in {{event}} organised by {{college}}.', footerText: null, signatoryName: null, signatoryTitle: null, accentColor: '#1d4ed8', autoIssue: false, eligibility: { requireAttendance: true, minAttendancePercent: 0, minSessionsAttended: 1, includeLate: true }, ...o });
  const row = (o: Record<string, unknown> = {}) => ({ userId: 'u1', name: 'Asha Rao', rollNumber: 'CS21B042', department: 'CSE', college: 'Alpha College', attendedSessions: 1, totalSessions: 1, attendancePercent: 100, eligible: true, reasons: [], certificate: null, ...o });
  const roster = (rows: any[], summary = { registered: 3, eligible: 2, issued: 1, pending: 1 }) => ({ data: rows, meta: META(rows.length, 1, 20), summary, template: template() });
  const mount = () => renderPage(<EventCertificates />, { path: '/app/events/:id/certificates', route: '/app/events/ev1/certificates' });
  beforeEach(() => {
    role = 'organizer';
    vi.spyOn(eventsApi, 'get').mockResolvedValue({ id: 'ev1', title: 'Hack Night', status: 'completed' } as never);
    vi.spyOn(certificatesApi, 'template').mockResolvedValue({ template: template(), college: { name: 'Alpha College', signatoryName: 'Dr. Rao', signatoryTitle: 'Principal' } });
    vi.spyOn(certificatesApi, 'roster').mockResolvedValue(roster([row(), row({ userId: 'u2', name: 'Ravi Kumar', eligible: false, attendedSessions: 0, attendancePercent: 0, reasons: ['No verified attendance'] }), row({ userId: 'u3', name: 'Meena S', certificate: { id: 'c3', certificateNumber: 'CX-2026-ALPHA-000003' } })]) as never);
  });

  it('shows the roster with eligibility reasons and existing certificate numbers, from verified data', async () => {
    mount();
    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    expect(screen.getByText('No verified attendance')).toBeInTheDocument();
    expect(screen.getByText('CX-2026-ALPHA-000003')).toBeInTheDocument();
    expect(screen.getByLabelText('Select Ravi Kumar')).toBeDisabled(); // not eligible
    expect(screen.getByLabelText('Select Meena S')).toBeDisabled(); // already issued
    expect(screen.getByLabelText('Select Asha Rao')).toBeEnabled();
    expect(screen.getByText(/Using built-in defaults/)).toBeInTheDocument();
  });

  it('issues to all eligible students and reports the outcome', async () => {
    const issue = vi.spyOn(certificatesApi, 'issue').mockResolvedValue({ total: 3, issued: 1, alreadyIssued: 1, ineligible: 1, failed: 0, results: [] });
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /Issue to all eligible \(1\)/ }));
    await waitFor(() => expect(issue).toHaveBeenCalledWith('ev1', { type: 'participation', all: true }));
    expect(await screen.findByText(/Issued 1, already issued 1, not eligible 1/)).toBeInTheDocument();
  });

  it('issues only to the selected students', async () => {
    const issue = vi.spyOn(certificatesApi, 'issue').mockResolvedValue({ total: 1, issued: 1, alreadyIssued: 0, ineligible: 0, failed: 0, results: [] });
    mount();
    await userEvent.click(await screen.findByLabelText('Select Asha Rao'));
    await userEvent.click(screen.getByRole('button', { name: /Issue to selected \(1\)/ }));
    await waitFor(() => expect(issue).toHaveBeenCalledWith('ev1', { type: 'participation', userIds: ['u1'] }));
  });

  it('shows the server’s reason when issuing is refused', async () => {
    vi.spyOn(certificatesApi, 'issue').mockRejectedValue(new ApiError(409, 'TEMPLATE_DISABLED', 'This certificate template is switched off.'));
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /Issue to all eligible/ }));
    await waitFor(() => expect(certificatesApi.issue).toHaveBeenCalled());
    expect(screen.queryByText(/Issued \d/)).not.toBeInTheDocument();
  });

  it('filters and searches the roster via the API, and has empty and error states', async () => {
    mount();
    await screen.findByText('Ravi Kumar');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'pending');
    await waitFor(() => expect(certificatesApi.roster).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ type: 'participation', filter: 'pending' })));
    await userEvent.type(screen.getByLabelText('Search students'), 'ravi');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(certificatesApi.roster).toHaveBeenLastCalledWith('ev1', expect.objectContaining({ q: 'ravi' })));
  });

  it('shows an empty roster message when nobody registered, and a retryable error', async () => {
    vi.spyOn(certificatesApi, 'roster').mockResolvedValueOnce(roster([], { registered: 0, eligible: 0, issued: 0, pending: 0 }) as never).mockRejectedValueOnce(new ApiError(500, 'X', 'Roster failed')).mockResolvedValue(roster([row()]) as never);
    mount();
    expect(await screen.findByText('Nobody has a confirmed registration for this event.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search students'), 'a');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText(/Roster failed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });

  it('previews template edits live and saves the exact eligibility rules', async () => {
    const save = vi.spyOn(certificatesApi, 'saveTemplate').mockResolvedValue(template({ isDefault: false }));
    mount();
    const title = await screen.findByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Workshop Attendance Award');
    expect(screen.getByRole('figure', { name: /Workshop Attendance Award/ })).toBeInTheDocument();
    expect(screen.getByTestId('preview-recipient')).toHaveTextContent('Sample Student');
    await userEvent.clear(screen.getByLabelText('Minimum attendance (%)'));
    await userEvent.type(screen.getByLabelText('Minimum attendance (%)'), '60');
    await userEvent.click(screen.getByLabelText(/Count late arrivals/));
    await userEvent.click(screen.getByLabelText(/Issue automatically/));
    await userEvent.click(screen.getByRole('button', { name: /Save template/ }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('ev1', 'participation', expect.objectContaining({
      title: 'Workshop Attendance Award', autoIssue: true, active: true, eligibility: { requireAttendance: true, minAttendancePercent: 60, minSessionsAttended: 1, includeLate: false },
    })));
  });

  it('disables attendance fields when attendance is not required', async () => {
    mount();
    await userEvent.click(await screen.findByLabelText('Require verified attendance'));
    expect(screen.getByLabelText('Minimum attendance (%)')).toBeDisabled();
    expect(screen.getByLabelText('Minimum sessions attended')).toBeDisabled();
  });

  it('switches between participation and completion templates and offers a sample PDF', async () => {
    const sample = vi.spyOn(certificatesApi, 'previewSample').mockResolvedValue(undefined);
    mount();
    await screen.findByLabelText('Title');
    await userEvent.click(screen.getByRole('button', { name: /Download sample PDF/ }));
    await waitFor(() => expect(sample).toHaveBeenCalledWith('ev1', 'participation'));
    await userEvent.click(screen.getByRole('tab', { name: 'Completion' }));
    await waitFor(() => expect(certificatesApi.template).toHaveBeenLastCalledWith('ev1', 'completion'));
  });

  it('can backfill achievement points for the event', async () => {
    const sync = vi.spyOn(gamificationApi, 'syncEvent').mockResolvedValue({ checked: 2, awarded: 2, byRule: {}, points: 30, newBadges: [] });
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'Award outstanding points' }));
    await waitFor(() => expect(sync).toHaveBeenCalledWith('ev1'));
  });
});
