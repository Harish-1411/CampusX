import { Router } from 'express';
import { PERMISSIONS, can } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { Errors } from '../../utils/errors';
import { ok } from '../../utils/response';
import { auditQuerySchema } from './audit.validation';
import { listAuditLogs } from './audit.service';

export const auditRouter = Router();

auditRouter.get(
  '/',
  authenticate,
  validate({ query: auditQuerySchema }),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    if (!can(auth.role, PERMISSIONS.AUDIT_READ_ALL) && !can(auth.role, PERMISSIONS.AUDIT_READ_COLLEGE)) {
      throw Errors.forbidden();
    }
    // College admins are always confined to their own tenant by scopeFilter; `collegeId` is ignored for them.
    const { items, meta } = await listAuditLogs(auth, req.query as any);
    ok(res, items, 200, meta);
  }),
);
