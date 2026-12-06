import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';
import { operationalStatus } from './ops.service';

export const opsRoutes = Router();
opsRoutes.get('/status', authenticate, requirePermission(PERMISSIONS.OPS_VIEW), asyncHandler(async (_req, res) => {
  const s = await operationalStatus();
  // Always 200: this is an authenticated dashboard endpoint whose body reports the health. Uptime monitors use the public /health route.
  ok(res, s);
}));
