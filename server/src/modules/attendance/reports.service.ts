import type { Request } from 'express';
import PDFDocument from 'pdfkit';
import { STATE_LABELS, percent, type AttendanceState, type ReportType } from '@campusx/shared';
import { AttendanceRecord } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { toCsv } from '../../utils/csv';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';
import { EXPORT_CAP, getAttendeeDetail, getSummary, myAttendance, rosterRows } from './summary.service';

interface Table { title: string; columns: { header: string; weight: number }[]; rows: (string | number)[][] }
const label = (s: string | null | undefined) => (s ? STATE_LABELS[s as AttendanceState] ?? s : '');

function fmt(d: unknown, tz = 'UTC'): string {
  if (!d) return '';
  const date = d instanceof Date ? d : new Date(d as string);
  if (isNaN(+date)) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
const safeTz = (tz?: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz || 'UTC'; } catch { return 'UTC'; } };

export function renderPdf(table: Table, subtitle: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30, bufferPages: true, info: { Title: table.title, Producer: 'CampusX' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const left = doc.page.margins.left, width = doc.page.width - left - doc.page.margins.right;
    const total = table.columns.reduce((a, c) => a + c.weight, 0);
    const widths = table.columns.map((c) => (c.weight / total) * width);
    const header = () => {
      let x = left; const y = doc.y;
      doc.rect(left, y - 2, width, 18).fill('#EEF2FF').fillColor('#1E1B4B').font('Helvetica-Bold').fontSize(8);
      table.columns.forEach((c, i) => { doc.text(c.header, x + 3, y + 2, { width: widths[i]! - 6, lineBreak: false, ellipsis: true }); x += widths[i]!; });
      doc.y = y + 20; doc.fillColor('#111827').font('Helvetica').fontSize(8);
    };
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#1E1B4B').text(table.title);
    doc.font('Helvetica').fontSize(9).fillColor('#4B5563').text(subtitle).moveDown(0.8);
    header();
    table.rows.forEach((row, ri) => {
      if (doc.y > doc.page.height - doc.page.margins.bottom - 24) { doc.addPage(); header(); }
      const y = doc.y; let x = left;
      if (ri % 2) doc.rect(left, y - 2, width, 14).fill('#F9FAFB').fillColor('#111827');
      row.forEach((cell, i) => { doc.text(String(cell ?? ''), x + 3, y, { width: widths[i]! - 6, lineBreak: false, ellipsis: true }); x += widths[i]!; });
      doc.y = y + 14;
    });
    if (!table.rows.length) doc.moveDown().fillColor('#6B7280').text('No records.');
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) { doc.switchToPage(range.start + i); doc.fillColor('#9CA3AF').fontSize(7).text(`Page ${i + 1} of ${range.count}  -  CampusX`, left, doc.page.height - 22, { width, align: 'right', lineBreak: false }); }
    doc.end();
  });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event';
async function deliver(table: Table, format: 'csv' | 'pdf', subtitle: string, base: string) {
  if (format === 'csv') return { filename: `${base}.csv`, contentType: 'text/csv; charset=utf-8', body: Buffer.from(toCsv(table.columns.map((c) => c.header), table.rows)) };
  return { filename: `${base}.pdf`, contentType: 'application/pdf', body: await renderPdf(table, subtitle) };
}

export interface ExportInput { type: ReportType; format: 'csv' | 'pdf'; sessionId?: string; registrationId?: string; tz?: string; includeEmail?: boolean }

