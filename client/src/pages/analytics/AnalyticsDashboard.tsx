import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ANALYTICS_SECTIONS, ANALYTICS_SECTION_LABELS, type AnalyticsReportType, type AnalyticsSection } from '@campusx/shared';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, PageHeader, Pagination, TableSkeleton } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { useAuth } from '@/features/auth/AuthContext';
import { CardsSkeleton, ExportButton, FilterBar, MetricCard, Panel, QueryBoundary, Unavailable, filtersValid, useFilters } from '@/features/analytics/components';
import { CompareBars, TrendLines } from '@/features/analytics/LazyCharts';
import { analyticsApi, fmtValue, type Filters, type SectionResult } from '@/lib/analytics';
import { formatDate, titleCase } from '@/lib/utils';

type Tab = 'overview' | AnalyticsSection | 'colleges';
const TREND_REPORT: Partial<Record<AnalyticsSection, AnalyticsReportType>> = { events: 'events_trend', attendance: 'attendance_trend', students: 'students_trend', certificates: 'certificates_trend', gamification: 'gamification_trend', ai: 'ai_trend', communications: 'communications_trend' };

interface Stat { label: string; get: (t: any) => number | null | undefined; kind?: 'count' | 'percent' | 'decimal'; hint?: string }
interface Def { stats: Stat[]; series: { key: string; label: string }[]; breakdowns?: { title: string; get: (t: any) => { key: string; count: number }[] }[]; note?: (r: SectionResult) => string | null }
const DEFS: Record<AnalyticsSection, Def> = {
  events: {
    stats: [
      { label: 'Created', get: (t) => t.created }, { label: 'Published', get: (t) => t.published }, { label: 'Completed', get: (t) => t.completed }, { label: 'Cancelled', get: (t) => t.cancelled },
      { label: 'Registrations made', get: (t) => t.registrations?.total }, { label: 'Confirmed now', get: (t) => t.registrations?.confirmed }, { label: 'Waitlisted now', get: (t) => t.registrations?.waitlisted },
      { label: 'Capacity utilization', get: (t) => t.capacity?.utilizationPercent, kind: 'percent', hint: 'Confirmed seats ÷ capacity, over events held in the period that have a capacity.' },
    ],
    series: [{ key: 'created', label: 'Created' }, { key: 'published', label: 'Published' }, { key: 'completed', label: 'Completed' }, { key: 'registrations', label: 'Registrations' }],
    breakdowns: [{ title: 'Events created, by current status', get: (t) => t.byStatus }, { title: 'Events created, by category', get: (t) => t.byCategory }],
    note: (r) => (r.totals?.capacity?.eventsWithoutCapacity ? `${r.totals.capacity.eventsWithoutCapacity} event(s) held in this period have no seat capacity and are left out of utilization.` : null),
  },
  attendance: {
    stats: [
      { label: 'Attendance rate', get: (t) => t.attendanceRate, kind: 'percent', hint: 'Attended ÷ (registered − excused), over events that have ended.' },
      { label: 'Checked in', get: (t) => t.checkedIn }, { label: 'Late', get: (t) => t.late }, { label: 'Absent', get: (t) => t.absent, hint: 'Registered students of ended events with no check-in and no excuse.' },
      { label: 'Excused', get: (t) => t.excused }, { label: 'Still pending', get: (t) => t.pending, hint: 'Registered students of events that are still running.' },
      { label: 'Events held', get: (t) => t.eventsHeld }, { label: 'Late share', get: (t) => t.lateRate, kind: 'percent' },
    ],
    series: [{ key: 'checkIns', label: 'Check-ins' }, { key: 'late', label: 'Late check-ins' }],
  },
  students: {
    stats: [
      { label: 'Active participants', get: (t) => t.activeParticipants, hint: 'Distinct students who registered or checked in during the period.' }, { label: 'New students', get: (t) => t.newStudents },
      { label: 'Total students now', get: (t) => t.totalStudents }, { label: 'Participation rate', get: (t) => t.participationRate, kind: 'percent', hint: 'Own-college students who took part ÷ active students of the college.' },
      { label: 'Repeat participants', get: (t) => t.repeatParticipants, hint: 'Active in two or more different events.' }, { label: 'Repeat share', get: (t) => t.repeatRate, kind: 'percent' },
      { label: 'Registrations per participant', get: (t) => t.registrationsPerParticipant, kind: 'decimal' },
    ],
    series: [{ key: 'activeStudents', label: 'Active students' }, { key: 'registrations', label: 'Registrations' }, { key: 'newStudents', label: 'New students' }],
  },
  certificates: {
    stats: [{ label: 'Issued', get: (t) => t.issued }, { label: 'Revoked', get: (t) => t.revoked }, { label: 'Valid now', get: (t) => t.validNow }, { label: 'Recipients', get: (t) => t.recipients }, { label: 'Revocation rate', get: (t) => t.revocationRate, kind: 'percent', hint: 'Of certificates issued in the period, the share revoked since.' }],
    series: [{ key: 'issued', label: 'Issued' }, { key: 'revoked', label: 'Revoked' }],
    breakdowns: [{ title: 'Issued, by type', get: (t) => t.byType }],
  },
  gamification: {
    stats: [{ label: 'Points awarded', get: (t) => t.pointsAwarded }, { label: 'Badges awarded', get: (t) => t.badgesAwarded }, { label: 'Students with points', get: (t) => t.studentsWithPoints }, { label: 'Average points / student', get: (t) => t.averagePointsPerStudent, kind: 'decimal' }, { label: 'Achievement participants', get: (t) => t.achievementParticipants }],
    series: [{ key: 'points', label: 'Points' }, { key: 'badges', label: 'Badges' }, { key: 'participants', label: 'Students awarded' }],
    breakdowns: [{ title: 'Top badges', get: (t) => t.topBadges.map((b: any) => ({ key: b.title, count: b.count })) }, { title: 'Points by rule', get: (t) => t.byRule.map((b: any) => ({ key: b.key, count: b.points })) }],
  },
  ai: {
    stats: [{ label: 'Requests', get: (t) => t.requests }, { label: 'Tokens', get: (t) => t.tokens }, { label: 'Errors', get: (t) => t.errors }, { label: 'Error rate', get: (t) => t.errorRate, kind: 'percent' }, { label: 'Avg latency (ms)', get: (t) => t.averageLatencyMs }, { label: 'Active students', get: (t) => t.activeUsers, hint: 'Withheld when fewer than 3 students used AI, so no individual can be inferred.' }, { label: 'Refused by limits', get: (t) => t.limitHits }],
    series: [{ key: 'requests', label: 'Requests' }, { key: 'errors', label: 'Errors' }],
    breakdowns: [{ title: 'Requests by feature', get: (t) => t.byFeature.map((f: any) => ({ key: titleCase(f.key), count: f.requests })) }],
    note: (r) => (r.totals?.activeUsersWithheld ? 'The number of active students is withheld because fewer than 3 students used AI. Prompts and responses are never shown here.' : 'Only aggregate counts are shown. Prompts, responses and individual students are never listed.'),
  },
  communications: {
    stats: [{ label: 'Notifications sent', get: (t) => t.notifications?.sent }, { label: 'Read', get: (t) => t.notifications?.read }, { label: 'Read rate', get: (t) => t.notifications?.readRate, kind: 'percent' }, { label: 'Announcements', get: (t) => t.notifications?.announcements }, { label: 'Chat messages', get: (t) => t.chat?.messages }, { label: 'Active conversations', get: (t) => t.chat?.activeConversations }],
    series: [{ key: 'notifications', label: 'Notifications' }, { key: 'messages', label: 'Chat messages' }],
    breakdowns: [{ title: 'Notifications by category', get: (t) => t.notifications?.byCategory ?? [] }],
    note: (r) => [r.totals?.coverage?.partial ? `Notifications are kept for ${r.totals.coverage.notificationRetentionDays} days, so the earlier part of this range is incomplete.` : null, 'Chat is counted only — message text is never read.'].filter(Boolean).join(' '),
  },
};

