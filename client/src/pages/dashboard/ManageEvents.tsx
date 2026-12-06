import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { EVENT_CATEGORIES, EVENT_STATUSES } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { useAuth } from '@/features/auth/AuthContext';
import { CATEGORY_LABELS, STATUS_LABELS, STATUS_TONE, fmtDateTime } from '@/lib/events';
import { eventsApi } from '@/services';

export default function ManageEvents() {
  const { user } = useAuth();
  const [sp] = useSearchParams();
  const [filters, setFilters] = useState({ search: '', status: sp.get('status') ?? '', category: '' });
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['events', filters, page], queryFn: () => eventsApi.list({ ...filters, page, limit: 12 }) });
  const set = (k: keyof typeof filters, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };
  const isAdmin = user?.role === 'college_admin';

  return (
    <>
      <PageHeader
        title="Events"
        description={isAdmin ? 'Every event in your college. Review submissions waiting for approval.' : 'Events you created or are assigned to organise.'}
        actions={<Button asChild><Link to="/app/events/new"><Plus className="h-4 w-4" /> New event</Link></Button>}
      />
      {isAdmin && (
        <div className="mb-4 flex flex-wrap gap-2">
          {[['', 'All'], ['pending_approval', 'Needs approval'], ['registration_open', 'Registration open'], ['ongoing', 'Ongoing']].map(([v, l]) => (
            <Button key={v} size="sm" variant={filters.status === v ? 'default' : 'outline'} onClick={() => set('status', v)}>{l}</Button>
          ))}
        </div>
      )}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Input className="sm:max-w-xs" placeholder="Search by title" aria-label="Search events" value={filters.search} onChange={(e) => set('search', e.target.value)} />
        <Select className="sm:w-52" aria-label="Filter by status" value={filters.status} onChange={(e) => set('status', e.target.value)}><option value="">All statuses</option>{EVENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</Select>
        <Select className="sm:w-52" aria-label="Filter by category" value={filters.category} onChange={(e) => set('category', e.target.value)}><option value="">All categories</option>{EVENT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select>
      </div>
      <Card>
        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
          <EmptyState title={filters.search || filters.status || filters.category ? 'No events match' : 'No events yet'} description="Create an event, submit it for approval, then publish it to the catalogue." action={<Button asChild><Link to="/app/events/new">Create your first event</Link></Button>} />
        ) : (
          <>
            <Table>
              <THead><TR><TH>Event</TH><TH>Starts</TH><TH>Status</TH><TH>Registrations</TH><TH className="text-right">Actions</TH></TR></THead>
              <TBody>
                {q.data!.data.map((e) => (
                  <TR key={e.id}>
                    <TD><Link to={`/app/events/${e.id}`} className="font-medium hover:text-primary hover:underline">{e.title}</Link><p className="text-xs text-muted-foreground">{CATEGORY_LABELS[e.category]} · {e.participationType === 'team' ? 'Teams' : 'Individual'}</p></TD>
                    <TD className="whitespace-nowrap text-sm">{fmtDateTime(e.startAt)}</TD>
                    <TD><Badge variant={STATUS_TONE[e.status]}>{STATUS_LABELS[e.status]}</Badge></TD>
                    <TD className="tabular-nums text-sm">{e.confirmedCount}{e.capacity ? ` / ${e.capacity}` : ''}{e.waitlistCount > 0 && <span className="ml-1 text-xs text-muted-foreground">(+{e.waitlistCount} waitlisted)</span>}</TD>
                    <TD className="text-right"><Button asChild size="sm" variant="outline"><Link to={`/app/events/${e.id}`}>{e.status === 'pending_approval' && isAdmin ? 'Review' : 'Manage'}</Link></Button></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
