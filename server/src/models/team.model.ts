import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const memberSchema = new Schema(
  {
    userId: ref('User', { required: true }),
    status: { type: String, enum: ['invited', 'accepted', 'declined', 'removed'], default: 'invited' },
    invitedAt: { type: Date, default: Date.now },
    respondedAt: { type: Date },
  },
  { _id: false },
);

const teamSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    nameKey: { type: String, required: true, lowercase: true },
    leaderId: ref('User', { required: true }),
    members: { type: [memberSchema], default: [] },
    status: { type: String, enum: ['forming', 'ready', 'disbanded'], default: 'forming' },
    /** Short code a student can use to join. Only ever returned to the team leader. */
    joinCode: { type: String, select: false },
  },
  { timestamps: true, toJSON: jsonOptions(['joinCode']) },
);

teamSchema.pre('validate', function (this: any, next: (err?: Error) => void) {
  if (this.name) this.nameKey = this.name.trim().toLowerCase();
  next();
});

teamSchema.index({ eventId: 1, nameKey: 1 }, { unique: true });
teamSchema.index({ eventId: 1, 'members.userId': 1 });
teamSchema.index({ leaderId: 1 });
teamSchema.index({ joinCode: 1 }, { unique: true, partialFilterExpression: { joinCode: { $type: 'string' } } });
teamSchema.index({ collegeId: 1, eventId: 1 });

export type TeamAttrs = InferSchemaType<typeof teamSchema>;
export type TeamDoc = HydratedDocument<TeamAttrs>;
export const Team = model('Team', teamSchema);
