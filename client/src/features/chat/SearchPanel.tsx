import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { EmptyState, ErrorState } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { chatApi, type SearchHit } from '@/lib/chat';
import { useDebounced } from '@/hooks/useDebounced';
import { CloseButton, Highlight, dayLabel, timeOf } from './chat-ui';

/** Searches the open conversation (scope = "here") or everything the person can access ("all"). */
export function SearchPanel({ conversationId, onClose, onPick }: { conversationId?: string; onClose: () => void; onPick: (hit: SearchHit) => void }) {
  const [q, setQ] = useState(''); const [scope, setScope] = useState<'here' | 'all'>(conversationId ? 'here' : 'all');
  const term = useDebounced(q.trim(), 300);
  const enabled = term.length >= 2;
  const res = useQuery({ queryKey: ['chat', 'search', scope, conversationId, term], enabled, queryFn: () => chatApi.search({ q: term, conversationId: scope === 'here' ? conversationId : undefined, limit: 30 }) });
  return (
    <aside aria-label="Search messages" className="flex h-full min-h-0 w-full flex-col border-l bg-card lg:w-80 lg:shrink-0">
      <div className="flex items-center justify-between border-b px-4 py-3"><h2 className="font-display font-semibold">Search messages</h2><CloseButton onClick={onClose} label="Close search" /></div>
      <div className="space-y-2 border-b p-3">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden /><input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for words…" aria-label="Search messages" className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm" /></div>
        {conversationId && <div role="radiogroup" aria-label="Search scope" className="flex gap-1 text-xs">{(['here', 'all'] as const).map((s) => <button key={s} role="radio" aria-checked={scope === s} onClick={() => setScope(s)} className={`rounded-full px-3 py-1 font-medium ${scope === s ? 'bg-primary text-primary-foreground' : 'bg-secondary'}`}>{s === 'here' ? 'This conversation' : 'All conversations'}</button>)}</div>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        {!enabled ? <EmptyState title="Search your messages" description="Type at least two characters. Deleted messages are never searchable." />
          : res.isLoading ? <div className="space-y-3 p-3"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
          : res.isError ? <ErrorState error={res.error} onRetry={() => void res.refetch()} />
          : res.data!.items.length === 0 ? <EmptyState title="No messages found" description={`Nothing matches “${term}”.`} />
          : <ul className="divide-y">{res.data!.items.map((h) => (
            <li key={h.id}><button onClick={() => onPick(h)} className="block w-full px-4 py-3 text-left hover:bg-secondary/60">
              <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground"><span className="truncate font-medium text-foreground">{h.sender.name}{scope === 'all' && h.conversation.name ? ` · ${h.conversation.name}` : ''}</span><span className="shrink-0">{dayLabel(h.createdAt)}, {timeOf(h.createdAt)}</span></span>
              <span className="mt-0.5 line-clamp-3 text-sm"><Highlight text={h.body} query={term} /></span></button></li>))}</ul>}
      </div>
    </aside>
  );
}
