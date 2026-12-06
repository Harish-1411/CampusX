import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, Hash, Info, Megaphone, MapPin, Search, WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { REPORT_REASONS, type ReportReason } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, Textarea } from '@/components/ui/input';
import { ErrorState, ConfirmDialog } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { chatApi, newClientId, type Conversation, type Message, type MessagePage } from '@/lib/chat';
import { chatStore, useChatStore, useTypingNames } from '@/lib/chat-store';
import { fmtDateTime } from '@/lib/events';
import { cn } from '@/lib/utils';
import { useAuth } from '@/features/auth/AuthContext';
import { activeConversation, chatKeys, upsertMessage, useFallbackInterval } from './ChatRealtime';
import { Avatar, lastSeenLabel } from './chat-ui';
import { Composer, type SendPayload } from './Composer';
import { MessageList } from './MessageList';

const PAGE = 30;
const REASON_LABEL: Record<ReportReason, string> = { spam: 'Spam', harassment: 'Harassment or bullying', inappropriate: 'Inappropriate content', other: 'Something else' };

/** Why the composer is unavailable, in words the person can act on. */
export function readOnlyReason(c: Conversation): string | null {
  if (c.level === 'write') return null;
  if (c.type === 'direct') return 'You can no longer message this person. Your history is still here.';
  if (c.status === 'closed') return 'This conversation has been closed. You can still read it.';
  if (c.event?.status === 'cancelled') return 'This event was cancelled, so the chat is now read-only.';
  if (c.level === 'react') return 'Only organizers and admins can post here. You can react to messages.';
  return 'You can read this conversation but cannot post right now.';
}