export default function AnalyticsDashboard() {
  const { user } = useAuth();
  const platform = user?.role === 'super_admin';
  const { filters, patch } = useFilters();
  const [tab, setTab] = useState<Tab>('overview');
  const tabs: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, ...ANALYTICS_SECTIONS.map((s) => ({ id: s as Tab, label: ANALYTICS_SECTION_LABELS[s] })), ...(platform ? [{ id: 'colleges' as Tab, label: 'Colleges' }] : [])];
  const valid = filtersValid(filters);
  const scopeNote = platform && !filters.collegeId ? 'Platform-wide aggregates across every college. Individual students are never shown.' : undefined;
  return (
    <div>
      <PageHeader title={platform ? 'Platform analytics' : 'College analytics'} description={scopeNote ?? 'Live numbers from your college’s events, attendance, certificates, points and more.'} actions={<ExportButton type="events_trend" filters={filters} label="Export events trend" />} />
      <FilterBar value={filters} onChange={patch} platform={platform} />
      <div role="tablist" aria-label="Analytics sections" className="mb-5 flex flex-wrap gap-1 border-b">
        {tabs.map((t) => <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls="analytics-panel" className={`rounded-t-md px-3 py-2 text-sm font-medium ${tab === t.id ? 'border-b-2 border-primary text-primary' : 'text-muted-foreground hover:text-foreground'}`} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      <div id="analytics-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {!valid ? <Unavailable reason="Fix the date range above to load analytics." /> : tab === 'overview' ? <Overview filters={filters} onOpen={setTab} /> : tab === 'colleges' ? <Colleges filters={filters} onPick={(id) => { patch({ collegeId: id }); setTab('overview'); }} /> : <SectionView section={tab} filters={filters} />}
      </div>
    </div>
  );
}

function Overview({ filters, onOpen }: { filters: Filters; onOpen: (t: Tab) => void }) {
  const q = useQuery({ queryKey: ['analytics', 'summary', filters], queryFn: () => analyticsApi.summary(filters) });
  return (
    <QueryBoundary q={q} skeleton={<CardsSkeleton n={12} />}>
      {(s) => (
        <>
          <p className="mb-3 text-sm text-muted-foreground">{s.range.from} → {s.range.to} ({s.range.days} days){s.previousRange ? ` · compared with ${s.previousRange.from} → ${s.previousRange.to}` : ''}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{s.cards.map((c) => <button key={c.key} type="button" className="text-left" onClick={() => onOpen(c.section)} aria-label={`${c.label}: open ${c.section} details`}><MetricCard card={c} compare={!!s.previousRange} /></button>)}</div>
        </>
      )}
    </QueryBoundary>
  );
}

export function SectionView({ section, filters }: { section: AnalyticsSection; filters: Filters }) {
  const def = DEFS[section];
  const q = useQuery({ queryKey: ['analytics', section, filters], queryFn: () => analyticsApi.section(section, filters) });
  const report = TREND_REPORT[section];
  return (
    <QueryBoundary q={q} skeleton={<CardsSkeleton n={8} />}>
      {(r) => {
        if (!r.available) return <Unavailable reason={r.reason} />;
        const empty = r.trend.every((p) => Object.entries(p).every(([k, v]) => k === 'bucket' || !v));
        const note = def.note?.(r);
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {def.stats.map((s) => {
                const cur = s.get(r.totals) ?? null, prev = r.previousTotals ? s.get(r.previousTotals) ?? null : null;
                const change = cur !== null && prev !== null ? Math.round((cur - prev) * 10) / 10 : null;
                return (
                  <Card key={s.label} className="p-4" title={s.hint}>
                    <p className="text-sm text-muted-foreground">{s.label}</p>
                    <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{fmtValue(cur, s.kind)}</p>
                    {r.previousTotals && <p className="mt-1 text-xs text-muted-foreground">{change === null ? 'no comparison' : `${change > 0 ? '+' : ''}${change}${s.kind === 'percent' ? ' pts' : ''}`} vs {fmtValue(prev, s.kind)} before</p>}
                  </Card>
                );
              })}
            </div>
            {note && <p className="mt-3 text-xs text-muted-foreground" role="note">{note}</p>}
            <Panel title="Trend" description={`${r.granularity === 'day' ? 'Daily' : r.granularity === 'week' ? 'Weekly (Mondays)' : 'Monthly'} values, UTC.`} actions={report && <ExportButton type={report} filters={filters} />}>
              {empty ? <EmptyState title="No activity in this period" description="Try a longer range or different filters." /> : <TrendLines data={r.trend} series={def.series} label={`${ANALYTICS_SECTION_LABELS[section]} trend`} />}
            </Panel>
            {def.breakdowns?.map((b) => { const rows = b.get(r.totals) ?? []; return rows.length > 0 && (
              <Panel key={b.title} title={b.title}><Table><THead><TR><TH>Item</TH><TH className="text-right">Count</TH></TR></THead><TBody>{rows.map((x: any) => <TR key={x.key}><TD>{titleCase(String(x.key))}</TD><TD className="text-right tabular-nums">{x.count.toLocaleString()}</TD></TR>)}</TBody></Table></Panel>
            ); })}
            {section === 'events' && <EventTable filters={filters} />}
            {section === 'attendance' && <AttendanceEvents rows={r.extra?.events ?? []} total={r.extra?.totalEvents ?? 0} filters={filters} />}
            {section === 'students' && r.extra && r.extra.length > 0 && (
              <Panel title="By department" description="Students of your college, by their department."><Table><THead><TR><TH>Department</TH><TH className="text-right">Students</TH><TH className="text-right">Participants</TH><TH className="text-right">Participation</TH></TR></THead><TBody>{r.extra.map((d: any) => <TR key={d.name}><TD>{d.name}</TD><TD className="text-right tabular-nums">{d.students}</TD><TD className="text-right tabular-nums">{d.participants}</TD><TD className="text-right tabular-nums">{fmtValue(d.participationRate, 'percent')}</TD></TR>)}</TBody></Table></Panel>
            )}
            {section === 'students' && r.totals.origin && (
              <Panel title="Where participants come from"><p className="text-sm">{r.totals.origin.ownCollege} from this college · {r.totals.origin.otherColleges} from other colleges · {r.totals.origin.independent} independent</p></Panel>
            )}
            {section === 'gamification' && r.totals.leaderboard?.length > 0 && (
              <Panel title="Top point earners in this period" description="Students who chose to be anonymous stay anonymous."><Table><THead><TR><TH>#</TH><TH>Student</TH><TH>Department</TH><TH className="text-right">Points</TH></TR></THead><TBody>{r.totals.leaderboard.map((l: any) => <TR key={l.rank}><TD>{l.rank}</TD><TD>{l.name}</TD><TD>{l.department ?? '—'}</TD><TD className="text-right tabular-nums">{l.points}</TD></TR>)}</TBody></Table></Panel>
            )}
            {section === 'certificates' && r.totals.topEvents?.length > 0 && (
              <Panel title="Events with the most certificates issued"><CompareBars data={r.totals.topEvents} dataKey="issued" nameKey="title" label="Certificates issued" /></Panel>
            )}
          </>
        );
      }}
    </QueryBoundary>
  );
}

