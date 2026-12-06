import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { gamificationApi, type BoardEntry, type MyProfile, type RuleView } from '@/lib/gamification';
import { collegesApi, eventsApi, registrationsApi } from '@/services';
import { renderPage } from './utils';

let role = 'student';
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Asha Rao', role } }) }));

import MyAchievements from '@/pages/gamification/MyAchievements';
import LeaderboardPage from '@/pages/gamification/LeaderboardPage';
import GamificationAdmin from '@/pages/gamification/GamificationAdmin';

const META = (total: number, page = 1, limit = 20) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
const rule = (o: Partial<RuleView> = {}): RuleView => ({ key: 'attendance_verified', label: 'Verified event attendance', description: 'Once per event, when staff verify your check-in.', group: 'events', points: 10, active: true, maxPerUser: null, ...o });
const profile = (o: Partial<MyProfile> = {}): MyProfile => ({
  totalPoints: 120, awardCount: 9, monthlyPoints: 30, rank: { rank: 3, of: 40 }, hasCollege: true, leaderboardVisibility: 'visible',
  badges: [{ id: 'a1', badgeId: 'b1', key: 'first-steps', name: 'First Steps', description: 'Attended your first event.', icon: 'calendar-check', awardedAt: '2026-11-10T00:00:00Z', reason: 'Attend 1 event — reached 1' }],
  progress: [{ badgeId: 'b2', key: 'centurion', name: 'Centurion', description: 'Reached 500 points.', icon: 'trophy', criteriaText: 'Earn 500 points', current: 120, threshold: 500, percent: 24 }],
  rules: [rule(), rule({ key: 'career_resume_analysis', label: 'Resume analysed', group: 'career', points: 10, maxPerUser: 3, description: 'When a resume analysis finishes.' }), rule({ key: 'event_completion', label: 'Completed an event', active: false })],
  ...o,
});
const noRefresh = { checked: 0, awarded: 0, byRule: {}, points: 0, newBadges: [] };

beforeEach(() => { role = 'student'; vi.spyOn(gamificationApi, 'refresh').mockResolvedValue(noRefresh); });

