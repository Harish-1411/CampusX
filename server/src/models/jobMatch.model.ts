import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const M = Schema.Types.Mixed;

/** Result of comparing one resume with one job description. Background job, like ResumeAnalysis. */
const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    jobId: ref('JobDescription', { required: true }),
    resumeId: ref('Resume', { required: true }),
    status: { type: String, enum: ['queued', 'processing', 'completed', 'failed'], default: 'queued' },
    stage: { type: String, enum: ['queued', 'extracting', 'analyzing', 'scoring', 'done'], default: 'queued' },
    active: { type: Boolean, default: true },
    error: { type: new Schema({ code: String, message: String }, { _id: false }), default: null },
    completedAt: { type: Date },
    model: { type: String, maxlength: 120 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    matchPercentage: { type: Number, min: 0, max: 100, default: null },
    requirements: { type: M },
    matchedRequired: { type: [String], default: undefined },
    missingRequired: { type: [String], default: undefined },
    matchedPreferred: { type: [String], default: undefined },
    missingPreferred: { type: [String], default: undefined },
    relevantExperience: { type: M },
    keywordRecommendations: { type: M },
    improvementPlan: { type: M },
    summary: { type: String, maxlength: 2000 },
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ userId: 1, createdAt: -1 });
schema.index({ jobId: 1, createdAt: -1 });
schema.index({ resumeId: 1, createdAt: -1 });
schema.index({ jobId: 1, resumeId: 1 }, { unique: true, partialFilterExpression: { active: true } });

export type JobMatchAttrs = InferSchemaType<typeof schema>;
export type JobMatchDoc = HydratedDocument<JobMatchAttrs>;
export const JobMatch = model('JobMatch', schema);
