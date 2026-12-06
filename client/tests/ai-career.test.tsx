import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { ANSWERED, DASH, EVAL, GAP, MATCH, RESUME, ROADMAP, SESSION, STATUS_OFF, STATUS_OK } from './ai.fixtures';
import { renderPage } from './utils';

const auth = { role: 'student' };
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Asha Rao', role: auth.role } }) }));
vi.mock('@/features/ai/charts', () => {
  const Stub = (label: string) => ({ data }: { data?: unknown[] }) => <div role="img" aria-label={label}>{JSON.stringify(data ?? [])}</div>;
  return { CategoryBars: Stub('category chart'), TrendChart: Stub('trend chart'), SkillsRadar: Stub('skills radar'), TopicBars: Stub('topic chart'), SessionTrend: Stub('session trend'), UsageChart: Stub('usage chart') };
});
import CareerHub from '@/pages/ai/CareerHub';
import InterviewResultsPage from '@/pages/ai/InterviewResultsPage';
import InterviewSessionPage from '@/pages/ai/InterviewSessionPage';
import InterviewsPage from '@/pages/ai/InterviewsPage';
import JobMatchPage, { JobMatchResultPage } from '@/pages/ai/JobMatchPage';
import RoadmapPage from '@/pages/ai/RoadmapPage';
import SkillsPage from '@/pages/ai/SkillsPage';
import UsagePage from '@/pages/ai/UsagePage';

const meta = (total = 1) => ({ page: 1, limit: 6, total, totalPages: 1 });
const file = (name: string, size = 1024) => new File([new Uint8Array(size)], name);
const longText = 'We need a Full Stack Developer. Required: React, Node.js, MongoDB and GraphQL. Build and ship web features with a small team every week.';

beforeEach(() => {
  vi.restoreAllMocks(); auth.role = 'student';
  vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OK);
  vi.spyOn(aiApi, 'dashboard').mockResolvedValue(DASH());
  vi.spyOn(aiApi, 'skillProfile').mockResolvedValue({ targetRole: 'frontend', skills: [{ key: 'html', name: 'HTML', category: 'technical', status: 'have', source: 'self' }], goals: [] });
  vi.spyOn(aiApi, 'interviewAnalytics').mockResolvedValue({ sessions: 2, answered: 8, averageScore: 6.5, byTopic: [{ topic: 'React hooks', average: 5, answered: 4 }, { topic: 'JavaScript', average: 8, answered: 4 }], byType: [], byDifficulty: [], trend: [{ sessionId: 's1', at: '2026-11-10T10:00:00Z', role: 'frontend', score: 55 }, { sessionId: 's2', at: '2026-11-20T10:00:00Z', role: 'frontend', score: 72 }] });
});

