import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const reactionSchema = new Schema(
  {
    messageId: ref('Message', { required: true }),
    conversationId: ref('Conversation', { required: true }),
    userId: ref('User', { required: true }),
    emoji: { type: String, required: true, maxlength: 16 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: jsonOptions() },
);

// One person can react to one message with a given emoji only once; the unique index makes double clicks harmless.
reactionSchema.index({ messageId: 1, userId: 1, emoji: 1 }, { unique: true });
reactionSchema.index({ messageId: 1, emoji: 1 });

export type ReactionAttrs = InferSchemaType<typeof reactionSchema>;
export type ReactionDoc = HydratedDocument<ReactionAttrs>;
export const ChatReaction = model('ChatReaction', reactionSchema);
