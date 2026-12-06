import { useEffect } from 'react';
import { useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { chatApi, type Conversation, type Message, type MessagePage } from '@/lib/chat';
import { chatStore, useChatStore } from '@/lib/chat-store';
import { acquireSocket, releaseSocket } from '@/lib/socket';

/** The conversation currently on screen and focused. Used so a message you are looking at is not counted as unread. */
export const activeConversation = { id: null as string | null };

export const chatKeys = {
  all: ['chat'] as const,
  conversations: ['chat', 'conversations'] as const,
  conversation: (id: string) => ['chat', 'conversation', id] as const,
  messages: (id: string) => ['chat', 'messages', id] as const,
  unread: ['chat', 'unread'] as const,
  members: (id: string) => ['chat', 'members', id] as const,
};

type Pages = InfiniteData<MessagePage, number | undefined>;

function patchMessages(qc: QueryClient, conversationId: string, fn: (m: Message) => Message) {
  qc.setQueryData<Pages>(chatKeys.messages(conversationId), (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map(fn) })) });
}

/** Adds a message to the newest page, replacing an optimistic copy (same clientMessageId) and ignoring duplicates. */
export function upsertMessage(qc: QueryClient, m: Message) {
  qc.setQueryData<Pages>(chatKeys.messages(m.conversationId), (d) => {
    if (!d) return d;
    const exists = d.pages.some((p) => p.items.some((x) => x.id === m.id));
    if (exists) return { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((x) => (x.id === m.id ? { ...x, ...m, receipt: m.receipt ?? x.receipt, reactions: m.reactions.length ? m.reactions : x.reactions } : x)) })) };
    const mine = d.pages.some((p) => p.items.some((x) => x.clientMessageId && x.clientMessageId === m.clientMessageId && x.pending));
    const [first, ...rest] = d.pages;
    if (!first) return d;
    const items = mine ? first.items.map((x) => (x.pending && x.clientMessageId === m.clientMessageId ? m : x)) : [...first.items, m];
    return { ...d, pages: [{ ...first, items, lastSeq: Math.max(first.lastSeq, m.seq) }, ...rest] };
  });
}

function debounced(fn: () => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Object.assign(() => { clearTimeout(t); t = setTimeout(fn, ms); }, { cancel: () => clearTimeout(t) });
}

/**
 * Mounted once inside the dashboard. Translates server pushes into cache updates, so every screen
 * (inbox, open chat, unread badge) stays current without polling. If the socket is down, screens poll instead.
 */