describe('My points & achievements', () => {
  it('shows a loading state, then totals, rank, earned badges and progress', async () => {
    let done!: (v: unknown) => void;
    vi.spyOn(gamificationApi, 'profile').mockReturnValue(new Promise((r) => { done = r as never; }) as never);
    renderPage(<MyAchievements />);
    expect(document.querySelector('.animate-pulse')).toBeTruthy();
    done(profile());
    expect(await screen.findByText('Total points')).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getByText('#3')).toBeInTheDocument();
    expect(screen.getByText('of 40 students with points')).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByText('First Steps')).toBeInTheDocument();
    expect(screen.getByText(/Earned 10 Nov 2026|Earned .*Attend 1 event — reached 1/)).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: 'Centurion progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '120');
    expect(bar).toHaveAttribute('aria-valuemax', '500');
    expect(screen.getByText('120 / 500 (24%)')).toBeInTheDocument();
  });

  it('asks the server to check for outstanding awards exactly once and celebrates new ones', async () => {
    vi.spyOn(gamificationApi, 'profile').mockResolvedValue(profile());
    const refresh = vi.spyOn(gamificationApi, 'refresh').mockResolvedValue({ checked: 3, awarded: 2, byRule: { attendance_verified: 2 }, points: 20, newBadges: ['First Steps'] });
    renderPage(<MyAchievements />);
    await screen.findByText('Total points');
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(gamificationApi.profile).toHaveBeenCalledTimes(2)); // reloaded after new points
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('still works when the background check fails', async () => {
    vi.spyOn(gamificationApi, 'profile').mockResolvedValue(profile());
    vi.spyOn(gamificationApi, 'refresh').mockRejectedValue(new ApiError(500, 'X', 'sync failed'));
    renderPage(<MyAchievements />);
    expect(await screen.findByText('Total points')).toBeInTheDocument();
  });

  it('has empty states for no badges and for a student without a college', async () => {
    vi.spyOn(gamificationApi, 'profile').mockResolvedValue(profile({ badges: [], progress: [], totalPoints: 0, rank: null, hasCollege: false }));
    renderPage(<MyAchievements />);
    expect(await screen.findByText('No badges yet')).toBeInTheDocument();
    expect(screen.getByText('Join a college to be ranked')).toBeInTheDocument();
    expect(screen.getByText(/Badges are offered by colleges/)).toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    vi.spyOn(gamificationApi, 'profile').mockRejectedValueOnce(new ApiError(500, 'X', 'Profile failed')).mockResolvedValue(profile());
    renderPage(<MyAchievements />);
    expect(await screen.findByText(/Profile failed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Total points')).toBeInTheDocument();
  });

  it('explains how points are calculated, including caps and switched-off rules', async () => {
    vi.spyOn(gamificationApi, 'profile').mockResolvedValue(profile());
    renderPage(<MyAchievements />);
    await userEvent.click(await screen.findByRole('tab', { name: 'How points work' }));
    expect(screen.getByText('Verified event attendance')).toBeInTheDocument();
    const attendance = screen.getByText('Verified event attendance').closest('li')!;
    expect(within(attendance).getByText('+10')).toBeInTheDocument();
    expect(screen.getByText(/Counts for your first 3 only/)).toBeInTheDocument();
    const off = screen.getByText('Completed an event').closest('li')!;
    expect(within(off).getByText('Not counting')).toBeInTheDocument();
  });

  it('lists the history with reasons and filters it', async () => {
    vi.spyOn(gamificationApi, 'profile').mockResolvedValue(profile());
    const hist = vi.spyOn(gamificationApi, 'history').mockResolvedValue({ data: [
      { id: 'h1', kind: 'points', title: 'Verified event attendance', points: 10, ruleKey: 'attendance_verified', badge: null, reason: 'Verified check-in at the event', eventId: 'ev1', awardedAt: '2026-11-21T10:00:00Z' },
      { id: 'h2', kind: 'badge', title: 'First Steps', points: 0, ruleKey: null, badge: 'first-steps', reason: 'Attend 1 event — reached 1', eventId: null, awardedAt: '2026-11-21T10:00:01Z' },
    ], meta: META(2, 1, 10) });
    renderPage(<MyAchievements />);
    await userEvent.click(await screen.findByRole('tab', { name: 'History' }));
    expect(await screen.findByText('Verified check-in at the event')).toBeInTheDocument();
    expect(screen.getByText('+10')).toBeInTheDocument();
    expect(screen.getByText('Badge: First Steps')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Filter history'), 'badge');
    await waitFor(() => expect(hist).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'badge', page: 1 })));
  });

  it('shows an empty history, and an error state for it', async () => {
    vi.spyOn(gamificationApi, 'profile').mockResolvedValue(profile());
    vi.spyOn(gamificationApi, 'history').mockResolvedValueOnce({ data: [], meta: META(0, 1, 10) }).mockRejectedValue(new ApiError(500, 'X', 'History failed'));
    renderPage(<MyAchievements />);
    await userEvent.click(await screen.findByRole('tab', { name: 'History' }));
    expect(await screen.findByText('Nothing here yet')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Filter history'), 'points');
    expect(await screen.findByText(/History failed/)).toBeInTheDocument();
  });

  it('lets the student choose leaderboard privacy', async () => {
    vi.spyOn(gamificationApi, 'profile').mockResolvedValue(profile());
    const set = vi.spyOn(gamificationApi, 'setVisibility').mockResolvedValue({ leaderboardVisibility: 'anonymous' });
    renderPage(<MyAchievements />);
    await userEvent.selectOptions(await screen.findByLabelText('Leaderboard visibility'), 'anonymous');
    await waitFor(() => expect(set).toHaveBeenCalledWith('anonymous'));
  });
});

