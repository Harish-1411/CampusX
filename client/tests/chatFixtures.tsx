import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Conversation, Message } from '@/lib/chat';


export const conv = (over: Partial<Conversation> = {}): Conversation => ({
  id: 'c1', type: 'direct', name: 'Ravi Kumar', description: null, channelKind: null, audience: null, postingPolicy: 'everyone', status: 'active', level: 'write', isModerator: false, unread: 0,
  lastMessage: { preview: 'See you at 10', senderName: 'Ravi Kumar', kind: 'text', at: new Date().toISOString(), seq: 3 }, lastMessageAt: new Date().toISOString(), mutedUntil: null, archived: false,
  messageSeq: 3, lastReadSeq: 3, direct: { userId: 'u2', name: 'Ravi Kumar', role: 'student' }, event: null, eventPolicy: null, departmentId: null, ...over,
});

let n = 0;
export const msg = (over: Partial<Message> = {}): Message => {
  n++;
  return {
    id: `m${n}`, conversationId: 'c1', seq: n, kind: 'text', sender: { id: 'u2', name: 'Ravi Kumar', role: 'student', avatarUrl: null }, body: `message ${n}`, deleted: false, editedAt: null,
    createdAt: new Date(Date.now() - (100 - n) * 60_000).toISOString(), clientMessageId: null, replyTo: null, attachments: [], reactions: [], receipt: null, ...over,
  };
};
export const mine = (over: Partial<Message> = {}) => msg({ sender: { id: 'me', name: 'Asha Rao', role: 'student', avatarUrl: null }, receipt: { status: 'sent', delivered: 0, read: 0, total: 1 }, ...over });
export const resetFixtures = () => { n = 0; };

export const page = (items: Message[], over: Record<string, unknown> = {}) => ({ items, hasMore: false, nextBefore: null as number | null, lastSeq: items.at(-1)?.seq ?? 0, ...over });
export const list = (items: Conversation[], unread = 0) => ({ items, meta: { page: 1, limit: 100, total: items.length, totalPages: 1 }, unread, unreadConversations: items.filter((c) => c.unread).length });

export const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });

const Where = () => <div data-testid="location">{useLocation().pathname}{useLocation().search}</div>;
/** Renders `ui` under /app/messages(/:conversationId) so useParams / navigate behave as in the app. */
export function mount(ui: ReactElement, route = '/app/messages', client = newClient()) {
  return { client, ...render(
    <QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}>
      <Routes><Route path="/app/messages" element={ui} /><Route path="/app/messages/:conversationId" element={ui} /><Route path="*" element={ui} /></Routes><Where />
    </MemoryRouter></QueryClientProvider>) };
}
