import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const goalSchema = new Schema(
  {
    title: { type: String, required: true, maxlength: 160 },
    description: { type: String, default: '', maxlength: 600 },
    skill: { type: String, default: null, maxlength: 60 },
    type: { type: String, enum: ['learn', 'practice', 'project', 'interview', 'resume'], default: 'learn' },
    estimatedHours: { type: Number, min: 0, max: 80, default: 2 },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
  },
  { _id: true },
);
const weekSchema = new Schema(
  { week: { type: Number, required: true, min: 1 }, title: { type: String, required: true, maxlength: 160 }, focus: { type: String, default: '', maxlength: 300 }, goals: { type: [goalSchema], default: [] } },
  { _id: false },
);
const historySchema = new Schema({ at: { type: Date, default: Date.now }, type: { type: String, required: true, maxlength: 40 }, message: { type: String, required: true, maxlength: 300 } }, { _id: true });

/** A personalised, week-by-week learning plan. Only one is `active` per student; replaced plans are archived (history). */
const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    targetRole: { type: String, required: true, maxlength: 40 },
    goalStatement: { type: String, trim: true, maxlength: 400, default: null },
    durationWeeks: { type: Number, required: true, min: 1, max: 26 },
    hoursPerWeek: { type: Number, required: true, min: 1, max: 60 },
    status: { type: String, enum: ['active', 'archived', 'completed'], default: 'active' },
    summary: { type: String, default: '', maxlength: 1500 },
    weeks: { type: [weekSchema], default: [] },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date, default: null },
    model: { type: String, maxlength: 120 },
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ userId: 1, createdAt: -1 });
schema.index({ userId: 1 }, { unique: true, partialFilterExpression: { status: 'active' } });

export type CareerRoadmapAttrs = InferSchemaType<typeof schema>;
export type CareerRoadmapDoc = HydratedDocument<CareerRoadmapAttrs>;
export const CareerRoadmap = model('CareerRoadmap', schema);