function AttendanceEvents({ rows, total, filters }: { rows: any[]; total: number; filters: Filters }) {
  const data = rows.filter((e) => e.attendanceRate !== null).map((e) => ({ name: e.title.length > 24 ? `${e.title.slice(0, 23)}…` : e.title, rate: e.attendanceRate }));
  return (
    <Panel title="Attendance by event" description={`Events that have ended, latest ${rows.length} of ${total}. Events still running are not rated.`} actions={<ExportButton type="attendance_by_event" filters={filters} />}>
      {rows.length === 0 ? <EmptyState title="No events held in this period" /> : (
        <>
          {data.length > 0 && <CompareBars data={data} dataKey="rate" nameKey="name" label="Attendance rate" unit="%" />}
          <Table><THead><TR><TH>Event</TH><TH className="text-right">Registered</TH><TH className="text-right">Checked in</TH><TH className="text-right">Late</TH><TH className="text-right">Absent</TH><TH className="text-right">Rate</TH></TR></THead>
            <TBody>{rows.slice().reverse().map((e) => <TR key={e.eventId}><TD><Link className="text-primary hover:underline" to={`/app/analytics/events/${e.eventId}`}>{e.title}</Link></TD><TD className="text-right tabular-nums">{e.registered}</TD><TD className="text-right tabular-nums">{e.checkedIn}</TD><TD className="text-right tabular-nums">{e.late}</TD><TD className="text-right tabular-nums">{e.absent ?? 'pending'}</TD><TD className="text-right tabular-nums">{fmtValue(e.attendanceRate, 'percent')}</TD></TR>)}</TBody></Table>
        </>
      )}
    </Panel>
  );
}

