import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { FileSpreadsheet, FileText, QrCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, PageHeader, StatCard, TableSkeleton } from '@/components/common';
import { StateBadge } from '@/components/attendance/StateBadge';
import { useAuth } from '@/features/auth/AuthContext';
import { acquireSocket, releaseSocket } from '@/lib/socket';
import { errorMessage } from '@/lib/api';
import { attendanceApi, browserTz } from '@/lib/attendance';
import { fmtDateTime, fmtRange } from '@/lib/events';
import { cn } from '@/lib/utils';
import { useEffect } from 'react';

export default function StudentAttendancePortal() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'events' | 'history'>('events');
  const q = useQuery({ queryKey: ['my-attendance'], queryFn: attendanceApi.mine });
  const dl = useMutation({ mutationFn: (f: 'csv' | 'pdf') => attendanceApi.downloadMine(f, browserTz()), onError: (e) => toast.error(errorMessage(e)) });

  // A check-in happening right now updates this screen without a refresh.
  useEffect(() => {
    const s = acquireSocket();
    const on = () => void qc.invalidateQueries({ queryKey: ['my-attendance'] });
    s.on('notification:new', on);
    return () => { s.off('notification:new', on); releaseSocket(); };
  }, [qc]);

  const items = q.data?.items ?? [];
  const passes = items.filter((i) => i.qrEnabled);
  const history = items.flatMap((e) => e.sessions.filter((s) => s.checkedInAt).map((s) => ({ ...s, event: e.event.title }))).sort((a, b) => +new Date(b.checkedInAt!) - +new Date(a.checkedInAt!));

  return (
    <>
      <PageHeader title="My attendance" description={`QR passes and attendance records for ${user?.name ?? 'you'}.`}
        actions={<><Button variant="outline" size="sm" loading={dl.isPending && dl.variables === 'csv'} onClick={() => dl.mutate('csv')}><FileSpreadsheet className="h-4 w-4" /> CSV</Button><Button variant="outline" size="sm" loading={dl.isPending && dl.variables === 'pdf'} onClick={() => dl.mutate('pdf')}><FileText className="h-4 w-4" /> PDF report</Button></>} />
      {q.isLoading ? <Card><TableSkeleton rows={4} /></Card> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : items.length === 0 ? (
        <Card><EmptyState title="No events yet" description="Register for an event to get your QR pass and track your attendance." action={<Button asChild><Link to="/events">Explore events</Link></Button>} /></Card>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Events" value={q.data!.overall.events} />
            <StatCard label="Sessions attended" value={`${q.data!.overall.sessionsAttended}/${q.data!.overall.sessionsHeld}`} hint="Sessions that have started" />
            <StatCard label="Attendance" value={`${q.data!.overall.percentage}%`} />
          </div>

          {passes.length > 0 && (
            <section aria-labelledby="passes-h">
              <h2 id="passes-h" className="mb-3 font-display text-lg font-semibold">My QR passes</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {passes.map((i) => (
                  <Card key={i.registrationId} className="flex items-center justify-between gap-3 p-4">
                    <div className="min-w-0"><p className="truncate font-medium">{i.event.title}</p><p className="truncate text-xs text-muted-foreground">{fmtRange(i.event.startAt, i.event.endAt)}</p></div>
                    <Button asChild size="sm" variant={i.pass?.status === 'revoked' ? 'outline' : 'default'}><Link to={`${i.event.id}/pass`}><QrCode className="h-4 w-4" /> {i.pass?.status === 'revoked' ? 'Revoked' : 'Show pass'}</Link></Button>
                  </Card>
                ))}
              </div>
            </section>
          )}

          <div className="flex gap-1 border-b" role="tablist">
            {([['events', 'By event'], ['history', `History${history.length ? ` (${history.length})` : ''}`]] as const).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>
            ))}
          </div>

          {tab === 'events' ? (
            <div className="space-y-4">
              {items.map((i) => (
                <Card key={i.registrationId} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0"><Link to={`/events/${i.event.slug}`} className="font-display text-base font-semibold hover:text-primary hover:underline">{i.event.title}</Link><p className="text-sm text-muted-foreground">{fmtRange(i.event.startAt, i.event.endAt)}{i.event.venueName ? ` · ${i.event.venueName}` : ''}</p></div>
                    <div className="text-right"><p className="font-display text-2xl font-semibold tabular-nums">{i.percentage}%</p><p className="text-xs text-muted-foreground">{i.sessionsAttended} of {i.sessionsHeld} sessions</p></div>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={i.percentage} aria-valuemin={0} aria-valuemax={100} aria-label={`${i.event.title} attendance`}><div className="h-full rounded-full bg-primary" style={{ width: `${i.percentage}%` }} /></div>
                  <ul className="mt-4 divide-y">
                    {i.sessions.map((s) => (
                      <li key={s.sessionId ?? 'event'} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                        <div className="min-w-0"><p className="font-medium">{s.title}</p><p className="text-xs text-muted-foreground">{fmtDateTime(s.startAt)}</p></div>
                        <div className="flex flex-col items-end gap-1"><StateBadge state={s.state} late={s.isLate} />{s.checkedInAt && <p className="text-xs text-muted-foreground">In {fmtDateTime(s.checkedInAt)}{s.checkedOutAt ? ` · Out ${fmtDateTime(s.checkedOutAt)}` : ''}</p>}</div>
                      </li>
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
          ) : history.length === 0 ? <Card><EmptyState title="No check-ins yet" description="Your check-ins and check-outs will be listed here." /></Card> : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-secondary/60 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2.5 font-semibold">Event</th><th className="px-4 py-2.5 font-semibold">Session</th><th className="px-4 py-2.5 font-semibold">Checked in</th><th className="px-4 py-2.5 font-semibold">Checked out</th><th className="px-4 py-2.5 font-semibold">Status</th></tr></thead>
                <tbody>{history.map((h, idx) => <tr key={idx} className="border-b last:border-0"><td className="px-4 py-3 font-medium">{h.event}</td><td className="px-4 py-3">{h.title}</td><td className="px-4 py-3 tabular-nums">{fmtDateTime(h.checkedInAt!)}</td><td className="px-4 py-3 tabular-nums">{h.checkedOutAt ? fmtDateTime(h.checkedOutAt) : '—'}</td><td className="px-4 py-3"><StateBadge state={h.state} late={h.isLate} /></td></tr>)}</tbody>
              </table>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