export function TypingIndicator({ names }: { names: string[] }) {
  if (names.length === 0) return <div className="h-5" />;
  const label = names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : `${names.length} people are typing`;
  return (
    <div className="flex h-5 items-center gap-1.5 px-5 text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="typing-indicator">
      <span className="flex gap-0.5" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${i * 120}ms` }} />)}</span>{label}…
    </div>
  );
}

export function ConversationAvatar({ c, size = 'md', online }: { c: Conversation; size?: 'sm' | 'md' | 'lg'; online?: boolean }) {
  if (c.type === 'direct') return <Avatar name={c.name} size={size} online={online} />;
  const Icon = c.type === 'event' ? CalendarDays : c.channelKind === 'announcement' ? Megaphone : Hash;
  return <Avatar name={c.name} size={size} icon={<Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5'} aria-hidden />} />;
}

export function usePresenceOf(userId: string | undefined) {
  const live = useChatStore((s) => (userId ? s.presence[userId] : undefined));
  useQuery({ queryKey: ['chat', 'presence', userId], enabled: !!userId, staleTime: 60_000, queryFn: async () => { const m = await chatApi.presence([userId!]); chatStore.mergePresence(m); return m; } });
  return live;
}

interface Props { conversationId: string; onBack: () => void; onToggleDetails: () => void; onToggleSearch: () => void; detailsOpen: boolean; focusMessageId: string | null }

export function ChatWindow({ conversationId, onBack, onToggleDetails, onToggleSearch, detailsOpen, focusMessageId }: Props) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const me = user!.id;
  const poll = useFallbackInterval(8_000);
  const connected = useChatStore((s) => s.connected);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const [reporting, setReporting] = useState<Message | null>(null);
  const [firstUnread, setFirstUnread] = useState<number | null>(null);
  const payloads = useRef(new Map<string, SendPayload>());

  const conv = useQuery({ queryKey: chatKeys.conversation(conversationId), queryFn: () => chatApi.conversation(conversationId), refetchInterval: poll });
  const msgs = useInfiniteQuery({
    queryKey: chatKeys.messages(conversationId),
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => chatApi.messages(conversationId, { limit: PAGE, before: pageParam }),
    getNextPageParam: (last) => (last.hasMore ? last.nextBefore ?? undefined : undefined),
    refetchInterval: poll, // fallback only: while the socket is up, pushes keep this fresh
  });

  const messages = useMemo(() => [...(msgs.data?.pages ?? [])].reverse().flatMap((p) => p.items), [msgs.data]);
  // A search result may live on an older page: keep loading history until the message is on screen.
  useEffect(() => {
    if (focusMessageId && !messages.some((m) => m.id === focusMessageId) && msgs.hasNextPage && !msgs.isFetchingNextPage) void msgs.fetchNextPage();
  }, [focusMessageId, messages, msgs]);
  const typing = useTypingNames(conversationId, me);
  const other = conv.data?.direct;
  const presence = usePresenceOf(other?.userId);

  // Reset per-conversation UI state.
  useEffect(() => { setReplyTo(null); setEditing(null); setFirstUnread(null); activeConversation.id = conversationId; return () => { if (activeConversation.id === conversationId) activeConversation.id = null; }; }, [conversationId]);
  // Remember where "new messages" starts, once, when the conversation first loads.
  const unreadAtOpen = useRef<{ id: string; unread: number; messageSeq: number } | null>(null);
  useEffect(() => {
    if (conv.data && unreadAtOpen.current?.id !== conversationId) {
      unreadAtOpen.current = { id: conversationId, unread: conv.data.unread, messageSeq: conv.data.messageSeq };
      setFirstUnread(conv.data.unread > 0 ? conv.data.messageSeq - conv.data.unread + 1 : null);
    }
  }, [conv.data, conversationId]);

  // Mark as read while the conversation is open, visible, and something newer arrived.
  const lastSeq = messages.length ? messages[messages.length - 1]!.seq : 0;
  const markRead = useCallback(() => {
    if (document.visibilityState !== 'visible' || !conv.data || lastSeq === 0) return;
    if (conv.data.unread === 0 && conv.data.lastReadSeq >= lastSeq) return;
    void chatApi.markRead(conversationId, lastSeq).then((r) => {
      qc.setQueryData<Conversation>(chatKeys.conversation(conversationId), (c) => c && { ...c, unread: r.unread, lastReadSeq: r.lastReadSeq });
      qc.setQueriesData<{ items: Conversation[] }>({ queryKey: chatKeys.conversations }, (d) => d?.items ? { ...d, items: d.items.map((c) => (c.id === conversationId ? { ...c, unread: r.unread } : c)) } : d);
      void qc.invalidateQueries({ queryKey: chatKeys.unread }); void qc.invalidateQueries({ queryKey: ['notifications'] });
    }).catch(() => undefined);
  }, [conv.data, conversationId, lastSeq, qc]);
  useEffect(() => { const t = setTimeout(markRead, 400); return () => clearTimeout(t); }, [markRead]);
  useEffect(() => { const h = () => markRead(); document.addEventListener('visibilitychange', h); window.addEventListener('focus', h); return () => { document.removeEventListener('visibilitychange', h); window.removeEventListener('focus', h); }; }, [markRead]);

  // --- mutations --------------------------------------------------------------
  const setOptimistic = (m: Message) => upsertMessage(qc, m);
  const patch = (cid: string, fn: (m: Message) => Message) => qc.setQueryData<{ pages: MessagePage[]; pageParams: unknown[] }>(chatKeys.messages(conversationId), (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((m) => (m.clientMessageId === cid && m.pending ? fn(m) : m)) })) });

  const deliver = async (cid: string, p: SendPayload) => {
    try {
      const saved = await chatApi.send(conversationId, { body: p.body || undefined, clientMessageId: cid, replyToId: p.replyToId, attachmentIds: p.attachmentIds.length ? p.attachmentIds : undefined, kind: p.kind });
      payloads.current.delete(cid);
      upsertMessage(qc, saved);
    } catch (e) {
      patch(cid, (m) => ({ ...m, pending: false, failed: true }));
      toast.error(errorMessage(e));
    }
  };
  const send = async (p: SendPayload) => {
    const cid = newClientId();
    payloads.current.set(cid, p);
    setOptimistic({
      id: `pending-${cid}`, conversationId, seq: (msgs.data?.pages[0]?.lastSeq ?? 0) + 1, kind: p.kind, sender: { id: me, name: user!.name, role: user!.role, avatarUrl: null }, body: p.body, deleted: false, editedAt: null,
      createdAt: new Date().toISOString(), clientMessageId: cid, replyTo: p.replyTo ? { messageId: p.replyTo.id, senderId: p.replyTo.sender.id, senderName: p.replyTo.sender.name, preview: p.replyTo.body.slice(0, 140), deleted: false } : null,
      attachments: p.attachments, reactions: [], receipt: null, pending: true,
    });
    void deliver(cid, p);
  };
  /** Resends with the SAME clientMessageId, so even if the first attempt actually reached the server no duplicate is created. */
  const retryFailed = (m: Message) => {
    const cid = m.clientMessageId; const p = cid ? payloads.current.get(cid) : undefined; if (!cid || !p) return;
    qc.setQueryData<{ pages: MessagePage[]; pageParams: unknown[] }>(chatKeys.messages(conversationId), (d) => d && { ...d, pages: d.pages.map((pg) => ({ ...pg, items: pg.items.map((x) => (x.clientMessageId === cid ? { ...x, pending: true, failed: false } : x)) })) });
    void deliver(cid, p);
  };

  const edit = useMutation({
    mutationFn: ({ m, body }: { m: Message; body: string }) => chatApi.edit(m.id, body),
    onSuccess: (saved) => upsertMessage(qc, saved),
  });
  const del = useMutation({
    mutationFn: (m: Message) => chatApi.remove(m.id),
    onSuccess: (_r, m) => { qc.setQueryData<{ pages: MessagePage[]; pageParams: unknown[] }>(chatKeys.messages(conversationId), (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((x) => (x.id === m.id ? { ...x, deleted: true, body: '', attachments: [], reactions: [] } : x)) })) }); setDeleting(null); toast.success('Message deleted'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const react = async (m: Message, emoji: string, on: boolean) => {
    const apply = (add: boolean) => qc.setQueryData<{ pages: MessagePage[]; pageParams: unknown[] }>(chatKeys.messages(conversationId), (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((x) => {
      if (x.id !== m.id) return x;
      const cur = x.reactions.find((r) => r.emoji === emoji);
      const reactions = cur ? x.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count + (add ? 1 : -1), reactedByMe: add } : r)).filter((r) => r.count > 0) : add ? [...x.reactions, { emoji, count: 1, reactedByMe: true }] : x.reactions;
      return { ...x, reactions };
    }) })) });
    const already = !!m.reactions.find((r) => r.emoji === emoji)?.reactedByMe;
    if (on === already) return;
    apply(on);
    try { await (on ? chatApi.react(m.id, emoji) : chatApi.unreact(m.id, emoji)); } catch (e) { apply(!on); toast.error(errorMessage(e)); }
  };

  if (conv.isLoading) return <div className="flex flex-1 flex-col gap-3 p-6" aria-busy="true" aria-label="Loading conversation"><Skeleton className="h-12 w-64" /><Skeleton className="h-16 w-2/3" /><Skeleton className="ml-auto h-12 w-1/2" /><Skeleton className="h-20 w-3/5" /></div>;
  if (conv.isError || !conv.data) return <div className="flex flex-1 items-center justify-center"><ErrorState error={conv.error ?? new Error('Not found')} onRetry={() => void conv.refetch()} /></div>;
  const c = conv.data;
  const reason = readOnlyReason(c);
  const isGroup = c.type !== 'direct';
  const subtitle = c.type === 'direct'
    ? presence?.online ? 'Online' : lastSeenLabel(presence?.lastSeenAt ?? null) ?? c.direct?.role.replace('_', ' ') ?? ''
    : c.type === 'event' ? `${c.memberCount ?? 0} participants · Event chat` : `${c.memberCount ?? 0} members${c.description ? ` · ${c.description}` : ''}`;

  return (
    <section aria-label={`Conversation with ${c.name}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b px-3 py-2.5 sm:px-4">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onBack} aria-label="Back to conversations"><ArrowLeft className="h-4 w-4" /></Button>
        <ConversationAvatar c={c} online={c.type === 'direct' ? !!presence?.online : undefined} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-base font-semibold leading-tight">{c.name}</h2>
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">{subtitle}</p>
        </div>
        <Button variant="ghost" size="icon" onClick={onToggleSearch} aria-label="Search in conversation"><Search className="h-4 w-4" /></Button>
        <Button variant={detailsOpen ? 'secondary' : 'ghost'} size="icon" onClick={onToggleDetails} aria-label="Conversation details" aria-pressed={detailsOpen}><Info className="h-4 w-4" /></Button>
      </header>

      {c.event && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-accent/40 px-4 py-2 text-xs" data-testid="event-banner">
          <Link to={`/events/${c.event.slug}`} className="font-semibold text-accent-foreground hover:underline">{c.event.title}</Link>
          <span className="flex items-center gap-1 text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" aria-hidden />{fmtDateTime(c.event.startAt)}</span>
          {c.event.venue && <span className="flex items-center gap-1 text-muted-foreground"><MapPin className="h-3.5 w-3.5" aria-hidden />{c.event.venue}</span>}
          <span className="rounded-full bg-card px-2 py-0.5 font-medium capitalize">{c.event.status.replace(/_/g, ' ')}</span>
        </div>
      )}
      {!connected && <div role="status" className="flex items-center gap-2 border-b bg-amber-50 px-4 py-1.5 text-xs text-amber-900"><WifiOff className="h-3.5 w-3.5" aria-hidden /> Reconnecting… messages will keep refreshing automatically.</div>}

      {msgs.isLoading ? (
        <div className="flex-1 space-y-4 p-6" aria-busy="true" aria-label="Loading messages"><Skeleton className="h-12 w-2/3" /><Skeleton className="ml-auto h-12 w-1/2" /><Skeleton className="h-12 w-3/5" /></div>
      ) : msgs.isError ? (
        <div className="flex flex-1 items-center justify-center"><ErrorState error={msgs.error} onRetry={() => void msgs.refetch()} /></div>
      ) : messages.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center"><ConversationAvatar c={c} size="lg" /><p className="font-medium">{c.type === 'direct' ? `Say hello to ${c.name}` : 'No messages yet'}</p><p className="max-w-xs text-sm text-muted-foreground">{reason ?? 'Be the first to write something.'}</p></div>
      ) : (
        <MessageList messages={messages} hasMore={!!msgs.hasNextPage} loadingOlder={msgs.isFetchingNextPage} onLoadOlder={() => void msgs.fetchNextPage()} firstUnreadSeq={firstUnread} focusId={focusMessageId} isGroup={isGroup}
          actions={{ me, canReact: c.level !== 'read', isModerator: c.isModerator, isGroup, onReply: (m) => { setEditing(null); setReplyTo(m); }, onEdit: (m) => { setReplyTo(null); setEditing(m); }, onDelete: setDeleting, onReact: (m, e, on) => void react(m, e, on), onReport: setReporting, onJump: () => undefined, onRetry: retryFailed }} />
      )}

      <TypingIndicator names={typing} />
      <Composer conversationId={conversationId} disabledReason={reason} canAnnounce={c.isModerator && c.type !== 'direct'} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} editing={editing} onCancelEdit={() => setEditing(null)}
        onSend={send} onSaveEdit={async (m, body) => { await edit.mutateAsync({ m, body }); }} />

      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title="Delete this message?" description={deleting && deleting.sender.id !== me ? 'This removes the message for everyone. The action is recorded in the audit log.' : 'This removes the message for everyone in the conversation.'} confirmLabel="Delete" destructive loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting)} />
      <ReportDialog message={reporting} onClose={() => setReporting(null)} />
    </section>
  );
}

function ReportDialog({ message, onClose }: { message: Message | null; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason>('spam'); const [details, setDetails] = useState('');
  const m = useMutation({ mutationFn: () => chatApi.report(message!.id, { reason, details: details.trim() || undefined }), onSuccess: () => { toast.success('Thanks. A moderator will review this message.'); setDetails(''); onClose(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Dialog open={!!message} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Report message</DialogTitle><DialogDescription>Moderators of this conversation will see the message and your reason. The author is not told who reported it.</DialogDescription></DialogHeader>
        {message && <blockquote className="mb-3 line-clamp-3 rounded-md border-l-4 bg-secondary/60 px-3 py-2 text-sm">{message.body || '📎 Attachment'}</blockquote>}
        <div className="space-y-3">
          <div><Label htmlFor="report-reason">Reason</Label><Select id="report-reason" value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>{REPORT_REASONS.map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}</Select></div>
          <div><Label htmlFor="report-details">Details (optional)</Label><Textarea id="report-details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} placeholder="Anything that helps the moderators" /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => m.mutate()} loading={m.isPending}>Submit report</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