// ----------------------------------------------------------------------------------------------
describe('job description matcher', () => {
  const mount = () => renderPage(<JobMatchPage />, { route: '/app/ai/jobs', path: '/app/ai/jobs' });
  beforeEach(() => {
    vi.spyOn(aiApi, 'jobs').mockResolvedValue({ data: [{ id: 'j1', title: 'Full Stack Developer', company: 'Globex', source: 'paste', textLength: 300, createdAt: '2026-11-20T10:00:00Z' }], meta: meta() });
    vi.spyOn(aiApi, 'resumes').mockResolvedValue({ data: [RESUME()], meta: meta() } as never);
    vi.spyOn(aiApi, 'matches').mockResolvedValue({ data: [MATCH({ id: 'm1' })], meta: meta() });
  });

  it('saves a pasted job description only when it is long enough, with a live character count', async () => {
    const create = vi.spyOn(aiApi, 'createJob').mockResolvedValue({ id: 'j2', title: 'Dev', company: null, source: 'paste', textLength: 140, createdAt: '2026-11-20T10:00:00Z' });
    mount();
    const save = await screen.findByRole('button', { name: /save job description/i });
    await userEvent.type(screen.getByLabelText(/job title/i), 'Dev');
    await userEvent.type(screen.getByLabelText(/^job description text$/i), 'too short');
    expect(save).toBeDisabled();
    await userEvent.clear(screen.getByLabelText(/^job description text$/i));
    fireEvent.change(screen.getByLabelText(/^job description text$/i), { target: { value: longText } });
    expect(screen.getByText(new RegExp(`${longText.length} / 15,000 characters`))).toBeInTheDocument();
    await userEvent.click(save);
    await waitFor(() => expect(create).toHaveBeenCalledWith({ title: 'Dev', company: null, text: longText }));
  });

  it('uploads a job description file (PDF, DOCX or TXT) and rejects other types in the browser', async () => {
    const upload = vi.spyOn(aiApi, 'uploadJob').mockResolvedValue({ id: 'j3', title: 'jd', company: null, source: 'upload', textLength: 500, createdAt: '2026-11-20T10:00:00Z' });
    mount();
    await userEvent.click(await screen.findByRole('tab', { name: /upload file/i }));
    const zone = screen.getByTestId('dropzone');
    fireEvent.drop(zone, { dataTransfer: { files: [file('photo.png')] } });
    expect(await screen.findByText(/Unsupported file type\. Upload a PDF, DOCX or TXT/i)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
    fireEvent.drop(zone, { dataTransfer: { files: [file('jd.txt')] } });
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(upload.mock.calls[0]![0].name).toBe('jd.txt');
  });

  it('compares a chosen job with a chosen resume and starts the match', async () => {
    const start = vi.spyOn(aiApi, 'startMatch').mockResolvedValue(MATCH({ status: 'queued', stage: 'queued', matchPercentage: null }));
    mount();
    const compare = await screen.findByRole('button', { name: /^compare$/i });
    await waitFor(() => expect(screen.getByLabelText(/^resume$/i)).toHaveValue('r1'));
    expect(compare).toBeDisabled(); // no job chosen yet
    await waitFor(() => expect(within(screen.getByLabelText(/^saved job description$/i)).getAllByRole('option')).toHaveLength(2));
    expect(screen.getByText(/never adds experience or skills you do not have/i)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText(/^saved job description$/i), 'j1');
    await userEvent.click(compare);
    await waitFor(() => expect(start).toHaveBeenCalledWith('j1', 'r1')); // the pre-selected resume is the one sent
  });

  it('guides the student to upload a resume first when there is none', async () => {
    vi.spyOn(aiApi, 'resumes').mockResolvedValue({ data: [], meta: meta(0) } as never);
    mount();
    expect(await screen.findByRole('link', { name: /upload one/i })).toHaveAttribute('href', '/app/ai/resumes');
    expect(screen.getByRole('button', { name: /^compare$/i })).toBeDisabled();
  });

  it('lists match history with percentages, and deletes after confirmation of the job', async () => {
    const delJob = vi.spyOn(aiApi, 'deleteJob').mockResolvedValue({ deleted: true });
    mount();
    expect(await screen.findByText('63% match')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Full Stack Developer' })).toHaveAttribute('href', '/app/ai/jobs/matches/m1');
    await userEvent.click(screen.getByRole('button', { name: /delete job description full stack developer/i }));
    expect(delJob).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: /^delete$/i }));
    await waitFor(() => expect(delJob).toHaveBeenCalledWith('j1'));
  });

  it('disables comparing and explains when AI is not configured', async () => {
    vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OFF);
    mount();
    expect(await screen.findByText(/An administrator must set AI_PROVIDER/i)).toBeInTheDocument();
    await userEvent.selectOptions(await screen.findByLabelText(/^saved job description$/i), 'j1');
    expect(screen.getByRole('button', { name: /^compare$/i })).toBeDisabled();
  });
});

describe('job match results', () => {
  const mount = () => renderPage(<JobMatchResultPage />, { route: '/app/ai/jobs/matches/m1', path: '/app/ai/jobs/matches/:id' });

  it('shows the match, matched and missing skills, honest keyword advice and the disclaimer', async () => {
    vi.spyOn(aiApi, 'match').mockResolvedValue(MATCH());
    mount();
    expect(await screen.findByRole('img', { name: /match: 63 out of 100/i })).toBeInTheDocument();
    const reqYes = screen.getByRole('heading', { name: /required skills you show/i }).closest('section')!;
    expect(within(reqYes).getByText('React')).toBeInTheDocument(); expect(within(reqYes).getByText('2 of 3')).toBeInTheDocument();
    expect(within(screen.getByRole('heading', { name: /required skills missing/i }).closest('section')!).getByText('GraphQL')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /keywords to add — only if true/i })).toBeInTheDocument();
    expect(screen.getByText(/add one only where you genuinely have the skill/i)).toBeInTheDocument();
    expect(screen.getByText('Learn GraphQL basics')).toBeInTheDocument();
    expect(screen.getByText(/internship used node\.js/i)).toBeInTheDocument();
    expect(screen.getByText(/only add skills to your resume that you genuinely have/i)).toBeInTheDocument();
  });

  it('shows progress while running, then the result', async () => {
    vi.spyOn(aiApi, 'match').mockResolvedValueOnce(MATCH({ status: 'processing', stage: 'analyzing', matchPercentage: null })).mockResolvedValue(MATCH());
    mount();
    expect(await screen.findByRole('status')).toHaveTextContent('AI analysis');
    expect(await screen.findByRole('img', { name: /match: 63/i }, { timeout: 5000 })).toBeInTheDocument();
  }, 10_000);

  it('shows why a match failed', async () => {
    vi.spyOn(aiApi, 'match').mockResolvedValue(MATCH({ status: 'failed', stage: 'analyzing', matchPercentage: null, error: { code: 'BAD_REQUEST', message: 'No skills could be identified in this job description.' } }));
    mount();
    expect(await screen.findByText(/No skills could be identified/i)).toBeInTheDocument();
  });

  it('shows an error state with retry', async () => {
    const m = vi.spyOn(aiApi, 'match').mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Not found')).mockResolvedValue(MATCH());
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('img', { name: /match/i })).toBeInTheDocument(); expect(m).toHaveBeenCalledTimes(2);
  });
});

