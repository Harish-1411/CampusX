import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const achievementSchema = new Schema(
  {
    userId: ref('User', { required: true }),
    /** College of the user at award time (null for external students) — used by leaderboards. */
    collegeId: ref('College', { default: null }),
    departmentId: ref('Department', { default: null }),
    eventId: ref('Event', { default: null }),
    kind: { type: String, enum: ['points', 'badge'], required: true },
    /** Badge key. Free-form since Slice 7: badges are configurable per college (see BadgeDefinition). */
    badge: { type: String, maxlength: 60 },
    badgeId: ref('BadgeDefinition', { default: null }),
    /** Slice 7: which point rule produced this row, and why it was awarded (shown in the student's history). */
    ruleKey: { type: String, maxlength: 40 },
    reason: { type: String, maxlength: 300 },
    /** Slice 7: 1..N slot for rules with a lifetime cap; the unique index below makes the cap race-proof. */
    capSlot: { type: Number, min: 1 },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    points: { type: Number, default: 0, min: 0 },
    /** Idempotency key (e.g. `result:<id>`); unique per user so points can never be awarded twice. */
    sourceKey: { type: String, required: true, maxlength: 120 },
    awardedAt: { type: Date, default: Date.now },
    awardedBy: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);

achievementSchema.index({ userId: 1, sourceKey: 1 }, { unique: true });
achievementSchema.index({ userId: 1, badge: 1 }, { unique: true, partialFilterExpression: { badge: { $type: 'string' } } });
achievementSchema.index({ userId: 1, ruleKey: 1, capSlot: 1 }, { unique: true, partialFilterExpression: { capSlot: { $type: 'number' } } });
achievementSchema.index({ collegeId: 1, awardedAt: -1 });
achievementSchema.index({ collegeId: 1, kind: 1, awardedAt: -1 });
achievementSchema.index({ eventId: 1, kind: 1 });
achievementSchema.index({ userId: 1, kind: 1, awardedAt: -1 });
achievementSchema.index({ awardedAt: -1, points: -1 });

achievementSchema.pre('validate', function (this: any, next: (err?: Error) => void) {
  if (this.kind === 'badge' && !this.badge) return next(new Error('badge is required when kind is "badge"'));
  next();
});

export type AchievementAttrs = InferSchemaType<typeof achievementSchema>;
export type AchievementDoc = HydratedDocument<AchievementAttrs>;
export const Achievement = model('Achievement', achievementSchema);
