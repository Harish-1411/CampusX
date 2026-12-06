import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const scoreSchema = new Schema(
  {
    criterionId: { type: Schema.Types.ObjectId, required: true },
    criterion: { type: String, required: true, maxlength: 100 },
    score: { type: Number, required: true, min: 0 },
    maxScore: { type: Number, required: true, min: 1 },
    weight: { type: Number, required: true, min: 0, max: 100 },
    comment: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false },
);

const evaluationSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    submissionId: ref('Submission', { required: true }),
    judgeId: ref('User', { required: true }),
    assignmentId: ref('JudgeAssignment', { required: true }),
    scores: { type: [scoreSchema], default: [] },
    /** Computed on the server from `scores`; never accepted from a client. */
    weightedTotal: { type: Number, default: 0, min: 0, max: 100 },
    feedback: { type: String, trim: true, maxlength: 5000 },
    strengths: { type: String, trim: true, maxlength: 2000 },
    weaknesses: { type: String, trim: true, maxlength: 2000 },
    /** Visible to the authoring judge ONLY. Never selected by default, never released, never shown to organizers. */
    privateNotes: { type: String, trim: true, maxlength: 3000, select: false },
    reopenedBy: ref('User', { default: null }),
    reopenedAt: { type: Date },
    reopenReason: { type: String, maxlength: 500 },
    version: { type: Number, default: 1, min: 1 },
    status: { type: String, enum: ['draft', 'submitted'], default: 'draft' },
    submittedAt: { type: Date },
    history: {
      type: [new Schema({ scores: [scoreSchema], weightedTotal: Number, feedback: String, strengths: String, weaknesses: String, action: String, reason: String, by: ref('User'), at: { type: Date, default: Date.now } }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

evaluationSchema.index({ submissionId: 1, judgeId: 1 }, { unique: true });
evaluationSchema.index({ eventId: 1, status: 1 });
evaluationSchema.index({ judgeId: 1, status: 1 });
evaluationSchema.index({ collegeId: 1, eventId: 1 });

export type EvaluationAttrs = InferSchemaType<typeof evaluationSchema>;
export type EvaluationDoc = HydratedDocument<EvaluationAttrs>;
export const Evaluation = model('Evaluation', evaluationSchema);
