import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import { objectId } from '../../utils/validation';
import * as s from './registrations.service';

export const registrationRoutes = Router();
registrationRoutes.use(authenticate, requirePermission(PERMISSIONS.EVENT_REGISTER));

registrationRoutes.post(
  '/',
  validate({ body: z.object({ eventId: objectId }).strict() }),
  asyncHandler(async (req, res) => created(res, await s.registerForEvent(req.auth!, req.body.eventId, req))),
);

registrationRoutes.get('/mine', asyncHandler(async (req, res) => ok(res, await s.listMine(req.auth!))));

registrationRoutes.post(
  '/:id/cancel',
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => ok(res, await s.cancelOwnRegistration(req.auth!, req.params.id!, req))),
);
