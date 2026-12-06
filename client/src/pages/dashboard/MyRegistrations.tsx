import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { QrCode, MessageSquare } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog, EmptyState, ErrorState, PageHeader, StatusBadge, TableSkeleton } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { CATEGORY_LABELS, fmtRange } from '@/lib/events';
import { cn } from '@/lib/utils';
import { registrationsApi } from '@/services';
import type { MyRegistration } from '@/types/api';

export default function MyRegistrations() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'upcoming' | 'past' | 'inactive'>('upcoming');
  const [target, setTarget] = useState<MyRegistration | null>(null);
  const q = useQuery({ queryKey: ['my-regs'], queryFn: registrationsApi.mine });
  const cancel = useMutation({
    mutationFn: (r: MyRegistration) => registrationsApi.cancel(r.id),
    onSuccess: () => { toast.success('Registration cancelled'); setTarget(null); qc.invalidateQueries({ queryKey: ['my-regs'] }); qc.invalidateQueries({ queryKey: ['catalog-event'] }); },
    onError: (e) => { toast.error(errorMessage(e)); setTarget(null); },
  });

  const now = Date.now();
  const all = q.data ?? [];
  const active = all.filter((r) => ['confirmed', 'waitlisted'].includes(r.status));
  const groups = {
    upcoming: active.filter((r) => new Date(r.event.endAt).getTime() >= now && r.event.status !== 'cancelled').sort((a, b) => +new Date(a.event.startAt) - +new Date(b.event.startAt)),
    past: active.filter((r) => new Date(r.event.endAt).getTime() < now),
    inactive: all.filter((r) => !['confirmed', 'waitlisted'].includes(r.status)),
  };
  const list = groups[tab];

  return (
    <>
      <PageHeader title="My registrations" description="Every event you have joined, and where you stand on each waitlist." actions={<Button asChild variant="outline"><Link to="/events">Find events</Link></Button>} />
      <div className="mb-4 flex gap-1 border-b" role="tablist">
        {([['upcoming', 'Upcoming'], ['past', 'Past'], ['inactive', 'Cancelled or removed']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}{q.data ? ` (${groups[k].length})` : ''}</button>
        ))}
      </div>
      <Card>
        {q.isLoading ? <TableSkeleton rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : list.length === 0 ? (
          <EmptyState title={tab === 'upcoming' ? 'No upcoming events' : 'Nothing here'} description={tab === 'upcoming' ? 'Browse the catalogue and register for your first event.' : undefined} action={tab === 'upcoming' ? <Button asChild><Link to="/events">Explore events</Link></Button> : undefined} />
        ) : (
          <ul className="divide-y">
            {list.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <Link to={`/events/${r.event.slug}`} className="font-display text-base font-semibold hover:text-primary hover:underline">{r.event.title}</Link>
                  <p className="mt-0.5 text-sm text-muted-foreground">{CATEGORY_LABELS[r.event.category]} · {r.event.college?.name} · {fmtRange(r.event.startAt, r.event.endAt)}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StatusBadge status={r.status} />
                    {r.waitlistPosition && <Badge variant="warning">Waitlist position {r.waitlistPosition}</Badge>}
                    {r.team && <Badge variant="muted">Team: {r.team.name}</Badge>}
                    {r.event.status === 'cancelled' && <Badge variant="danger">Event cancelled</Badge>}
                  </div>
                  {r.cancellationReason && r.status !== 'confirmed' && <p className="mt-1 text-xs text-muted-foreground">{r.cancellationReason}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {r.status === 'confirmed' && ['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'].includes(r.event.status) && <Button asChild variant="outline" size="sm"><Link to={`/app/messages?event=${r.event.id}`}><MessageSquare className="h-4 w-4" /> Event chat</Link></Button>}
                  {r.status === 'confirmed' && ['published', 'registration_open', 'ongoing'].includes(r.event.status) && <Button asChild size="sm"><Link to={`/app/attendance/${r.event.id}/pass`}><QrCode className="h-4 w-4" /> QR pass</Link></Button>}
                  {['confirmed', 'waitlisted'].includes(r.status) && ['approved', 'published', 'registration_open'].includes(r.event.status) && (
                    r.team ? <Button asChild variant="outline" size="sm"><Link to="/app/teams">Manage team</Link></Button> : <Button variant="outline" size="sm" onClick={() => setTarget(r)}>Cancel</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {target && <ConfirmDialog open onOpenChange={(o) => !o && setTarget(null)} title="Cancel your registration?" description={`${target.event.title}. ${target.status === 'confirmed' ? 'Your seat goes to the next person on the waitlist.' : 'You will leave the waitlist.'}`} confirmLabel="Cancel registration" destructive loading={cancel.isPending} onConfirm={() => cancel.mutate(target)} />}
    </>
  );
}
