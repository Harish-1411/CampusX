import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Clock, Download, FileSpreadsheet, FileText, Layers, School, UserX, Users } from 'lucide-react';
import type { ReportType } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { attendanceApi, browserTz } from '@/lib/attendance';
import { useAttendanceEvent } from './AttendanceLayout';

const REPORTS: { type: Exclude<ReportType, 'student'>; title: string; text: string; icon: typeof Users; sessionFilter: boolean }[] = [
  { type: 'event', title: 'Event attendance', text: 'Every participant with status, sessions attended and first/last timestamps.', icon: Users, sessionFilter: true },
  { type: 'records', title: 'Check-in / check-out log', text: 'One row per attendance record with exact timestamps, method and edits.', icon: Clock, sessionFilter: true },
  { type: 'session', title: 'Session-wise participation', text: 'Check-ins, check-outs, late and absent counts for each session.', icon: Layers, sessionFilter: false },
  { type: 'college', title: 'College-wise', text: 'Registered vs attended for each participating college.', icon: School, sessionFilter: true },
  { type: 'department', title: 'Department-wise', text: 'Registered vs attended for each department.', icon: Layers, sessionFilter: true },
  { type: 'late', title: 'Late arrivals', text: 'Participants who checked in after the late threshold.', icon: Clock, sessionFilter: true },
  { type: 'absentees', title: 'Absentees', text: 'Registered participants with no attendance recorded.', icon: UserX, sessionFilter: true },
];

export default function AttendanceReports() {
  const event = useAttendanceEvent();
  const { user } = useAuth();
  const [sessionId, setSessionId] = useState('');
  const [includeEmail, setIncludeEmail] = useState(false);
  const sessions = useQuery({ queryKey: ['attendance', event.id, 'sessions'], queryFn: () => attendanceApi.sessions(event.id) });
  const dl = useMutation({
    mutationFn: (v: { type: ReportType; format: 'csv' | 'pdf'; useSession: boolean }) => attendanceApi.download(event.id, { type: v.type, format: v.format, tz: browserTz(), sessionId: v.useSession && sessionId ? sessionId : undefined, includeEmail: includeEmail ? 'true' : undefined }),
    onSuccess: () => toast.success('Report downloaded'),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const busy = (type: string, format: string) => dl.isPending && dl.variables?.type === type && dl.variables?.format === format;
  const isAdmin = user?.role === 'college_admin';

  return (
    <div className="space-y-5">
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          {sessions.data && sessions.data.length > 1 && <Select aria-label="Limit reports to a session" className="w-auto min-w-52" value={sessionId} onChange={(e) => setSessionId(e.target.value)}><option value="">All sessions</option>{sessions.data.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</Select>}
          {isAdmin && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={includeEmail} onChange={(e) => setIncludeEmail(e.target.checked)} /> Include email addresses</label>}
        </div>
        <p className="text-xs text-muted-foreground">Times use your timezone ({browserTz()}). Exports contain only this event’s data.</p>
      </Card>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {REPORTS.map((r) => (
          <Card key={r.type} className="flex flex-col p-5">
            <r.icon className="h-6 w-6 text-primary" aria-hidden />
            <h3 className="mt-3 font-display text-base font-semibold">{r.title}</h3>
            <p className="mt-1 flex-1 text-sm text-muted-foreground">{r.text}</p>
            <div className="mt-4 flex gap-2">
              <Button size="sm" variant="outline" loading={busy(r.type, 'csv')} disabled={dl.isPending} onClick={() => dl.mutate({ type: r.type, format: 'csv', useSession: r.sessionFilter })}><FileSpreadsheet className="h-4 w-4" /> CSV</Button>
              <Button size="sm" variant="outline" loading={busy(r.type, 'pdf')} disabled={dl.isPending} onClick={() => dl.mutate({ type: r.type, format: 'pdf', useSession: r.sessionFilter })}><FileText className="h-4 w-4" /> PDF</Button>
            </div>
          </Card>
        ))}
        <Card className="flex flex-col border-dashed p-5">
          <Download className="h-6 w-6 text-muted-foreground" aria-hidden />
          <h3 className="mt-3 font-display text-base font-semibold">Student report</h3>
          <p className="mt-1 text-sm text-muted-foreground">Open any person from the Attendees tab and download their personal attendance report as a PDF.</p>
        </Card>
      </div>
    </div>
  );
}
