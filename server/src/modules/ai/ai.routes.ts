import express, { Router } from 'express';
import { AI_LIMITS, PERMISSIONS as P } from '@campusx/shared';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { AppError, Errors } from '../../utils/errors';
import { created, ok } from '../../utils/response';
import * as analysis from './analysis.service';
import * as chat from './chat.service';
import { buildDashboard } from './dashboard.service';
import * as interview from './interview.service';
import * as jobs from './jobs.service';
import { deleteAllMyAiData } from './privacy.service';
import { getAiStatus } from './provider';
import * as resumes from './resume.service';
import * as roadmap from './roadmap.service';
import * as skills from './skills.service';
import * as usage from './usage.service';
import * as v from './ai.validation';

/**
 * Slice 6 router. Everything requires a signed-in user; student-only features additionally require `ai:use`.
 * Authorization is also enforced inside every service by filtering on the caller's userId + collegeId, so a guessed id
 * from another student or college is indistinguishable from an id that does not exist (404).
 */
export function aiRoutes(limiters: Limiters) {
  const r = Router();
  const auth = (req: express.Request) => req.auth!;
  const upload = (max: number) => express.raw({ type: () => true, limit: max + 1024 });
  const fileFrom = (req: express.Request) => {
    const raw = req.get('x-file-name');
    let name: string | undefined;
    try { name = raw ? decodeURIComponent(raw) : undefined; } catch { throw Errors.badRequest('Invalid file name'); }
    return { name, data: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0) };
  };

  r.use(authenticate, limiters.ai);

  // Available to any signed-in role so the UI can explain what is going on.
  r.get('/status', (_req, res) => ok(res, getAiStatus()));
  r.get('/usage/college', requirePermission(P.AI_USAGE_COLLEGE), asyncHandler(async (req, res) => ok(res, await usage.collegeUsage(auth(req)))));

  r.use(requirePermission(P.AI_USE));

  // --- dashboard & privacy ---------------------------------------------------
  r.get('/dashboard', asyncHandler(async (req, res) => ok(res, await buildDashboard(auth(req)))));
  r.delete('/me/data', limiters.aiGenerate, asyncHandler(async (req, res) => ok(res, await deleteAllMyAiData(auth(req)))));

  // --- assistant -------------------------------------------------------------
  r.get('/suggestions', asyncHandler(async (req, res) => ok(res, await chat.suggestions(auth(req)))));
  r.get('/conversations', validate({ query: v.conversationsQuery }), asyncHandler(async (req, res) => { const { items, meta } = await chat.listConversations(auth(req), req.query as any); ok(res, items, 200, meta); }));
  r.post('/conversations', asyncHandler(async (req, res) => created(res, await chat.createConversation(auth(req)))));
  r.delete('/conversations', limiters.aiGenerate, asyncHandler(async (req, res) => ok(res, await chat.clearAllConversations(auth(req)))));
  r.get('/conversations/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await chat.getConversation(auth(req), req.params.id!))));
  r.patch('/conversations/:id', validate({ params: v.idParam, body: v.renameBody }), asyncHandler(async (req, res) => ok(res, await chat.renameConversation(auth(req), req.params.id!, req.body.title))));
  r.delete('/conversations/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await chat.deleteConversation(auth(req), req.params.id!))));
  r.get('/conversations/:id/messages', validate({ params: v.idParam, query: v.messagesQuery }), asyncHandler(async (req, res) => ok(res, await chat.listMessages(auth(req), req.params.id!, req.query as any))));

  /** Runs `work` either as a plain JSON request or as a Server-Sent-Events stream (meta -> delta* -> done | error). */
  const respond = async (req: express.Request, res: express.Response, streaming: boolean, work: (hooks: chat.ChatHooks) => Promise<unknown>) => {
    if (!streaming) return ok(res, await work({}));
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); }); // browser closed the tab / pressed Stop
    let started = false;
    const send = (event: string, data: unknown) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const start = () => {
      if (started) return; started = true;
      res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
    };
    try {
      const result = await work({ signal: controller.signal, onMeta: (m) => { start(); send('meta', m); }, onDelta: (text) => { start(); send('delta', { text }); } });
      start(); send('done', result); res.end();
    } catch (err) {
      if (!started) throw err; // nothing sent yet: let the normal JSON error handler answer
      const e = err instanceof AppError ? { code: err.code, message: err.message } : { code: 'AI_INTERNAL', message: 'Something went wrong while generating the answer.' };
      send('error', e); res.end();
    }
  };
  r.post('/chat', limiters.aiGenerate, validate({ body: v.sendBody }), asyncHandler(async (req, res) => {
    const { stream, ...input } = req.body;
    await respond(req, res, !!stream, (hooks) => chat.sendMessage(auth(req), input, hooks));
  }));
  r.post('/conversations/:id/regenerate', limiters.aiGenerate, validate({ params: v.idParam, body: v.regenerateBody }), asyncHandler(async (req, res) => {
    await respond(req, res, !!req.body.stream, (hooks) => chat.regenerate(auth(req), req.params.id!, hooks));
  }));

  // --- resumes ---------------------------------------------------------------
  r.get('/resumes', validate({ query: v.pageOnly }), asyncHandler(async (req, res) => { const { items, meta } = await resumes.listResumes(auth(req), req.query as any); ok(res, items, 200, meta); }));
  r.post('/resumes', limiters.aiUpload, upload(AI_LIMITS.resumeMaxBytes), asyncHandler(async (req, res) => created(res, await resumes.uploadResume(auth(req), fileFrom(req)))));
  r.get('/resumes/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await resumes.getResume(auth(req), req.params.id!))));
  r.get('/resumes/:id/preview', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await resumes.previewResume(auth(req), req.params.id!))));
  r.get('/resumes/:id/file', validate({ params: v.idParam }), asyncHandler(async (req, res) => {
    const f = await resumes.downloadResume(auth(req), req.params.id!);
    res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "sandbox; default-src 'none'" });
    res.send(f.data);
  }));
  r.delete('/resumes/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await resumes.deleteResume(auth(req), req.params.id!))));
  r.post('/resumes/:id/analyses', limiters.aiGenerate, validate({ params: v.idParam, body: v.analyzeBody }), asyncHandler(async (req, res) => ok(res, await analysis.startAnalysis(auth(req), req.params.id!, req.body.targetRole), 202)));

  r.get('/analyses', validate({ query: v.analysesQuery }), asyncHandler(async (req, res) => { const { items, meta } = await analysis.listAnalyses(auth(req), req.query as any); ok(res, items, 200, meta); }));
  r.get('/analyses/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await analysis.getAnalysis(auth(req), req.params.id!))));
  r.get('/analyses/:id/ats', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await analysis.getAts(auth(req), req.params.id!))));
  r.delete('/analyses/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await analysis.deleteAnalysis(auth(req), req.params.id!))));

  // --- job descriptions & matching ----------------------------------------------
  r.get('/jobs', validate({ query: v.pageOnly }), asyncHandler(async (req, res) => { const { items, meta } = await jobs.listJobs(auth(req), req.query as any); ok(res, items, 200, meta); }));
  r.post('/jobs', limiters.aiUpload, validate({ body: v.createJobBody }), asyncHandler(async (req, res) => created(res, await jobs.createJob(auth(req), req.body))));
  r.post('/jobs/upload', limiters.aiUpload, validate({ query: v.jobUploadQuery }), upload(3 * 1024 * 1024), asyncHandler(async (req, res) => created(res, await jobs.uploadJob(auth(req), fileFrom(req), req.query as any))));
  r.get('/jobs/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await jobs.getJob(auth(req), req.params.id!))));
  r.delete('/jobs/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await jobs.deleteJob(auth(req), req.params.id!))));
  r.post('/jobs/:id/matches', limiters.aiGenerate, validate({ params: v.idParam, body: v.matchBody }), asyncHandler(async (req, res) => ok(res, await jobs.startMatch(auth(req), req.params.id!, req.body.resumeId), 202)));
  r.get('/matches', validate({ query: v.matchesQuery }), asyncHandler(async (req, res) => { const { items, meta } = await jobs.listMatches(auth(req), req.query as any); ok(res, items, 200, meta); }));
  r.get('/matches/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await jobs.getMatch(auth(req), req.params.id!))));
  r.delete('/matches/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await jobs.deleteMatch(auth(req), req.params.id!))));

  // --- skills ------------------------------------------------------------------
  r.get('/skills/roles', (_req, res) => ok(res, skills.listRoles()));
  r.get('/skills/profile', asyncHandler(async (req, res) => ok(res, await skills.getProfile(auth(req)))));
  r.put('/skills/target-role', validate({ body: v.roleBody }), asyncHandler(async (req, res) => ok(res, await skills.setTargetRole(auth(req), req.body.targetRole))));
  r.get('/skills/gap', validate({ query: v.gapQuery }), asyncHandler(async (req, res) => ok(res, await skills.gapForProfile(auth(req), (req.query as any).role))));
  r.post('/skills', validate({ body: v.skillBody }), asyncHandler(async (req, res) => ok(res, await skills.upsertSkill(auth(req), req.body))));
  r.delete('/skills/:key', validate({ params: v.skillKeyParam }), asyncHandler(async (req, res) => ok(res, await skills.removeSkill(auth(req), req.params.key!))));
  r.post('/skills/goals', validate({ body: v.goalBody }), asyncHandler(async (req, res) => created(res, await skills.addGoal(auth(req), req.body))));
  r.patch('/skills/goals/:goalId', validate({ params: v.goalParam, body: v.goalPatchBody }), asyncHandler(async (req, res) => ok(res, await skills.updateGoal(auth(req), req.params.goalId!, req.body))));
  r.delete('/skills/goals/:goalId', validate({ params: v.goalParam }), asyncHandler(async (req, res) => ok(res, await skills.deleteGoal(auth(req), req.params.goalId!))));

  // --- roadmap -------------------------------------------------------------------
  r.get('/roadmap', asyncHandler(async (req, res) => ok(res, await roadmap.getActiveRoadmap(auth(req)))));
  r.post('/roadmap/generate', limiters.aiGenerate, validate({ body: v.roadmapBody }), asyncHandler(async (req, res) => created(res, await roadmap.generateRoadmap(auth(req), req.body))));
  r.patch('/roadmap/goals/:goalId', validate({ params: v.goalParam, body: v.goalDoneBody }), asyncHandler(async (req, res) => ok(res, await roadmap.setGoalDone(auth(req), req.params.goalId!, req.body.done))));
  r.get('/roadmap/history', validate({ query: v.pageOnly }), asyncHandler(async (req, res) => { const { items, meta, roadmaps } = await roadmap.careerHistory(auth(req), req.query as any); res.json({ success: true, data: items, meta, roadmaps }); }));
  r.delete('/roadmap/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await roadmap.deleteRoadmap(auth(req), req.params.id!))));

  // --- interviews --------------------------------------------------------------
  r.get('/interviews/analytics', asyncHandler(async (req, res) => ok(res, await interview.interviewAnalytics(auth(req)))));
  r.get('/interviews', validate({ query: v.interviewsQuery }), asyncHandler(async (req, res) => { const { items, meta } = await interview.listInterviews(auth(req), req.query as any); ok(res, items, 200, meta); }));
  r.post('/interviews', limiters.aiGenerate, validate({ body: v.startInterviewBody }), asyncHandler(async (req, res) => created(res, await interview.startInterview(auth(req), req.body))));
  r.get('/interviews/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await interview.getInterview(auth(req), req.params.id!))));
  r.post('/interviews/:id/questions/:qid/answer', limiters.aiGenerate, validate({ params: v.questionParams, body: v.answerBody }), asyncHandler(async (req, res) => ok(res, await interview.answerQuestion(auth(req), req.params.id!, req.params.qid!, req.body.answer))));
  r.post('/interviews/:id/questions/:qid/skip', validate({ params: v.questionParams }), asyncHandler(async (req, res) => ok(res, await interview.skipQuestion(auth(req), req.params.id!, req.params.qid!))));
  r.post('/interviews/:id/complete', limiters.aiGenerate, validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await interview.completeInterview(auth(req), req.params.id!))));
  r.delete('/interviews/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await interview.deleteInterview(auth(req), req.params.id!))));

  // --- usage -------------------------------------------------------------------
  r.get('/usage', asyncHandler(async (req, res) => ok(res, await usage.myUsage(auth(req)))));
  r.get('/usage/calls', validate({ query: v.pageOnly }), asyncHandler(async (req, res) => { const { items, meta } = await usage.myCalls(auth(req), req.query as any); ok(res, items, 200, meta); }));

  return r;
}
