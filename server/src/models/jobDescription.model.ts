import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { AI_LIMITS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const schema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    title: { type: String, required: true, trim: true, maxlength: 150 },
    company: { type: String, trim: true, maxlength: 150, default: null },
    source: { type: String, enum: ['paste', 'upload'], required: true },
    originalName: { type: String, maxlength: 200 },
    text: { type: String, required: true, select: false, maxlength: AI_LIMITS.jobTextMaxChars },
    textLength: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON: jsonOptions(['text']) },
);
schema.index({ userId: 1, createdAt: -1 });

export type JobDescriptionAttrs = InferSchemaType<typeof schema>;
export type JobDescriptionDoc = HydratedDocument<JobDescriptionAttrs>;
export const JobDescription = model('JobDescription', schema);
