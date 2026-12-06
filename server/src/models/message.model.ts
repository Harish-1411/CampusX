import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { CHAT_LIMITS, MESSAGE_KINDS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const messageSchema = new Schema(
  {
    conversationId: ref('Conversation', { required: true }),
    collegeId: ref('College', { default: null }),
    senderId: ref('User', { required: true }),
    seq: { type: Number, required: true, min: 1 },
    /** Client-generated id making sends idempotent: a retry after a timeout can never create a duplicate message. */
    clientMessageId: { type: String, maxlength: 64 },
    kind: { type: String, enum: MESSAGE_KINDS, default: 'text' },
    body: { type: String, default: '', maxlength: CHAT_LIMITS.maxMessageLength },
    replyTo: {
      messageId: ref('Message'), senderId: ref('User'), senderName: { type: String, maxlength: 100 }, preview: { type: String, maxlength: 200 },
    },
    attachmentIds: { type: [ref('MessageAttachment')], default: [] },
    editedAt: { type: Date },
    editCount: { type: Number, default: 0 },
    deletedAt: { type: Date, default: null },
    deletedBy: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);

messageSchema.index({ conversationId: 1, seq: -1 }, { unique: true });
messageSchema.index({ conversationId: 1, senderId: 1, clientMessageId: 1 }, { unique: true, partialFilterExpression: { clientMessageId: { $type: 'string' } } });
messageSchema.index({ senderId: 1, createdAt: -1 });
// Slice 8: message volume per college and platform-wide (counted only; text is never read).
messageSchema.index({ collegeId: 1, createdAt: -1 });
messageSchema.index({ createdAt: -1 });

export type MessageAttrs = InferSchemaType<typeof messageSchema>;
export type MessageDoc = HydratedDocument<MessageAttrs>;
export const Message = model('Message', messageSchema);
