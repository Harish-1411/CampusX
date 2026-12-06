import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { LogIn, LogOut, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, ErrorState, Pagination, TableSkeleton } from '@/components/common';
import { ManualActionDialog } from '@/components/attendance/dialogs';
import { StateBadge } from '@/components/attendance/StateBadge';
import { useAttendanceLive } from '@/hooks/useAttendanceLive';
import { useDebounced } from '@/hooks/useDebounced';
import { attendanceApi, type RosterRow } from '@/lib/attendance';
import { fmtTime } from '@/lib/events';
import { useAttendanceEvent } from './AttendanceLayout';

const FILTERS = [['', 'All attendees'], ['pending', 'Not checked in'], ['checked_in', 'Checked in'], ['checked_out', 'Checked out'], ['late', 'Late'], ['absent', 'Absent'], ['excused', 'Excused'], ['manual', 'Manually updated']] as const;

export default function AttendeeManagement() {
  const event = useAttendanceEvent();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [collegeId, setCollegeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [manual, setManual] = useState<{ row: RosterRow; mode: 'check_in' | 'check_out' } | null>(null);
  const debounced = useDebounced(search);
  const { liveRefetch } = useAttendanceLive(event.id);

  const sessions = useQuery({ queryKey: ['attendance', event.id, 'sessions'], queryFn: () => attendanceApi.sessions(event.id) });
  const summary = useQuery({ queryKey: ['attendance', event.id, 'summary', ''], queryFn: () => attendanceApi.summary(event.id) });
  const params = { page, limit: 25, state: state || undefined, search: debounced || undefined, sessionId: sessionId || undefined, collegeId: collegeId || undefined, departmentId: departmentId || undefined };
  const q = useQuery({ queryKey: ['attendance', event.id, 'roster', params], queryFn: () => attendanceApi.roster(event.id, params), placeholderData: keepPreviousData, refetchInterval: liveRefetch });
  const reset = (fn: (v: string) => void) => (e: { target: { value: string } }) => { fn(e.target.value); setPage(1); };
  const canAct = event.status === 'ongoing';

  return (
    <>
      <Card>
        <div className="grid gap-3 border-b p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input className="pl-9" aria-label="Search attendees" placeholder="Search name, email, roll number or pass code" value={search} onChange={reset(setSearch)} maxLength={100} />
          </div>
          <Select aria-label="Status" value={state} onChange={reset(setState)}>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          {sessions.data && sessions.data.length > 1 && <Select aria-label="Session" value={sessionId} onChange={reset(setSessionId)}><option value="">All sessions</option>{sessions.data.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</Select>}
          {summary.data && summary.data.byCollege.length > 1 && <Select aria-label="College" value={collegeId} onChange={reset(setCollegeId)}><option value="">All colleges</option>{summary.data.byCollege.map((c) => <option key={c.id ?? 'none'} value={c.id ?? 'none'}>{c.name}</option>)}</Select>}
          {summary.data && summary.data.byDepartment.length > 1 && <Select aria-label="Department" value={departmentId} onChange={reset(setDepartmentId)}><option value="">All departments</option>{summary.data.byDepartment.map((c) => <option key={c.id ?? 'none'} value={c.id ?? 'none'}>{c.name}</option>)}</Select>}
        </div>

        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
          <EmptyState title="No attendees match" description={debounced || state ? 'Try clearing the search or filters.' : 'Nobody has registered for this event yet.'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-secondary/60 text-left text-xs text-muted-foreground"><tr>
                <th className="px-4 py-2.5 font-semibold">Attendee</th><th className="hidden px-4 py-2.5 font-semibold md:table-cell">College · Department</th><th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="hidden px-4 py-2.5 font-semibold lg:table-cell">First check-in</th><th className="hidden px-4 py-2.5 font-semibold lg:table-cell">QR pass</th><th className="px-4 py-2.5 text-right font-semibold">Actions</th></tr></thead>
              <tbody>
                {q.data!.data.map((r) => (
                  <tr key={r.registrationId} className="border-b last:border-0 hover:bg-secondary/40">
                    <td className="px-4 py-3"><Link to={r.registrationId} className="font-medium hover:text-primary hover:underline">{r.name}</Link><p className="text-xs text-muted-foreground">{r.rollNumber ?? r.email}{r.team ? ` · Team ${r.team}` : ''}</p></td>
                    <td className="hidden px-4 py-3 md:table-cell"><p>{r.college ?? '—'}</p><p className="text-xs text-muted-foreground">{r.department ?? '—'}</p></td>
                    <td className="px-4 py-3"><StateBadge state={r.state} late={r.isLate} manual={r.manuallyUpdated} />{r.sessionsAttended > 1 && <p className="mt-1 text-xs text-muted-foreground">{r.sessionsAttended} sessions</p>}</td>
                    <td className="hidden px-4 py-3 tabular-nums lg:table-cell">{r.firstCheckInAt ? fmtTime(r.firstCheckInAt) : '—'}</td>
                    <td className="hidden px-4 py-3 lg:table-cell">{r.pass ? <Badge variant={r.pass.status === 'active' ? 'success' : 'danger'}>{r.pass.status === 'active' ? 'Active' : 'Revoked'}</Badge> : <Badge variant="muted">Not issued</Badge>}</td>
                    <td className="px-4 py-3"><div className="flex justify-end gap-1.5">
                      {canAct && (r.state === 'pending' || r.state === 'absent' || r.state === 'excused') && <Button size="sm" variant="outline" onClick={() => setManual({ row: r, mode: 'check_in' })}><LogIn className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">Check in</span></Button>}
                      {canAct && r.state === 'checked_in' && <Button size="sm" variant="outline" onClick={() => setManual({ row: r, mode: 'check_out' })}><LogOut className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">Check out</span></Button>}
                      <Button asChild size="sm" variant="ghost"><Link to={r.registrationId}>Details</Link></Button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={q.data?.meta} onPage={setPage} />
      </Card>
      {manual && sessions.data && <ManualActionDialog eventId={event.id} mode={manual.mode} person={{ registrationId: manual.row.registrationId, name: manual.row.name }} sessions={sessions.data} defaultSessionId={sessionId || undefined} onClose={() => setManual(null)} />}
    </>
  );
}
