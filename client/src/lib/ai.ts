import type {
  AiConversationDto, AiMessageDto, AiStatus, DashboardDto, HistoryEvent, InterviewAnalytics, InterviewQuestionDto, InterviewSessionDto, JobDescriptionDto, JobMatchDto,
  ResumeAnalysisDto, ResumeDto, ResumeStructure, RoadmapDto, SkillGapDto, SkillProfileDto, UsageCallDto, UsageDto, AiFeature,
} from '@campusx/shared';
import { api, apiDownload, ApiError, apiUpload, buildUrl, getAccessToken, refreshSession } from '@/lib/api';
import type { PageMeta } from '@/types/api';

type Paged<T> = { data: T[]; meta?: PageMeta };
const d = <T>(p: Promise<{ data: T }>) => p.then((r) => r.data);
const paged = <T>(p: Promise<{ data: T[]; meta?: PageMeta }>): Promise<Paged<T>> => p.then((r) => ({ data: r.data, meta: r.meta }));

export interface SendResult { conversation: AiConversationDto; userMessage: AiMessageDto; assistantMessage: AiMessageDto; redacted: boolean }
export interface RegenerateResult { conversation: AiConversationDto; assistantMessage: AiMessageDto; replacedMessageId: string | null }
export interface MessagePage { items: AiMessageDto[]; hasMore: boolean; conversation: AiConversationDto }
export interface ResumePreview { id: string; originalName: string; text: string; structure: ResumeStructure; sections: string[] }
export interface RoleInfo { id: string; label: string; skillCount: number; technical: number; soft: number }
export interface CareerHistoryPage { data: HistoryEvent[]; meta?: PageMeta; roadmaps: { id: string; targetRole: string; status: string; startedAt: string; progress: RoadmapDto['progress'] }[] }
export interface CollegeUsage { last30Days: UsageDto['last30Days']; byFeature: UsageDto['byFeature']; totals: UsageDto['totals']; activeStudents: number; errorRate: number }
export interface AnswerResult { question: InterviewQuestionDto; session: InterviewSessionDto }

