import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { MAX_POINTS_PER_AWARD, POINT_RULE_KEYS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** A college's override of one catalogue rule. No document = the catalogue default applies (see rules.service). */
const schema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    key: { type: String, enum: POINT_RULE_KEYS, required: true },
    points: { type: Number, required: true, min: 0, max: MAX_POINTS_PER_AWARD },
    active: { type: Boolean, default: true },
    /** Lifetime cap per student; null = uncapped. */
    maxPerUser: { type: Number, min: 1, max: 1000, default: null },
    updatedBy: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ collegeId: 1, key: 1 }, { unique: true });

export type PointRuleAttrs = InferSchemaType<typeof schema>;
export type PointRuleDoc = HydratedDocument<PointRuleAttrs>;
export const PointRule = model('PointRule', schema);
