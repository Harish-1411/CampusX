import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@campusx/shared';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import { emailField, objectId } from '../../utils/validation';
import * as s from './teams.service';

const idParam = z.object({ id: objectId });

export function teamRoutes(limiters: Limiters) {
  const r = Router();
  r.use(authenticate);

  // Participants and organizers can both read a team they are allowed to see (checked in the service).
  r.get('/:id', validate({ params: idParam }), asyncHandler(async (req, res) => ok(res, await s.getTeam(req.auth!, req.params.id!))));

  // Everything else is for students.
  r.use(requirePermission(PERMISSIONS.EVENT_REGISTER));
  r.get('/', asyncHandler(async (req, res) => ok(res, await s.myTeams(req.auth!))));
  r.post('/', validate({ body: z.object({ eventId: objectId, name: z.string().trim().min(2).max(60) }).strict() }),
    asyncHandler(async (req, res) => created(res, await s.createTeam(req.auth!, req.body, req))));
  r.post('/join', limiters.login, validate({ body: z.object({ code: z.string().trim().min(6).max(12) }).strict() }),
    asyncHandler(async (req, res) => ok(res, await s.joinByCode(req.auth!, req.body.code, req))));
  r.post('/:id/invite', validate({ params: idParam, body: z.object({ email: emailField }).strict() }),
    asyncHandler(async (req, res) => ok(res, await s.inviteMember(req.auth!, req.params.id!, req.body.email, req))));
  r.post('/:id/respond', validate({ params: idParam, body: z.object({ accept: z.boolean() }).strict() }),
    asyncHandler(async (req, res) => ok(res, await s.respondToInvitation(req.auth!, req.params.id!, req.body.accept, req))));
  r.post('/:id/leave', validate({ params: idParam }), asyncHandler(async (req, res) => ok(res, await s.leaveTeam(req.auth!, req.params.id!, req))));
  r.post('/:id/disband', validate({ params: idParam }), asyncHandler(async (req, res) => ok(res, await s.disbandTeam(req.auth!, req.params.id!, req))));
  r.post('/:id/regenerate-code', validate({ params: idParam }), asyncHandler(async (req, res) => ok(res, await s.regenerateCode(auth(req), req.params.id!, req))));
  r.delete('/:id/members/:userId', validate({ params: z.object({ id: objectId, userId: objectId }) }),
    asyncHandler(async (req, res) => ok(res, await s.removeMember(req.auth!, req.params.id!, req.params.userId!, req))));
  return r;
}
const auth = (req: import('express').Request) => req.auth!;
