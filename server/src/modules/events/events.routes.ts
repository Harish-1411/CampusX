import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate, optionalAuth } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import * as s from './events.service';
import * as v from './events.validation';
import * as regs from '../registrations/registrations.service';
import { listEventTeams } from '../teams/teams.service';

/** Management API: organizers and college admins only, tenant-scoped and ownership-checked. */
export const eventRoutes = Router();
eventRoutes.use(authenticate, requirePermission(PERMISSIONS.EVENT_MANAGE));

eventRoutes.get('/', validate({ query: v.manageQuery }), asyncHandler(async (req, res) => {
  const { items, meta } = await s.listManaged(req.auth!, req.query as any);
  ok(res, items, 200, meta);
}));
eventRoutes.post('/', validate({ body: v.createEventSchema }), asyncHandler(async (req, res) => created(res, await s.createEvent(req.auth!, req.body, req))));
eventRoutes.get('/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await s.getManaged(req.auth!, req.params.id!))));
eventRoutes.patch('/:id', validate({ params: v.idParam, body: v.updateEventSchema }), asyncHandler(async (req, res) => ok(res, await s.updateEvent(req.auth!, req.params.id!, req.body, req))));
eventRoutes.delete('/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => {
  await s.deleteEvent(req.auth!, req.params.id!, req);
  ok(res, { deleted: true });
}));
eventRoutes.post('/:id/transition', validate({ params: v.idParam, body: v.transitionSchema }), asyncHandler(async (req, res) => {
  ok(res, await s.transitionEvent(req.auth!, req.params.id!, req.body.action, req.body.note, req));
}));
eventRoutes.get('/:id/registrations', validate({ params: v.idParam, query: v.registrationsQuery }), asyncHandler(async (req, res) => {
  const { items, meta, summary } = await regs.listForEvent(req.auth!, req.params.id!, req.query as any);
  res.json({ success: true, data: items, summary, meta });
}));
eventRoutes.post('/:id/registrations/:regId/remove', validate({ params: v.regParams, body: v.removeRegistrationSchema }), asyncHandler(async (req, res) => {
  ok(res, await regs.removeRegistration(req.auth!, req.params.id!, req.params.regId!, req.body.reason, req));
}));
eventRoutes.get('/:id/teams', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await listEventTeams(req.auth!, req.params.id!))));

/** Public catalogue: anyone may browse; a valid token personalises visibility and viewer state. */
export const catalogRoutes = Router();
catalogRoutes.get('/events', optionalAuth, validate({ query: v.catalogQuery }), asyncHandler(async (req, res) => {
  const { items, meta } = await s.listCatalog(req.auth, req.query as any);
  ok(res, items, 200, meta);
}));
catalogRoutes.get('/events/:key', optionalAuth, asyncHandler(async (req, res) => ok(res, await s.getCatalogEvent(req.auth, req.params.key!))));
