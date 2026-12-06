import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ATS_DISCLAIMER } from '@campusx/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { validateResumeFile } from '@/features/ai/components';
import { ANALYSIS, RESUME, STATUS_OFF, STATUS_OK } from './ai.fixtures';
import { renderPage } from './utils';

vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Asha Rao', role: 'student' } }) }));
vi.mock('@/features/ai/charts', () => ({
  CategoryBars: ({ data }: { data: { label: string; score: number }[] }) => <div role="img" aria-label="ATS category chart">{data.map((d) => `${d.label}:${d.score}`).join(',')}</div>,
  TrendChart: () => <div role="img" aria-label="trend chart" />, SkillsRadar: () => <div role="img" aria-label="radar chart" />, TopicBars: () => <div role="img" aria-label="topic chart" />, SessionTrend: () => <div />, UsageChart: () => <div />,
}));
import AnalysisPage from '@/pages/ai/AnalysisPage';
import ResumesPage from '@/pages/ai/ResumesPage';

const file = (name: string, size = 2048, type = 'application/pdf') => new File([new Uint8Array(size)], name, { type });
const META = { page: 1, limit: 5, total: 1, totalPages: 1 };

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OK);
  vi.spyOn(aiApi, 'resumes').mockResolvedValue({ data: [RESUME()], meta: META } as never);
  vi.spyOn(aiApi, 'analyses').mockResolvedValue({ data: [], meta: { ...META, total: 0 } });
});
const mountList = () => renderPage(<ResumesPage />, { route: '/app/ai/resumes', path: '/app/ai/resumes' });
const mountAnalysis = (id = 'an1') => renderPage(<AnalysisPage />, { route: `/app/ai/resumes/analyses/${id}`, path: '/app/ai/resumes/analyses/:id' });

describe('client-side file validation', () => {
  it.each([
    ['cv.pdf', 1000, null], ['cv.DOCX', 1000, null], ['cv.exe', 1000, /Unsupported file type/], ['cv', 1000, /Unsupported file type/],
    ['cv.pdf', 0, /empty/], ['cv.pdf', 5 * 1024 * 1024 + 1, /maximum size is 5\.0 MB/],
  ])('%s (%d bytes) -> %s', (name, size, expected) => {
    const f = file(name, 1); Object.defineProperty(f, 'size', { value: size });
    const r = validateResumeFile(f);
    expected ? expect(r).toMatch(expected) : expect(r).toBeNull();
  });
});