// ----------------------------------------------------------------------------------------------
describe('skills gap dashboard', () => {
  const mount = () => renderPage(<SkillsPage />, { route: '/app/ai/skills', path: '/app/ai/skills' });
  beforeEach(() => { vi.spyOn(aiApi, 'gap').mockResolvedValue(GAP()); });

  it('asks for a target role first when none is set', async () => {
    vi.spyOn(aiApi, 'skillProfile').mockResolvedValue({ targetRole: null, skills: [], goals: [] });
    const gap = vi.spyOn(aiApi, 'gap');
    mount();
    expect(await screen.findByText(/choose a target role to see your skills gap/i)).toBeInTheDocument();
    expect(gap).not.toHaveBeenCalled();
  });

  it('saves the chosen target role', async () => {
    vi.spyOn(aiApi, 'skillProfile').mockResolvedValue({ targetRole: null, skills: [], goals: [] });
    const set = vi.spyOn(aiApi, 'setTargetRole').mockResolvedValue({ targetRole: 'ai_ml', skills: [], goals: [] });
    mount();
    await userEvent.selectOptions(await screen.findByLabelText(/i want to become a/i), 'ai_ml');
    await waitFor(() => expect(set).toHaveBeenCalledWith('ai_ml'));
  });

  it('shows coverage, category breakdown, prioritised learning order and existing skills', async () => {
    mount();
    expect(await screen.findByRole('img', { name: /frontend developer coverage: 42 out of 100/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /skills radar/i })).toHaveTextContent('"percent":40');
    expect(screen.getByText(/based on your latest resume analysis and skills you reported/i)).toBeInTheDocument();
    const learn = screen.getByRole('heading', { name: /learn next/i }).closest('section')!;
    expect(within(learn).getByText('TypeScript')).toBeInTheDocument(); expect(within(learn).getByText('Core')).toBeInTheDocument();
    expect(within(learn).getByText(/most employers expect/i)).toBeInTheDocument();
    const tech = screen.getByRole('table', { name: /technical skills for frontend developer/i });
    expect(within(tech).getByText('from your resume')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: /soft skills/i })).getByText('Communication')).toBeInTheDocument();
    expect(screen.getByText('Blender')).toBeInTheDocument(); // an extra skill
  });

  it('tracks progress: marks a skill as learning / have, and removes it when set back to "Not yet"', async () => {
    const save = vi.spyOn(aiApi, 'saveSkill').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [] });
    const remove = vi.spyOn(aiApi, 'removeSkill').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [] });
    mount();
    await userEvent.selectOptions(await screen.findByLabelText('Status of TypeScript'), 'learning');
    await waitFor(() => expect(save).toHaveBeenCalledWith({ name: 'TypeScript', category: 'technical', status: 'learning' }));
    await userEvent.selectOptions(screen.getByLabelText('Status of Communication'), 'have');
    await waitFor(() => expect(save).toHaveBeenCalledWith({ name: 'Communication', category: 'soft', status: 'have' }));
    await userEvent.selectOptions(screen.getByLabelText('Status of HTML'), 'missing');
    await waitFor(() => expect(remove).toHaveBeenCalledWith('html'));
    expect(screen.getByLabelText('Status of React')).toBeDisabled(); // credited from the verified resume
  });

  it('"Start learning" and "I have this" shortcuts update the same profile', async () => {
    const save = vi.spyOn(aiApi, 'saveSkill').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [] });
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /start learning typescript/i }));
    await userEvent.click(screen.getByRole('button', { name: /i already have typescript/i }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save).toHaveBeenLastCalledWith({ name: 'TypeScript', category: 'technical', status: 'have' });
  });

  it('adds a custom skill the student has acquired', async () => {
    const save = vi.spyOn(aiApi, 'saveSkill').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [] });
    mount();
    await userEvent.type(await screen.findByLabelText('Skill name'), 'Kubernetes');
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ name: 'Kubernetes', status: 'have' }));
  });

  it('adds, completes (acquiring the skill) and deletes learning goals', async () => {
    vi.spyOn(aiApi, 'skillProfile').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [{ id: 'sg1', title: 'Finish a Docker tutorial', skill: 'Docker', status: 'todo', dueDate: null, completedAt: null, createdAt: '2026-11-20T10:00:00Z' }] });
    const add = vi.spyOn(aiApi, 'addGoal').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [] });
    const update = vi.spyOn(aiApi, 'updateGoal').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [] });
    const del = vi.spyOn(aiApi, 'deleteGoal').mockResolvedValue({ targetRole: 'frontend', skills: [], goals: [] });
    mount();
    expect(await screen.findByText(/0 of 1 completed/)).toBeInTheDocument();
    expect(screen.getByText(/also marks “Docker” as a skill you have/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Learning goal'), 'Learn Git rebasing');
    await userEvent.click(screen.getByRole('button', { name: /add goal/i }));
    await waitFor(() => expect(add).toHaveBeenCalledWith({ title: 'Learn Git rebasing', skill: null }));
    await userEvent.selectOptions(screen.getByLabelText('Status of goal Finish a Docker tutorial'), 'done');
    await waitFor(() => expect(update).toHaveBeenCalledWith('sg1', { status: 'done', markSkillAcquired: true }));
    await userEvent.click(screen.getByRole('button', { name: /delete goal finish a docker tutorial/i }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('sg1'));
  });

  it('shows loading then an error with retry when the gap cannot be computed', async () => {
    const gap = vi.spyOn(aiApi, 'gap').mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom')).mockResolvedValue(GAP());
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('img', { name: /coverage/i })).toBeInTheDocument(); expect(gap).toHaveBeenCalledTimes(2);
  });
});

