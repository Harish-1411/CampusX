import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { AI_LIMITS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** A private conversation between ONE student and the AI assistant. Never shared, never visible to admins. */
const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    /** Tenant at creation time (null for external students). Every query also filters on it. */
    collegeId: ref('College', { default: null }),
    title: { type: String, required: true, trim: true, maxlength: AI_LIMITS.titleMaxChars, default: 'New conversation' },
    /** Atomic counter that doubles as the next message sequence number. */
    messageCount: { type: Number, default: 0, min: 0 },
    lastMessageAt: { type: Date, default: Date.now },
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ userId: 1, lastMessageAt: -1 });
schema.index({ userId: 1, title: 1 });

export type AIConversationAttrs = InferSchemaType<typeof schema>;
export type AIConversationDoc = HydratedDocument<AIConversationAttrs>;
export const AIConversation = model('AIConversation', schema);