export const aiApi = {
  status: () => d<AiStatus>(api('/ai/status')),
  dashboard: () => d<DashboardDto>(api('/ai/dashboard')),
  deleteAllData: () => d<Record<string, number>>(api('/ai/me/data', { method: 'DELETE' })),

  // assistant
  suggestions: () => d<string[]>(api('/ai/suggestions')),
  conversations: (query: { page?: number; limit?: number; q?: string } = {}) => paged<AiConversationDto>(api('/ai/conversations', { query })),
  messages: (id: string, query: { limit?: number; before?: number } = {}) => d<MessagePage>(api(`/ai/conversations/${id}/messages`, { query })),
  send: (body: { message: string; conversationId?: string }) => d<SendResult>(api('/ai/chat', { method: 'POST', body })),
  regenerate: (id: string) => d<RegenerateResult>(api(`/ai/conversations/${id}/regenerate`, { method: 'POST', body: {} })),
  renameConversation: (id: string, title: string) => d<AiConversationDto>(api(`/ai/conversations/${id}`, { method: 'PATCH', body: { title } })),
  deleteConversation: (id: string) => d<{ deleted: boolean }>(api(`/ai/conversations/${id}`, { method: 'DELETE' })),
  clearConversations: () => d<{ conversations: number; messages: number }>(api('/ai/conversations', { method: 'DELETE' })),

  // resumes
  resumes: (query: { page?: number; limit?: number } = {}) => paged<ResumeDto>(api('/ai/resumes', { query })),
  uploadResume: (file: File) => apiUpload<ResumeDto>('/ai/resumes', file),
  previewResume: (id: string) => d<ResumePreview>(api(`/ai/resumes/${id}/preview`)),
  downloadResume: (id: string) => apiDownload(`/ai/resumes/${id}/file`),
  deleteResume: (id: string) => d<{ deleted: boolean }>(api(`/ai/resumes/${id}`, { method: 'DELETE' })),
  analyze: (resumeId: string, targetRole: string) => d<ResumeAnalysisDto>(api(`/ai/resumes/${resumeId}/analyses`, { method: 'POST', body: { targetRole } })),
  analyses: (query: { page?: number; limit?: number; resumeId?: string } = {}) => paged<ResumeAnalysisDto>(api('/ai/analyses', { query })),
  analysis: (id: string) => d<ResumeAnalysisDto>(api(`/ai/analyses/${id}`)),
  deleteAnalysis: (id: string) => d<{ deleted: boolean }>(api(`/ai/analyses/${id}`, { method: 'DELETE' })),

  // jobs
  jobs: (query: { page?: number; limit?: number } = {}) => paged<JobDescriptionDto>(api('/ai/jobs', { query })),
  createJob: (body: { title: string; company?: string | null; text: string }) => d<JobDescriptionDto>(api('/ai/jobs', { method: 'POST', body })),
  uploadJob: (file: File, meta: { title?: string; company?: string } = {}) => apiUpload<JobDescriptionDto>(`/ai/jobs/upload${qs(meta)}`, file),
  job: (id: string) => d<JobDescriptionDto>(api(`/ai/jobs/${id}`)),
  deleteJob: (id: string) => d<{ deleted: boolean }>(api(`/ai/jobs/${id}`, { method: 'DELETE' })),
  startMatch: (jobId: string, resumeId: string) => d<JobMatchDto>(api(`/ai/jobs/${jobId}/matches`, { method: 'POST', body: { resumeId } })),
  matches: (query: { page?: number; limit?: number; jobId?: string } = {}) => paged<JobMatchDto>(api('/ai/matches', { query })),
  match: (id: string) => d<JobMatchDto>(api(`/ai/matches/${id}`)),
  deleteMatch: (id: string) => d<{ deleted: boolean }>(api(`/ai/matches/${id}`, { method: 'DELETE' })),

  // skills
  roles: () => d<RoleInfo[]>(api('/ai/skills/roles')),
  skillProfile: () => d<SkillProfileDto>(api('/ai/skills/profile')),
  setTargetRole: (targetRole: string | null) => d<SkillProfileDto>(api('/ai/skills/target-role', { method: 'PUT', body: { targetRole } })),
  gap: (role?: string) => d<SkillGapDto>(api('/ai/skills/gap', { query: { role } })),
  saveSkill: (body: { name: string; status: 'have' | 'learning'; category?: 'technical' | 'soft' }) => d<SkillProfileDto>(api('/ai/skills', { method: 'POST', body })),
  removeSkill: (key: string) => d<SkillProfileDto>(api(`/ai/skills/${encodeURIComponent(key)}`, { method: 'DELETE' })),
  addGoal: (body: { title: string; skill?: string | null }) => d<SkillProfileDto>(api('/ai/skills/goals', { method: 'POST', body })),
  updateGoal: (id: string, body: { status?: 'todo' | 'in_progress' | 'done'; markSkillAcquired?: boolean }) => d<SkillProfileDto>(api(`/ai/skills/goals/${id}`, { method: 'PATCH', body })),
  deleteGoal: (id: string) => d<SkillProfileDto>(api(`/ai/skills/goals/${id}`, { method: 'DELETE' })),

  // roadmap
  roadmap: () => d<RoadmapDto | null>(api('/ai/roadmap')),
  generateRoadmap: (body: { targetRole: string; goalStatement?: string | null; durationWeeks: number; hoursPerWeek: number }) => d<RoadmapDto>(api('/ai/roadmap/generate', { method: 'POST', body })),
  setRoadmapGoal: (goalId: string, done: boolean) => d<RoadmapDto>(api(`/ai/roadmap/goals/${goalId}`, { method: 'PATCH', body: { done } })),
  careerHistory: (query: { page?: number; limit?: number } = {}): Promise<CareerHistoryPage> => api<HistoryEvent[]>('/ai/roadmap/history', { query }).then((r) => ({ data: r.data, meta: r.meta, roadmaps: (r as unknown as { roadmaps?: CareerHistoryPage['roadmaps'] }).roadmaps ?? [] })),

  // interviews
  startInterview: (body: { role: string; type: string; difficulty: string; questionCount: number }) => d<InterviewSessionDto>(api('/ai/interviews', { method: 'POST', body })),
  interviews: (query: { page?: number; limit?: number; status?: 'active' | 'completed' } = {}) => paged<InterviewSessionDto>(api('/ai/interviews', { query })),
  interview: (id: string) => d<InterviewSessionDto>(api(`/ai/interviews/${id}`)),
  answer: (id: string, qid: string, answer: string) => d<AnswerResult>(api(`/ai/interviews/${id}/questions/${qid}/answer`, { method: 'POST', body: { answer } })),
  skip: (id: string, qid: string) => d<AnswerResult>(api(`/ai/interviews/${id}/questions/${qid}/skip`, { method: 'POST' })),
  complete: (id: string) => d<InterviewSessionDto>(api(`/ai/interviews/${id}/complete`, { method: 'POST' })),
  deleteInterview: (id: string) => d<{ deleted: boolean }>(api(`/ai/interviews/${id}`, { method: 'DELETE' })),
  interviewAnalytics: () => d<InterviewAnalytics>(api('/ai/interviews/analytics')),

  // usage
  usage: () => d<UsageDto>(api('/ai/usage')),
  usageCalls: (query: { page?: number; limit?: number } = {}) => paged<UsageCallDto>(api('/ai/usage/calls', { query })),
  collegeUsage: () => d<CollegeUsage>(api('/ai/usage/college')),
};

