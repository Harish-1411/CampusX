import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { BADGE_ICONS, BADGE_METRICS, POINT_RULE_KEYS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** A badge a college offers. Badges are deactivated, never deleted, so already-awarded badges keep their meaning. */
const schema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    key: { type: String, required: true, lowercase: true, trim: true, match: [/^[a-z0-9][a-z0-9-]{1,39}$/, 'Key must be 2-40 lowercase letters, digits or hyphens'] },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    description: { type: String, required: true, trim: true, minlength: 3, maxlength: 240 },
    icon: { type: String, enum: BADGE_ICONS, default: 'award' },
    criteria: {
      metric: { type: String, enum: BADGE_METRICS, required: true },
      threshold: { type: Number, required: true, min: 1, max: 100_000 },
      ruleKey: { type: String, enum: POINT_RULE_KEYS },
    },
    active: { type: Boolean, default: true },
    /** True for the badges CampusX seeds for every college. */
    isDefault: { type: Boolean, default: false },
    createdBy: ref('User', { default: null }),
    updatedBy: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ collegeId: 1, key: 1 }, { unique: true });
schema.index({ collegeId: 1, active: 1 });

schema.pre('validate', function (this: any, next: (err?: Error) => void) {
  const c = this.criteria;
  if (c?.metric === 'activity_count' && !c.ruleKey) return next(new Error('criteria.ruleKey is required for activity_count'));
  if (c?.metric !== 'activity_count' && c?.ruleKey) return next(new Error('criteria.ruleKey is only valid for activity_count'));
  next();
});

export type BadgeDefinitionAttrs = InferSchemaType<typeof schema>;
export type BadgeDefinitionDoc = HydratedDocument<BadgeDefinitionAttrs>;
export const BadgeDefinition = model('BadgeDefinition', schema);
