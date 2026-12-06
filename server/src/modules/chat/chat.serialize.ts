import type { MessageKind } from '@campusx/shared';
import { ChatReaction, ConversationParticipant, Message, MessageAttachment, User } from '../../models';
import { idOf } from '../../utils/ids';
import { CHAT_LIMITS } from '@campusx/shared';

export interface MessageDTO {
  id: string;
  conversationId: string;
  seq: number;
  kind: MessageKind;
  sender: { id: string; name: string; role: string; avatarUrl: string | null };
  body: string;
  deleted: boolean;
  editedAt: string | null;
  createdAt: string;
  clientMessageId: string | null;
  replyTo: { messageId: string; senderId: string; senderName: string; preview: string; deleted: boolean } | null;
  attachments: { id: string; name: string; mimeType: string; size: number; kind: 'image' | 'document' }[];
  reactions: { emoji: string; count: number; reactedByMe: boolean }[];
  /** Only for the viewer's own messages. */
  receipt: { status: 'sent' | 'delivered' | 'read'; delivered: number | null; read: number | null; total: number | null } | null;
}

type Raw = Record<string, any>;
const iso = (d: unknown) => (d ? new Date(d as any).toISOString() : null);

/** Batches every lookup a page of messages needs (senders, attachments, reactions, reply targets, receipts). */
export async function toMessageDTOs(messages: Raw[], viewerId: string | null, opts: { withReceipts?: boolean } = {}): Promise<MessageDTO[]> {
  if (messages.length === 0) return [];
  const ids = messages.map((m) => m._id);
  const senderIds = [...new Set(messages.map((m) => idOf(m.senderId)))];
  const attachmentIds = messages.flatMap((m) => (m.attachmentIds ?? []).map(idOf));
  const replyIds = messages.map((m) => m.replyTo?.messageId).filter(Boolean);
  const conversationId = idOf(messages[0]!.conversationId);

  const [senders, attachments, reactions, replyTargets, participants] = await Promise.all([
    User.find({ _id: { $in: senderIds } }).select('name role avatarUrl').lean(),
    attachmentIds.length ? MessageAttachment.find({ _id: { $in: attachmentIds }, status: 'attached' }).select('originalName mimeType size kind').lean() : [],
    ChatReaction.aggregate([
      { $match: { messageId: { $in: ids } } },
      { $group: { _id: { messageId: '$messageId', emoji: '$emoji' }, count: { $sum: 1 }, users: { $push: '$userId' }, first: { $min: '$createdAt' } } },
      { $sort: { first: 1 } },
    ]),
    replyIds.length ? Message.find({ _id: { $in: replyIds } }).select('deletedAt').lean() : [],
    opts.withReceipts && viewerId ? ConversationParticipant.find({ conversationId, status: 'active', userId: { $ne: viewerId } }).select('lastDeliveredSeq lastReceiptSeq').lean() : [],
  ]);

  const senderById = new Map(senders.map((s) => [String(s._id), s]));
  const attachmentById = new Map((attachments as Raw[]).map((a) => [String(a._id), a]));
  const replyDeleted = new Map((replyTargets as Raw[]).map((m) => [String(m._id), !!m.deletedAt]));
  const reactionsByMessage = new Map<string, MessageDTO['reactions']>();
  for (const r of reactions) {
    const key = String(r._id.messageId);
    const list = reactionsByMessage.get(key) ?? [];
    list.push({ emoji: r._id.emoji, count: r.count, reactedByMe: !!viewerId && (r.users as unknown[]).some((u) => String(u) === viewerId) });
    reactionsByMessage.set(key, list);
  }
  const tracked = (participants as Raw[]).length > 0 && (participants as Raw[]).length <= CHAT_LIMITS.receiptMemberLimit;

  return messages.map((m) => {
    const deleted = !!m.deletedAt;
    const s = senderById.get(idOf(m.senderId));
    const mine = !!viewerId && idOf(m.senderId) === viewerId;
    let receipt: MessageDTO['receipt'] = null;
    if (mine && opts.withReceipts) {
      if (tracked) {
        const total = (participants as Raw[]).length;
        const delivered = (participants as Raw[]).filter((p) => p.lastDeliveredSeq >= m.seq).length;
        const read = (participants as Raw[]).filter((p) => p.lastReceiptSeq >= m.seq).length;
        receipt = { status: read === total ? 'read' : delivered === total ? 'delivered' : 'sent', delivered, read, total };
      } else receipt = { status: 'sent', delivered: null, read: null, total: null };
    }
    return {
      id: idOf(m._id), conversationId: idOf(m.conversationId), seq: m.seq, kind: m.kind,
      sender: { id: idOf(m.senderId), name: s?.name ?? 'Former member', role: s?.role ?? 'student', avatarUrl: s?.avatarUrl ?? null },
      body: deleted ? '' : m.body, deleted, editedAt: iso(m.editedAt), createdAt: iso(m.createdAt)!, clientMessageId: m.clientMessageId ?? null,
      replyTo: m.replyTo?.messageId ? { messageId: idOf(m.replyTo.messageId), senderId: idOf(m.replyTo.senderId), senderName: m.replyTo.senderName ?? '', preview: replyDeleted.get(idOf(m.replyTo.messageId)) ? '' : m.replyTo.preview ?? '', deleted: !!replyDeleted.get(idOf(m.replyTo.messageId)) } : null,
      attachments: deleted ? [] : (m.attachmentIds ?? []).map((a: unknown) => attachmentById.get(idOf(a))).filter(Boolean).map((a: Raw) => ({ id: idOf(a._id), name: a.originalName, mimeType: a.mimeType, size: a.size, kind: a.kind })),
      reactions: deleted ? [] : reactionsByMessage.get(idOf(m._id)) ?? [],
      receipt,
    };
  });
}

export async function toMessageDTO(message: Raw, viewerId: string | null, opts: { withReceipts?: boolean } = {}): Promise<MessageDTO> {
  return (await toMessageDTOs([message], viewerId, opts))[0]!;
}

/** Reaction summary of one message, without per-viewer flags (what is broadcast to the room). */
export async function reactionCounts(messageId: unknown): Promise<{ emoji: string; count: number }[]> {
  const rows = await ChatReaction.aggregate([{ $match: { messageId } }, { $group: { _id: '$emoji', count: { $sum: 1 }, first: { $min: '$createdAt' } } }, { $sort: { first: 1 } }]);
  return rows.map((r) => ({ emoji: r._id, count: r.count }));
}
