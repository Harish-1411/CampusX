import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const schema = new Schema(
  {
    conversationId: ref('AIConversation', { required: true }),
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    seq: { type: Number, required: true, min: 1 },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 30_000 },
    /** `stopped` = the student cancelled while the answer was streaming; the partial text is kept. */
    status: { type: String, enum: ['complete', 'stopped'], default: 'complete' },
    model: { type: String, maxlength: 120 },
    inputTokens: { type: Number, default: 0, min: 0 },
    outputTokens: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, toJSON: jsonOptions(['userId', 'collegeId', 'inputTokens', 'outputTokens', 'model']) },
);
schema.index({ conversationId: 1, seq: 1 }, { unique: true });
schema.index({ userId: 1, createdAt: -1 });

export type AIMessageAttrs = InferSchemaType<typeof schema>;
export type AIMessageDoc = HydratedDocument<AIMessageAttrs>;
export const AIMessage = model('AIMessage', schema);
