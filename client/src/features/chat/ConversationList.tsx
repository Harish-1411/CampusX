import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BellOff, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/common';
import { chatApi, type Conversation } from '@/lib/chat';
import { useChatStore } from '@/lib/chat-store';
import { useDebounced } from '@/hooks/useDebounced';
import { cn } from '@/lib/utils';
import { chatKeys, useFallbackInterval } from './ChatRealtime';
import { ConversationAvatar } from './ChatWindow';
import { listTime } from './chat-ui';

type Tab = 'all' | 'direct' | 'event' | 'channel' | 'archived';
const TABS: { id: Tab; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'direct', label: 'Direct' }, { id: 'event', label: 'Events' }, { id: 'channel', label: 'Channels' }, { id: 'archived', label: 'Archived' }];

export function ConversationList({ activeId, onSelect, onNew }: { activeId?: string; onSelect: (c: Conversation) => void; onNew: () => void }) {
  const [tab, setTab] = useState<Tab>('all'); const [q, setQ] = useState('');
  const search = useDebounced(q, 250);
  const poll = useFallbackInterval(15_000);
  const presence = useChatStore((s) => s.presence);
  const params = { limit: 100, ...(tab === 'archived' ? { archived: 'true' } : tab !== 'all' ? { type: tab } : {}), ...(search ? { q: search } : {}) };
  const list = useQuery({ queryKey: [...chatKeys.conversations, params], queryFn: () => chatApi.conversations(params), refetchInterval: poll });
  const total = list.data?.unread ?? 0;

  return (
    <aside aria-label="Conversations" className="flex min-h-0 w-full flex-col border-r lg:w-80 lg:shrink-0">
      <div className="space-y-3 border-b p-3">
        <div className="flex items-center justify-between"><h1 className="font-display text-lg font-semibold">Messages{total > 0 && <span className="ml-2 rounded-full bg-primary px-2 py-0.5 align-middle text-xs text-primary-foreground" aria-label={`${total} unread`}>{total > 99 ? '99+' : total}</span>}</h1>
          <Button size="sm" onClick={onNew}><Plus className="h-4 w-4" aria-hidden /> New</Button></div>
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm" /></div>
        <div role="tablist" aria-label="Conversation filter" className="flex gap-1 overflow-x-auto">
          {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-medium', tab === t.id ? 'bg-primary text-primary-foreground' : 'bg-secondary hover:bg-secondary/70')}>{t.label}</button>)}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={list.isLoading}>
        {list.isLoading ? <div className="space-y-3 p-3" aria-label="Loading conversations">{Array.from({ length: 6 }, (_, i) => <div key={i} className="flex gap-3"><Skeleton className="h-10 w-10 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-1/2" /><Skeleton className="h-3 w-4/5" /></div></div>)}</div>
          : list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          : list.data!.items.length === 0 ? <EmptyState title={search ? 'No matches' : tab === 'archived' ? 'Nothing archived' : 'No conversations yet'} description={search ? 'Try a different name.' : tab === 'archived' ? 'Archived conversations appear here.' : 'Start a chat with someone, or join an event or channel.'} action={!search && tab !== 'archived' ? <Button size="sm" onClick={onNew}>Start a conversation</Button> : undefined} />
          : <ul>{list.data!.items.map((c) => {
            const online = c.direct ? presence[c.direct.userId]?.online : undefined;
            return (
              <li key={c.id}>
                <button onClick={() => onSelect(c)} aria-current={c.id === activeId ? 'true' : undefined} aria-label={`${c.name}${c.unread ? `, ${c.unread} unread` : ''}`} className={cn('flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-secondary/60', c.id === activeId && 'bg-accent/60')}>
                  <ConversationAvatar c={c} online={c.type === 'direct' ? !!online : undefined} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2"><span className={cn('truncate text-sm', c.unread ? 'font-semibold' : 'font-medium')}>{c.name}</span><span className="shrink-0 text-[11px] text-muted-foreground">{c.lastMessage ? listTime(c.lastMessage.at) : ''}</span></span>
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn('truncate text-xs', c.unread ? 'text-foreground' : 'text-muted-foreground')}>{c.lastMessage ? `${c.type !== 'direct' && c.lastMessage.senderName && c.lastMessage.kind !== 'system' ? `${c.lastMessage.senderName.split(' ')[0]}: ` : ''}${c.lastMessage.preview}` : c.type === 'direct' ? 'No messages yet' : c.description ?? 'No messages yet'}</span>
                      <span className="flex shrink-0 items-center gap-1">{c.mutedUntil && <BellOff className="h-3.5 w-3.5 text-muted-foreground" aria-label="Muted" />}{c.unread > 0 && <span className={cn('flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold', c.mutedUntil ? 'bg-slate-300 text-slate-700' : 'bg-primary text-primary-foreground')}>{c.unread > 99 ? '99+' : c.unread}</span>}</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}</ul>}
      </div>
    </aside>
  );
}
