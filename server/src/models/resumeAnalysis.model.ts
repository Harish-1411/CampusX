import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const M = Schema.Types.Mixed;

/** One run of the analyzer over one resume. Runs in the background; the client polls `status` / `stage`. */
const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    resumeId: ref('Resume', { required: true }),
    targetRole: { type: String, default: 'general', maxlength: 40 },
    status: { type: String, enum: ['queued', 'processing', 'completed', 'failed'], default: 'queued' },
    stage: { type: String, enum: ['queued', 'extracting', 'analyzing', 'scoring', 'done'], default: 'queued' },
    /** True while queued/processing. A partial unique index allows one running analysis per resume. */
    active: { type: Boolean, default: true },
    error: { type: new Schema({ code: String, message: String }, { _id: false }), default: null },
    startedAt: { type: Date },
    completedAt: { type: Date },
    model: { type: String, maxlength: 120 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    injectionSuspected: { type: Boolean, default: false },
    // --- results (validated before they are stored) ---
    completenessScore: { type: Number, min: 0, max: 100, default: null },
    atsScore: { type: Number, min: 0, max: 100, default: null },
    skillsCount: { type: Number, min: 0, default: null },
    extracted: { type: M },
    structure: { type: M },
    languageSuggestions: { type: M },
    missingInformation: { type: [String], default: undefined },
    formattingRecommendations: { type: [String], default: undefined },
    ats: { type: M },
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ userId: 1, createdAt: -1 });
schema.index({ resumeId: 1, createdAt: -1 });
schema.index({ resumeId: 1 }, { unique: true, partialFilterExpression: { active: true } });

export type ResumeAnalysisAttrs = InferSchemaType<typeof schema>;
export type ResumeAnalysisDoc = HydratedDocument<ResumeAnalysisAttrs>;
export const ResumeAnalysis = model('ResumeAnalysis', schema);
