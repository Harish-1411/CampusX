import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { AUDIT_OUTCOMES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const auditLogSchema = new Schema(
  {
    actorId: ref('User', { default: null }),
    actorRole: { type: String, maxlength: 30 },
    actorEmail: { type: String, maxlength: 254 },
    /** Tenant the action belongs to (null for platform-level actions). */
    collegeId: ref('College', { default: null }),
    action: { type: String, required: true, maxlength: 80 },
    entityType: { type: String, maxlength: 60 },
    entityId: { type: String, maxlength: 60 },
    outcome: { type: String, enum: AUDIT_OUTCOMES, default: 'success' },
    ip: { type: String, maxlength: 64 },
    userAgent: { type: String, maxlength: 300 },
    requestId: { type: String, maxlength: 64 },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: jsonOptions() },
);

auditLogSchema.index({ collegeId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ entityType: 1, entityId: 1 });

// Audit records are append-only at the application layer.
const blocked = () => {
  throw new Error('Audit logs are immutable');
};
for (const op of [
  'updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne',
  'deleteOne', 'deleteMany', 'findOneAndDelete',
] as const) {
  auditLogSchema.pre(op, blocked);
}
// Bulk writes bypass the per-operation hooks above, so they are refused as well (insert-only creation uses create()/insertMany()).
auditLogSchema.pre('bulkWrite', blocked as any);
auditLogSchema.pre('save', function (this: any, next: (err?: Error) => void) {
  if (!this.isNew) return next(new Error('Audit logs are immutable'));
  next();
});
auditLogSchema.pre('deleteOne', { document: true, query: false }, blocked);

export type AuditLogAttrs = InferSchemaType<typeof auditLogSchema>;
export type AuditLogDoc = HydratedDocument<AuditLogAttrs>;
export const AuditLog = model('AuditLog', auditLogSchema);