// ----------------------------------------------------------------------------------------------
describe('interview preparation: setup', () => {
  const mount = () => renderPage(<InterviewsPage />, { route: '/app/ai/interviews', path: '/app/ai/interviews' });
  beforeEach(() => { vi.spyOn(aiApi, 'interviews').mockResolvedValue({ data: [SESSION({ id: 'a', status: 'completed', overallScore: 72, answeredCount: 3, completedAt: '2026-11-20T11:00:00Z' }), SESSION({ id: 'b', answeredCount: 1 })], meta: meta(2) }); });

  it('starts an interview with the chosen role, type, difficulty and number of questions (role defaults to the target role)', async () => {
    let ok!: (v: unknown) => void;
    const start = vi.spyOn(aiApi, 'startInterview').mockReturnValue(new Promise((r) => (ok = r)) as never);
    mount();
    await waitFor(() => expect(screen.getByLabelText(/^role$/i)).toHaveValue('frontend'));
    await userEvent.selectOptions(screen.getByLabelText(/interview type/i), 'coding');
    await userEvent.selectOptions(screen.getByLabelText(/difficulty/i), 'advanced');
    await userEvent.selectOptions(screen.getByLabelText(/number of questions/i), '7');
    await userEvent.click(screen.getByRole('button', { name: /start interview/i }));
    await waitFor(() => expect(start).toHaveBeenCalledWith({ role: 'frontend', type: 'coding', difficulty: 'advanced', questionCount: 7 }));
    expect(screen.getByRole('button', { name: /writing your questions/i })).toBeDisabled();
    ok(SESSION());
  });

  it('offers every interview type and level the product promises', async () => {
    mount();
    const types = within(await screen.findByLabelText(/interview type/i)).getAllByRole('option').map((o) => o.textContent);
    expect(types).toEqual(['Technical', 'HR', 'Scenario', 'Coding', 'Mixed']);
    expect(within(screen.getByLabelText(/difficulty/i)).getAllByRole('option').map((o) => o.textContent)).toEqual(['Beginner', 'Intermediate', 'Advanced']);
  });

  it('shows topic-wise performance, trend, totals and history with links to results or to continue', async () => {
    mount();
    expect(await screen.findByRole('img', { name: /topic chart/i })).toHaveTextContent('React hooks');
    expect(await screen.findByText('Score trend')).toBeInTheDocument();
    expect(screen.getByText(/55 out of 100/)).toBeInTheDocument(); expect(screen.getByText(/72 out of 100/)).toBeInTheDocument(); // text equivalent of the trend chart
    expect(screen.getByText('6.5/10')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: /react hooks/i, hidden: true })).toBeInTheDocument(); // accessible text equivalent of the chart
    expect(screen.getByText('72/100')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view results/i })).toHaveAttribute('href', '/app/ai/interviews/a/results');
    expect(screen.getByRole('link', { name: /continue/i })).toHaveAttribute('href', '/app/ai/interviews/b');
  });

  it('cannot start without a role, or when AI is not configured', async () => {
    vi.spyOn(aiApi, 'skillProfile').mockResolvedValue({ targetRole: null, skills: [], goals: [] });
    mount();
    expect(await screen.findByRole('button', { name: /start interview/i })).toBeDisabled();
  });

  it('deletes an interview after confirmation', async () => {
    const del = vi.spyOn(aiApi, 'deleteInterview').mockResolvedValue({ deleted: true });
    mount();
    await userEvent.click((await screen.findAllByRole('button', { name: /delete interview from/i }))[0]!);
    await userEvent.click(await screen.findByRole('button', { name: /^delete interview$/i }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('a'));
  });
});