function EventTable({ filters }: { filters: Filters }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['analytics', 'event-table', filters, page], queryFn: () => analyticsApi.events(filters, page) });
  return (
    <Panel title="Events held in this period" description="Open an event for its registrations, attendance, certificates and points." actions={<ExportButton type="events_table" filters={filters} />}>
      {q.isLoading ? <TableSkeleton rows={5} /> : q.isError ? <p role="alert" className="text-sm text-destructive">Could not load the event table.</p> : q.data!.data.length === 0 ? <EmptyState title="No events started in this period" /> : (
        <>
          <Table><THead><TR><TH>Event</TH><TH>Starts</TH><TH className="text-right">Seats</TH><TH className="text-right">Utilization</TH><TH className="text-right">Attendance</TH><TH className="text-right">Certificates</TH></TR></THead>
            <TBody>{q.data!.data.map((e) => <TR key={e.eventId}><TD><Link className="text-primary hover:underline" to={`/app/analytics/events/${e.eventId}`}>{e.title}</Link><p className="text-xs text-muted-foreground">{titleCase(e.category)} · {titleCase(e.status)}</p></TD><TD className="whitespace-nowrap text-xs">{formatDate(e.startAt)}</TD><TD className="text-right tabular-nums">{e.confirmed}{e.capacity ? ` / ${e.capacity}` : ''}</TD><TD className="text-right tabular-nums">{fmtValue(e.utilizationPercent, 'percent')}</TD><TD className="text-right tabular-nums">{fmtValue(e.attendanceRate, 'percent')}</TD><TD className="text-right tabular-nums">{e.certificatesValid}{e.certificatesRevoked ? ` (+${e.certificatesRevoked} revoked)` : ''}</TD></TR>)}</TBody></Table>
          <Pagination meta={q.data!.meta} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}

function Colleges({ filters, onPick }: { filters: Filters; onPick: (id: string) => void }) {
  const [page, setPage] = useState(1), [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['analytics', 'colleges', filters.from, filters.to, page, search], queryFn: () => analyticsApi.colleges(filters, page, search) });
  return (
    <Panel title="Colleges compared" description="Counts for the selected period. Choose a college to open its own analytics.">
      <Input className="mb-3 max-w-xs" placeholder="Search colleges" aria-label="Search colleges" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      {q.isLoading ? <TableSkeleton rows={6} /> : q.isError ? <p role="alert" className="text-sm text-destructive">Could not load colleges.</p> : q.data!.data.length === 0 ? <EmptyState title="No colleges found" /> : (
        <>
          <Table><THead><TR><TH>College</TH><TH className="text-right">Students</TH><TH className="text-right">Events</TH><TH className="text-right">Registrations</TH><TH className="text-right">Check-ins</TH><TH className="text-right">Certificates</TH><TH className="text-right">AI requests</TH></TR></THead>
            <TBody>{q.data!.data.map((c) => <TR key={c.collegeId}><TD><button className="text-left text-primary hover:underline" onClick={() => onPick(c.collegeId)}>{c.name}</button><p className="text-xs text-muted-foreground">{c.code}</p></TD><TD className="text-right tabular-nums">{c.students}</TD><TD className="text-right tabular-nums">{c.eventsCreated}</TD><TD className="text-right tabular-nums">{c.registrations}</TD><TD className="text-right tabular-nums">{c.checkIns}</TD><TD className="text-right tabular-nums">{c.certificatesIssued}</TD><TD className="text-right tabular-nums">{c.aiRequests}</TD></TR>)}</TBody></Table>
          <Pagination meta={q.data!.meta} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}