describe('Leaderboard', () => {
  const entry = (o: Partial<BoardEntry> = {}): BoardEntry => ({ rank: 1, points: 90, awards: 5, isMe: false, anonymous: false, name: 'Ravi Kumar', department: 'CSE', ...o });
  const board = (data: BoardEntry[], me: BoardEntry | null = null, total = data.length) => ({ data, meta: META(total), me, period: 'all_time' as const, label: 'All time', privacyNote: 'Students can hide their name from other students in their achievement settings.' });
  beforeEach(() => { vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule()]); });

  it('ranks students, highlights the viewer, keeps ties on one rank and shows anonymous students as such', async () => {
    vi.spyOn(gamificationApi, 'leaderboard').mockResolvedValue(board([
      entry({ rank: 1, points: 90 }), entry({ rank: 2, points: 60, name: 'Asha Rao', isMe: true }), entry({ rank: 2, points: 60, name: 'Anonymous student', anonymous: true, department: null }), entry({ rank: 4, points: 10, name: 'Meena S' }),
    ]));
    renderPage(<LeaderboardPage />);
    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[1]!).getByText('You')).toBeInTheDocument();
    expect(rows[1]).toHaveAttribute('aria-current', 'true');
    expect(within(rows[2]!).getByText('Anonymous student')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('#4')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /Leaderboard: All time/ })).toBeInTheDocument();
    expect(screen.getByText(/hide their name/)).toBeInTheDocument();
  });

  it('pins the viewer’s own rank when they are not on the current page', async () => {
    vi.spyOn(gamificationApi, 'leaderboard').mockResolvedValue(board([entry()], entry({ rank: 31, points: 5, name: 'Asha Rao', isMe: true }), 40));
    renderPage(<LeaderboardPage />);
    await screen.findByText('Ravi Kumar');
    expect(screen.getByText('You (below)')).toBeInTheDocument();
    expect(screen.getByText('#31')).toBeInTheDocument();
  });

  it('has loading, empty and error states', async () => {
    const spy = vi.spyOn(gamificationApi, 'leaderboard').mockRejectedValueOnce(new ApiError(500, 'X', 'Board failed')).mockResolvedValue(board([]));
    renderPage(<LeaderboardPage />);
    expect(document.querySelector('.animate-pulse')).toBeTruthy();
    expect(await screen.findByText(/Board failed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('No one is ranked yet')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('requests the monthly period with the chosen month', async () => {
    const spy = vi.spyOn(gamificationApi, 'leaderboard').mockResolvedValue(board([entry()]));
    renderPage(<LeaderboardPage />);
    await screen.findByText('Ravi Kumar');
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'monthly');
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ period: 'monthly', month: new Date().toISOString().slice(0, 7), page: 1 })));
  });

  it('asks a student to pick one of THEIR events for an event leaderboard', async () => {
    vi.spyOn(registrationsApi, 'mine').mockResolvedValue([
      { id: 'r1', status: 'confirmed', event: { id: 'ev1', title: 'Hack Night' } }, { id: 'r2', status: 'waitlisted', event: { id: 'ev2', title: 'Waitlisted Fest' } },
    ] as never);
    const spy = vi.spyOn(gamificationApi, 'leaderboard').mockResolvedValue(board([entry()]));
    renderPage(<LeaderboardPage />);
    await screen.findByText('Ravi Kumar');
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'event');
    expect(await screen.findByText('Choose an event')).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'Hack Night' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Waitlisted Fest' })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Event'), 'ev1');
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ period: 'event', eventId: 'ev1' })));
    expect(await screen.findByRole('columnheader', { name: 'College' })).toBeInTheDocument();
  });

  it('lets a platform admin pick a college and never queries without one', async () => {
    role = 'super_admin';
    vi.spyOn(collegesApi, 'list').mockResolvedValue({ data: [{ id: 'c1', name: 'Alpha College' }], meta: META(1) } as never);
    const spy = vi.spyOn(gamificationApi, 'leaderboard').mockResolvedValue(board([entry()]));
    renderPage(<LeaderboardPage />);
    expect(await screen.findByText('Choose a college')).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
    await userEvent.selectOptions(await screen.findByLabelText('College'), 'c1');
    await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ collegeId: 'c1', period: 'all_time' })));
  });

  it('lists staff events for an event leaderboard and explains how points are calculated', async () => {
    role = 'organizer';
    vi.spyOn(eventsApi, 'list').mockResolvedValue({ data: [{ id: 'ev9', title: 'Organiser Event' }], meta: META(1) } as never);
    vi.spyOn(gamificationApi, 'leaderboard').mockResolvedValue(board([entry()]));
    renderPage(<LeaderboardPage />);
    await screen.findByText('Ravi Kumar');
    await userEvent.click(screen.getByText('How points are calculated'));
    expect(screen.getByText(/Once per event, when staff verify your check-in/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Period'), 'event');
    expect(await screen.findByRole('option', { name: 'Organiser Event' })).toBeInTheDocument();
  });
});