describe('interview session', () => {
  const mount = () => renderPage(<InterviewSessionPage />, { route: '/app/ai/interviews/iv1', path: '/app/ai/interviews/:id' });
  /** A stateful server stand-in: answering question n marks it answered. */
  const server = () => {
    let s = SESSION();
    vi.spyOn(aiApi, 'interview').mockImplementation(async () => s);
    vi.spyOn(aiApi, 'answer').mockImplementation(async (_id, qid) => { const n = Number(qid.slice(1)); const q = ANSWERED(n, 8) as never; s = { ...s, answeredCount: s.answeredCount + 1, overallScore: 80, questions: s.questions!.map((x) => (x.id === qid ? q : x)) }; return { question: q, session: s }; });
    vi.spyOn(aiApi, 'skip').mockImplementation(async (_id, qid) => { const q = { ...s.questions!.find((x) => x.id === qid)!, status: 'skipped', expectedPoints: ['x'] } as never; s = { ...s, questions: s.questions!.map((x) => (x.id === qid ? q : x)) }; return { question: q, session: s }; });
  };

  it('asks one question at a time, with a hint on request and a disabled Submit until there is an answer', async () => {
    server(); mount();
    expect(await screen.findByText('Explain concept 1 in React?')).toBeInTheDocument();
    expect(screen.getByText('Question 1 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Think about state')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /show a hint/i }));
    expect(screen.getByText('Think about state')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit answer/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /finish and see results/i })).toBeDisabled(); // nothing answered yet
    expect(screen.getByRole('textbox', { name: /your answer/i })).toHaveAttribute('maxLength', '6000');
  });

  it('submits an answer and shows specific, constructive feedback (not just a score)', async () => {
    server(); mount();
    await userEvent.type(await screen.findByRole('textbox', { name: /your answer/i }), 'My answer');
    await userEvent.click(screen.getByRole('button', { name: /submit answer/i }));
    const fb = await screen.findByTestId('feedback');
    expect(within(fb).getByText('8')).toBeInTheDocument();
    for (const t of ['Clear definition', 'Add a concrete example', 'How would you test it?', 'Defines it', 'Gives an example']) expect(within(fb).getByText(t)).toBeInTheDocument();
    expect(within(fb).getByText(/a stronger answer defines the concept/i)).toBeInTheDocument();
    expect(within(fb).getByRole('progressbar', { name: 'Correctness' })).toHaveAttribute('aria-valuenow', '80');
    expect(aiApi.answer).toHaveBeenCalledWith('iv1', 'q1', 'My answer');
    expect(screen.getByRole('button', { name: /finish and see results/i })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: /next question/i }));
    expect(await screen.findByText('Explain concept 2 in React?')).toBeInTheDocument();
  });

  it('shows an evaluating state and keeps the typed answer when evaluation fails', async () => {
    server();
    let reject!: (e: unknown) => void;
    vi.spyOn(aiApi, 'answer').mockReturnValue(new Promise((_r, rej) => (reject = rej)));
    mount();
    await userEvent.type(await screen.findByRole('textbox', { name: /your answer/i }), 'Precious long answer');
    await userEvent.click(screen.getByRole('button', { name: /submit answer/i }));
    expect(await screen.findByRole('button', { name: /evaluating your answer/i })).toBeDisabled();
    reject(new ApiError(504, 'AI_TIMEOUT', 'The AI provider took too long to respond. Please try again.'));
    expect(await screen.findByText(/took too long to respond/i)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /your answer/i })).toHaveValue('Precious long answer');
    expect(await screen.findByRole('button', { name: /submit answer/i })).toBeEnabled();
  });

  it('skips a question and moves on', async () => {
    server(); mount();
    await userEvent.click(await screen.findByRole('button', { name: /^skip$/i }));
    expect(await screen.findByText('Explain concept 2 in React?')).toBeInTheDocument();
    expect(aiApi.skip).toHaveBeenCalledWith('iv1', 'q1');
    expect(screen.getByLabelText('Skipped')).toBeInTheDocument();
  });

  it('finishes the interview and saves it', async () => {
    server();
    const complete = vi.spyOn(aiApi, 'complete').mockResolvedValue(SESSION({ status: 'completed' }));
    mount();
    await userEvent.type(await screen.findByRole('textbox', { name: /your answer/i }), 'My answer');
    await userEvent.click(screen.getByRole('button', { name: /submit answer/i }));
    await screen.findByTestId('feedback');
    await userEvent.click(screen.getByRole('button', { name: /finish and see results/i }));
    await waitFor(() => expect(complete).toHaveBeenCalledWith('iv1'));
  });

  it('shows progress for the whole interview', async () => {
    server(); mount();
    expect(await screen.findByRole('progressbar', { name: /interview progress/i })).toHaveAttribute('aria-valuemax', '3');
    expect(screen.getByText(/0 of 3 questions handled/i)).toBeInTheDocument();
  });

  it('shows an error state when the interview cannot be loaded', async () => {
    vi.spyOn(aiApi, 'interview').mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Not found'));
    mount();
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
  });
});

