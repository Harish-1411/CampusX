import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { AI_LIMITS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** An uploaded resume. The bytes live in the resume store (never in MongoDB); this document is metadata + extracted text. */
const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    originalName: { type: String, required: true, maxlength: 200 },
    kind: { type: String, enum: ['pdf', 'docx'], required: true },
    size: { type: Number, required: true, min: 1, max: AI_LIMITS.resumeMaxBytes },
    sha256: { type: String, required: true, maxlength: 64 },
    storageKey: { type: String, required: true, maxlength: 64 },
    pageCount: { type: Number, min: 0, default: null },
    /** Extracted plain text. Excluded from queries unless asked for. */
    text: { type: String, select: false, maxlength: AI_LIMITS.resumeTextMaxChars },
    textLength: { type: Number, default: 0, min: 0 },
    warnings: { type: [String], default: [] },
  },
  { timestamps: true, toJSON: jsonOptions(['storageKey', 'sha256', 'text']) },
);
schema.index({ userId: 1, createdAt: -1 });
schema.index({ userId: 1, sha256: 1 });

export type ResumeAttrs = InferSchemaType<typeof schema>;
export type ResumeDoc = HydratedDocument<ResumeAttrs>;
export const Resume = model('Resume', schema);
