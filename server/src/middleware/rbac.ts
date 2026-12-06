import type { Request } from 'express';
import { can, type Permission, type Role } from '@campusx/shared';
import { recordAudit } from '../modules/audit/audit.service';
import { asyncHandler } from '../utils/asyncHandler';
import { Errors } from '../utils/errors';

async function deny(req: Request, required: string[]) {
  await recordAudit({
    req,
    action: 'authz.denied',
    outcome: 'denied',
    metadata: { required, method: req.method, path: req.originalUrl.split('?')[0] },
  });
  throw Errors.forbidden();
}

/** Centralised role gate. Must run after `authenticate`. */
export const requireRole = (...roles: Role[]) =>
  asyncHandler(async (req, _res, next) => {
    if (!req.auth) throw Errors.unauthorized();
    if (!roles.includes(req.auth.role)) await deny(req, roles);
    next();
  });

/** Centralised permission gate based on the shared ROLE_PERMISSIONS catalogue. */
export const requirePermission = (...permissions: Permission[]) =>
  asyncHandler(async (req, _res, next) => {
    if (!req.auth) throw Errors.unauthorized();
    const role = req.auth.role;
    if (!permissions.some((p) => can(role, p))) await deny(req, permissions);
    next();
  });
