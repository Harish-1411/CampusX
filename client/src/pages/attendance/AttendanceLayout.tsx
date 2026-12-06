import { Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Radio } from 'lucide-react';
import { Link, NavLink, Outlet, useOutletContext, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, PageHeader } from '@/components/common';
import { STATUS_LABELS, STATUS_TONE } from '@/lib/events';
import { cn } from '@/lib/utils';
import { eventsApi } from '@/services';
import type { ManagedEvent } from '@/types/api';

const TABS = [
  { to: '', label: 'Dashboard', end: true }, { to: 'scan', label: 'Scanner' }, { to: 'attendees', label: 'Attendees' },
  { to: 'sessions', label: 'Sessions' }, { to: 'history', label: 'History' }, { to: 'reports', label: 'Reports' },
];

export interface AttendanceCtx { event: ManagedEvent }
export const useAttendanceEvent = () => useOutletContext<AttendanceCtx>().event;

/** Shell for every organizer-side attendance page: event header, tabs, and one shared event query. */
export function AttendanceLayout() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['event', id], queryFn: () => eventsApi.get(id) });
  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-10" /><Skeleton className="h-64" /></div>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const e = q.data!;
  return (
    <>
      <PageHeader
        title={`Attendance: ${e.title}`}
        description="Secure QR check-in, live counts, sessions and reports."
        actions={<>
          <Badge variant={STATUS_TONE[e.status]} className="h-fit px-3 py-1 text-sm"><Radio className="mr-1 h-3.5 w-3.5" aria-hidden />{STATUS_LABELS[e.status]}</Badge>
          <Button asChild variant="outline" size="sm"><Link to={`/app/events/${e.id}`}><ArrowLeft className="h-4 w-4" /> Event</Link></Button>
        </>}
      />
      <nav aria-label="Attendance sections" className="-mx-4 mb-5 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-1">
          {TABS.map((t) => (
            <li key={t.to}>
              <NavLink to={t.to} end={t.end} className={({ isActive }) => cn('-mb-px block border-b-2 px-4 py-2.5 text-sm font-medium', isActive ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{t.label}</NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Suspense fallback={<div className="space-y-4" aria-busy="true"><Skeleton className="h-14" /><Skeleton className="h-72" /></div>}>
        <Outlet context={{ event: e } satisfies AttendanceCtx} />
      </Suspense>
    </>
  );
}