/** Every report goes through `loadManaged` (tenant + event ownership) and the same query builders as the screens. */
export async function exportReport(auth: AuthContext, eventId: string, input: ExportInput, req: Request) {
  const event = await loadManaged(auth, eventId);
  if (input.includeEmail && auth.role !== 'college_admin') throw Errors.forbidden('Only college admins can include email addresses in exports');
  const tz = safeTz(input.tz);
  const f = (d: unknown) => fmt(d, tz);
  let table: Table;
  let count = 0;

  const rosterCols = (withEmail: boolean) => [
    { header: 'Name', weight: 4 }, ...(withEmail ? [{ header: 'Email', weight: 5 }] : []), { header: 'Roll no.', weight: 2.2 }, { header: 'College', weight: 4 }, { header: 'Department', weight: 3 },
  ];
  const rosterCells = (r: any, withEmail: boolean) => [r.name, ...(withEmail ? [r.email] : []), r.rollNumber ?? '', r.college ?? '', r.department ?? ''];

  switch (input.type) {
    case 'event': case 'late': case 'absentees': {
      const { rows } = await rosterRows(auth, event, { sessionId: input.sessionId, state: input.type === 'late' ? 'late' : undefined });
      const data = input.type === 'absentees' ? rows.filter((r) => r.sessionsAttended === 0 && ['absent', 'pending'].includes(r.state)) : rows;
      count = data.length;
      const title = { event: 'Event attendance report', late: 'Late arrivals report', absentees: 'Absentees report' }[input.type];
      table = {
        title,
        columns: [...rosterCols(!!input.includeEmail), { header: 'Status', weight: 2.5 }, { header: 'Late', weight: 1.2 }, { header: 'Sessions', weight: 1.5 }, { header: 'First check-in', weight: 3 }, { header: 'Last check-out', weight: 3 }, { header: 'Manual', weight: 1.3 }],
        rows: data.map((r) => [...rosterCells(r, !!input.includeEmail), label(r.state), r.isLate ? 'Yes' : '', r.sessionsAttended, f(r.firstCheckInAt), f(r.lastCheckOutAt), r.manuallyUpdated ? 'Yes' : '']),
      };
      break;
    }
    case 'college': case 'department': {
      const s = await getSummary(auth, eventId, { sessionId: input.sessionId });
      const data = input.type === 'college' ? s.byCollege : s.byDepartment; count = data.length;
      table = { title: input.type === 'college' ? 'College-wise attendance' : 'Department-wise attendance', columns: [{ header: input.type === 'college' ? 'College' : 'Department', weight: 6 }, { header: 'Registered', weight: 2 }, { header: 'Attended', weight: 2 }, { header: 'Late', weight: 1.5 }, { header: 'Attendance %', weight: 2 }], rows: data.map((r: any) => [r.name, r.registered, r.attended, r.late, `${r.percentage}%`]) };
      break;
    }
    case 'session': {
      const s = await getSummary(auth, eventId, {}); count = s.sessions.length;
      table = { title: 'Session-wise participation', columns: [{ header: 'Session', weight: 5 }, { header: 'Day', weight: 1 }, { header: 'Starts', weight: 3 }, { header: 'Registered', weight: 2 }, { header: 'Checked in', weight: 2 }, { header: 'Checked out', weight: 2 }, { header: 'Late', weight: 1.3 }, { header: 'Absent', weight: 1.5 }, { header: 'Pending', weight: 1.5 }, { header: '%', weight: 1.3 }], rows: s.sessions.map((r) => [r.title, r.dayNumber, f(r.startAt), r.registered, r.checkedIn, r.checkedOut, r.late, r.absent, r.pending, `${r.percentage}%`]) };
      break;
    }
    case 'records': {
      const recs = await AttendanceRecord.find({ eventId: event._id, ...(input.sessionId ? { sessionId: input.sessionId } : {}) }).sort({ checkedInAt: 1 }).limit(EXPORT_CAP).populate('userId', 'name email rollNumber').populate('sessionId', 'title');
      count = recs.length; const em = !!input.includeEmail;
      table = { title: 'Check-in / check-out timestamps', columns: [{ header: 'Name', weight: 4 }, ...(em ? [{ header: 'Email', weight: 5 }] : []), { header: 'Roll no.', weight: 2.2 }, { header: 'Session', weight: 4 }, { header: 'Status', weight: 2.2 }, { header: 'Check-in', weight: 3 }, { header: 'Check-out', weight: 3 }, { header: 'Late (min)', weight: 1.5 }, { header: 'Method', weight: 1.5 }, { header: 'Manual', weight: 1.3 }], rows: recs.map((r: any) => [r.userId?.name ?? '', ...(em ? [r.userId?.email ?? ''] : []), r.userId?.rollNumber ?? '', r.sessionId?.title ?? '', r.status === 'absent' || r.status === 'excused' ? label(r.status) : r.status === 'late' ? 'Late' : 'Present', f(r.checkedInAt), f(r.checkedOutAt), r.lateByMinutes || '', r.method, r.manuallyUpdated ? 'Yes' : '']) };
      break;
    }
    case 'student': {
      if (!input.registrationId) throw Errors.badRequest('registrationId is required for a student report');
      const d = await getAttendeeDetail(auth, eventId, input.registrationId); count = d.sessions.length;
      table = { title: `Student attendance: ${d.student.name}`, columns: [{ header: 'Session', weight: 5 }, { header: 'Status', weight: 2.5 }, { header: 'Check-in', weight: 3 }, { header: 'Check-out', weight: 3 }, { header: 'Late (min)', weight: 1.5 }, { header: 'Manual', weight: 1.3 }], rows: [...d.sessions.map((s) => [s.session.title, label(s.state), f(s.checkedInAt), f(s.checkedOutAt), s.lateByMinutes || '', s.manuallyUpdated ? 'Yes' : '']), ['Overall', `${d.attended}/${d.held} sessions (${d.percentage}%)`, '', '', '', '']] };
      break;
    }
    default: throw Errors.badRequest('Unknown report type');
  }
  const subtitle = `${event.title}  |  Generated ${f(new Date())} (${tz})  |  ${count} row${count === 1 ? '' : 's'}${count >= EXPORT_CAP ? ' (truncated)' : ''}`;
  await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.export', entityType: 'Event', entityId: event.id, metadata: { type: input.type, format: input.format, rows: count, includeEmail: !!input.includeEmail } });
  return deliver(table, input.format, subtitle, `attendance-${input.type}-${slug(event.title)}`);
}

/** A student's own report. Reads only their own records via `myAttendance`. */
export async function exportMyAttendance(auth: AuthContext, format: 'csv' | 'pdf', tzIn: string | undefined, req: Request) {
  const tz = safeTz(tzIn); const f = (d: unknown) => fmt(d, tz);
  const data = await myAttendance(auth);
  const rows = data.items.flatMap((e) => e.sessions.map((s) => [e.event.title, s.title, label(s.state), f(s.checkedInAt), f(s.checkedOutAt), s.isLate ? 'Yes' : '']));
  const table: Table = { title: `My attendance: ${auth.name}`, columns: [{ header: 'Event', weight: 5 }, { header: 'Session', weight: 4 }, { header: 'Status', weight: 2.5 }, { header: 'Check-in', weight: 3 }, { header: 'Check-out', weight: 3 }, { header: 'Late', weight: 1 }], rows };
  await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.export_own', entityType: 'User', entityId: auth.userId, metadata: { format, rows: rows.length } });
  const o = data.overall;
  return deliver(table, format, `Overall: ${o.sessionsAttended}/${o.sessionsHeld} sessions (${percent(o.sessionsAttended, o.sessionsHeld)}%)  |  Generated ${f(new Date())} (${tz})`, 'my-attendance');
}
