import type { Request } from 'express';
import mongoose from 'mongoose';
import type { ReportReason } from '@campusx/shared';
import { ChatReport, Message, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { recordAudit } from '../audit/audit.service';
import { loadConversation } from './chat.access';

export async function reportMessage(auth: AuthContext, messageId: string, input: { reason: ReportReason; details?: string }, req?: Request) {
  if (!mongoose.isValidObjectId(messageId)) throw Errors.notFound();
  const message = await Message.findById(messageId);
  if (!message) throw Errors.notFound();
  const access = await loadConversation(auth, String(message.conversationId));
  if (message.deletedAt || message.kind === 'system') throw Errors.conflict('This message is no longer available to report', 'MESSAGE_DELETED');
  if (String(message.senderId) === auth.userId) throw Errors.badRequest('You cannot report your own message');
  try {
    const report = await ChatReport.create({
      conversationId: message.conversationId, messageId: message._id, collegeId: access.conv.collegeId ?? null, reporterId: auth.userId, reportedUserId: message.senderId,
      reason: input.reason, details: input.details, messageSnapshot: message.body,
    });
    await recordAudit({ req, collegeId: access.conv.collegeId ? String(access.conv.collegeId) : auth.collegeId, action: 'chat.message.report', entityType: 'Message', entityId: message.id, metadata: { reason: input.reason, reportId: report.id } });
    return { reported: true };
  } catch (err: any) {
    if (err?.code === 11000) return { reported: true }; // already reported by this person: idempotent
    throw err;
  }
}

export async function listReports(auth: AuthContext, conversationId: string, q: { page: number; limit: number; status?: 'open' | 'resolved' | 'dismissed' }) {
  const access = await loadConversation(auth, conversationId);
  if (!access.isModerator) throw Errors.forbidden();
  const filter = { conversationId: access.conv._id, ...(q.status ? { status: q.status } : {}) };
  const [rows, total] = await Promise.all([ChatReport.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), ChatReport.countDocuments(filter)]);
  const users = await User.find({ _id: { $in: rows.flatMap((r) => [r.reporterId, r.reportedUserId]) } }).select('name').lean();
  const name = new Map(users.map((u) => [String(u._id), u.name]));
  return {
    items: rows.map((r) => ({ id: String(r._id), messageId: String(r.messageId), reason: r.reason, details: r.details ?? null, snapshot: r.messageSnapshot ?? '', status: r.status, createdAt: r.createdAt, reporter: name.get(String(r.reporterId)) ?? 'Unknown', reportedUserId: String(r.reportedUserId), reportedUser: name.get(String(r.reportedUserId)) ?? 'Unknown', resolutionNote: r.resolutionNote ?? null })),
    meta: buildMeta(q.page, q.limit, total),
  };
}

export async function resolveReport(auth: AuthContext, reportId: string, input: { status: 'resolved' | 'dismissed'; note?: string }, req?: Request) {
  if (!mongoose.isValidObjectId(reportId)) throw Errors.notFound();
  const report = await ChatReport.findById(reportId);
  if (!report) throw Errors.notFound();
  const access = await loadConversation(auth, String(report.conversationId));
  if (!access.isModerator) throw Errors.notFound();
  if (report.status !== 'open') throw Errors.conflict('This report was already reviewed', 'ALREADY_RESOLVED');
  report.status = input.status; report.resolvedBy = auth.userId as any; report.resolvedAt = new Date(); report.resolutionNote = input.note;
  await report.save();
  await recordAudit({ req, collegeId: access.conv.collegeId ? String(access.conv.collegeId) : auth.collegeId, action: 'chat.report.resolve', entityType: 'ChatReport', entityId: report.id, metadata: { status: input.status } });
  return report.toJSON();
}
