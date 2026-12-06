import type { ChannelAudience, ChannelKind, MessageKind, MuteOption, PostingPolicy, ReportReason } from '@campusx/shared';

export type Level = 'write' | 'react' | 'read';
export interface Conversation {
  id: string; type: 'direct' | 'event' | 'channel'; name: string; description: string | null; channelKind: ChannelKind | null; audience: ChannelAudience | null;
  postingPolicy: PostingPolicy; status: 'active' | 'closed'; level: Level; isModerator: boolean; unread: number;
  lastMessage: { preview: string; senderName: string; kind: string; at: string; seq: number } | null; lastMessageAt: string;
  mutedUntil: string | null; archived: boolean; messageSeq: number; lastReadSeq: number;
  direct: { userId: string; name: string; role: string } | null;
  event: { id: string; title: string; slug: string; status: string; startAt: string; endAt: string; mode: string; venue: string | null } | null;
  eventPolicy: { allowWaitlisted: boolean; postCancel: 'revoke' | 'read_only'; lockAfterDays: number | null } | null;
  departmentId: string | null; memberCount?: number;
}
export interface Receipt { status: 'sent' | 'delivered' | 'read'; delivered: number | null; read: number | null; total: number | null }
export interface Attachment { id: string; name: string; mimeType: string; size: number; kind: 'image' | 'document' }
export interface Reaction { emoji: string; count: number; reactedByMe: boolean }
export interface Message {
  id: string; conversationId: string; seq: number; kind: MessageKind;
  sender: { id: string; name: string; role: string; avatarUrl: string | null };
  body: string; deleted: boolean; editedAt: string | null; createdAt: string; clientMessageId: string | null;
  replyTo: { messageId: string; senderId: string; senderName: string; preview: string; deleted: boolean } | null;
  attachments: Attachment[]; reactions: Reaction[]; receipt: Receipt | null;
  /** client-only */ pending?: boolean; failed?: boolean;
}
export interface MessagePage { items: Message[]; hasMore: boolean; nextBefore: number | null; lastSeq: number }
export interface Person { id: string; name: string; role: string; departmentId: string | null; sameCollege: boolean }
export interface Member { userId: string; name: string; userRole: string; role: 'owner' | 'moderator' | 'member'; joinedAt: string; silenced: boolean; external: boolean; online: boolean; lastSeenAt: string | null; isMe: boolean }
export interface EventChatOption { eventId: string; title: string; slug: string; status: string; startAt: string; endAt: string; conversationId: string | null; joined: boolean }
export interface ChannelOption { id: string; name: string; description: string | null; channelKind: ChannelKind; audience: ChannelAudience }
export interface SearchHit extends Message { conversation: { id: string; type: string; name: string | null } }
export interface Report { id: string; messageId: string; reason: ReportReason; details: string | null; snapshot: string; status: 'open' | 'resolved' | 'dismissed'; createdAt: string; reporter: string; reportedUser: string; reportedUserId: string; resolutionNote: string | null }
export type Presence = { online: boolean; lastSeenAt: string | null };
export type { MuteOption };
