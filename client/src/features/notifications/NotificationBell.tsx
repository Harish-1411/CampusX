import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, Settings } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { notificationsApi, type NotificationItem } from '@/lib/attendance';
import { fmtDateTime } from '@/lib/events';
import { cn } from '@/lib/utils';
import { CATEGORY_ICON } from './categories';
import { useNotificationEffects } from './useNotificationEffects';

/** Header bell: unread badge, the 15 most recent notifications, quick actions. Live updates arrive over the socket. */
export function NotificationBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useNotificationEffects();
  const q = useQuery({ queryKey: ['notifications', 'bell'], queryFn: () => notificationsApi.list({ limit: 15 }), refetchInterval: 60_000 });
  const read = useMutation({ mutationFn: (id: string) => notificationsApi.read(id), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const readAll = useMutation({ mutationFn: () => notificationsApi.readAll(), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, []);

  const unread = q.data?.unread ?? 0;
  const go = (n: NotificationItem) => { if (!n.readAt) read.mutate(n.id); setOpen(false); if (n.link) navigate(n.link); };

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-expanded={open} aria-haspopup="dialog" className="relative rounded-md p-2 hover:bg-secondary">
        <Bell className="h-5 w-5" aria-hidden />
        {unread > 0 && <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white" data-testid="unread-count">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="absolute right-0 z-30 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-lg border bg-card shadow-lg">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <p className="text-sm font-semibold">Notifications</p>
            <div className="flex items-center gap-3">
              {unread > 0 && <button onClick={() => readAll.mutate()} className="flex items-center gap-1 text-xs text-primary hover:underline"><CheckCheck className="h-3.5 w-3.5" aria-hidden /> Mark all read</button>}
              <Link to="/app/notifications/preferences" onClick={() => setOpen(false)} aria-label="Notification settings" className="text-muted-foreground hover:text-foreground"><Settings className="h-4 w-4" aria-hidden /></Link>
            </div>
          </div>
          <ul className="max-h-96 divide-y overflow-y-auto">
            {q.isLoading && <li className="p-4 text-sm text-muted-foreground">Loading…</li>}
            {q.isError && <li role="alert" className="p-4 text-sm text-destructive">Couldn’t load notifications.</li>}
            {q.data?.items.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">You’re all caught up.</li>}
            {q.data?.items.map((n) => {
              const Icon = CATEGORY_ICON[n.category ?? 'system'];
              return (
                <li key={n.id}><button onClick={() => go(n)} className={cn('flex w-full gap-3 px-4 py-3 text-left hover:bg-secondary/60', !n.readAt && 'bg-accent/40')}>
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium">{!n.readAt && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}<span className="truncate">{n.title}</span>{(n.count ?? 1) > 1 && <span className="shrink-0 rounded-full bg-secondary px-1.5 text-[11px]">{n.count} new</span>}</span>
                    <span className="mt-0.5 line-clamp-2 block text-sm text-muted-foreground">{n.message}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">{fmtDateTime(n.updatedAt ?? n.createdAt)}</span>
                  </span>
                </button></li>
              );
            })}
          </ul>
          <Link to="/app/notifications" onClick={() => setOpen(false)} className="block border-t px-4 py-2.5 text-center text-sm font-medium text-primary hover:bg-secondary/60">View all notifications</Link>
        </div>
      )}
    </div>
  );
}