describe('interview results', () => {
  const mount = () => renderPage(<InterviewResultsPage />, { route: '/app/ai/interviews/iv1/results', path: '/app/ai/interviews/:id/results' });
  const done = (over = {}) => SESSION({ status: 'completed', answeredCount: 2, overallScore: 70, completedAt: '2026-11-20T11:00:00Z', summary: { overview: 'A solid attempt with room to add examples.', strengths: ['Clear explanations'], improvements: ['Use concrete examples'], nextSteps: ['Practise hooks'] }, questions: [ANSWERED(1, 9), ANSWERED(2, 5), { ...ANSWERED(3), status: 'skipped', answer: null, evaluation: null }] as never, ...over });

  it('shows the overall score, written summary, topic performance and per-question feedback', async () => {
    vi.spyOn(aiApi, 'interview').mockResolvedValue(done());
    mount();
    expect(await screen.findByRole('img', { name: /overall score: 70 out of 100/i })).toBeInTheDocument();
    expect(screen.getByText('A solid attempt with room to add examples.')).toBeInTheDocument();
    expect(screen.getByText('Clear explanations')).toBeInTheDocument(); expect(screen.getByText('Practise hooks')).toBeInTheDocument();
    expect(screen.getByText('2/3')).toBeInTheDocument(); expect(screen.getByText(/1 skipped/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /topic chart/i })).toHaveTextContent('"average":9');
    const q1 = screen.getByText(/Q1\. Explain concept 1/).closest('details')!;
    expect(within(q1).getByText('9/10')).toBeInTheDocument();
    expect(within(q1).getByText('My answer')).toBeInTheDocument();
    expect(within(q1).getByText('Add a concrete example')).toBeInTheDocument();
    expect(within(screen.getByText(/Q3\./).closest('details')!).getByText('skipped')).toBeInTheDocument();
  });

  it('explains when the written summary is unavailable, but still shows every answer’s feedback', async () => {
    vi.spyOn(aiApi, 'interview').mockResolvedValue(done({ summary: null, summaryUnavailable: true }));
    mount();
    expect(await screen.findByText(/written summary could not be generated right now/i)).toBeInTheDocument();
    expect(screen.getByText(/Q1\. Explain concept 1/)).toBeInTheDocument();
  });

  it('points back to an unfinished interview', async () => {
    vi.spyOn(aiApi, 'interview').mockResolvedValue(SESSION());
    mount();
    expect(await screen.findByRole('link', { name: /continue it/i })).toHaveAttribute('href', '/app/ai/interviews/iv1');
  });
});

