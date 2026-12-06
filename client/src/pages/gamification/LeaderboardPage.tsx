import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '@/components/common';
import { useAuth } from '@/features/auth/AuthContext';
import { gamificationApi, type BoardEntry } from '@/lib/gamification';
import { collegesApi, eventsApi, registrationsApi } from '@/services';
import { cn } from '@/lib/utils';

type Period = 'all_time' | 'monthly' | 'event';
const currentMonth = () => new Date().toISOString().slice(0, 7);

export default function LeaderboardPage() {
  const { user } = useAuth();
  const isSuper = user?.role === 'super_admin';
  const isStudent = user?.role === 'student';
  const [period, setPeriod] = useState<Period>('all_time');
  const [month, setMonth] = useState(currentMonth());
  const [eventId, setEventId] = useState('');
  const [collegeId, setCollegeId] = useState('');
  const [page, setPage] = useState(1);

  const colleges = useQuery({ queryKey: ['lb-colleges'], queryFn: () => collegesApi.list({ limit: 100 }), enabled: isSuper });
  const events = useQuery({
    queryKey: ['lb-events', user?.role], enabled: period === 'event',
    queryFn: async () => isStudent
      ? (await registrationsApi.mine()).filter((r) => r.status === 'confirmed').map((r) => ({ id: r.event.id, title: r.event.title }))
      : (await eventsApi.list({ limit: 100 })).data.map((e) => ({ id: e.id, title: e.title })),
  });
  const ready = period !== 'event' ? (!isSuper || !!collegeId) : !!eventId;
  const q = useQuery({
    queryKey: ['leaderboard', period, month, eventId, collegeId, page], enabled: ready,
    queryFn: () => gamificationApi.leaderboard({ period, month: period === 'monthly' ? month : undefined, eventId: period === 'event' ? eventId : undefined, collegeId: isSuper && period !== 'event' ? collegeId : undefined, page, limit: 20 }),
  });
  const rules = useQuery({ queryKey: ['lb-rules'], queryFn: gamificationApi.rules });
  const reset = () => setPage(1);

  return (
    <>
      <PageHeader title="Leaderboard" description="Rankings of students in your college, built from verified points. Equal points share a rank." />
      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5"><label htmlFor="lb-period" className="text-sm font-medium">Period</label>
            <Select id="lb-period" value={period} onChange={(e) => { setPeriod(e.target.value as Period); reset(); }} className="w-44"><option value="all_time">All time</option><option value="monthly">Monthly</option><option value="event">Event</option></Select></div>
          {period === 'monthly' && <div className="space-y-1.5"><label htmlFor="lb-month" className="text-sm font-medium">Month</label><Input id="lb-month" type="month" value={month} max={currentMonth()} onChange={(e) => { if (e.target.value) { setMonth(e.target.value); reset(); } }} className="w-44" /></div>}
          {period === 'event' && <div className="space-y-1.5"><label htmlFor="lb-event" className="text-sm font-medium">Event</label>
            <Select id="lb-event" value={eventId} onChange={(e) => { setEventId(e.target.value); reset(); }} className="w-64"><option value="">Choose an event…</option>{(events.data ?? []).map((e: { id: string; title: string }) => <option key={e.id} value={e.id}>{e.title}</option>)}</Select></div>}
          {isSuper && period !== 'event' && <div className="space-y-1.5"><label htmlFor="lb-college" className="text-sm font-medium">College</label>
            <Select id="lb-college" value={collegeId} onChange={(e) => { setCollegeId(e.target.value); reset(); }} className="w-64"><option value="">Choose a college…</option>{(colleges.data?.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>}
        </div>
      </Card>

      <Card>
        {!ready ? <EmptyState title={period === 'event' ? 'Choose an event' : 'Choose a college'} description={period === 'event' ? 'Event leaderboards rank only the points earned at that event.' : 'Platform administrators view one college at a time.'} />
          : q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
          <EmptyState title="No one is ranked yet" description="Students appear here once they earn points. Attend events and complete activities to get on the board." />
        ) : (
          <>
            <div className="flex items-center gap-2 border-b px-5 py-3 text-sm text-muted-foreground"><Trophy className="h-4 w-4" aria-hidden /> {q.data!.label}</div>
            <div className="overflow-x-auto">
              <Table>
                <caption className="sr-only">Leaderboard: {q.data!.label}</caption>
                <THead><TR><TH className="w-16">Rank</TH><TH>Student</TH>{period === 'event' && <TH>College</TH>}<TH className="text-right">Points</TH></TR></THead>
                <TBody>{q.data!.data.map((e, i) => <Row key={`${e.rank}-${i}-${e.name}`} e={e} event={period === 'event'} />)}</TBody>
              </Table>
            </div>
            {q.data!.me && !q.data!.data.some((e) => e.isMe) && (
              <div className="border-t bg-primary/5"><Table><TBody><Row e={q.data!.me} event={period === 'event'} pinned /></TBody></Table></div>
            )}
            <Pagination meta={q.data!.meta} onPage={setPage} />
            <p className="border-t px-5 py-3 text-xs text-muted-foreground">{q.data!.privacyNote} Ties are ordered by who reached the total first.</p>
          </>
        )}
      </Card>

      <details className="mt-4 rounded-md border bg-card p-4 text-sm">
        <summary className="cursor-pointer font-medium">How points are calculated</summary>
        <ul className="mt-3 space-y-2">{(rules.data ?? []).filter((r) => r.active).map((r) => <li key={r.key}><strong>{r.label}</strong> (+{r.points}): <span className="text-muted-foreground">{r.description}</span></li>)}</ul>
        {rules.isError && <p className="mt-2 text-destructive">Could not load the rules.</p>}
      </details>
    </>
  );
}

function Row({ e, event, pinned }: { e: BoardEntry; event: boolean; pinned?: boolean }) {
  return (
    <TR className={cn(e.isMe && 'bg-primary/10 font-medium')} aria-current={e.isMe ? 'true' : undefined}>
      <TD className="w-16 font-display font-bold">{e.rank <= 3 ? <span aria-label={`Rank ${e.rank}`}>{['🥇', '🥈', '🥉'][e.rank - 1]}</span> : `#${e.rank}`}</TD>
      <TD><div>{e.name}{e.isMe && <Badge className="ml-2" variant="success">{pinned ? 'You (below)' : 'You'}</Badge>}{e.anonymous && e.name !== 'Anonymous student' && <Badge className="ml-2" variant="muted">Hidden from students</Badge>}</div>{e.department && <div className="text-xs font-normal text-muted-foreground">{e.department}</div>}</TD>
      {event && <TD>{e.college ?? '—'}</TD>}
      <TD className="text-right tabular-nums">{e.points}</TD>
    </TR>
  );
}
