import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { REPORT_REASONS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** A member's report of a message, reviewed by the conversation's moderators. */
const reportSchema = new Schema(
  {
    conversationId: ref('Conversation', { required: true }),
    messageId: ref('Message', { required: true }),
    collegeId: ref('College', { default: null }),
    reporterId: ref('User', { required: true }),
    reportedUserId: ref('User', { required: true }),
    reason: { type: String, enum: REPORT_REASONS, required: true },
    details: { type: String, trim: true, maxlength: 500 },
    /** Snapshot taken when reported, so the evidence survives edits and deletions. */
    messageSnapshot: { type: String, maxlength: 4000 },
    status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open' },
    resolvedBy: ref('User', { default: null }),
    resolvedAt: { type: Date },
    resolutionNote: { type: String, maxlength: 500 },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

reportSchema.index({ messageId: 1, reporterId: 1 }, { unique: true });
reportSchema.index({ conversationId: 1, status: 1, createdAt: -1 });

export type ReportAttrs = InferSchemaType<typeof reportSchema>;
export type ReportDoc = HydratedDocument<ReportAttrs>;
export const ChatReport = model('ChatReport', reportSchema);
