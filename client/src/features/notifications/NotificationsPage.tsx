import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Settings } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { CATEGORY_LABELS, NOTIFICATION_CATEGORIES, type NotificationCategory } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { notificationsApi, type NotificationItem } from '@/lib/attendance';
import { fmtDateTime } from '@/lib/events';
import { cn } from '@/lib/utils';
import { CATEGORY_ICON } from './categories';

type Filter = 'all' | NotificationCategory;

/** Full notification history: category filters, unread filter, mark-all-read (optionally per category), pagination. */
export default function NotificationsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [category, setCategory] = useState<Filter>('all'); const [unreadOnly, setUnreadOnly] = useState(false); const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['notifications', 'history', category, unreadOnly, page],
    queryFn: () => notificationsApi.list({ page, limit: 20, category: category === 'all' ? undefined : category, unread: unreadOnly ? 'true' : undefined }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const read = useMutation({ mutationFn: (id: string) => notificationsApi.read(id), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const readAll = useMutation({ mutationFn: () => notificationsApi.readAll(category === 'all' ? undefined : category), onSuccess: (_r) => { toast.success(category === 'all' ? 'Everything marked as read' : `${CATEGORY_LABELS[category]} marked as read`); void refresh(); }, onError: (e) => toast.error(errorMessage(e)) });

  const summary = q.data?.summary ?? {};
  const unreadHere = category === 'all' ? q.data?.unread ?? 0 : summary[`unread_${category}`] ?? 0;
  const open = (n: NotificationItem) => { if (!n.readAt) read.mutate(n.id); if (n.link) navigate(n.link); };

  return (
    <div>
      <PageHeader title="Notifications" description="Everything CampusX has told you, newest first."
        actions={<><Button variant="outline" asChild><Link to="/app/notifications/preferences"><Settings className="h-4 w-4" aria-hidden /> Preferences</Link></Button>
          <Button onClick={() => readAll.mutate()} disabled={unreadHere === 0} loading={readAll.isPending}><CheckCheck className="h-4 w-4" aria-hidden /> Mark {category === 'all' ? 'all' : CATEGORY_LABELS[category].toLowerCase()} as read</Button></>} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Notification category" className="flex flex-wrap gap-1.5">
          {(['all', ...NOTIFICATION_CATEGORIES] as Filter[]).map((c) => {
            const n = c === 'all' ? q.data?.unread ?? 0 : summary[`unread_${c}`] ?? 0;
            return <button key={c} role="tab" aria-selected={category === c} onClick={() => { setCategory(c); setPage(1); }} className={cn('flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium', category === c ? 'bg-primary text-primary-foreground' : 'bg-secondary hover:bg-secondary/70')}>{c === 'all' ? 'All' : CATEGORY_LABELS[c]}{n > 0 && <span className={cn('rounded-full px-1.5 text-xs', category === c ? 'bg-white/25' : 'bg-primary text-primary-foreground')} aria-label={`${n} unread`}>{n}</span>}</button>;
          })}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }} /> Unread only</label>
      </div>
      <Card className="overflow-hidden">
        {q.isLoading ? <TableSkeleton rows={6} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          : q.data!.items.length === 0 ? <EmptyState title={unreadOnly ? 'No unread notifications' : 'Nothing here yet'} description={category === 'all' ? 'When something happens — a message, a registration update, an announcement — it shows up here.' : `No ${CATEGORY_LABELS[category as NotificationCategory].toLowerCase()} notifications.`} />
          : <ul className="divide-y">{q.data!.items.map((n) => {
            const Icon = CATEGORY_ICON[n.category ?? 'system'];
            return (
              <li key={n.id}><button onClick={() => open(n)} className={cn('flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-secondary/50', !n.readAt && 'bg-accent/40')}>
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary"><Icon className="h-4 w-4" aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">{!n.readAt && <span className="h-2 w-2 rounded-full bg-primary" aria-label="Unread" />}{n.title}{(n.count ?? 1) > 1 && <span className="rounded-full bg-secondary px-2 text-xs">{n.count} new</span>}<span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-normal text-muted-foreground">{CATEGORY_LABELS[n.category ?? 'system']}</span></span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{n.message}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{fmtDateTime(n.updatedAt ?? n.createdAt)}</span>
                </span>
                {!n.readAt && <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); read.mutate(n.id); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); read.mutate(n.id); } }} className="shrink-0 rounded-md px-2 py-1 text-xs text-primary hover:bg-accent">Mark read</span>}
              </button></li>
            );
          })}</ul>}
        <Pagination meta={q.data?.meta} onPage={setPage} />
      </Card>
    </div>
  );
}
