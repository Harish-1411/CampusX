import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { __setAiProviderForTests, AiProviderError, aiErrors, type AiCompletion, type AiProvider, type AiRequest } from '../src/modules/ai/provider';
import { settleJobs } from '../src/modules/ai/jobs';
import { API, app, bearer, makeEvent, makeStudent, makeTenant, tokenFor, makeUser } from './helpers';
import { makeDocx, makePdf, SAMPLE_RESUME_LINES } from './ai.fixtures';

export { API, app, bearer, makeEvent, makeStudent, makeTenant, tokenFor, makeUser, makePdf, makeDocx, SAMPLE_RESUME_LINES, settleJobs };

export const GET = (token: string, url: string, query: Record<string, unknown> = {}) => request(app).get(`${API}${url}`).query(query).set(bearer(token));
export const POST = (token: string, url: string, body: unknown = {}) => request(app).post(`${API}${url}`).set(bearer(token)).send(body as object);
export const PATCH = (token: string, url: string, body: unknown = {}) => request(app).patch(`${API}${url}`).set(bearer(token)).send(body as object);
export const PUT = (token: string, url: string, body: unknown = {}) => request(app).put(`${API}${url}`).set(bearer(token)).send(body as object);
export const DELETE = (token: string, url: string) => request(app).delete(`${API}${url}`).set(bearer(token));
export const uploadFile = (token: string, url: string, name: string, data: Buffer) =>
  request(app).post(`${API}${url}`).set(bearer(token)).set('X-File-Name', encodeURIComponent(name)).set('Content-Type', 'application/octet-stream').send(data);

// ---------------------------------------------------------------------------
// Test-only AI provider. It returns schema-shaped answers for each CampusX prompt and records every call.
// It is NEVER wired in production: __setAiProviderForTests throws outside NODE_ENV=test.
// ---------------------------------------------------------------------------
export type Kind = 'analysis' | 'job' | 'questions' | 'evaluation' | 'summary' | 'roadmap' | 'chat' | 'unknown';
export interface RecordedCall { kind: Kind; system: string; user: string; messages: AiRequest['messages']; stream: boolean }

const kindOf = (system: string): Kind =>
  system.includes('CampusX Resume Analyzer') ? 'analysis'
  : system.includes('CampusX Job Matcher') ? 'job'
  : system.includes('mock interview questions') ? 'questions'
  : system.includes('evaluating a student') ? 'evaluation'
  : system.includes('summarise a student') ? 'summary'
  : system.includes('week-by-week learning roadmaps') ? 'roadmap'
  : system.includes('CampusX Career Assistant') ? 'chat' : 'unknown';

