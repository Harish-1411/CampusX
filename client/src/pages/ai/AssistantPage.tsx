import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, Bot, MessageSquarePlus, Menu, Pencil, RefreshCw, Send, Square, Trash2, User as UserIcon } from 'lucide-react';
import { AI_LIMITS, type AiConversationDto, type AiMessageDto } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog, ErrorState, PageHeader } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, errorMessage } from '@/lib/api';
import { aiApi, streamChat, streamRegenerate } from '@/lib/ai';
import { cn } from '@/lib/utils';
import { AiConfigBanner, CopyButton, Markdown, PrivacyNote, useAiStatus } from '@/features/ai/components';

interface Pending { userText: string | null; /** Set once the server has stored the question, so the optimistic copy can be dropped when the saved one loads. */ userMsgId?: string; assistantText: string; failed: { code: string; message: string } | null }

export default function AssistantPage() {
  const { conversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const status = useAiStatus();
  const aiReady = status.data?.configured !== false;

  const [search, setSearch] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [older, setOlder] = useState<AiMessageDto[]>([]);
  const [rename, setRename] = useState<AiConversationDto | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [toDelete, setToDelete] = useState<AiConversationDto | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const activeRef = useRef<string | undefined>(conversationId);
  activeRef.current = conversationId;

  const conversations = useQuery({ queryKey: ['ai', 'conversations', search], queryFn: () => aiApi.conversations({ q: search || undefined, limit: 50 }) });
  const messages = useQuery({ queryKey: ['ai', 'messages', conversationId], queryFn: () => aiApi.messages(conversationId!, { limit: 50 }), enabled: !!conversationId });
  const suggestions = useQuery({ queryKey: ['ai', 'suggestions'], queryFn: aiApi.suggestions, enabled: !conversationId && aiReady });
  const loaded = useMemo(() => [...older, ...(messages.data?.items ?? [])], [older, messages.data]);
  useEffect(() => setOlder([]), [conversationId]);

  useEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [loaded.length, pending?.assistantText, pending?.userText]);
  const onScroll = () => { const el = scroller.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };

  const refresh = useCallback((id?: string) => {
    void qc.invalidateQueries({ queryKey: ['ai', 'conversations'] });
    if (id) void qc.invalidateQueries({ queryKey: ['ai', 'messages', id] });
  }, [qc]);

  const run = useCallback(async (kind: 'send' | 'regenerate', text?: string) => {
    if (streaming) return;
    setStreaming(true); setNotice(null); stick.current = true;
    setPending({ userText: kind === 'send' ? text! : null, assistantText: '', failed: null });
    const controller = new AbortController(); abort.current = controller;
    let convId = activeRef.current; let ended = false;
    const handlers = {
      onMeta: (m: { conversation: AiConversationDto; userMessage: AiMessageDto | null; redacted: boolean }) => {
        convId = m.conversation.id;
        if (m.userMessage) setPending((p) => (p ? { ...p, userMsgId: m.userMessage!.id } : p));
        if (m.redacted) setNotice('Sensitive details in your message (such as card numbers, ID numbers or passwords) were masked before being sent.');
        if (activeRef.current !== m.conversation.id) navigate(`/app/ai/assistant/${m.conversation.id}`, { replace: true });
      },
      onDelta: (t: string) => setPending((p) => (p ? { ...p, assistantText: p.assistantText + t } : p)),
      onDone: () => { ended = true; },
      onError: (e: { code: string; message: string }) => { ended = true; setPending((p) => (p ? { ...p, failed: e } : p)); },
    };
    try {
      if (kind === 'send') await streamChat({ message: text!, conversationId: activeRef.current }, handlers, controller.signal);
      else await streamRegenerate(activeRef.current!, handlers, controller.signal);
      if (!ended) throw new Error('stream ended early');
      setPending((p) => (p?.failed ? p : null));
    } catch (err) {
      if ((err as Error).name === 'AbortError') setPending(null); // the server keeps the partial answer
      else if (err instanceof ApiError) setPending({ userText: kind === 'send' ? text! : null, assistantText: '', failed: { code: err.code, message: err.message } });
      else setPending((p) => (p ? { ...p, failed: { code: 'NETWORK', message: 'The connection was interrupted. Your question was kept; try again.' } } : p));
    } finally {
      setStreaming(false); abort.current = null; refresh(convId);
    }
  }, [navigate, refresh, streaming]);

  // Once the refreshed server copy has loaded, drop the temporary copy of a finished exchange.
  useEffect(() => { if (!streaming && pending && !pending.failed && messages.data) setPending(null); }, [messages.data, streaming, pending]);

  const send = (text: string) => { const t = text.trim(); if (!t || streaming || !aiReady) return; setDraft(''); void run('send', t); };
  const stop = () => abort.current?.abort();
  const newChat = () => { if (streaming) return; setPending(null); setNotice(null); navigate('/app/ai/assistant'); setListOpen(false); };

  const del = useMutation({ mutationFn: (id: string) => aiApi.deleteConversation(id), onSuccess: (_r, id) => { setToDelete(null); if (conversationId === id) navigate('/app/ai/assistant'); refresh(); } });
  const clear = useMutation({ mutationFn: aiApi.clearConversations, onSuccess: () => { setClearOpen(false); setPending(null); navigate('/app/ai/assistant'); refresh(); } });
  const ren = useMutation({ mutationFn: ({ id, title }: { id: string; title: string }) => aiApi.renameConversation(id, title), onSuccess: () => { setRename(null); refresh(conversationId); } });

  const loadEarlier = async () => {
    const first = loaded[0]; if (!first || !conversationId) return;
    const page = await aiApi.messages(conversationId, { limit: 50, before: first.seq });
    setOlder((o) => [...page.items, ...o]);
    setOlderHasMore(page.hasMore);
  };
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  useEffect(() => setOlderHasMore(null), [conversationId]);
  const hasMore = olderHasMore ?? messages.data?.hasMore ?? false;

  const lastAssistant = [...loaded].reverse().find((m) => m.role === 'assistant');
  const lastIsAssistant = loaded.at(-1)?.role === 'assistant';
  const canRegenerate = !streaming && !!conversationId && loaded.length > 0 && (lastIsAssistant || loaded.at(-1)?.role === 'user');
  const list = conversations.data?.data ?? [];
  const active = list.find((c) => c.id === conversationId);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b p-3">
        <Button className="w-full" onClick={newChat} disabled={streaming}><MessageSquarePlus className="mr-2 h-4 w-4" aria-hidden />New chat</Button>
        <Input type="search" aria-label="Search conversations" placeholder="Search conversations" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} />
      </div>
      <nav aria-label="Conversation history" className="flex-1 overflow-y-auto p-2">
        {conversations.isLoading && <div className="space-y-2 p-1">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>}
        {conversations.isError && <ErrorState error={conversations.error} onRetry={() => conversations.refetch()} />}
        {!conversations.isLoading && list.length === 0 && <p className="p-3 text-sm text-muted-foreground">{search ? 'No conversations match your search.' : 'Your conversations will appear here.'}</p>}
        <ul className="space-y-1">
          {list.map((c) => (
            <li key={c.id} className={cn('group flex items-center rounded-md', c.id === conversationId ? 'bg-accent' : 'hover:bg-secondary')}>
              <button className="min-w-0 flex-1 px-3 py-2 text-left text-sm" aria-current={c.id === conversationId ? 'page' : undefined} onClick={() => { if (!streaming) { navigate(`/app/ai/assistant/${c.id}`); setListOpen(false); } }}>
                <span className="block truncate font-medium">{c.title}</span>
                <span className="text-xs text-muted-foreground">{new Date(c.lastMessageAt).toLocaleDateString()}</span>
              </button>
              <button className="p-1.5 text-muted-foreground opacity-70 hover:text-foreground focus:opacity-100 group-hover:opacity-100" aria-label={`Rename conversation ${c.title}`} onClick={() => { setRename(c); setRenameValue(c.title); }}><Pencil className="h-3.5 w-3.5" /></button>
              <button className="p-1.5 text-muted-foreground opacity-70 hover:text-destructive focus:opacity-100 group-hover:opacity-100" aria-label={`Delete conversation ${c.title}`} onClick={() => setToDelete(c)}><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      </nav>
      {list.length > 0 && <div className="border-t p-3"><Button variant="ghost" size="sm" className="w-full text-destructive hover:text-destructive" onClick={() => setClearOpen(true)}>Clear chat history</Button></div>}
    </div>
  );

  const showEmpty = !conversationId && !pending;
  const notConfigured = pending?.failed?.code === 'AI_NOT_CONFIGURED';

  return (
    <div>
      <PageHeader title="AI assistant" description="Ask about careers, learning paths, programming concepts, resumes, interviews and CampusX events." actions={<Button variant="outline" className="md:hidden" onClick={() => setListOpen((o) => !o)} aria-expanded={listOpen}><Menu className="mr-2 h-4 w-4" aria-hidden />Conversations</Button>} />
      <AiConfigBanner status={status.data} />
      <div className="relative flex h-[calc(100vh-15rem)] min-h-[28rem] overflow-hidden rounded-lg border bg-card">
        <aside className={cn('absolute inset-y-0 left-0 z-20 w-72 border-r bg-card md:static md:block', listOpen ? 'block' : 'hidden')}>{sidebar}</aside>
        <section className="flex min-w-0 flex-1 flex-col" aria-label="Conversation">
          <div className="border-b px-4 py-2.5 text-sm font-medium">{active?.title ?? (conversationId && messages.data?.conversation.title) ?? 'New conversation'}</div>
          <div ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-label="Messages" className="flex-1 space-y-4 overflow-y-auto p-4">
            {conversationId && messages.isLoading && <div className="space-y-3"><Skeleton className="h-16 w-2/3" /><Skeleton className="ml-auto h-12 w-1/2" /><Skeleton className="h-24 w-3/4" /></div>}
            {conversationId && messages.isError && <ErrorState error={messages.error} onRetry={() => messages.refetch()} />}
            {hasMore && <div className="text-center"><Button variant="ghost" size="sm" onClick={loadEarlier}><ArrowDown className="mr-1 h-3.5 w-3.5 rotate-180" aria-hidden />Load earlier messages</Button></div>}
            {showEmpty && (
              <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-8 text-center">
                <Bot className="h-10 w-10 text-primary" aria-hidden />
                <h2 className="text-xl font-semibold">How can I help with your career today?</h2>
                <p className="text-sm text-muted-foreground">I know your CampusX profile and can use your latest resume analysis. Try one of these:</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {aiReady && (suggestions.data ?? []).map((s) => <button key={s} className="rounded-full border bg-background px-3 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50" disabled={!aiReady || streaming} onClick={() => send(s)}>{s}</button>)}
                </div>
              </div>
            )}
            {loaded.map((m) => (
              <Bubble key={m.id} m={m} showRegenerate={canRegenerate && m.id === lastAssistant?.id && lastIsAssistant} onRegenerate={() => void run('regenerate')} />
            ))}
            {pending?.userText && !loaded.some((x) => x.id === pending.userMsgId) && <Bubble m={{ id: 'tmp-u', conversationId: '', seq: 0, role: 'user', content: pending.userText, status: 'complete', createdAt: '' }} />}
            {pending && !pending.failed && (
              <div className="flex gap-3" aria-busy={streaming}>
                <Avatar role="assistant" />
                <div className="min-w-0 max-w-[85%] rounded-lg bg-secondary px-4 py-3">
                  {pending.assistantText ? <Markdown>{pending.assistantText}</Markdown> : <span className="flex items-center gap-1 text-sm text-muted-foreground" role="status">Thinking<span className="animate-pulse">…</span></span>}
                </div>
              </div>
            )}
            {pending?.failed && (
              <div role="alert" className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <div className="flex-1"><p className="font-medium">{notConfigured ? 'AI is not configured' : 'The assistant could not answer'}</p><p>{pending.failed.message}</p></div>
                {!notConfigured && conversationId && <Button size="sm" variant="outline" onClick={() => void run('regenerate')} disabled={streaming}><RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden />Try again</Button>}
                {!notConfigured && !conversationId && pending.userText && <Button size="sm" variant="outline" onClick={() => send(pending.userText!)}>Try again</Button>}
              </div>
            )}
          </div>
          {notice && <p role="status" className="border-t bg-amber-50 px-4 py-1.5 text-xs text-amber-900">{notice}</p>}
          <form className="border-t p-3" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
            <div className="flex items-end gap-2">
              <Textarea aria-label="Message the AI assistant" placeholder={aiReady ? 'Ask anything about your career or studies…  (Enter to send, Shift+Enter for a new line)' : 'AI is not configured on this server'} rows={2} maxLength={AI_LIMITS.chatMessageMaxChars} value={draft} disabled={!aiReady}
                onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(draft); } }} className="max-h-40 min-h-[3rem] resize-none" />
              {streaming
                ? <Button type="button" variant="outline" onClick={stop} aria-label="Stop generating"><Square className="mr-1.5 h-4 w-4" aria-hidden />Stop</Button>
                : <Button type="submit" disabled={!draft.trim() || !aiReady} aria-label="Send message"><Send className="mr-1.5 h-4 w-4" aria-hidden />Send</Button>}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-3">
              <PrivacyNote />
              {draft.length > AI_LIMITS.chatMessageMaxChars * 0.8 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{draft.length}/{AI_LIMITS.chatMessageMaxChars}</span>}
            </div>
          </form>
        </section>
      </div>

      <Dialog open={!!rename} onOpenChange={(o) => !o && setRename(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Rename conversation</DialogTitle></DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); if (rename && renameValue.trim()) ren.mutate({ id: rename.id, title: renameValue.trim() }); }}>
            <Input aria-label="Conversation title" value={renameValue} maxLength={AI_LIMITS.titleMaxChars} onChange={(e) => setRenameValue(e.target.value)} autoFocus />
            {ren.isError && <p role="alert" className="mt-2 text-sm text-destructive">{errorMessage(ren.error)}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setRename(null)}>Cancel</Button><Button type="submit" loading={ren.isPending} disabled={!renameValue.trim()}>Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title="Delete this conversation?" description={`“${toDelete?.title ?? ''}” and all its messages will be permanently deleted.`} confirmLabel="Delete conversation" destructive loading={del.isPending} onConfirm={() => toDelete && del.mutate(toDelete.id)} />
      <ConfirmDialog open={clearOpen} onOpenChange={setClearOpen} title="Clear all chat history?" description="Every conversation and message with the AI assistant will be permanently deleted. This cannot be undone." confirmLabel="Clear everything" destructive loading={clear.isPending} onConfirm={() => clear.mutate()} />
    </div>
  );
}

