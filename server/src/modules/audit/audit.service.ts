import type { Request } from 'express';
import type { ClientSession, FilterQuery } from 'mongoose';
import type { AuditOutcome } from '@campusx/shared';
import { AuditLog, College } from '../../models';
import type { AuthContext } from '../../types/auth';
import { scopeFilter } from '../../utils/tenant';
import { buildMeta } from '../../utils/response';
import { escapeRegex } from '../../utils/validation';
import { toSkip } from '../../utils/pagination';

const SENSITIVE_KEY = /pass(word)?|token|secret|hash|authorization|cookie|otp/i;

/** Recursively masks secrets so they can never be persisted in the audit trail. */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 5) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1);
  }
  return out;
}

export interface AuditInput {
  req?: Request;
  actor?: { userId?: string | null; role?: string; email?: string } | null;
  collegeId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  outcome?: AuditOutcome;
  metadata?: Record<string, unknown>;
  /** Pass the active transaction session so the audit entry commits/rolls back with the change. */
  session?: ClientSession;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  const auth = input.req?.auth;
  const actor = input.actor ?? (auth ? { userId: auth.userId, role: auth.role, email: auth.email } : null);
  try {
    await AuditLog.create(
      [
        {
          actorId: actor?.userId ?? null,
          actorRole: actor?.role,
          actorEmail: actor?.email,
          collegeId: input.collegeId ?? auth?.collegeId ?? null,
          action: input.action,
          entityType: input.entityType,
          entityId: input.entityId,
          outcome: input.outcome ?? 'success',
          ip: input.req?.ip,
          userAgent: input.req?.get('user-agent')?.slice(0, 300),
          requestId: input.req?.requestId,
          metadata: input.metadata ? redact(input.metadata) : undefined,
        },
      ],
      { session: input.session },
    );
  } catch (err) {
    // Inside a transaction a failed audit write must abort the change; otherwise never break the request.
    if (input.session) throw err;
    console.error('[audit] failed to write audit log:', (err as Error).message);
  }
}

export interface AuditQuery {
  page: number;
  limit: number;
  action?: string;
  actionPrefix?: string;
  actorId?: string;
  /** Slice 8: case-insensitive part of the actor's e-mail. */
  actor?: string;
  /** Slice 8: free text over action, entity type and actor e-mail (or an exact entity id). */
  q?: string;
  entityType?: string;
  outcome?: AuditOutcome;
  from?: Date;
  to?: Date;
  collegeId?: string;
  /** Slice 8 (platform administrators): only platform-level entries that belong to no college. */
  platformOnly?: boolean;
}

const rx = (s: string) => new RegExp(escapeRegex(s), 'i');

/** The filter for an audit query. College administrators are ALWAYS confined to their own college (and never see platform-level entries). */
export function buildAuditFilter(auth: AuthContext, q: Partial<AuditQuery>): FilterQuery<unknown> {
  const filter: FilterQuery<any> = {};
  if (q.action) filter.action = q.action;
  else if (q.actionPrefix) filter.action = { $regex: `^${escapeRegex(q.actionPrefix)}` };
  if (q.actorId) filter.actorId = q.actorId;
  if (q.actor) filter.actorEmail = rx(q.actor);
  if (q.entityType) filter.entityType = q.entityType;
  if (q.outcome) filter.outcome = q.outcome;
  if (q.q) filter.$or = [{ action: rx(q.q) }, { entityType: rx(q.q) }, { actorEmail: rx(q.q) }, ...(/^[a-f0-9]{24}$/i.test(q.q) ? [{ entityId: q.q }] : [])];
  if (q.from || q.to) filter.createdAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  if (auth.role === 'super_admin' && q.platformOnly) return { ...filter, collegeId: null };
  return scopeFilter(auth, filter, { narrowTo: q.collegeId });
}

export async function listAuditLogs(auth: AuthContext, q: AuditQuery) {
  const scoped = buildAuditFilter(auth, q);
  const [items, total] = await Promise.all([
    AuditLog.find(scoped).sort({ createdAt: -1, _id: -1 }).skip(toSkip(q)).limit(q.limit).maxTimeMS(15_000).populate('actorId', 'name email role'),
    AuditLog.countDocuments(scoped).maxTimeMS(15_000),
  ]);
  // Platform administrators see which college an entry belongs to; `collegeId` itself stays the plain id as before.
  let out: unknown[] = items;
  if (auth.role === 'super_admin') {
    const ids = [...new Set(items.map((i: any) => (i.collegeId ? String(i.collegeId) : '')).filter(Boolean))];
    const names = new Map((await College.find({ _id: { $in: ids } }).select('name code').lean()).map((c) => [String(c._id), { id: String(c._id), name: c.name, code: c.code }]));
    out = items.map((i: any) => ({ ...i.toJSON(), tenant: i.collegeId ? names.get(String(i.collegeId)) ?? null : null }));
  }
  return { items: out, meta: buildMeta(q.page, q.limit, total) };
}