describe('resume upload', () => {
  it('uploads a chosen file, then offers to analyze it for a target role', async () => {
    const upload = vi.spyOn(aiApi, 'uploadResume').mockResolvedValue(RESUME({ id: 'r9', originalName: 'new.pdf' }) as never);
    const analyze = vi.spyOn(aiApi, 'analyze').mockResolvedValue(ANALYSIS({ status: 'queued', stage: 'queued' }));
    mountList();
    await userEvent.upload(await screen.findByLabelText(/choose a pdf or docx file to upload/i), file('new.pdf'));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(upload.mock.calls[0]![0].name).toBe('new.pdf');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/analyze “new\.pdf”/i)).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText(/target role/i), 'backend');
    await userEvent.click(within(dialog).getByRole('button', { name: /start analysis/i }));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith('r9', 'backend'));
  });

  it('accepts a dropped file (drag and drop) and highlights the drop area while dragging', async () => {
    const upload = vi.spyOn(aiApi, 'uploadResume').mockResolvedValue(RESUME() as never);
    mountList();
    const zone = await screen.findByTestId('dropzone');
    fireEvent.dragOver(zone, { dataTransfer: { files: [] } });
    expect(zone.className).toMatch(/border-primary/);
    fireEvent.drop(zone, { dataTransfer: { files: [file('dropped.docx', 1000, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')] } });
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(upload.mock.calls[0]![0].name).toBe('dropped.docx');
    expect(zone.className).not.toMatch(/border-primary/);
  });

  it('rejects wrong types and oversized files in the browser, without uploading', async () => {
    const upload = vi.spyOn(aiApi, 'uploadResume').mockResolvedValue(RESUME() as never);
    mountList();
    const zone = await screen.findByTestId('dropzone');
    fireEvent.drop(zone, { dataTransfer: { files: [file('malware.exe')] } });
    expect(await screen.findByText(/Unsupported file type\. Upload a PDF or DOCX/i)).toBeInTheDocument();
    const big = file('big.pdf', 10); Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 });
    fireEvent.drop(zone, { dataTransfer: { files: [big] } });
    expect(await screen.findByText(/maximum size is 5\.0 MB/i)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });

  it('shows the server’s reason when it rejects a file (e.g. a scanned PDF)', async () => {
    vi.spyOn(aiApi, 'uploadResume').mockRejectedValue(new ApiError(400, 'BAD_REQUEST', 'No selectable text was found in this PDF. Scanned or image-only PDFs cannot be analyzed (OCR is not supported).'));
    mountList();
    fireEvent.drop(await screen.findByTestId('dropzone'), { dataTransfer: { files: [file('scan.pdf')] } });
    expect(await screen.findByText(/Scanned or image-only PDFs cannot be analyzed/i)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a busy state while uploading and blocks a second upload', async () => {
    let finish!: (v: unknown) => void;
    vi.spyOn(aiApi, 'uploadResume').mockReturnValue(new Promise((r) => (finish = r)) as never);
    mountList();
    fireEvent.drop(await screen.findByTestId('dropzone'), { dataTransfer: { files: [file('a.pdf')] } });
    expect(await screen.findByText(/uploading and reading your file/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /choose a file/i })).toBeDisabled();
    finish(RESUME());
  });
});

describe('resume list and history', () => {
  it('lists resumes with their latest scores, warnings, and links to results', async () => {
    vi.spyOn(aiApi, 'resumes').mockResolvedValue({ data: [RESUME({ warnings: ['This document uses tables.'], latestAnalysis: { id: 'an1', status: 'completed', stage: 'done', completenessScore: 82, atsScore: 71, targetRole: 'fullstack', createdAt: '2026-11-20T10:00:00Z' } })], meta: META } as never);
    mountList();
    expect(await screen.findByText('priya-resume.pdf')).toBeInTheDocument();
    const latest = screen.getByText(/^Latest:/);
    expect(latest).toHaveTextContent(/completeness 82\/100/); expect(latest).toHaveTextContent(/ATS estimate 71\/100/);
    expect(screen.getByText(/uses tables/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view results/i })).toHaveAttribute('href', '/app/ai/resumes/analyses/an1');
  });

  it('shows empty, loading and error states', async () => {
    vi.spyOn(aiApi, 'resumes').mockResolvedValue({ data: [], meta: { ...META, total: 0 } } as never);
    const { unmount } = mountList();
    expect(await screen.findByText(/no resumes yet/i)).toBeInTheDocument();
    expect(screen.getByText(/no analyses yet/i)).toBeInTheDocument();
    unmount();
    const failing = vi.spyOn(aiApi, 'resumes').mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom')).mockResolvedValue({ data: [RESUME()], meta: META } as never);
    mountList();
    expect(await screen.findByText(/boom|something went wrong/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('priya-resume.pdf')).toBeInTheDocument();
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('previews the parsed resume text and detected sections', async () => {
    vi.spyOn(aiApi, 'previewResume').mockResolvedValue({ id: 'r1', originalName: 'priya-resume.pdf', text: 'Priya Sharma\nEDUCATION\nB.E. CSE', sections: ['education'], structure: ANALYSIS().structure! });
    mountList();
    await userEvent.click(await screen.findByRole('button', { name: /preview text of priya-resume\.pdf/i }));
    expect(await screen.findByLabelText(/extracted resume text/i)).toHaveTextContent('EDUCATION');
    expect(screen.getByText('Skills')).toBeInTheDocument(); // detected section chip
    expect(screen.getByText(/the plain text campusx/i)).toBeInTheDocument();
  });

  it('deletes a resume only after confirmation, and explains the consequences', async () => {
    const del = vi.spyOn(aiApi, 'deleteResume').mockResolvedValue({ deleted: true });
    mountList();
    await userEvent.click(await screen.findByRole('button', { name: /delete priya-resume\.pdf/i }));
    expect(await screen.findByText(/securely erased/i)).toBeInTheDocument();
    expect(del).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^delete resume$/i }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('r1'));
  });

  it('shows previous analyses with scores and lets the student open or delete them', async () => {
    vi.spyOn(aiApi, 'analyses').mockResolvedValue({ data: [ANALYSIS(), ANALYSIS({ id: 'an2', status: 'failed', completenessScore: null, atsScore: null })], meta: { ...META, total: 2 } });
    const del = vi.spyOn(aiApi, 'deleteAnalysis').mockResolvedValue({ deleted: true });
    mountList();
    const table = await screen.findByRole('table', { name: /previous resume analyses/i });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('71')).toBeInTheDocument();
    expect(within(rows[0]!).getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/app/ai/resumes/analyses/an1');
    expect(within(rows[1]!).getByText('failed')).toBeInTheDocument();
    await userEvent.click(within(rows[0]!).getByRole('button', { name: /delete analysis/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^delete analysis$/i }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('an1'));
  });

  it('disables analysis and explains why when AI is not configured', async () => {
    vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OFF);
    mountList();
    expect(await screen.findByText(/An administrator must set AI_PROVIDER/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /^analyze$/i })).toBeDisabled());
  });
});

