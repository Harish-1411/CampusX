import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { asyncHandler } from '../../utils/asyncHandler';
import { Errors } from '../../utils/errors';
import { ok } from '../../utils/response';
import { getTenantUsage } from './tenant.usage';

/** A college administrator's read-only view of their own college's usage versus limits. The college always comes from the session. */
export const tenantRoutes = Router();
tenantRoutes.get('/usage', authenticate, requirePermission(PERMISSIONS.TENANT_USAGE_VIEW), asyncHandler(async (req, res) => {
  if (!req.auth!.collegeId) throw Errors.forbidden('Your account is not attached to a college.');
  ok(res, await getTenantUsage(req.auth!.collegeId));
}));