export const defaults = {
  analysis: () => ({
    name: 'Priya Sharma', location: 'Madurai, Tamil Nadu',
    summary: 'Final-year Computer Science student who builds full stack web applications with React and Node.js.',
    education: [{ institution: 'Thiagarajar College of Engineering', degree: 'B.E. Computer Science and Engineering', field: null, period: '2022 - 2026', grade: 'CGPA 8.7' }],
    skills: { technical: ['JavaScript', 'TypeScript', 'ReactJS', 'Node.js', 'Express', 'MongoDB', 'SQL', 'Git', 'Docker', 'REST APIs', 'Python', 'Kubernetes'], soft: ['Teamwork'] },
    experience: [], internships: [
      { title: 'Software Engineering Intern', organization: 'Acme Technologies', period: 'Jun 2025 - Aug 2025', highlights: ['Built 6 REST API endpoints'] },
      { title: 'Backend Developer', organization: 'Globex Corporation', period: '2024', highlights: ['Invented employer'] },
    ],
    projects: [{ name: 'CampusConnect', description: 'Event management web app', technologies: ['React', 'MongoDB', 'JWT'], highlights: ['Used by 1,200 students'] }, { name: 'Imaginary Rocket Planner', description: 'not in resume', technologies: [], highlights: [] }],
    certifications: [{ name: 'AWS Cloud Practitioner', issuer: 'Amazon Web Services', year: '2025' }],
    quality: { experience: 70, projects: 65, relevance: 72 },
    strengths: ['Clear measurable results in the internship'], weaknesses: ['Only one project is described in detail'], missingInformation: ['No LinkedIn headline summary'],
    languageSuggestions: [
      { original: 'Built 6 REST API endpoints in Node.js and Express', suggestion: 'Designed and shipped 6 REST API endpoints in Node.js and Express', reason: 'Stronger verb' },
      { original: 'This sentence is not in the resume at all', suggestion: 'x', reason: 'fabricated quote' },
    ],
    formattingRecommendations: ['Use consistent date formats'], atsSuggestions: ['Add a short professional summary keyword line'],
    actionPlan: [{ priority: 'high', action: 'Add a second detailed project', why: 'Projects are the main evidence for students' }],
  }),
  job: () => ({
    roleTitle: 'Full Stack Developer', seniority: 'Entry level',
    required: ['React', 'Node.js', 'MongoDB', 'GraphQL', 'Terraform'], preferred: ['Docker', 'AWS', 'Rust'], responsibilities: ['Build web features'],
    relevantExperience: { rating: 70, notes: ['Internship used Node.js and Express'] },
    keywordRecommendations: { addIfTrue: ['GraphQL', 'Quantum Computing'], learn: ['Terraform', 'GraphQL'] },
    improvementPlan: [{ priority: 'high', action: 'Learn GraphQL basics', why: 'Required by the job' }], summary: 'Strong match on the core stack; missing GraphQL and Terraform.',
  }),
  questions: (n = 5) => ({ questions: Array.from({ length: n }, (_, i) => ({ text: `Explain concept number ${i + 1} in React and how you would use it?`, type: 'technical', topic: i % 2 ? 'React hooks' : 'JavaScript', difficulty: 'intermediate', hint: 'Think about state', expectedPoints: ['Defines it', 'Gives an example', 'Mentions trade-offs'] })) }),
  evaluation: (score = 7) => ({ score, criteria: { correctness: score, depth: score - 1, clarity: score, structure: score - 1 }, strengths: ['Clear definition'], improvements: ['Add a concrete example'], improvedAnswer: 'A stronger answer would define the concept, show a short example and discuss trade-offs.', followUps: ['How would you test it?'] }),
  summary: () => ({ overview: 'A solid attempt with room to add examples.', strengths: ['Clear explanations'], improvements: ['Use concrete examples'], nextSteps: ['Practise hooks'] }),
  roadmap: (weeks = 4) => ({ summary: 'A focused plan.', weeks: Array.from({ length: weeks }, (_, i) => ({ week: 99 - i, title: `Week ${i + 1} focus`, focus: 'Build skills', goals: [{ title: `Goal A${i}`, description: 'Do the thing', skill: 'React', type: 'learn', estimatedHours: 3 }, { title: `Goal B${i}`, description: 'Practise', skill: null, type: 'practice', estimatedHours: 4 }] })) }),
};

export class FakeAi implements AiProvider {
  readonly id = 'fake';
  readonly defaultModel = 'fake-model-1';
  calls: RecordedCall[] = [];
  private handlers = new Map<Kind, (req: AiRequest, n: number) => string | Error | Promise<string | Error>>();
  private counts = new Map<Kind, number>();
  chatDelayMs = 0;

  /** Override what a kind of request returns for the rest of the test (string, object (JSON-encoded) or Error to throw). */
  on(kind: Kind, h: (req: AiRequest, n: number) => unknown) { this.handlers.set(kind, h as any); return this; }
  count(kind: Kind) { return this.calls.filter((c) => c.kind === kind).length; }
  last(kind: Kind) { return [...this.calls].reverse().find((c) => c.kind === kind); }