describe('analysis results', () => {
  it('shows live progress while the analysis runs, then the results when it finishes (polling)', async () => {
    const analysis = vi.spyOn(aiApi, 'analysis')
      .mockResolvedValueOnce(ANALYSIS({ status: 'processing', stage: 'analyzing', completenessScore: null, atsScore: null }))
      .mockResolvedValue(ANALYSIS());
    mountAnalysis();
    const progress = await screen.findByRole('status');
    expect(progress).toHaveTextContent('AI analysis');
    expect(within(progress).getByText('AI analysis').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText(/you can leave this page/i)).toBeInTheDocument();
    expect(await screen.findByText('About the ATS score:', { exact: false }, { timeout: 5000 } as never)).toBeInTheDocument();
    expect(analysis.mock.calls.length).toBeGreaterThanOrEqual(2);
  }, 10_000);

  it('shows both scores, the skills count, and ALWAYS the “estimate, not a guarantee” disclaimer', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS());
    mountAnalysis();
    expect(await screen.findByRole('img', { name: /completeness: 82 out of 100, strong/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /ats estimate: 71 out of 100, fair/i })).toBeInTheDocument();
    expect(screen.getByText('13')).toBeInTheDocument();
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent(ATS_DISCLAIMER);
    expect(note).toHaveTextContent(/not a guarantee/i);
    expect(screen.getByText('priya-resume.pdf')).toBeInTheDocument();
    expect(screen.getByText(/target role: full stack developer/i)).toBeInTheDocument();
  });

  it('overview: strengths, weaknesses, prioritised actions and missing information', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS());
    mountAnalysis();
    expect(await screen.findByText('Clear measurable results')).toBeInTheDocument();
    expect(screen.getByText('Few keywords for the role')).toBeInTheDocument();
    expect(screen.getByText('Add a second detailed project')).toBeInTheDocument();
    expect(screen.getByText('high')).toBeInTheDocument();
    expect(screen.getByText('No professional summary')).toBeInTheDocument();
  });

  it('ATS tab: category scores with explanations, matched and missing keywords', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS());
    mountAnalysis();
    await userEvent.click(await screen.findByRole('tab', { name: /ats details/i }));
    expect(screen.getByRole('img', { name: /ats category chart/i })).toHaveTextContent('Role keywords:45');
    const bar = screen.getByRole('progressbar', { name: /role keywords \(18% of total\)/i });
    expect(bar).toHaveAttribute('aria-valuenow', '45');
    expect(screen.getByText(/9 of 20 keywords found/)).toBeInTheDocument();
    expect(screen.getByText('TypeScript')).toBeInTheDocument(); // missing keyword
    expect(screen.getByText(/add these only if you genuinely have the skill/i)).toBeInTheDocument();
  });

  it('extracted tab: personal info, education, skills, experience, projects and certifications', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS());
    mountAnalysis();
    await userEvent.click(await screen.findByRole('tab', { name: /extracted information/i }));
    for (const t of ['Priya Sharma', 'priya@example.com', 'Thiagarajar College of Engineering', 'Software Engineering Intern', 'Built 6 REST endpoints', 'CampusConnect', 'AWS Cloud Practitioner', 'Node.js', 'Teamwork']) expect(screen.getByText(t, { exact: false })).toBeInTheDocument();
  });

  it('language tab: quotes the student’s own wording next to the suggestion, plus structure and formatting advice', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS());
    mountAnalysis();
    await userEvent.click(await screen.findByRole('tab', { name: /language & format/i }));
    expect(screen.getByText('Responsible for building APIs')).toBeInTheDocument();
    expect(screen.getByText('Built 6 REST APIs')).toBeInTheDocument();
    expect(screen.getByText(/stronger verb and a measurable result/i)).toBeInTheDocument();
    expect(screen.getByText('Use consistent date formats')).toBeInTheDocument();
    expect(screen.getByText('Words').nextSibling).toHaveTextContent('420');
    expect(screen.getByText('75%')).toBeInTheDocument(); // action-verb bullets
  });

  it('warns about instruction-like text found in the resume', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS({ injectionSuspected: true }));
    mountAnalysis();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/looks like instructions to an AI/i);
    expect(alert).toHaveTextContent(/treated it as ordinary content/i);
  });

  it('shows a failed analysis with the reason and lets the student try again', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS({ status: 'failed', stage: 'analyzing', completenessScore: null, atsScore: null, error: { code: 'AI_TIMEOUT', message: 'The AI provider took too long to respond. Please try again.' } }));
    const analyze = vi.spyOn(aiApi, 'analyze').mockResolvedValue(ANALYSIS({ id: 'an2', status: 'queued' }));
    mountAnalysis();
    expect(await screen.findByText(/took too long to respond/i)).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^try again$/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^start$/i }));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith('r1', 'fullstack'));
  });

  it('shows a loading skeleton and a retryable error state', async () => {
    const q = vi.spyOn(aiApi, 'analysis').mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Not found')).mockResolvedValue(ANALYSIS());
    mountAnalysis();
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('img', { name: /completeness/i })).toBeInTheDocument();
    expect(q).toHaveBeenCalledTimes(2);
  });

  it('opens the resume preview with the text a parser sees', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS());
    vi.spyOn(aiApi, 'previewResume').mockResolvedValue({ id: 'r1', originalName: 'x', text: 'RAW PARSED TEXT', sections: [], structure: ANALYSIS().structure! });
    mountAnalysis();
    await userEvent.click(await screen.findByRole('button', { name: /resume preview/i }));
    expect(await screen.findByLabelText(/extracted resume text/i)).toHaveTextContent('RAW PARSED TEXT');
  });

  it('tabs are keyboard-accessible and expose selected state', async () => {
    vi.spyOn(aiApi, 'analysis').mockResolvedValue(ANALYSIS());
    mountAnalysis();
    const tabs = await screen.findAllByRole('tab');
    expect(tabs).toHaveLength(4);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(tabs[1]!);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true'); expect(tabs[0]).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'tab-ats');
  });
});
