import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

/** Immutable history of manual corrections: who changed what, when and why. */
const correctionSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    by: ref('User', { required: true }),
    reason: { type: String, required: true, maxlength: 300 },
    action: { type: String, enum: ['manual_check_in', 'manual_check_out', 'correction', 'scan_over_absent'], default: 'correction' },
    changes: { type: Schema.Types.Mixed },
  },
  { _id: false },
);

/** One record per (session, user). The unique index below is the primary duplicate-attendance guard. */
const attendanceSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    sessionId: ref('EventSession', { required: true }),
    userId: ref('User', { required: true }),
    registrationId: ref('Registration', { required: true }),
    credentialId: ref('QrCredential', { default: null }),
    /** present/late = attended. Check-out is derived from `checkedOutAt`; "manually updated" from `manuallyUpdated`. */
    status: { type: String, enum: ['present', 'late', 'absent', 'excused'], default: 'present' },
    method: { type: String, enum: ['qr', 'manual'], required: true },
    checkedInAt: { type: Date },
    checkedOutAt: { type: Date, default: null },
    checkOutMethod: { type: String, enum: ['qr', 'manual'] },
    isLate: { type: Boolean, default: false },
    lateByMinutes: { type: Number, default: 0, min: 0 },
    scannedBy: ref('User', { default: null }),
    checkedOutBy: ref('User', { default: null }),
    /** Snapshots so college/department reports stay stable and need no joins. */
    participantCollegeId: ref('College', { default: null }),
    departmentId: ref('Department', { default: null }),
    /** Client-generated ids that make a retried scan idempotent. */
    checkInScanId: { type: String, maxlength: 64 },
    checkOutScanId: { type: String, maxlength: 64 },
    manuallyUpdated: { type: Boolean, default: false },
    markedBy: ref('User', { default: null }),
    correctionNote: { type: String, maxlength: 300 },
    corrections: { type: [correctionSchema], default: [] },
    /** Optimistic-concurrency counter: a correction only applies if nobody changed the record meanwhile. */
    rev: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

// One attendance record per user per session.
attendanceSchema.index({ sessionId: 1, userId: 1 }, { unique: true });
attendanceSchema.index({ eventId: 1, userId: 1 });
attendanceSchema.index({ collegeId: 1, eventId: 1 });
attendanceSchema.index({ eventId: 1, checkedInAt: -1 });
attendanceSchema.index({ registrationId: 1 });
// Slice 8: check-ins in a period, per college and platform-wide.
attendanceSchema.index({ collegeId: 1, checkedInAt: -1 });
attendanceSchema.index({ checkedInAt: -1 });

export type AttendanceAttrs = InferSchemaType<typeof attendanceSchema>;
export type AttendanceDoc = HydratedDocument<AttendanceAttrs>;
export const AttendanceRecord = model('AttendanceRecord', attendanceSchema);
