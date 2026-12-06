import { Suspense, lazy, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Radio, ScanLine, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, StatCard } from '@/components/common';
import { StateBadge } from '@/components/attendance/StateBadge';
import { useAttendanceLive } from '@/hooks/useAttendanceLive';
import { attendanceApi, browserTz, type BreakdownRow } from '@/lib/attendance';
import { fmtTime } from '@/lib/events';
import { useAttendanceEvent } from './AttendanceLayout';

const AttendanceChart = lazy(() => import('@/components/attendance/AttendanceChart'));

function Breakdown({ title, rows, empty }: { title: string; rows: BreakdownRow[]; empty: string }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        {rows.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p> : (
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.id ?? r.name}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-medium">{r.name}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{r.attended}/{r.registered} · {r.percentage}%</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={r.percentage} aria-valuemin={0} aria-valuemax={100} aria-label={`${r.name} attendance`}>
                  <div className="h-full rounded-full bg-primary" style={{ width: `${r.percentage}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export default function AttendanceDashboard() {
  const event = useAttendanceEvent();
  const [sessionId, setSessionId] = useState('');
  const { connected, liveRefetch } = useAttendanceLive(event.id);
  const sessions = useQuery({ queryKey: ['attendance', event.id, 'sessions'], queryFn: () => attendanceApi.sessions(event.id) });
  const q = useQuery({
    queryKey: ['attendance', event.id, 'summary', sessionId],
    queryFn: () => attendanceApi.summary(event.id, { sessionId: sessionId || undefined, tz: browserTz() }),
    refetchInterval: liveRefetch,
  });

  const live = (
    <Badge variant={connected ? 'success' : 'warning'} className="h-fit gap-1.5" title={connected ? 'Updates appear instantly' : 'Live connection is down. Refreshing every 15 seconds.'}>
      {connected ? <Radio className="h-3 w-3" aria-hidden /> : <WifiOff className="h-3 w-3" aria-hidden />}{connected ? 'Live' : 'Reconnecting…'}
    </Badge>
  );

  if (q.isLoading) return <div className="space-y-4" aria-busy="true"><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div><Skeleton className="h-72" /></div>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const s = q.data!;
  const t = s.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          {live}
          {sessions.data && sessions.data.length > 1 && (
            <Select aria-label="Session" className="h-9 w-auto min-w-48" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
              <option value="">All sessions</option>
              {sessions.data.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
            </Select>
          )}
          <span className="text-xs text-muted-foreground">Updated {fmtTime(s.generatedAt)}</span>
        </div>
        <Button asChild><Link to="scan"><ScanLine className="h-4 w-4" /> Open scanner</Link></Button>
      </div>

      {event.status !== 'ongoing' && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          {event.status === 'completed' || event.status === 'results_published' || event.status === 'certificates_issued'
            ? 'This event is over. Figures are final; corrections are still possible until results are published.'
            : 'Check-in opens once the event is marked as ongoing. You can do that from the Scanner tab.'}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Registered" value={t.registered} hint="Confirmed participants" />
        <StatCard label="Checked in" value={t.checkedIn} hint={`${t.currentlyInside} currently inside`} />
        <StatCard label="Checked out" value={t.checkedOut} />
        <StatCard label="Attendance" value={`${t.percentage}%`} hint={sessions.data && sessions.data.length > 1 ? `${t.sessionParticipationPercentage}% of all session slots` : undefined} />
        <StatCard label="Pending" value={t.pending} hint="Not checked in yet" />
        <StatCard label="Late" value={t.late} />
        <StatCard label="Absent" value={t.absent} hint={s.finalized ? 'Sessions have ended' : 'Counted after sessions end'} />
        <StatCard label="Manually updated" value={t.manuallyUpdated} hint={t.excused ? `${t.excused} excused` : undefined} />
      </div>

      <Card>
        <CardHeader><CardTitle>Attendance over time</CardTitle></CardHeader>
        <CardContent>
          {s.timeline.length === 0 ? <EmptyState title="No check-ins yet" description="The chart fills in as people are scanned." /> : (
            <Suspense fallback={<Skeleton className="h-72" />}><AttendanceChart timeline={s.timeline} binMinutes={s.binMinutes} /></Suspense>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Breakdown title="College-wise attendance" rows={s.byCollege} empty="No registrations yet." />
        <Breakdown title="Department-wise attendance" rows={s.byDepartment} empty="No registrations yet." />
      </div>

      {s.sessions.length > 1 && (
        <Card>
          <CardHeader><CardTitle>Sessions</CardTitle></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y bg-secondary/60 text-left text-xs text-muted-foreground"><tr>{['Session', 'Day', 'Checked in', 'Checked out', 'Late', 'Absent', '%'].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody>{s.sessions.map((x) => (
                <tr key={x.id} className="border-b last:border-0"><td className="px-4 py-2.5 font-medium">{x.title}</td><td className="px-4 py-2.5">{x.dayNumber}</td><td className="px-4 py-2.5 tabular-nums">{x.checkedIn}/{x.registered}</td><td className="px-4 py-2.5 tabular-nums">{x.checkedOut}</td><td className="px-4 py-2.5 tabular-nums">{x.late}</td><td className="px-4 py-2.5 tabular-nums">{x.absent}</td><td className="px-4 py-2.5 tabular-nums">{x.percentage}%</td></tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Recent activity</CardTitle></CardHeader>
        <CardContent>
          {s.recentActivity.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Nothing yet. Scan a pass to see it here instantly.</p> : (
            <ul className="divide-y" aria-live="polite">
              {s.recentActivity.map((r) => (
                <li key={`${r.id}-${r.at}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0"><p className="truncate font-medium">{r.name}</p><p className="truncate text-xs text-muted-foreground">{[r.rollNumber, r.session].filter(Boolean).join(' · ')}</p></div>
                  <div className="flex items-center gap-3"><StateBadge state={r.state} late={r.isLate} manual={r.manuallyUpdated} /><time className="text-xs tabular-nums text-muted-foreground" dateTime={r.at}>{fmtTime(r.at)}</time></div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
