import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { PageHeader, StatCard } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Panel, QueryBoundary, CardsSkeleton } from '@/features/analytics/components';
import { TrendLines } from '@/features/analytics/LazyCharts';
import { analyticsApi, fmtValue } from '@/lib/analytics';
import { formatDate, titleCase } from '@/lib/utils';

export default function EventAnalytics() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['analytics', 'event', id], queryFn: () => analyticsApi.event(id) });
  return (
    <div>
      <Link to="/app/analytics" className="mb-3 inline-flex items-center gap-1 text-sm text-primary hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden />Back to analytics</Link>
      <QueryBoundary q={q} skeleton={<CardsSkeleton n={8} />}>
        {(d) => {
          const days = new Map<string, any>();
          for (const r of d.trends.registrations) days.set(r.day, { bucket: r.day, registrations: r.registrations, checkIns: 0 });
          for (const c of d.trends.checkIns) days.set(c.day, { ...(days.get(c.day) ?? { bucket: c.day, registrations: 0 }), checkIns: c.checkIns });
          const trend = [...days.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
          return (
            <>
              <PageHeader title={d.event.title} description={`${titleCase(d.event.category)} · ${titleCase(d.event.status)} · ${formatDate(d.event.startAt)}${d.event.department ? ` · ${d.event.department}` : ''}${d.event.college ? ` · ${d.event.college}` : ''}`} />
              <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Confirmed registrations" value={d.registrations.confirmed} hint={`${d.registrations.waitlisted} waitlisted · ${d.registrations.cancelled} cancelled`} />
                <StatCard label="Seat utilization" value={fmtValue(d.capacity.utilizationPercent, 'percent')} hint={d.capacity.seats ? `${d.capacity.taken} of ${d.capacity.seats} seats` : 'No seat capacity set'} />
                <StatCard label="Attendance rate" value={fmtValue(d.attendance.attendanceRate, 'percent')} hint={d.attendance.ended ? `${d.attendance.checkedIn} checked in · ${d.attendance.absent} absent` : 'The event has not ended yet'} />
                <StatCard label="Certificates valid" value={d.certificates.valid} hint={`${d.certificates.revoked} revoked`} />
                <StatCard label="Points awarded" value={d.gamification.pointsAwarded.toLocaleString()} hint={`${d.gamification.pointAwards} awards`} />
                <StatCard label="Badges awarded" value={d.gamification.badgesAwarded} />
              </div>
              <Panel title="Registrations and check-ins by day">{trend.length === 0 ? <p className="text-sm text-muted-foreground">No registrations or check-ins yet.</p> : <TrendLines data={trend} series={[{ key: 'registrations', label: 'Registrations' }, { key: 'checkIns', label: 'Check-ins' }]} label="Registrations and check-ins" />}</Panel>
              <Panel title="Sessions" description="Check-ins per session out of the confirmed registrations.">
                {d.attendance.sessions.length === 0 ? <p className="text-sm text-muted-foreground">This event has no sessions.</p> : (
                  <Table><THead><TR><TH>Session</TH><TH className="text-right">Checked in</TH><TH className="text-right">Late</TH><TH className="text-right">Checked out</TH><TH className="text-right">Excused</TH><TH className="text-right">Check-in rate</TH></TR></THead>
                    <TBody>{d.attendance.sessions.map((s) => <TR key={s.id}><TD>{s.dayNumber ? `Day ${s.dayNumber} · ` : ''}{s.title}</TD><TD className="text-right tabular-nums">{s.checkedIn}</TD><TD className="text-right tabular-nums">{s.late}</TD><TD className="text-right tabular-nums">{s.checkedOut}</TD><TD className="text-right tabular-nums">{s.excused}</TD><TD className="text-right tabular-nums">{fmtValue(s.checkInRate, 'percent')}</TD></TR>)}</TBody></Table>
                )}
              </Panel>
              <p className="text-xs text-muted-foreground">Counts only: individual attendees are listed on the event’s attendance page, not here.</p>
            </>
          );
        }}
      </QueryBoundary>
    </div>
  );
}
