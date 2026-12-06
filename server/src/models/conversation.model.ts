import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { CHANNEL_AUDIENCES, CHANNEL_KINDS, CONVERSATION_TYPES, MESSAGE_KINDS, POSTING_POLICIES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/**
 * A conversation is a direct chat (2 people), the group chat of one event, or a college channel.
 * `collegeId` is the owning tenant (null only for direct chats between people of different colleges,
 * which exist solely because of a shared event).
 */
const conversationSchema = new Schema(
  {
    type: { type: String, enum: CONVERSATION_TYPES, required: true },
    collegeId: ref('College', { default: null }),
    name: { type: String, trim: true, maxlength: 100 },
    /** Lower-cased name; unique per college among channels. */
    nameKey: { type: String, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 500 },

    // direct
    directKey: { type: String, maxlength: 60 },
    // event
    eventId: ref('Event', { default: null }),
    eventPolicy: {
      allowWaitlisted: { type: Boolean, default: false },
      /** What happens to participants when the event is cancelled: lose access, or keep a read-only archive. */
      postCancel: { type: String, enum: ['revoke', 'read_only'], default: 'revoke' },
      /** Participants' access becomes read-only this many days after the event ends. null = never. */
      lockAfterDays: { type: Number, min: 0, max: 365, default: 7 },
    },
    // channel
    channelKind: { type: String, enum: CHANNEL_KINDS },
    audience: { type: String, enum: CHANNEL_AUDIENCES },
    departmentId: ref('Department', { default: null }),

    postingPolicy: { type: String, enum: POSTING_POLICIES, default: 'everyone' },
    status: { type: String, enum: ['active', 'closed'], default: 'active' },
    createdBy: ref('User', { default: null }),

    /** Monotonic per-conversation counter (atomic $inc). Message order, pagination and unread counts are all derived from it. */
    messageSeq: { type: Number, default: 0, min: 0 },
    lastMessageAt: { type: Date, default: Date.now },
    lastMessage: {
      messageId: ref('Message'), senderId: ref('User'), senderName: { type: String, maxlength: 100 },
      preview: { type: String, maxlength: 200 }, kind: { type: String, enum: MESSAGE_KINDS }, seq: Number,
    },
  },
  { timestamps: true, toJSON: jsonOptions(['nameKey', 'directKey']) },
);

conversationSchema.index({ directKey: 1 }, { unique: true, partialFilterExpression: { type: 'direct' } });
conversationSchema.index({ eventId: 1 }, { unique: true, partialFilterExpression: { type: 'event' } });
conversationSchema.index({ collegeId: 1, nameKey: 1 }, { unique: true, partialFilterExpression: { type: 'channel' } });
conversationSchema.index({ collegeId: 1, type: 1, status: 1, audience: 1 });
conversationSchema.index({ collegeId: 1, departmentId: 1, type: 1 });

export type ConversationAttrs = InferSchemaType<typeof conversationSchema>;
export type ConversationDoc = HydratedDocument<ConversationAttrs>;
export const Conversation = model('Conversation', conversationSchema);