const Avatar = ({ role }: { role: 'user' | 'assistant' }) => (
  <div aria-hidden className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', role === 'assistant' ? 'bg-primary text-primary-foreground' : 'bg-navy text-white')}>{role === 'assistant' ? <Bot className="h-4 w-4" /> : <UserIcon className="h-4 w-4" />}</div>
);

function Bubble({ m, showRegenerate, onRegenerate }: { m: AiMessageDto; showRegenerate?: boolean; onRegenerate?: () => void }) {
  if (m.role === 'user') {
    return (
      <div className="flex flex-row-reverse gap-3"><Avatar role="user" /><div className="max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-primary px-4 py-2.5 text-sm text-primary-foreground">{m.content}</div></div>
    );
  }
  return (
    <div className="flex gap-3">
      <Avatar role="assistant" />
      <div className="min-w-0 max-w-[85%]">
        <div className="rounded-lg bg-secondary px-4 py-3"><Markdown>{m.content}</Markdown>{m.status === 'stopped' && <p className="mt-2 text-xs italic text-muted-foreground">Stopped before finishing.</p>}</div>
        <div className="mt-1 flex items-center gap-1">
          <CopyButton text={m.content} label="Copy response" />
          {showRegenerate && <Button type="button" variant="ghost" size="sm" onClick={onRegenerate}><RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden />Regenerate</Button>}
        </div>
      </div>
    </div>
  );
}
