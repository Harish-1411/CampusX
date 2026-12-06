import { useQuery } from '@tanstack/react-query';
import { EmptyState, PageHeader, StatCard } from '@/components/common';
import { FilterBar, Panel, QueryBoundary, CardsSkeleton, filtersValid, useFilters } from '@/features/analytics/components';
import { TrendLines } from '@/features/analytics/LazyCharts';
import { analyticsApi, fmtValue } from '@/lib/analytics';

export default function MyAnalytics() {
  const { filters, patch } = useFilters();
  const q = useQuery({ queryKey: ['analytics', 'me', filters.from, filters.to], queryFn: () => analyticsApi.me(filters), enabled: filtersValid(filters), retry: false });
  return (
    <div>
      <PageHeader title="My analytics" description="Your own participation, attendance, points and certificates. Only you can see this page." />
      <FilterBar value={filters} onChange={patch} show={{ event: false, department: false, category: false }} />
      <QueryBoundary q={q} skeleton={<CardsSkeleton n={8} />}>
        {(d) => {
          const t = d.totals as Record<string, number | null>;
          const empty = d.trend.every((p) => !p.registrations && !p.checkIns && !p.points);
          return (
            <>
              <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Registrations" value={fmtValue(t.registrations)} hint={`${t.confirmed} confirmed · ${t.waitlisted} waitlisted`} />
                <StatCard label="Events attended" value={fmtValue(t.eventsAttended)} />
                <StatCard label="Attendance rate" value={fmtValue(t.attendanceRate, 'percent')} hint={t.eventsEnded ? `Over ${t.eventsEnded} ended event(s) you were confirmed for` : 'No ended events in this period'} />
                <StatCard label="Points earned" value={fmtValue(t.pointsEarned)} hint={`${fmtValue(t.pointsTotal)} in total`} />
                <StatCard label="Badges earned" value={fmtValue(t.badgesEarned)} />
                <StatCard label="Certificates" value={fmtValue(t.certificatesIssued)} hint={`${t.certificatesValid} valid in total`} />
                <StatCard label="AI requests" value={fmtValue(t.aiRequests)} />
              </div>
              <Panel title="Your activity over time">{empty ? <EmptyState title="Nothing in this period" description="Register for an event or pick a longer range." /> : <TrendLines data={d.trend} series={[{ key: 'registrations', label: 'Registrations' }, { key: 'checkIns', label: 'Check-ins' }, { key: 'points', label: 'Points' }]} label="Your activity" />}</Panel>
            </>
          );
        }}
      </QueryBoundary>
    </div>
  );
}
