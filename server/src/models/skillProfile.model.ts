import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { CAREER_ROLE_IDS, SKILL_CATEGORIES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const skillSchema = new Schema(
  {
    key: { type: String, required: true, maxlength: 60 },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    category: { type: String, enum: SKILL_CATEGORIES, required: true },
    status: { type: String, enum: ['have', 'learning'], required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const goalSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 140 },
    skill: { type: String, trim: true, maxlength: 60, default: null },
    status: { type: String, enum: ['todo', 'in_progress', 'done'], default: 'todo' },
    dueDate: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

/** One per student: the skills they say they have / are learning, their target role and their own learning goals. */
const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    targetRole: { type: String, enum: [...CAREER_ROLE_IDS, null], default: null },
    skills: { type: [skillSchema], default: [], validate: [(v: unknown[]) => v.length <= 200, 'Maximum 200 skills'] },
    goals: { type: [goalSchema], default: [], validate: [(v: unknown[]) => v.length <= 100, 'Maximum 100 goals'] },
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ userId: 1 }, { unique: true });

export type SkillProfileAttrs = InferSchemaType<typeof schema>;
export type SkillProfileDoc = HydratedDocument<SkillProfileAttrs>;
export const SkillProfile = model('SkillProfile', schema);
