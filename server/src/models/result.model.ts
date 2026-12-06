import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const resultSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    /** `team:<id>` or `user:<id>` */
    entryKey: { type: String, required: true },
    teamId: ref('Team', { default: null }),
    userId: ref('User', { default: null }),
    submissionId: ref('Submission', { default: null }),
    finalScore: { type: Number, required: true, min: 0 },
    judgeCount: { type: Number, default: 0, min: 0 },
    rank: { type: Number, required: true, min: 1 },
    isTie: { type: Boolean, default: false },
    award: { type: String, trim: true, maxlength: 100 },
    /** Frozen copy of the published leaderboard, so later corrections never change published results silently. */
    snapshotVersion: { type: Number, default: 1 },
    teamName: { type: String, maxlength: 80 },
    projectTitle: { type: String, maxlength: 150 },
    category: { type: String, maxlength: 60 },
    participantCollegeId: ref('College', { default: null }),
    collegeName: { type: String, maxlength: 150 },
    isFinalist: { type: Boolean, default: false },
    tieBreakTrace: { type: [String], default: [] },
    breakdown: { type: [new Schema({ criterionId: Schema.Types.ObjectId, name: String, weight: Number, average: Number, percent: Number }, { _id: false })], default: [] },
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    publishedAt: { type: Date },
    publishedBy: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);

resultSchema.index({ eventId: 1, entryKey: 1 }, { unique: true });
resultSchema.index({ eventId: 1, rank: 1 });
resultSchema.index({ eventId: 1, status: 1, rank: 1 });
resultSchema.index({ collegeId: 1, status: 1 });

export type ResultAttrs = InferSchemaType<typeof resultSchema>;
export type ResultDoc = HydratedDocument<ResultAttrs>;
export const Result = model('Result', resultSchema);