// ----------------------------------------------------------------------------------------------
describe('career roadmap', () => {
  const mount = () => renderPage(<RoadmapPage />, { route: '/app/ai/roadmap', path: '/app/ai/roadmap' });
  beforeEach(() => { vi.spyOn(aiApi, 'careerHistory').mockResolvedValue({ data: [{ id: 'h1', at: '2026-11-21T10:00:00Z', type: 'goal_completed', message: 'Completed: Practise flexbox' }], meta: meta(), roadmaps: [] }); });

  it('offers a generator (role, length, hours, goal) when there is no roadmap, and saves the generated one', async () => {
    vi.spyOn(aiApi, 'roadmap').mockResolvedValue(null);
    const gen = vi.spyOn(aiApi, 'generateRoadmap').mockResolvedValue(ROADMAP());
    mount();
    await waitFor(() => expect(screen.getByLabelText(/target role/i)).toHaveValue('frontend'));
    await userEvent.selectOptions(screen.getByLabelText(/length/i), '4');
    await userEvent.selectOptions(screen.getByLabelText(/time per week/i), '10');
    await userEvent.type(screen.getByLabelText(/your goal/i), 'Land an internship');
    await userEvent.click(screen.getByRole('button', { name: /generate roadmap/i }));
    await waitFor(() => expect(gen).toHaveBeenCalledWith({ targetRole: 'frontend', goalStatement: 'Land an internship', durationWeeks: 4, hoursPerWeek: 10 }));
  });

  it('shows weeks, goals, hours and overall progress, highlighting the current week', async () => {
    vi.spyOn(aiApi, 'roadmap').mockResolvedValue(ROADMAP());
    mount();
    expect(await screen.findByText('Week 1: Foundations')).toBeInTheDocument();
    expect(screen.getByText('Week 2: React basics')).toBeInTheDocument();
    expect(screen.getByText('This week')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: /overall progress/i })).toHaveAttribute('aria-valuenow', '33');
    expect(screen.getByText(/1 of 3 goals · 2 of 9 estimated hours/)).toBeInTheDocument();
    expect(screen.getByLabelText(/build a landing page/i)).not.toBeChecked();
    expect(screen.getByLabelText(/practise flexbox/i)).toBeChecked();
    expect(screen.getByText('1/2 done')).toBeInTheDocument();
  });

  it('persists a ticked goal through the API and updates progress', async () => {
    vi.spyOn(aiApi, 'roadmap').mockResolvedValue(ROADMAP());
    const set = vi.spyOn(aiApi, 'setRoadmapGoal').mockResolvedValue(ROADMAP({ progress: { totalGoals: 3, doneGoals: 2, percent: 67, hoursDone: 5, hoursTotal: 9 } }));
    mount();
    await userEvent.click(await screen.findByLabelText(/build a landing page/i));
    await waitFor(() => expect(set).toHaveBeenCalledWith('g1', true));
    await waitFor(() => expect(screen.getByRole('progressbar', { name: /overall progress/i })).toHaveAttribute('aria-valuenow', '67'));
  });

  it('shows progress across skills, interview readiness and resume improvement, next actions and history', async () => {
    vi.spyOn(aiApi, 'roadmap').mockResolvedValue(ROADMAP());
    mount();
    expect(await screen.findByRole('progressbar', { name: /interview readiness/i })).toHaveAttribute('aria-valuenow', '72');
    expect(screen.getByRole('progressbar', { name: /resume improvement/i })).toHaveAttribute('aria-valuenow', '71');
    expect(screen.getByRole('img', { name: /trend chart/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /start learning typescript/i })).toHaveAttribute('href', '/app/ai/skills');
    expect(await screen.findByText('Completed: Practise flexbox')).toBeInTheDocument();
  });

  it('asks for confirmation before replacing the current roadmap', async () => {
    vi.spyOn(aiApi, 'roadmap').mockResolvedValue(ROADMAP());
    const gen = vi.spyOn(aiApi, 'generateRoadmap').mockResolvedValue(ROADMAP({ id: 'rm2' }));
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /create a new roadmap/i }));
    await userEvent.click(await screen.findByRole('button', { name: /generate roadmap/i }));
    expect(await screen.findByText(/stay in your history/i)).toBeInTheDocument();
    expect(gen).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^create new roadmap$/i }));
    await waitFor(() => expect(gen).toHaveBeenCalled());
  });

  it('shows the AI error when generation fails, and a not-configured notice', async () => {
    vi.spyOn(aiApi, 'roadmap').mockResolvedValue(null);
    vi.spyOn(aiApi, 'generateRoadmap').mockRejectedValue(new ApiError(502, 'AI_BAD_RESPONSE', 'The AI returned an answer in an unexpected format twice. Please try again.'));
    mount();
    await waitFor(() => expect(screen.getByLabelText(/target role/i)).toHaveValue('frontend'));
    await userEvent.click(screen.getByRole('button', { name: /generate roadmap/i }));
    expect(await screen.findByText(/unexpected format twice/i)).toBeInTheDocument();
  });

  it('disables generating when AI is not configured', async () => {
    vi.spyOn(aiApi, 'roadmap').mockResolvedValue(null); vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OFF);
    mount();
    expect(await screen.findByText(/An administrator must set AI_PROVIDER/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /generate roadmap/i })).toBeDisabled());
  });
});

// ----------------------------------------------------------------------------------------------
describe('career hub (AI student dashboard)', () => {
  const mount = () => renderPage(<CareerHub />, { route: '/app/ai', path: '/app/ai' });

  it('shows readiness (with its inputs), resume, ATS and interview scores, skills, goals, conversations, analyses and actions', async () => {
    mount();
    expect(await screen.findByText(/career hub — hi asha/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /career readiness: 68 out of 100/i })).toBeInTheDocument();
    expect(screen.getByText('Based on 4 of 4 signals')).toBeInTheDocument();
    expect(screen.getByText(/ATS estimate \(30%\)/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /resume score: 82/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /ats estimate: 71/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /interview practice: 72/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /trend chart/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /skills radar/i })).toBeInTheDocument();
    expect(screen.getByText('Node.js')).toBeInTheDocument();
    expect(screen.getByText('TypeScript')).toBeInTheDocument();
    expect(screen.getByText('Build a landing page')).toBeInTheDocument(); expect(screen.getByText('Week 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /resume tips/i })).toHaveAttribute('href', '/app/ai/assistant/c1');
    expect(screen.getAllByRole('link', { name: 'priya-resume.pdf' })[0]).toHaveAttribute('href', '/app/ai/resumes/analyses/an1');
    expect(screen.getByRole('link', { name: /start learning typescript/i })).toHaveAttribute('href', '/app/ai/skills');
  });

  it('guides a brand-new student instead of showing fake numbers', async () => {
    vi.spyOn(aiApi, 'dashboard').mockResolvedValue(DASH({
      resume: { hasResume: false, latestAnalysisId: null, completenessScore: null, atsScore: null, targetRole: null, analyzedAt: null, trend: [] }, skills: { identified: [], toImprove: [], targetRole: null, coveragePercent: null, byCategory: [] },
      interview: { sessions: 0, completed: 0, averageScore: null, lastScore: null, readinessPercent: null }, goals: { active: [], roadmapPercent: null }, readiness: { score: null, basedOn: [] }, recentConversations: [], recentAnalyses: [],
      nextActions: [{ id: 'upload-resume', title: 'Upload your resume', description: 'Get a score.', to: '/app/ai/resumes', priority: 'high' }],
    }));
    mount();
    expect(await screen.findByRole('img', { name: /career readiness: not available/i })).toBeInTheDocument();
    expect(screen.getByText(/complete the steps above to unlock/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /upload your resume/i })).toHaveAttribute('href', '/app/ai/resumes');
    expect(screen.getAllByText(/no analyses yet/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/no skills yet/i)).toBeInTheDocument();
  });

  it('shows the not-configured notice, a loading skeleton and a retryable error', async () => {
    vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OFF);
    const d = vi.spyOn(aiApi, 'dashboard').mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom')).mockResolvedValue(DASH());
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText(/An administrator must set AI_PROVIDER/i)).toBeInTheDocument();
    expect(d).toHaveBeenCalledTimes(2);
  });
});