  private async answer(req: AiRequest, stream: boolean): Promise<AiCompletion> {
    const kind = kindOf(req.system ?? '');
    const n = (this.counts.get(kind) ?? 0) + 1; this.counts.set(kind, n);
    this.calls.push({ kind, system: req.system ?? '', user: req.messages.map((m) => m.content).join('\n---\n'), messages: req.messages, stream });
    if (req.signal?.aborted) throw aiErrors.aborted();
    const h = this.handlers.get(kind);
    let out: unknown = h ? await h(req, n) : undefined;
    if (out instanceof Error) throw out;
    if (out === undefined) {
      const d: Record<Kind, () => unknown> = { analysis: defaults.analysis, job: defaults.job, questions: () => defaults.questions(this.questionCountFrom(req)), evaluation: () => defaults.evaluation(), summary: defaults.summary, roadmap: () => defaults.roadmap(this.weeksFrom(req)), chat: () => `Here is some **helpful** advice.\n\n\`\`\`js\nconsole.log("hi")\n\`\`\``, unknown: () => 'ok' };
      out = d[kind]();
    }
    const text = typeof out === 'string' ? out : JSON.stringify(out);
    return { text, model: this.defaultModel, finishReason: 'stop', usage: { inputTokens: Math.ceil(JSON.stringify(req.messages).length / 4), outputTokens: Math.ceil(text.length / 4) } };
  }
  private questionCountFrom(req: AiRequest) { return Number(/exactly (\d+) distinct/.exec(req.system ?? '')?.[1] ?? 5); }
  private weeksFrom(req: AiRequest) { return Number(/exactly (\d+) weeks/.exec(req.system ?? '')?.[1] ?? 4); }

  complete(req: AiRequest) { return this.answer(req, false); }
  async stream(req: AiRequest, onDelta: (t: string) => void) {
    const out = await this.answer(req, true);
    for (const piece of out.text.match(/.{1,12}/gs) ?? []) {
      if (req.signal?.aborted) throw aiErrors.aborted();
      onDelta(piece);
      if (this.chatDelayMs) await new Promise((r) => setTimeout(r, this.chatDelayMs));
    }
    return out;
  }
}

export function installFakeAi() {
  const fake = new FakeAi();
  __setAiProviderForTests(fake);
  return fake;
}
export const removeFakeAi = () => __setAiProviderForTests(null);
export { AiProviderError, aiErrors };

/** Waits for background jobs and returns the finished record. */
export async function waitForDone(token: string, url: string, timeoutMs = 10_000) {
  const t0 = Date.now();
  for (;;) {
    const res = await GET(token, url);
    if (res.status !== 200) throw new Error(`poll ${url} -> ${res.status} ${JSON.stringify(res.body)}`);
    if (['completed', 'failed'].includes(res.body.data.status)) { await settleJobs(); return res.body.data; }
    if (Date.now() - t0 > timeoutMs) throw new Error(`job did not finish: ${JSON.stringify(res.body.data)}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** A student who has uploaded the sample resume. */
export async function studentWithResume(collegeId?: unknown, lines = SAMPLE_RESUME_LINES) {
  const s = await makeStudent(collegeId);
  const up = await uploadFile(s.token, '/ai/resumes', 'priya-resume.pdf', await makePdf(lines));
  if (up.status !== 201) throw new Error(`upload failed ${up.status} ${JSON.stringify(up.body)}`);
  return { ...s, resumeId: up.body.data.id as string };
}

export async function analyzeResume(token: string, resumeId: string, targetRole = 'fullstack') {
  const start = await POST(token, `/ai/resumes/${resumeId}/analyses`, { targetRole });
  if (start.status !== 202) throw new Error(`analyze failed ${start.status} ${JSON.stringify(start.body)}`);
  return waitForDone(token, `/ai/analyses/${start.body.data.id}`);
}

export const resumeDir = () => path.resolve(process.cwd(), process.env.RESUME_UPLOAD_DIR ?? '.test-uploads/resumes');
export function storedFiles(): string[] {
  const out: string[] = [];
  const walk = (d: string) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : out.push(p); } };
  walk(resumeDir());
  return out;
}