describe('Points & badges administration', () => {
  beforeEach(() => { role = 'college_admin'; });

  it('edits a point rule and sends exactly the changed settings', async () => {
    vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule(), rule({ key: 'career_interview_completed', label: 'Mock interview completed', group: 'career', points: 15, maxPerUser: 5 })]);
    const update = vi.spyOn(gamificationApi, 'updateRule').mockResolvedValue(rule({ points: 25 }));
    renderPage(<GamificationAdmin />);
    const save = await screen.findByRole('button', { name: 'Save Verified event attendance' });
    expect(save).toBeDisabled(); // nothing changed yet
    const pts = screen.getAllByLabelText('Points')[0]!;
    await userEvent.clear(pts); await userEvent.type(pts, '25');
    await userEvent.type(screen.getAllByLabelText('Max per student')[0]!, '4');
    await userEvent.click(screen.getByLabelText('Verified event attendance active'));
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledWith('attendance_verified', { points: 25, active: false, maxPerUser: 4 }));
  });

  it('refuses invalid point values before calling the API', async () => {
    vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule()]);
    const update = vi.spyOn(gamificationApi, 'updateRule');
    renderPage(<GamificationAdmin />);
    const pts = await screen.findByLabelText('Points');
    for (const bad of ['-5', '1.5', 'abc', '5000', '']) {
      await userEvent.clear(pts); if (bad) await userEvent.type(pts, bad);
      expect(screen.getByRole('button', { name: 'Save Verified event attendance' }), bad).toBeDisabled();
    }
    expect(update).not.toHaveBeenCalled();
  });

  it('shows rule loading errors with retry', async () => {
    vi.spyOn(gamificationApi, 'rules').mockRejectedValueOnce(new ApiError(500, 'X', 'Rules failed')).mockResolvedValue([rule()]);
    renderPage(<GamificationAdmin />);
    expect(await screen.findByText(/Rules failed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Verified event attendance')).toBeInTheDocument();
  });

  const badge = (o: Record<string, unknown> = {}) => ({ id: 'b1', key: 'first-steps', name: 'First Steps', description: 'Attended your first event.', icon: 'calendar-check', active: true, isDefault: true, criteria: { metric: 'events_attended', threshold: 1 }, criteriaText: 'Attend 1 event (verified)', awardedCount: 4, ...o });

  it('lists badges with award counts and toggles them active/inactive', async () => {
    vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule()]);
    vi.spyOn(gamificationApi, 'badges').mockResolvedValue([badge(), badge({ id: 'b2', key: 'old', name: 'Old Badge', active: false, isDefault: false, awardedCount: 1 })] as never);
    const upd = vi.spyOn(gamificationApi, 'updateBadge').mockResolvedValue(badge({ active: false }) as never);
    renderPage(<GamificationAdmin />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Badges' }));
    expect(await screen.findByText(/awarded 4 times/)).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate First Steps' }));
    await waitFor(() => expect(upd).toHaveBeenCalledWith('b1', { active: false }));
    expect(screen.getByRole('button', { name: 'Activate Old Badge' })).toBeInTheDocument();
  });

  it('creates a badge with validated criteria and shows server errors', async () => {
    vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule()]);
    vi.spyOn(gamificationApi, 'badges').mockResolvedValue([badge()] as never);
    const create = vi.spyOn(gamificationApi, 'createBadge').mockRejectedValueOnce(new ApiError(409, 'BADGE_EXISTS', 'A badge with this name already exists in your college')).mockResolvedValue(badge({ id: 'b3' }) as never);
    renderPage(<GamificationAdmin />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Badges' }));
    await userEvent.click(await screen.findByRole('button', { name: /New badge/ }));
    const submit = screen.getByRole('button', { name: 'Create badge' });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Name'), 'Interview Pro');
    await userEvent.type(screen.getByLabelText('Description'), 'Finished three mock interviews.');
    await userEvent.selectOptions(screen.getByLabelText('Criteria'), 'activity_count');
    await userEvent.selectOptions(screen.getByLabelText('Counted activity'), 'career_interview_completed');
    await userEvent.clear(screen.getByLabelText('Threshold')); await userEvent.type(screen.getByLabelText('Threshold'), '3');
    await userEvent.click(submit);
    expect(await screen.findByText(/already exists/)).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith({ name: 'Interview Pro', description: 'Finished three mock interviews.', icon: 'award', criteria: { metric: 'activity_count', threshold: 3, ruleKey: 'career_interview_completed' } });
    await userEvent.click(submit);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps the counted-activity field out of criteria that do not use it', async () => {
    vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule()]);
    vi.spyOn(gamificationApi, 'badges').mockResolvedValue([]);
    const create = vi.spyOn(gamificationApi, 'createBadge').mockResolvedValue(badge() as never);
    renderPage(<GamificationAdmin />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Badges' }));
    await userEvent.click(await screen.findByRole('button', { name: /New badge/ }));
    expect(screen.queryByLabelText('Counted activity')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Name'), 'Big Scorer');
    await userEvent.type(screen.getByLabelText('Description'), 'Reached 1000 points.');
    await userEvent.clear(screen.getByLabelText('Threshold')); await userEvent.type(screen.getByLabelText('Threshold'), '1000');
    await userEvent.click(screen.getByRole('button', { name: 'Create badge' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ criteria: { metric: 'total_points', threshold: 1000 } })));
  });

  it('shows the award history with who/why, filters it, and handles empty/error', async () => {
    vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule()]);
    const awards = vi.spyOn(gamificationApi, 'awards').mockResolvedValueOnce({ data: [
      { id: 'a1', kind: 'points', title: 'Verified event attendance', points: 10, ruleKey: 'attendance_verified', badge: null, reason: 'Verified check-in at the event', eventId: 'ev1', awardedAt: '2026-11-21T10:00:00Z', student: { id: 'u2', name: 'Ravi Kumar', rollNumber: null } },
    ], meta: META(1, 1, 15) }).mockResolvedValueOnce({ data: [], meta: META(0, 1, 15) }).mockRejectedValue(new ApiError(500, 'X', 'Awards failed'));
    renderPage(<GamificationAdmin />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Award history' }));
    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    expect(screen.getByText('Verified check-in at the event')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Student name'), 'zzz');
    await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(await screen.findByText('No awards found')).toBeInTheDocument();
    expect(awards).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'zzz', page: 1 }));
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'badge');
    await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(await screen.findByText(/Awards failed/)).toBeInTheDocument();
  });

  it('reports totals, points by activity and badges awarded, with an audit link', async () => {
    vi.spyOn(gamificationApi, 'rules').mockResolvedValue([rule()]);
    vi.spyOn(gamificationApi, 'report').mockResolvedValue({
      totals: { pointsAwarded: 540, awards: 48, activeStudents: 20, students: 80, badgesAwarded: 12 },
      byRule: [{ ruleKey: 'attendance_verified', label: 'Verified event attendance', awards: 30, points: 300 }], badges: [{ key: 'first-steps', name: 'First Steps', awarded: 9 }], last30Days: [],
    });
    renderPage(<GamificationAdmin />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Reports' }));
    expect(await screen.findByText('540')).toBeInTheDocument();
    expect(screen.getByText('20 / 80')).toBeInTheDocument();
    expect(screen.getByText('300 pts · 30 awards')).toBeInTheDocument();
    expect(screen.getByText('First Steps').parentElement).toHaveTextContent('9');
    expect(screen.getByRole('link', { name: /Audit trail/ })).toHaveAttribute('href', '/app/audit?actionPrefix=gamification.');
  });
});