export function ChatRealtime() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const me = user?.id;

  useEffect(() => {
    if (!me) return;
    const socket = acquireSocket();
    chatStore.setConnected(socket.connected);
    const refreshLists = debounced(() => { void qc.invalidateQueries({ queryKey: chatKeys.conversations }); void qc.invalidateQueries({ queryKey: chatKeys.unread }); }, 350);
    const refreshMessages = (id: string) => debounced(() => void qc.invalidateQueries({ queryKey: chatKeys.messages(id) }), 500)();

    const onConnect = () => {
      chatStore.setConnected(true);
      socket.emit('chat:sync', () => undefined); // re-validate rooms and catch up on anything missed while offline
      void qc.invalidateQueries({ queryKey: chatKeys.all });
    };
    const onDisconnect = () => chatStore.setConnected(false);

    const onMessage = (m: Message) => {
      upsertMessage(qc, m);
      const mine = m.sender.id === me;
      const viewing = activeConversation.id === m.conversationId && document.visibilityState === 'visible';
      qc.setQueriesData<{ items: Conversation[]; unread: number; unreadConversations: number }>({ queryKey: chatKeys.conversations }, (d) => {
        if (!d?.items) return d;
        const idx = d.items.findIndex((c) => c.id === m.conversationId);
        if (idx < 0) return d;
        const c = d.items[idx]!;
        const updated: Conversation = { ...c, messageSeq: Math.max(c.messageSeq, m.seq), lastMessageAt: m.createdAt, unread: mine || viewing ? c.unread : c.unread + 1,
          lastMessage: { preview: m.body || '📎 Attachment', senderName: m.sender.name, kind: m.kind, at: m.createdAt, seq: m.seq } };
        return { ...d, items: [updated, ...d.items.filter((_, i) => i !== idx)] };
      });
      const known = qc.getQueriesData<{ items: Conversation[] }>({ queryKey: chatKeys.conversations }).some(([, d]) => d?.items?.some((c) => c.id === m.conversationId));
      if (!known) refreshLists(); // a conversation we have not loaded yet (e.g. a brand-new chat)
      else void qc.invalidateQueries({ queryKey: chatKeys.unread });
      if (!mine) socket.emit('message:delivered', { conversationId: m.conversationId, seq: m.seq }, () => undefined);
    };

    const onUpdated = (m: Message) => patchMessages(qc, m.conversationId, (x) => (x.id === m.id ? { ...x, body: m.body, editedAt: m.editedAt } : x));
    const onDeleted = (p: { id: string; conversationId: string }) => {
      patchMessages(qc, p.conversationId, (x) => (x.id === p.id ? { ...x, deleted: true, body: '', attachments: [], reactions: [] } : x.replyTo?.messageId === p.id ? { ...x, replyTo: { ...x.replyTo, deleted: true, preview: '' } } : x));
      refreshLists();
    };
    const onReaction = (p: { conversationId: string; messageId: string; userId: string; emoji: string; action: 'add' | 'remove'; reactions: { emoji: string; count: number }[] }) => {
      patchMessages(qc, p.conversationId, (x) => {
        if (x.id !== p.messageId) return x;
        const prev = new Map(x.reactions.map((r) => [r.emoji, r.reactedByMe]));
        return { ...x, reactions: p.reactions.map((r) => ({ emoji: r.emoji, count: r.count, reactedByMe: r.emoji === p.emoji && p.userId === me ? p.action === 'add' : prev.get(r.emoji) ?? false })) };
      });
    };
    const onReceipt = (p: { conversationId: string; userId: string; kind: 'delivered' | 'read'; seq: number }) => {
      if (p.userId === me) return;
      let needsRefetch = false;
      patchMessages(qc, p.conversationId, (x) => {
        if (!x.receipt || x.sender.id !== me || x.seq > p.seq) return x;
        if (x.receipt.total === 1) return { ...x, receipt: { ...x.receipt, status: p.kind === 'read' ? 'read' : x.receipt.status === 'read' ? 'read' : 'delivered', delivered: 1, read: p.kind === 'read' ? 1 : x.receipt.read } };
        needsRefetch = true; return x; // groups: counts depend on who had already been counted, so ask the server
      });
      if (needsRefetch) refreshMessages(p.conversationId);
    };
    const onTyping = (p: { conversationId: string; userId: string; name: string; isTyping: boolean }) => chatStore.setTyping(p.conversationId, p.userId, p.name, p.isTyping);
    const onPresence = (p: { userId: string; online: boolean; lastSeenAt: string | null }) => chatStore.setPresence(p.userId, { online: p.online, lastSeenAt: p.lastSeenAt });
    const onConversationRead = (p: { conversationId: string }) => {
      qc.setQueriesData<{ items: Conversation[]; unread: number; unreadConversations: number }>({ queryKey: chatKeys.conversations }, (d) => d?.items ? { ...d, items: d.items.map((c) => (c.id === p.conversationId ? { ...c, unread: 0 } : c)) } : d);
      void qc.invalidateQueries({ queryKey: chatKeys.unread });
    };
    const onConversationChanged = (p: { conversationId: string }) => {
      void qc.invalidateQueries({ queryKey: chatKeys.conversation(p.conversationId) });
      void qc.invalidateQueries({ queryKey: chatKeys.members(p.conversationId) });
      refreshLists();
    };
    const onRemoved = (p: { conversationId: string }) => {
      qc.removeQueries({ queryKey: chatKeys.conversation(p.conversationId) });
      qc.removeQueries({ queryKey: chatKeys.messages(p.conversationId) });
      refreshLists();
      if (activeConversation.id === p.conversationId) navigate('/app/messages', { replace: true });
    };

    const handlers: [string, (...a: never[]) => void][] = [
      ['connect', onConnect], ['disconnect', onDisconnect], ['message:new', onMessage], ['message:updated', onUpdated], ['message:deleted', onDeleted],
      ['reaction:update', onReaction], ['receipt:update', onReceipt], ['typing', onTyping], ['presence:update', onPresence], ['conversation:read', onConversationRead],
      ['conversation:update', onConversationChanged], ['conversation:removed', onRemoved], ['member:update', onConversationChanged],
    ];
    for (const [e, h] of handlers) socket.on(e, h as never);
    return () => { for (const [e, h] of handlers) socket.off(e, h as never); refreshLists.cancel(); chatStore.reset(); releaseSocket(); };
  }, [qc, navigate, me]);

  return null;
}

/** Unread message count for the sidebar badge. Polls only while the socket is down. */
export function useChatUnread() {
  const connected = useChatStore((s) => s.connected);
  return useQuery({ queryKey: chatKeys.unread, queryFn: chatApi.unread, refetchInterval: connected ? false : 30_000, staleTime: 10_000 });
}

/** Polling interval for screens that normally rely on the socket. */
export function useFallbackInterval(ms: number) {
  const connected = useChatStore((s) => s.connected);
  return connected ? false : ms;
}
