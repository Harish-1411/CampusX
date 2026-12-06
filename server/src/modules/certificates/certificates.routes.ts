import { Router, type Response } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import * as v from './certificates.validation';
import * as q from './query.service';
import * as issue from './issue.service';
import * as tpl from './templates.service';
import { certificateView } from './serialize';
import { verifyCertificate } from './verify.service';

const P = PERMISSIONS;

const sendFile = (res: Response, f: { filename: string; contentType: string; body: Buffer }) => {
  res.setHeader('Content-Type', f.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(f.body);
};

/** Authenticated certificate API (students: own certificates; staff: management). */
export function certificateRoutes(limiters: Limiters) {
  const r = Router();
  r.use(authenticate, limiters.certificates);

  // ---- Student ------------------------------------------------------------
  r.get('/mine', requirePermission(P.CERTIFICATE_VIEW_OWN), validate({ query: v.mineQuery }),
    asyncHandler(async (req, res) => { const d = await q.listMine(req.auth!, req.query as any); ok(res, d.items, 200, d.meta); }));

  // ---- Staff: lists and reports (registered before '/:id') ------------------
  const staffRead = requirePermission(P.CERTIFICATE_MANAGE, P.CERTIFICATE_READ_ALL);
  r.get('/', staffRead, validate({ query: v.listQuery }),
    asyncHandler(async (req, res) => { const d = await q.listCertificates(req.auth!, req.query as any); ok(res, d.items, 200, d.meta); }));
  r.get('/reports/summary', staffRead, validate({ query: v.reportQuery }),
    asyncHandler(async (req, res) => ok(res, await q.certificateReport(req.auth!, (req.query as any).collegeId))));

  // ---- Staff: templates, eligibility, issuing (per event) ------------------
  const manage = requirePermission(P.CERTIFICATE_MANAGE);
  r.get('/events/:eventId/template/:type', manage, validate({ params: v.eventTypeParam }),
    asyncHandler(async (req, res) => ok(res, await tpl.getTemplate(req.auth!, req.params.eventId!, req.params.type as any))));
  r.put('/events/:eventId/template/:type', manage, validate({ params: v.eventTypeParam, body: v.templateBody }),
    asyncHandler(async (req, res) => ok(res, await tpl.saveTemplate(req.auth!, req.params.eventId!, req.params.type as any, req.body, req))));
  r.get('/events/:eventId/template/:type/preview.pdf', manage, validate({ params: v.eventTypeParam }),
    asyncHandler(async (req, res) => sendFile(res, await q.previewTemplatePdf(req.auth!, req.params.eventId!, req.params.type as any))));
  r.get('/events/:eventId/eligibility', manage, validate({ params: v.eventParam, query: v.rosterQuery }),
    asyncHandler(async (req, res) => { const d = await q.eligibilityRoster(req.auth!, req.params.eventId!, req.query as any); res.json({ success: true, data: d.items, meta: d.meta, summary: d.summary, template: d.template, event: d.event }); }));
  r.post('/events/:eventId/issue', manage, validate({ params: v.eventParam, body: v.issueBody }),
    asyncHandler(async (req, res) => created(res, await issue.issueCertificates(req.auth!, req.params.eventId!, req.body.type, { userIds: req.body.userIds, all: req.body.all }, req))));

  // ---- One certificate ------------------------------------------------------
  r.get('/:id/download', requirePermission(P.CERTIFICATE_VIEW_OWN, P.CERTIFICATE_MANAGE, P.CERTIFICATE_READ_ALL), validate({ params: v.idParam }),
    asyncHandler(async (req, res) => sendFile(res, await q.downloadPdf(req.auth!, req.params.id!, req))));
  r.get('/:id', requirePermission(P.CERTIFICATE_VIEW_OWN, P.CERTIFICATE_MANAGE, P.CERTIFICATE_READ_ALL), validate({ params: v.idParam }),
    asyncHandler(async (req, res) => ok(res, await q.getCertificate(req.auth!, req.params.id!))));
  r.post('/:id/revoke', manage, validate({ params: v.idParam, body: v.revokeBody }),
    asyncHandler(async (req, res) => ok(res, certificateView(await issue.revokeCertificate(req.auth!, req.params.id!, req.body.reason, req), { detail: true, staff: true }))));
  r.post('/:id/reissue', manage, validate({ params: v.idParam, body: v.revokeBody }),
    asyncHandler(async (req, res) => created(res, certificateView(await issue.reissueCertificate(req.auth!, req.params.id!, req.body.reason, req), { detail: true, staff: true }))));

  return r;
}

/** Public, unauthenticated verification. Deliberately tiny: one GET, per-IP rate limit, never cached. */
export function publicCertificateRoutes(limiters: Limiters) {
  const r = Router();
  r.get('/verify/:code', limiters.verify, validate({ params: v.codeParam }), asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); // a revocation must show immediately
    const result = await verifyCertificate(req.params.code!);
    if (result.status === 'not_found') {
      res.status(404).json({ success: false, error: { code: 'CERTIFICATE_NOT_FOUND', message: 'No certificate matches this verification code.' }, data: { status: 'not_found' } });
      return;
    }
    ok(res, result);
  }));
  return r;
}
