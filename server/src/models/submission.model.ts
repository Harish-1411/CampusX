import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { FILE_KINDS } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** A stored file. Files are addressed by `_id`; the bytes live in the storage driver under `storageKey` and are never public. */
const attachmentSchema = new Schema(
  {
    kind: { type: String, enum: FILE_KINDS },
    url: { type: String, maxlength: 500 }, // legacy external links
    name: { type: String, maxlength: 200 },
    mimeType: String,
    size: Number,
    storageKey: String,
    checksum: String,
    uploadedBy: ref('User'),
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

/** Immutable snapshot taken every time the team submits. Judges and the leaderboard only ever see the latest snapshot. */
const versionSchema = new Schema(
  {
    version: { type: Number, required: true },
    title: String,
    shortDescription: String,
    abstract: String,
    description: String,
    problemStatementId: Schema.Types.ObjectId,
    problemStatementText: String,
    proposedSolution: String,
    techStack: { type: [String], default: [] },
    theme: String,
    repoUrl: String,
    demoUrl: String,
    attachments: { type: [attachmentSchema], default: [] },
    submittedAt: { type: Date, default: Date.now },
    submittedBy: ref('User'),
    isLate: { type: Boolean, default: false },
  },
  { _id: false },
);

const submissionSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    teamId: ref('Team', { default: null }),
    submittedBy: ref('User', { required: true }),
    /** `team:<id>` or `user:<id>` — guarantees a single submission per entrant per event. */
    ownerKey: { type: String, required: true },

    // ---- working copy (editable by the team) -----------------------------
    problemStatementId: { type: Schema.Types.ObjectId },
    problemStatementText: { type: String, trim: true, maxlength: 3000 },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    shortDescription: { type: String, trim: true, maxlength: 300 },
    abstract: { type: String, trim: true, maxlength: 3000 },
    description: { type: String, trim: true, maxlength: 20_000 },
    proposedSolution: { type: String, trim: true, maxlength: 10_000 },
    techStack: { type: [{ type: String, trim: true, maxlength: 40 }], default: [], validate: [(v: string[]) => v.length <= 20, 'Maximum 20 technologies'] },
    theme: { type: String, trim: true, maxlength: 60 },
    repoUrl: { type: String, trim: true, maxlength: 300 },
    demoUrl: { type: String, trim: true, maxlength: 300 },
    attachments: { type: [attachmentSchema], default: [] },
    lastEditedBy: ref('User', { default: null }),

    // ---- lifecycle --------------------------------------------------------
    /** draft = never submitted · submitted = has a live version (judged) · withdrawn = pulled by organizers */
    status: { type: String, enum: ['draft', 'submitted', 'withdrawn'], default: 'draft' },
    /** True when the working copy has edits that are not part of the live (submitted) version. */
    dirty: { type: Boolean, default: false },
    version: { type: Number, default: 1, min: 1 },
    history: { type: [versionSchema], default: [] },
    firstSubmittedAt: { type: Date },
    submittedAt: { type: Date },
    isLate: { type: Boolean, default: false },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

submissionSchema.index({ eventId: 1, ownerKey: 1 }, { unique: true });
submissionSchema.index({ collegeId: 1, eventId: 1, status: 1 });
submissionSchema.index({ teamId: 1 });
submissionSchema.index({ eventId: 1, status: 1, submittedAt: 1 });

export type SubmissionAttrs = InferSchemaType<typeof submissionSchema>;
export type SubmissionDoc = HydratedDocument<SubmissionAttrs>;
export const Submission = model('Submission', submissionSchema);
