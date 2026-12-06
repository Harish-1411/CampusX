import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { EVENT_CATEGORIES, EVENT_STATUSES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const attachmentSchema = new Schema(
  { url: { type: String, required: true, maxlength: 500 }, name: { type: String, maxlength: 200 }, mimeType: String, size: Number },
  { _id: false },
);

const eventSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    departmentId: ref('Department', { default: null }),
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 150 },
    slug: { type: String, required: true, lowercase: true, trim: true, maxlength: 180 },
    description: { type: String, trim: true, maxlength: 10_000 },
    category: { type: String, enum: EVENT_CATEGORIES, required: true },
    tags: { type: [{ type: String, trim: true, lowercase: true, maxlength: 30 }], default: [] },
    bannerUrl: { type: String, trim: true, maxlength: 500 },
    attachments: { type: [attachmentSchema], default: [] },

    mode: { type: String, enum: ['online', 'offline', 'hybrid'], required: true },
    visibility: { type: String, enum: ['public', 'private'], default: 'public' },
    status: { type: String, enum: EVENT_STATUSES, default: 'draft' },
    statusHistory: {
      type: [new Schema({ from: String, to: String, by: ref('User'), at: { type: Date, default: Date.now }, note: String }, { _id: false })],
      default: [],
    },

    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    registrationOpensAt: { type: Date, required: true },
    registrationClosesAt: { type: Date, required: true },
    venue: { name: { type: String, maxlength: 150 }, address: { type: String, maxlength: 300 } },
    meetingUrl: { type: String, trim: true, maxlength: 500 },

    capacity: { type: Number, min: 1, max: 100_000 },
    participationType: { type: String, enum: ['individual', 'team'], default: 'individual' },
    teamSize: { min: { type: Number, min: 1, default: 1 }, max: { type: Number, min: 1, default: 1 } },
    allowExternalColleges: { type: Boolean, default: false },
    eligibleCollegeIds: { type: [ref('College')], default: [] },
    /** Denormalised counters, updated atomically by the registration service. */
    confirmedCount: { type: Number, default: 0, min: 0 },
    waitlistCount: { type: Number, default: 0, min: 0 },

    /** Slice 4: QR attendance configuration. Edited through its own endpoint (the event PATCH is field-locked after approval). */
    attendance: {
      enabled: { type: Boolean, default: true },
      checkInOpensMinutesBefore: { type: Number, min: 0, max: 1440, default: 30 },
      lateThresholdMinutes: { type: Number, min: 0, max: 600, default: 15 },
      checkOutGraceMinutes: { type: Number, min: 0, max: 1440, default: 30 },
      requireTeamReady: { type: Boolean, default: false },
    },

    organizerIds: { type: [ref('User')], default: [] },
    createdBy: ref('User', { required: true }),
    approvedBy: ref('User', { default: null }),
    approvedAt: { type: Date },
    publishedAt: { type: Date },
    rejectionReason: { type: String, maxlength: 500 },

    hackathon: {
      problemStatements: {
        type: [new Schema({ title: { type: String, required: true, maxlength: 200 }, description: { type: String, maxlength: 5000 }, theme: { type: String, trim: true, maxlength: 60 } }, { _id: true })],
        default: [],
      },
      themes: { type: [{ type: String, trim: true, maxlength: 60 }], default: [] },
      submissionDeadline: { type: Date },
      lateSubmissionsAllowed: { type: Boolean, default: false },
      /** Hard stop for late submissions (only meaningful when lateSubmissionsAllowed). */
      lateCutoff: { type: Date },
      submissionRequirements: {
        requireRepo: { type: Boolean, default: true },
        requireDemo: { type: Boolean, default: false },
        requirePresentation: { type: Boolean, default: true },
        minScreenshots: { type: Number, min: 0, max: 10, default: 0 },
        instructions: { type: String, maxlength: 5000 },
      },
      judgingCriteria: {
        type: [new Schema({ name: { type: String, required: true, maxlength: 100 }, weight: { type: Number, required: true, min: 0, max: 100 }, maxScore: { type: Number, required: true, min: 1, max: 1000 } }, { _id: true })],
        default: [],
      },
      /** Roster of judges for this hackathon. Judges may belong to ANY college; access is granted only through JudgeAssignment. */
      judges: { type: [new Schema({ userId: ref('User', { required: true }), addedBy: ref('User'), addedAt: { type: Date, default: Date.now } }, { _id: false })], default: [] },
      scoring: {
        /** 0 = every assigned judge must finalize before a submission is ranked. */
        minEvaluations: { type: Number, min: 0, max: 50, default: 0 },
        /** Criterion ids, in priority order, used to break score ties. */
        tieBreakCriteria: { type: [Schema.Types.ObjectId], default: [] },
        blindJudging: { type: Boolean, default: true },
        finalistCount: { type: Number, min: 0, max: 100, default: 0 },
      },
      finalistSubmissionIds: { type: [ref('Submission')], default: [] },
      feedbackReleasedAt: { type: Date },
      leaderboard: {
        status: { type: String, enum: ['unpublished', 'published'], default: 'unpublished' },
        publishedAt: { type: Date },
        publishedBy: ref('User', { default: null }),
        version: { type: Number, default: 0 },
      },
    },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

eventSchema.index({ slug: 1 }, { unique: true });
eventSchema.index({ collegeId: 1, status: 1, startAt: -1 });
eventSchema.index({ status: 1, visibility: 1, startAt: 1 });
eventSchema.index({ category: 1, status: 1 });
eventSchema.index({ organizerIds: 1 });
eventSchema.index({ 'hackathon.judges.userId': 1 });
eventSchema.index({ collegeId: 1, category: 1, status: 1 });
// Slice 8: "events created in a period" for one college (analytics).
eventSchema.index({ collegeId: 1, createdAt: -1 });
eventSchema.index({ title: 'text', description: 'text', tags: 'text' });

eventSchema.pre('validate', function (this: any, next: (err?: Error) => void) {
  if (this.endAt && this.startAt && this.endAt <= this.startAt) return next(new Error('endAt must be after startAt'));
  if (this.registrationClosesAt && this.registrationOpensAt && this.registrationClosesAt <= this.registrationOpensAt) {
    return next(new Error('registrationClosesAt must be after registrationOpensAt'));
  }
  if (this.teamSize && this.teamSize.max! < this.teamSize.min!) return next(new Error('teamSize.max must be >= teamSize.min'));
  next();
});

export type EventAttrs = InferSchemaType<typeof eventSchema>;
export type EventDoc = HydratedDocument<EventAttrs>;
export const Event = model('Event', eventSchema);
