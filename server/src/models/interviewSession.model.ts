import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { DIFFICULTIES, INTERVIEW_TYPES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    role: { type: String, required: true, maxlength: 40 },
    type: { type: String, enum: INTERVIEW_TYPES, required: true },
    difficulty: { type: String, enum: DIFFICULTIES, required: true },
    status: { type: String, enum: ['active', 'completed'], default: 'active' },
    questionCount: { type: Number, required: true, min: 1, max: 15 },
    answeredCount: { type: Number, default: 0, min: 0 },
    /** 0-100: mean of the answered questions' scores. Null until at least one answer is evaluated. */
    overallScore: { type: Number, min: 0, max: 100, default: null },
    summary: { type: Schema.Types.Mixed, default: null },
    summaryUnavailable: { type: Boolean, default: false },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date, default: null },
    model: { type: String, maxlength: 120 },
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ userId: 1, createdAt: -1 });
schema.index({ userId: 1, status: 1, completedAt: -1 });

export type InterviewSessionAttrs = InferSchemaType<typeof schema>;
export type InterviewSessionDoc = HydratedDocument<InterviewSessionAttrs>;
export const InterviewSession = model('InterviewSession', schema);
