import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const judgeAssignmentSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    judgeId: ref('User', { required: true }),
    submissionId: ref('Submission', { required: true }),
    assignedBy: ref('User', { required: true }),
    status: { type: String, enum: ['assigned', 'completed', 'recused'], default: 'assigned' },
    conflictDeclared: { type: Boolean, default: false },
    conflictReason: { type: String, maxlength: 500 },
    assignedVia: { type: String, enum: ['manual', 'auto'], default: 'manual' },
    reassignedFrom: ref('User', { default: null }),
    recusedAt: { type: Date },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

judgeAssignmentSchema.index({ eventId: 1, judgeId: 1, submissionId: 1 }, { unique: true });
judgeAssignmentSchema.index({ judgeId: 1, status: 1 });
judgeAssignmentSchema.index({ submissionId: 1 });
judgeAssignmentSchema.index({ eventId: 1, status: 1 });
judgeAssignmentSchema.index({ collegeId: 1, eventId: 1 });

export type JudgeAssignmentAttrs = InferSchemaType<typeof judgeAssignmentSchema>;
export type JudgeAssignmentDoc = HydratedDocument<JudgeAssignmentAttrs>;
export const JudgeAssignment = model('JudgeAssignment', judgeAssignmentSchema);