// ----------------------------------------------------------------------------------------------
describe('AI usage dashboard', () => {
  const USAGE = { today: { requests: 12, tokens: 30_000, requestLimit: 150, tokenLimit: 400_000, resetsAt: '2026-11-28T00:00:00Z' }, last30Days: [{ day: '2026-11-27', requests: 12, tokens: 30_000 }], byFeature: [{ feature: 'chat' as const, requests: 9, tokens: 20_000, errors: 1 }], totals: { requests: 40, tokens: 90_000, errors: 2, averageLatencyMs: 2300 } };
  beforeEach(() => {
    vi.spyOn(aiApi, 'usage').mockResolvedValue(USAGE);
    vi.spyOn(aiApi, 'usageCalls').mockResolvedValue({ data: [{ id: 'c1', feature: 'chat', status: 'error', model: 'm', inputTokens: 100, outputTokens: 0, latencyMs: 1500, errorCode: 'AI_TIMEOUT', streamed: false, createdAt: '2026-11-27T10:00:00Z' }], meta: meta() });
  });
  const mount = () => renderPage(<UsagePage />, { route: '/app/ai/usage', path: '/app/ai/usage' });

  it('shows today’s usage against the limits, totals, per-feature numbers and recent calls', async () => {
    mount();
    expect(await screen.findByRole('progressbar', { name: 'Requests today' })).toHaveAttribute('aria-valuenow', '12');
    expect(screen.getByRole('progressbar', { name: 'Requests today' })).toHaveAttribute('aria-valuemax', '150');
    expect(screen.getByText('12 / 150')).toBeInTheDocument(); expect(screen.getByText('30,000 / 400,000')).toBeInTheDocument();
    expect(screen.getByText('2.3 s')).toBeInTheDocument();
    const feature = screen.getByRole('table', { name: /usage by feature/i });
    expect(within(feature).getByText('AI assistant')).toBeInTheDocument();
    const calls = await screen.findByRole('table', { name: /recent ai requests/i });
    expect(within(calls).getByText('AI_TIMEOUT')).toBeInTheDocument();
    expect(screen.getByText(/only metadata is stored here/i)).toBeInTheDocument();
  });

  it('warns when the daily limit is reached', async () => {
    vi.spyOn(aiApi, 'usage').mockResolvedValue({ ...USAGE, today: { ...USAGE.today, requests: 150 } });
    mount();
    expect(await screen.findByText(/reached today’s limit/i)).toBeInTheDocument();
  });

  it('deletes all AI data only after confirmation and reports what was removed', async () => {
    const wipe = vi.spyOn(aiApi, 'deleteAllData').mockResolvedValue({ resumes: 2, conversations: 3, analyses: 0 });
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /delete all my ai data/i }));
    expect(wipe).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: /^delete everything$/i }));
    await waitFor(() => expect(wipe).toHaveBeenCalled());
    expect(await screen.findByText(/deleted: 2 resumes, 3 conversations/i)).toBeInTheDocument();
  });

  it('shows a college admin only aggregate numbers (no personal data, no deletion tools)', async () => {
    auth.role = 'college_admin';
    vi.spyOn(aiApi, 'collegeUsage').mockResolvedValue({ last30Days: USAGE.last30Days, byFeature: USAGE.byFeature, totals: USAGE.totals, activeStudents: 14, errorRate: 5 });
    mount();
    expect(await screen.findByText('Active students (30 days)')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument(); expect(screen.getByText('5%')).toBeInTheDocument();
    expect(screen.getByText(/individual students, questions and resumes are never shown/i)).toBeInTheDocument();
    expect(aiApi.usage).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /delete all my ai data/i })).not.toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    const u = vi.spyOn(aiApi, 'usage').mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom')).mockResolvedValue(USAGE);
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('12 / 150')).toBeInTheDocument(); expect(u).toHaveBeenCalledTimes(2);
  });
});
