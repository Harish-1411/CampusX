import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { DIFFICULTIES, INTERVIEW_QUESTION_TYPES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const schema = new Schema(
  {
    sessionId: ref('InterviewSession', { required: true }),
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    order: { type: Number, required: true, min: 1 },
    text: { type: String, required: true, maxlength: 1200 },
    type: { type: String, enum: INTERVIEW_QUESTION_TYPES, required: true },
    topic: { type: String, required: true, trim: true, maxlength: 60 },
    difficulty: { type: String, enum: DIFFICULTIES, required: true },
    hint: { type: String, maxlength: 400, default: null },
    /** What a strong answer covers. Hidden from the student until they have answered. */
    expectedPoints: { type: [String], default: [] },
    status: { type: String, enum: ['pending', 'answered', 'skipped'], default: 'pending' },
    answer: { type: String, maxlength: 8000, default: null },
    answeredAt: { type: Date, default: null },
    /** 0-10, validated. Null until evaluated. */
    score: { type: Number, min: 0, max: 10, default: null },
    evaluation: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ sessionId: 1, order: 1 }, { unique: true });
schema.index({ userId: 1, status: 1, topic: 1 });

export type InterviewQuestionAttrs = InferSchemaType<typeof schema>;
export type InterviewQuestionDoc = HydratedDocument<InterviewQuestionAttrs>;
export const InterviewQuestion = model('InterviewQuestion', schema);
