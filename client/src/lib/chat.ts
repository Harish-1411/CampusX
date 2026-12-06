import { api, apiDownload, apiUpload } from '@/lib/api';
import type { PageMeta } from '@/types/api';
import type { ChannelAudience, ChannelKind, MuteOption, PostingPolicy, ReportReason } from '@campusx/shared';
import type { Attachment, ChannelOption, Conversation, EventChatOption, Member, Message, MessagePage, Person, Presence, Report, SearchHit } from './chat-types';

export * from './chat-types';
type Q = Record<string, unknown>;
const unwrap = async <T>(p: Promise<{ data: T }>) => (await p).data;
const C = '/chat';

export const chatApi = {
  conversations: async (query: Q = {}) => { const r = await api<Conversation[]>(`${C}/conversations`, { query }); return { items: r.data, meta: r.meta as PageMeta, unread: r.summary?.unread ?? 0, unreadConversations: r.summary?.unreadConversations ?? 0 }; },
  unread: () => unwrap(api<{ unread: number; unreadConversations: number }>(`${C}/conversations/unread`)),
  conversation: (id: string) => unwrap(api<Conversation>(`${C}/conversations/${id}`)),
  openDirect: (userId: string) => unwrap(api<Conversation>(`${C}/conversations/direct`, { method: 'POST', body: { userId } })),
  createChannel: (body: { name: string; description?: string; channelKind: ChannelKind; audience?: ChannelAudience; departmentId?: string; postingPolicy?: PostingPolicy }) => unwrap(api<Conversation>(`${C}/conversations/channels`, { method: 'POST', body })),
  update: (id: string, body: Q) => unwrap(api<Conversation>(`${C}/conversations/${id}`, { method: 'PATCH', body })),
  updateMine: (id: string, body: { mute?: MuteOption; archived?: boolean }) => unwrap(api<Conversation>(`${C}/conversations/${id}/me`, { method: 'PATCH', body })),
  leave: (id: string) => unwrap(api(`${C}/conversations/${id}/leave`, { method: 'POST' })),
  rejoin: (id: string) => unwrap(api<Conversation>(`${C}/conversations/${id}/join`, { method: 'POST' })),
  discover: () => unwrap(api<ChannelOption[]>(`${C}/channels/discover`)),
  availableEvents: () => unwrap(api<EventChatOption[]>(`${C}/events/available`)),
  joinEvent: (eventId: string) => unwrap(api<Conversation>(`${C}/events/${eventId}/conversation`, { method: 'POST' })),

  members: async (id: string, query: Q = {}) => { const r = await api<Member[]>(`${C}/conversations/${id}/participants`, { query }); return { items: r.data, meta: r.meta as PageMeta }; },
  addMembers: (id: string, userIds: string[]) => unwrap(api<{ added: number }>(`${C}/conversations/${id}/participants`, { method: 'POST', body: { userIds } })),
  removeMember: (id: string, userId: string) => unwrap(api(`${C}/conversations/${id}/participants/${userId}`, { method: 'DELETE' })),
  setRole: (id: string, userId: string, role: 'moderator' | 'member') => unwrap(api(`${C}/conversations/${id}/participants/${userId}`, { method: 'PATCH', body: { role } })),
  silence: (id: string, userId: string, minutes: number) => unwrap(api(`${C}/conversations/${id}/participants/${userId}/silence`, { method: 'POST', body: { minutes } })),
  unsilence: (id: string, userId: string) => unwrap(api(`${C}/conversations/${id}/participants/${userId}/unsilence`, { method: 'POST' })),

  messages: async (id: string, query: Q = {}): Promise<MessagePage> => { const r = await api<Message[]>(`${C}/conversations/${id}/messages`, { query }); const m = r.meta as unknown as { hasMore: boolean; nextBefore: number | null; lastSeq: number }; return { items: r.data, hasMore: m.hasMore, nextBefore: m.nextBefore, lastSeq: m.lastSeq }; },
  send: (id: string, body: { body?: string; clientMessageId: string; replyToId?: string; attachmentIds?: string[]; kind?: 'text' | 'announcement' }) => unwrap(api<Message>(`${C}/conversations/${id}/messages`, { method: 'POST', body })),
  edit: (messageId: string, body: string) => unwrap(api<Message>(`${C}/messages/${messageId}`, { method: 'PATCH', body: { body } })),
  remove: (messageId: string) => unwrap(api(`${C}/messages/${messageId}`, { method: 'DELETE' })),
  react: (messageId: string, emoji: string) => unwrap(api(`${C}/messages/${messageId}/reactions`, { method: 'POST', body: { emoji } })),
  unreact: (messageId: string, emoji: string) => unwrap(api(`${C}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`, { method: 'DELETE' })),
  markRead: (id: string, seq?: number) => unwrap(api<{ lastReadSeq: number; unread: number }>(`${C}/conversations/${id}/read`, { method: 'POST', body: seq ? { seq } : {} })),
  report: (messageId: string, body: { reason: ReportReason; details?: string }) => unwrap(api(`${C}/messages/${messageId}/report`, { method: 'POST', body })),
  reports: async (id: string, query: Q = {}) => { const r = await api<Report[]>(`${C}/conversations/${id}/reports`, { query }); return { items: r.data, meta: r.meta as PageMeta }; },
  resolveReport: (reportId: string, body: { status: 'resolved' | 'dismissed'; note?: string }) => unwrap(api(`${C}/reports/${reportId}/resolve`, { method: 'POST', body })),
  search: async (query: Q) => { const r = await api<SearchHit[]>(`${C}/search/messages`, { query }); return { items: r.data, meta: r.meta as PageMeta }; },

  upload: (conversationId: string, file: File) => apiUpload<Attachment>(`${C}/conversations/${conversationId}/attachments`, file),
  download: (attachmentId: string, inline = false) => apiDownload(`${C}/attachments/${attachmentId}`, inline ? { inline: 1 } : {}),

  directory: (query: Q = {}) => unwrap(api<Person[]>(`${C}/directory`, { query })),
  presence: (userIds: string[]) => unwrap(api<Record<string, Presence>>(`${C}/presence`, { query: { userIds: userIds.join(',') } })),
};

export const newClientId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40).padEnd(8, '0');