function qs(o: Record<string, string | undefined>) {
  const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString(); return s ? `?${s}` : '';
}

export type { AiFeature };

// ---------------------------------------------------------------------------
// Streaming (Server-Sent Events over fetch, because EventSource cannot send the Authorization header)
// ---------------------------------------------------------------------------
export interface StreamHandlers {
  onMeta?: (m: { conversation: AiConversationDto; userMessage: AiMessageDto | null; redacted: boolean }) => void;
  onDelta?: (text: string) => void;
  onDone?: (r: SendResult | RegenerateResult) => void;
  onError?: (e: { code: string; message: string }) => void;
}

export function parseSseBlock(block: string): { event: string; data: unknown } | null {
  let event = 'message'; const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const i = line.indexOf(':'); const field = i === -1 ? line : line.slice(0, i); const value = i === -1 ? '' : line.slice(i + 1).replace(/^ /, '');
    if (field === 'event') event = value; else if (field === 'data') data.push(value);
  }
  if (!data.length) return null;
  try { return { event, data: JSON.parse(data.join('\n')) }; } catch { return null; }
}

/** POSTs to a streaming AI endpoint and feeds `handlers` as events arrive. Resolves when the stream ends; rejects with ApiError for pre-stream failures (503 not configured, 429 limit, 401...). */
export async function streamAi(path: string, body: unknown, handlers: StreamHandlers, signal?: AbortSignal): Promise<void> {
  const run = () => fetch(buildUrl(path), {
    method: 'POST', credentials: 'include', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-CampusX-Client': 'web', ...(getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {}) },
    body: JSON.stringify(body),
  });
  let res = await run();
  if (res.status === 401) { const s = await refreshSession(); if (s) res = await run(); }
  if (!res.ok || !res.body) {
    const json = await res.json().catch(() => null);
    throw new ApiError(res.status, json?.error?.code ?? 'UNKNOWN', json?.error?.message ?? 'The AI request failed.', json?.error?.details);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const dispatch = (block: string) => {
    const ev = parseSseBlock(block); if (!ev) return;
    if (ev.event === 'meta') handlers.onMeta?.(ev.data as never);
    else if (ev.event === 'delta') handlers.onDelta?.((ev.data as { text: string }).text);
    else if (ev.event === 'done') handlers.onDone?.(ev.data as never);
    else if (ev.event === 'error') handlers.onError?.(ev.data as never);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let m: RegExpExecArray | null;
    while ((m = /\r?\n\r?\n/.exec(buffer))) { dispatch(buffer.slice(0, m.index)); buffer = buffer.slice(m.index + m[0].length); }
  }
  if (buffer.trim()) dispatch(buffer);
}

export const streamChat = (body: { message: string; conversationId?: string }, h: StreamHandlers, signal?: AbortSignal) => streamAi('/ai/chat', { ...body, stream: true }, h, signal);
export const streamRegenerate = (conversationId: string, h: StreamHandlers, signal?: AbortSignal) => streamAi(`/ai/conversations/${conversationId}/regenerate`, { stream: true }, h, signal);
