import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { ROLES, USER_STATUSES, COLLEGE_BOUND_ROLES, LEADERBOARD_VISIBILITY } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const refreshTokenSchema = new Schema(
  {
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, default: Date.now },
    /** Set when the token has been rotated. Re-presenting a used token signals theft. */
    usedAt: { type: Date, default: null },
    userAgent: { type: String, maxlength: 300 },
    ip: { type: String, maxlength: 64 },
  },
  { _id: false },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email address'],
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true, default: 'student' },
    status: { type: String, enum: USER_STATUSES, default: 'active' },
    /** Tenant. Null only for super admins and external students. */
    collegeId: ref('College', { default: null }),
    departmentId: ref('Department', { default: null }),

    phone: { type: String, trim: true, maxlength: 20 },
    rollNumber: { type: String, trim: true, maxlength: 40 },
    yearOfStudy: { type: Number, min: 1, max: 6 },
    bio: { type: String, trim: true, maxlength: 500 },
    skills: { type: [{ type: String, trim: true, maxlength: 40 }], default: [], validate: [(v: string[]) => v.length <= 20, 'Maximum 20 skills'] },
    interests: { type: [{ type: String, trim: true, maxlength: 40 }], default: [], validate: [(v: string[]) => v.length <= 20, 'Maximum 20 interests'] },
    githubUrl: { type: String, trim: true, maxlength: 300 },
    linkedinUrl: { type: String, trim: true, maxlength: 300 },
    avatarUrl: { type: String, trim: true, maxlength: 500 },
    profileVisibility: { type: String, enum: ['private', 'public'], default: 'private' },
    publicSlug: { type: String, trim: true, lowercase: true, maxlength: 60 },
    /** Slice 7: whether other students see this person's name on leaderboards (staff of the college always can). */
    leaderboardVisibility: { type: String, enum: LEADERBOARD_VISIBILITY, default: 'visible' },
    /** Maintained exclusively by the achievements service (never client-writable). */
    points: { type: Number, default: 0, min: 0 },

    // --- security state -------------------------------------------------
    tokenVersion: { type: Number, default: 0 },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    lastLoginAt: { type: Date },
    /** Slice 5: set when the user's last chat socket disconnects. Shown only to people who share a conversation (and honour privacy settings). */
    lastSeenAt: { type: Date },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    refreshTokens: { type: [refreshTokenSchema], select: false, default: [] },
    /** Guards the one-time first-admin bootstrap; a partial unique index allows only one. */
    isBootstrapAdmin: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: jsonOptions([
      'passwordHash', 'tokenVersion', 'failedLoginAttempts', 'lockUntil', 'passwordResetTokenHash',
      'passwordResetExpires', 'refreshTokens', 'isBootstrapAdmin', 'lastSeenAt',
    ]),
  },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ collegeId: 1, role: 1, status: 1 });
userSchema.index({ collegeId: 1, departmentId: 1 });
userSchema.index({ isBootstrapAdmin: 1 }, { unique: true, partialFilterExpression: { isBootstrapAdmin: true } });
userSchema.index({ publicSlug: 1 }, { unique: true, partialFilterExpression: { publicSlug: { $type: 'string' } } });
userSchema.index({ points: -1 });

userSchema.pre('validate', function (this: any, next: (err?: Error) => void) {
  if (COLLEGE_BOUND_ROLES.includes(this.role as any) && !this.collegeId) {
    return next(new Error(`collegeId is required for role "${this.role}"`));
  }
  if (this.role === 'super_admin' && this.collegeId) {
    return next(new Error('Super admins cannot belong to a college'));
  }
  next();
});

export type UserAttrs = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocument<UserAttrs>;
export const User = model('User', userSchema);
