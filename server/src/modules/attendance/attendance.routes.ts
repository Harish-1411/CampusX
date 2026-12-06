import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { buildMeta, created, ok } from '../../utils/response';
import * as v from './attendance.validation';
import * as qr from './qr.service';
import * as ck from './checkin.service';
import * as ss from './sessions.service';
import * as sm from './summary.service';
import * as rp from './reports.service';

const P = PERMISSIONS;

export function attendanceRoutes(limiters: Limiters) {
  const r = Router();
  r.use(authenticate, limiters.attendance);
  const send = (res: any, f: { filename: string; contentType: string; body: Buffer }) => {
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.body);
  };

  // ---- QR passes ---------------------------------------------------------
  r.post('/events/:eventId/qr', requirePermission(P.ATTENDANCE_VIEW_OWN, P.ATTENDANCE_MANAGE), validate({ params: v.eventParam, body: v.issueBody }),
    asyncHandler(async (req, res) => created(res, await qr.issuePass(req.auth!, req.params.eventId!, req.body, req))));
  r.get('/events/:eventId/my-pass', requirePermission(P.ATTENDANCE_VIEW_OWN), validate({ params: v.eventParam }),
    asyncHandler(async (req, res) => { res.setHeader('Cache-Control', 'no-store'); ok(res, await qr.getMyPass(req.auth!, req.params.eventId!)); }));
  r.post('/qr/:id/revoke', requirePermission(P.ATTENDANCE_MANAGE), validate({ params: v.idParam, body: v.revokeBody }),
    asyncHandler(async (req, res) => ok(res, await qr.revokePass(req.auth!, req.params.id!, req.body.reason, req))));

  // ---- Scanning (per-user rate limit, never the per-IP one) ---------------
  r.post('/events/:eventId/scan', requirePermission(P.ATTENDANCE_SCAN), limiters.scan, validate({ params: v.eventParam, body: v.scanBody }),
    asyncHandler(async (req, res) => ok(res, await ck.scan(req.auth!, req.params.eventId!, req.body, req))));
  r.post('/events/:eventId/manual-check-in', requirePermission(P.ATTENDANCE_MANAGE), limiters.scan, validate({ params: v.eventParam, body: v.manualBody }),
    asyncHandler(async (req, res) => ok(res, await ck.manualCheckIn(req.auth!, req.params.eventId!, req.body, req))));
  r.post('/events/:eventId/manual-check-out', requirePermission(P.ATTENDANCE_MANAGE), limiters.scan, validate({ params: v.eventParam, body: v.manualBody }),
    asyncHandler(async (req, res) => ok(res, await ck.manualCheckOut(req.auth!, req.params.eventId!, req.body, req))));
  r.get('/events/:eventId/lookup', requirePermission(P.ATTENDANCE_SCAN), limiters.scan, validate({ params: v.eventParam, query: v.lookupQuery }),
    asyncHandler(async (req, res) => ok(res, await ck.lookup(req.auth!, req.params.eventId!, (req.query as any).q, (req.query as any).sessionId))));

  // ---- Student portal (strictly own data) ---------------------------------
  r.get('/my-attendance', requirePermission(P.ATTENDANCE_VIEW_OWN), asyncHandler(async (req, res) => ok(res, await sm.myAttendance(req.auth!))));
  r.get('/my-attendance/export', requirePermission(P.ATTENDANCE_VIEW_OWN), validate({ query: v.myExportQuery }),
    asyncHandler(async (req, res) => { const q = req.query as any; send(res, await rp.exportMyAttendance(req.auth!, q.format, q.tz, req)); }));

  // ---- Organizer views ------------------------------------------------------
  r.get('/events/:eventId/summary', requirePermission(P.ATTENDANCE_SCAN), validate({ params: v.eventParam, query: v.summaryQuery }),
    asyncHandler(async (req, res) => ok(res, await sm.getSummary(req.auth!, req.params.eventId!, req.query as any))));
  r.get('/events/:eventId/history', requirePermission(P.ATTENDANCE_SCAN), validate({ params: v.eventParam, query: v.historyQuery }),
    asyncHandler(async (req, res) => { const d: any = await sm.getHistory(req.auth!, req.params.eventId!, req.query as any); d.total !== undefined ? ok(res, d.items ?? d, 200, buildMeta(d.page, d.limit, d.total)) : ok(res, d); }));
  r.get('/events/:eventId/settings', requirePermission(P.ATTENDANCE_SCAN), validate({ params: v.eventParam }),
    asyncHandler(async (req, res) => ok(res, await ss.getSettings(req.auth!, req.params.eventId!))));
  r.patch('/events/:eventId/settings', requirePermission(P.ATTENDANCE_MANAGE), validate({ params: v.eventParam, body: v.settingsBody }),
    asyncHandler(async (req, res) => ok(res, await ss.updateSettings(req.auth!, req.params.eventId!, req.body, req))));
  r.get('/events/:eventId/export', requirePermission(P.ATTENDANCE_MANAGE), validate({ params: v.eventParam, query: v.exportQuery }),
    asyncHandler(async (req, res) => send(res, await rp.exportReport(req.auth!, req.params.eventId!, req.query as any, req))));
  r.get('/events/:eventId/attendees/:registrationId', requirePermission(P.ATTENDANCE_SCAN), validate({ params: v.attendeeParam }),
    asyncHandler(async (req, res) => ok(res, await sm.getAttendeeDetail(req.auth!, req.params.eventId!, req.params.registrationId!))));

  // ---- Sessions -------------------------------------------------------------
  r.get('/events/:eventId/sessions', requirePermission(P.ATTENDANCE_SCAN), validate({ params: v.eventParam }),
    asyncHandler(async (req, res) => ok(res, await ss.listSessions(req.auth!, req.params.eventId!))));
  r.post('/events/:eventId/sessions', requirePermission(P.ATTENDANCE_MANAGE), validate({ params: v.eventParam, body: v.createSessionBody }),
    asyncHandler(async (req, res) => created(res, await ss.createSession(req.auth!, req.params.eventId!, req.body, req))));
  r.patch('/sessions/:sessionId', requirePermission(P.ATTENDANCE_MANAGE), validate({ params: v.sessionParam, body: v.updateSessionBody }),
    asyncHandler(async (req, res) => ok(res, await ss.updateSession(req.auth!, req.params.sessionId!, req.body, req))));
  r.delete('/sessions/:sessionId', requirePermission(P.ATTENDANCE_MANAGE), validate({ params: v.sessionParam }),
    asyncHandler(async (req, res) => { await ss.deleteSession(req.auth!, req.params.sessionId!, req); ok(res, { deleted: true }); }));

  // ---- Roster + corrections (registered LAST: '/events/:eventId' is a catch-all prefix match for GET) -----
  r.get('/events/:eventId', requirePermission(P.ATTENDANCE_SCAN), validate({ params: v.eventParam, query: v.rosterQuery }),
    asyncHandler(async (req, res) => { const d = await sm.getRoster(req.auth!, req.params.eventId!, req.query as any); ok(res, d.items, 200, buildMeta(d.page, d.limit, d.total)); }));
  r.patch('/:attendanceId/correction', requirePermission(P.ATTENDANCE_MANAGE), validate({ params: v.attendanceParam, body: v.correctionBody }),
    asyncHandler(async (req, res) => ok(res, await ck.correct(req.auth!, req.params.attendanceId!, req.body, req))));
  return r;
}
