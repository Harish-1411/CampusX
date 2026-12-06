import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { chatApi, type Conversation, type SearchHit } from '@/lib/chat';
import { cn } from '@/lib/utils';
import { chatKeys } from './ChatRealtime';
import { ChatWindow } from './ChatWindow';
import { ConversationList } from './ConversationList';
import { DetailsPanel } from './DetailsPanel';
import { NewConversationDialog } from './NewConversationDialog';
import { SearchPanel } from './SearchPanel';

type Panel = 'details' | 'search' | null;

/**
 * Inbox + conversation + side panel. Responsive: on phones and tablets one pane is shown at a time
 * (list -> chat -> panel); from the `lg` breakpoint the list and chat sit side by side.
 * Deep links: /app/messages/:id, ?event=<eventId> (join and open an event chat), ?with=<userId> (open a direct chat).
 */
export default function ChatPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [newOpen, setNewOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const handled = useRef(false);

  const open = (c: Pick<Conversation, 'id'>) => { setPanel(null); setNewOpen(false); void qc.invalidateQueries({ queryKey: chatKeys.conversations }); navigate(`/app/messages/${c.id}`); };

  useEffect(() => {
    const eventId = params.get('event'); const withUser = params.get('with');
    if (handled.current || (!eventId && !withUser)) return;
    handled.current = true;
    const run = eventId ? chatApi.joinEvent(eventId) : chatApi.openDirect(withUser!);
    run.then((c) => { void qc.invalidateQueries({ queryKey: chatKeys.conversations }); navigate(`/app/messages/${c.id}`, { replace: true }); })
      .catch((e) => { toast.error(errorMessage(e)); setParams({}, { replace: true }); });
  }, [params, navigate, qc, setParams]);

  useEffect(() => { setPanel(null); setFocus(null); }, [conversationId]);
  useEffect(() => { document.title = 'Messages · CampusX'; }, []);

  const pickHit = (h: SearchHit) => {
    setFocus(h.id); setTimeout(() => setFocus(null), 5000);
    if (h.conversationId !== conversationId) navigate(`/app/messages/${h.conversationId}`);
    if (window.matchMedia?.('(max-width: 1023px)').matches) setPanel(null);
  };

  return (
    <div className="flex h-[calc(100dvh-8.5rem)] min-h-[520px] overflow-hidden rounded-lg border bg-card shadow-sm" data-testid="chat-page">
      <div className={cn('min-h-0 w-full lg:flex lg:w-auto', conversationId ? 'hidden' : 'flex')}>
        <ConversationList activeId={conversationId} onSelect={open} onNew={() => setNewOpen(true)} />
      </div>

      <main className={cn('relative min-h-0 min-w-0 flex-1 flex-col lg:flex', conversationId ? 'flex' : 'hidden')} aria-label="Conversation">
        {conversationId ? (
          <div className="flex min-h-0 flex-1">
            <ChatWindow key={conversationId} conversationId={conversationId} focusMessageId={focus} detailsOpen={panel === 'details'}
              onBack={() => navigate('/app/messages')} onToggleDetails={() => setPanel((p) => (p === 'details' ? null : 'details'))} onToggleSearch={() => setPanel((p) => (p === 'search' ? null : 'search'))} />
            {panel && (
              <div className="absolute inset-0 z-20 bg-card lg:static lg:inset-auto lg:z-auto">
                {panel === 'details'
                  ? <DetailsPanel conversationId={conversationId} onClose={() => setPanel(null)} onLeft={() => navigate('/app/messages')} />
                  : <SearchPanel conversationId={conversationId} onClose={() => setPanel(null)} onPick={pickHit} />}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent text-accent-foreground"><MessageSquare className="h-8 w-8" aria-hidden /></span>
            <h2 className="font-display text-xl font-semibold">Your messages</h2>
            <p className="max-w-sm text-sm text-muted-foreground">Choose a conversation from the list, or start a new one with a classmate, an organizer, an event group or a college channel.</p>
            <Button onClick={() => setNewOpen(true)}>Start a conversation</Button>
          </div>
        )}
      </main>

      <NewConversationDialog open={newOpen} onOpenChange={setNewOpen} onOpened={open} />
    </div>
  );
}
