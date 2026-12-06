import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { EmptyState, ErrorState, Pagination, TableSkeleton } from '@/components/common';
import { StateBadge } from '@/components/attendance/StateBadge';
import { useAttendanceLive } from '@/hooks/useAttendanceLive';
import { attendanceApi, browserTz } from '@/lib/attendance';
import { fmtTime } from '@/lib/events';
import { cn } from '@/lib/utils';
import { useAttendanceEvent } from './AttendanceLayout';

const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export default function AttendanceHistory() {
  const event = useAttendanceEvent();
  const tz = browserTz();
  const [date, setDate] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [page, setPage] = useState(1);
  const { liveRefetch } = useAttendanceLive(event.id);
  const sessions = useQuery({ queryKey: ['attendance', event.id, 'sessions'], queryFn: () => attendanceApi.sessions(event.id) });
  const days = useQuery({ queryKey: ['attendance', event.id, 'history-days', sessionId, tz], queryFn: () => attendanceApi.historyDays(event.id, { tz, sessionId: sessionId || undefined }), refetchInterval: liveRefetch });
  const active = date || days.data?.days.at(-1)?.date || '';
  const items = useQuery({
    queryKey: ['attendance', event.id, 'history-items', active, sessionId, page, tz],
    queryFn: () => attendanceApi.historyItems(event.id, { date: active, tz, page, limit: 25, sessionId: sessionId || undefined }),
    enabled: !!active, placeholderData: keepPreviousData, refetchInterval: liveRefetch,
  });

  if (days.isLoading) return <Card><TableSkeleton rows={5} /></Card>;
  if (days.isError) return <Card><ErrorState error={days.error} onRetry={() => days.refetch()} /></Card>;
  if (!days.data!.days.length) return <Card><EmptyState title="No attendance history yet" description="Days appear here once the first person is checked in." /></Card>;

  return (
    <div className="space-y-4">
      {sessions.data && sessions.data.length > 1 && <Select aria-label="Session" className="w-auto min-w-56" value={sessionId} onChange={(e) => { setSessionId(e.target.value); setDate(''); setPage(1); }}><option value="">All sessions</option>{sessions.data.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</Select>}
      <div className="flex gap-3 overflow-x-auto pb-1" role="tablist" aria-label="Days">
        {days.data!.days.map((d) => (
          <button key={d.date} role="tab" aria-selected={d.date === active} onClick={() => { setDate(d.date); setPage(1); }}
            className={cn('min-w-44 shrink-0 rounded-xl border p-4 text-left transition-colors', d.date === active ? 'border-primary bg-accent' : 'bg-card hover:bg-secondary')}>
            <p className="flex items-center gap-2 text-sm font-medium"><CalendarDays className="h-4 w-4" aria-hidden />{dayLabel(d.date)}</p>
            <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{d.checkIns}<span className="text-sm font-normal text-muted-foreground"> check-ins</span></p>
            <p className="text-xs text-muted-foreground">{d.checkOuts} out · {d.late} late · {d.sessions} session{d.sessions === 1 ? '' : 's'}</p>
          </button>
        ))}
      </div>
      <Card>
        {items.isLoading ? <TableSkeleton /> : items.isError ? <ErrorState error={items.error} onRetry={() => items.refetch()} /> : !items.data?.data.length ? <EmptyState title="No check-ins on this day" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-secondary/60 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2.5 font-semibold">Attendee</th><th className="hidden px-4 py-2.5 font-semibold sm:table-cell">Session</th><th className="px-4 py-2.5 font-semibold">Status</th><th className="px-4 py-2.5 font-semibold">In</th><th className="px-4 py-2.5 font-semibold">Out</th></tr></thead>
              <tbody>{items.data.data.map((r) => (
                <tr key={r.id} className="border-b last:border-0"><td className="px-4 py-3"><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.rollNumber ?? ''}</p></td><td className="hidden px-4 py-3 sm:table-cell">{r.session}</td><td className="px-4 py-3"><StateBadge state={r.state} late={r.isLate} manual={r.manuallyUpdated} /></td><td className="px-4 py-3 tabular-nums">{fmtTime(r.checkedInAt)}</td><td className="px-4 py-3 tabular-nums">{r.checkedOutAt ? fmtTime(r.checkedOutAt) : '—'}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <Pagination meta={items.data?.meta} onPage={setPage} />
      </Card>
    </div>
  );
}
