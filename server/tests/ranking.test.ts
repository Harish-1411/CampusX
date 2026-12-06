import { describe, expect, it } from 'vitest';
import { DEFAULT_JUDGING_CRITERIA, weightedTotal, type Criterion } from '@campusx/shared';
import { collegeRanking, compareEntries, computeRanking, rankGroups, type RankSubmission } from '../src/modules/leaderboard/ranking';

const criteria: Criterion[] = DEFAULT_JUDGING_CRITERIA.map((c, i) => ({ id: `c${i + 1}`, ...c }));
const [INNOVATION, TECH] = ['c1', 'c2'];
const cfg = (o: Partial<{ minEvaluations: number; tieBreakCriterionIds: string[] }> = {}) => ({ criteria, minEvaluations: 0, tieBreakCriterionIds: [TECH!, INNOVATION!], ...o });

const evalOf = (judgeId: string, ...scores: number[]) => ({
  judgeId,
  total: weightedTotal(criteria, scores.map((score, i) => ({ criterionId: `c${i + 1}`, score }))),
  scores: scores.map((score, i) => ({ criterionId: `c${i + 1}`, score, maxScore: 10, weight: criteria[i]!.weight })),
});
const sub = (id: string, assigned: number, evaluations: ReturnType<typeof evalOf>[], extra: Partial<RankSubmission> = {}): RankSubmission => ({
  id, label: `Team ${id}`, submittedAt: new Date('2027-01-01T10:00:00Z'), assignedCount: assigned, evaluations, ...extra,
});
const round = (n: number) => Math.round(n * 10000) / 10000;

describe('score aggregation', () => {
  it('uses the MEAN of judge totals, so more judges never means a higher score', () => {
    const { ranked } = computeRanking([
      sub('A', 3, [evalOf('j1', 8, 8, 8, 8, 8), evalOf('j2', 8, 8, 8, 8, 8), evalOf('j3', 8, 8, 8, 8, 8)]),
      sub('B', 1, [evalOf('j1', 9, 9, 9, 9, 9)]),
    ], cfg());
    expect(ranked.map((r) => [r.submissionId, r.finalScore])).toEqual([['B', 90], ['A', 80]]);
  });

  it('averages disagreeing judges and exposes the per-criterion breakdown', () => {
    const { ranked } = computeRanking([sub('A', 2, [evalOf('j1', 10, 10, 10, 10, 10), evalOf('j2', 6, 4, 8, 6, 2)])], cfg());
    const e = ranked[0]!;
    expect(e.finalScore).toBe(round((100 + evalOf('x', 6, 4, 8, 6, 2).total) / 2));
    expect(e.criteria.find((c) => c.name === 'Innovation')).toMatchObject({ percent: 80, average: 20 });
    expect(e.criteria.find((c) => c.name === 'Presentation')).toMatchObject({ percent: 60, average: 9 });
    expect(e.judgeCount).toBe(2);
  });
});

describe('missing evaluations', () => {
  it('ranks only complete submissions and reports the rest as provisional with a reason', () => {
    const { ranked, provisional } = computeRanking([
      sub('done', 2, [evalOf('j1', 8, 8, 8, 8, 8), evalOf('j2', 8, 8, 8, 8, 8)]),
      sub('half', 2, [evalOf('j1', 10, 10, 10, 10, 10)]),
      sub('none', 2, []),
      sub('unassigned', 0, []),
    ], cfg());
    expect(ranked.map((r) => r.submissionId)).toEqual(['done']);
    expect(Object.fromEntries(provisional.map((p) => [p.submissionId, p.reason]))).toEqual({ half: 'awaiting_evaluations', none: 'awaiting_evaluations', unassigned: 'no_judges_assigned' });
    expect(provisional.find((p) => p.submissionId === 'half')).toMatchObject({ finalScore: 100, judgeCount: 1, assignedCount: 2 }); // visible, but not ranked
  });

  it('a "half-judged" perfect score cannot leapfrog fully judged teams', () => {
    const { ranked } = computeRanking([sub('full', 2, [evalOf('j1', 7, 7, 7, 7, 7), evalOf('j2', 7, 7, 7, 7, 7)]), sub('half', 2, [evalOf('j1', 10, 10, 10, 10, 10)])], cfg());
    expect(ranked.map((r) => r.submissionId)).toEqual(['full']);
  });

  it('honours minEvaluations (capped by the number of assigned judges)', () => {
    const subs = [sub('A', 3, [evalOf('j1', 8, 8, 8, 8, 8), evalOf('j2', 8, 8, 8, 8, 8)]), sub('B', 3, [evalOf('j1', 9, 9, 9, 9, 9)]), sub('C', 1, [evalOf('j1', 5, 5, 5, 5, 5)])];
    expect(computeRanking(subs, cfg({ minEvaluations: 2 })).ranked.map((r) => r.submissionId)).toEqual(['A', 'C']); // C has only 1 judge, so 1 is enough
    expect(computeRanking(subs, cfg({ minEvaluations: 1 })).ranked.map((r) => r.submissionId)).toEqual(['B', 'A', 'C']);
    expect(computeRanking(subs, cfg()).ranked.map((r) => r.submissionId)).toEqual(['C']); // default: all assigned judges required
  });

  it('returns an empty leaderboard when nothing has been evaluated', () => {
    expect(computeRanking([], cfg())).toEqual({ ranked: [], provisional: [] });
    expect(computeRanking([sub('A', 1, [])], cfg()).ranked).toEqual([]);
  });
});

describe('tie-breaking', () => {
  const same = (id: string, tech: number, innov: number, at = '2027-01-01T10:00:00Z') =>
    // Both entries total exactly 70 but distribute points differently (innovation 25% vs technical 25%)
    sub(id, 1, [evalOf('j1', innov, tech, 7, 7, 7)], { submittedAt: new Date(at) });

  it('breaks a score tie by the first tie-break criterion (Technical Implementation)', () => {
    const { ranked } = computeRanking([same('lowTech', 6, 8), same('highTech', 8, 6)], cfg());
    expect(ranked.map((r) => [r.submissionId, r.rank, r.isTie])).toEqual([['highTech', 1, false], ['lowTech', 2, false]]);
    expect(ranked[0]!.finalScore).toBe(ranked[1]!.finalScore);
    expect(ranked[0]!.tieBreakTrace.join()).toMatch(/Ranked above Team lowTech.*Technical Implementation/);
    expect(ranked[1]!.tieBreakTrace.join()).toMatch(/Ranked below Team highTech/);
  });

  it('falls through to the next criterion, then to the earlier submission', () => {
    // identical technical %, so Innovation decides
    const r1 = computeRanking([sub('x', 1, [evalOf('j1', 5, 7, 8, 7, 7)]), sub('y', 1, [evalOf('j1', 7, 7, 5.5, 7, 7)])], cfg({ tieBreakCriterionIds: [TECH!, INNOVATION!] }));
    expect(r1.ranked[0]!.finalScore).toBe(r1.ranked[1]!.finalScore);
    expect(r1.ranked.map((r) => r.submissionId)).toEqual(['y', 'x']);
    // everything equal except time
    const r2 = computeRanking([same('late', 7, 7, '2027-01-01T12:00:00Z'), same('early', 7, 7, '2027-01-01T09:00:00Z')], cfg());
    expect(r2.ranked.map((r) => [r.submissionId, r.rank, r.isTie])).toEqual([['early', 1, false], ['late', 2, false]]);
    expect(r2.ranked[0]!.tieBreakTrace.join()).toMatch(/earlier final submission/);
  });

  it('shares a rank when every criterion and the submission time are equal, then skips ranks (1, 2, 2, 4)', () => {
    const { ranked } = computeRanking([
      sub('top', 1, [evalOf('j1', 10, 10, 10, 10, 10)]),
      sub('t1', 1, [evalOf('j1', 8, 8, 8, 8, 8)]),
      sub('t2', 1, [evalOf('j1', 8, 8, 8, 8, 8)]),
      sub('last', 1, [evalOf('j1', 5, 5, 5, 5, 5)]),
    ], cfg());
    expect(ranked.map((r) => [r.submissionId, r.rank, r.isTie])).toEqual([['top', 1, false], ['t1', 2, true], ['t2', 2, true], ['last', 4, false]]);
    expect(ranked[1]!.tieBreakTrace.join()).toMatch(/Tied with/);
  });

  it('is deterministic regardless of input order', () => {
    const subs = [same('a', 6, 8), same('b', 8, 6), same('c', 7, 7), sub('d', 1, [evalOf('j1', 9, 9, 9, 9, 9)])];
    const forward = computeRanking(subs, cfg()).ranked.map((r) => r.submissionId);
    const backward = computeRanking([...subs].reverse(), cfg()).ranked.map((r) => r.submissionId);
    expect(backward).toEqual(forward);
  });

  it('compareEntries ignores criteria that are missing or equal', () => {
    const a = { finalScore: 50, submittedAt: new Date(1), criteria: [{ criterionId: 'c2', name: 'T', weight: 25, average: 1, percent: 70 }] };
    const b = { ...a, criteria: [{ criterionId: 'c2', name: 'T', weight: 25, average: 1, percent: 70 }] };
    expect(compareEntries(a, b, ['c2', 'nonexistent']).cmp).toBe(0);
  });
});

describe('category and college rankings', () => {
  const subs = [
    sub('a', 1, [evalOf('j', 9, 9, 9, 9, 9)], { category: 'Health', collegeId: 'c-1', collegeName: 'Alpha College' }),
    sub('b', 1, [evalOf('j', 8, 8, 8, 8, 8)], { category: 'Education', collegeId: 'c-2', collegeName: 'Beta College' }),
    sub('c', 1, [evalOf('j', 7, 7, 7, 7, 7)], { category: 'Health', collegeId: 'c-2', collegeName: 'Beta College' }),
    sub('d', 1, [evalOf('j', 6, 6, 6, 6, 6)], { category: 'Health', collegeId: 'c-1', collegeName: 'Alpha College' }),
    sub('e', 1, [evalOf('j', 9.5, 9.5, 9.5, 9.5, 9.5)], { category: null, collegeId: null }),
  ];
  const { ranked } = computeRanking(subs, cfg());

  it('re-ranks inside each category', () => {
    const groups = rankGroups(ranked, (e) => e.category, [TECH!]);
    expect(Object.keys(groups).sort()).toEqual(['Education', 'Health']);
    expect(groups.Health!.map((e) => [e.submissionId, e.rank])).toEqual([['a', 1], ['c', 2], ['d', 3]]);
    expect(groups.Education!.map((e) => [e.submissionId, e.rank])).toEqual([['b', 1]]);
    expect(ranked.find((e) => e.submissionId === 'c')!.rank).toBe(4); // overall rank is untouched
  });

  it('ranks colleges by their best team, using the average as the tie-break', () => {
    const colleges = collegeRanking(ranked);
    expect(colleges.map((c) => [c.collegeName, c.rank, c.bestScore, c.teamCount])).toEqual([['Alpha College', 1, 90, 2], ['Beta College', 2, 80, 2]]);
    expect(colleges[0]!.averageScore).toBe(75);
    const tied = collegeRanking(computeRanking([
      sub('p', 1, [evalOf('j', 8, 8, 8, 8, 8)], { collegeId: 'x', collegeName: 'X' }), sub('q', 1, [evalOf('j', 8, 8, 8, 8, 8)], { collegeId: 'y', collegeName: 'Y' }),
    ], cfg()).ranked);
    expect(tied.map((c) => c.rank)).toEqual([1, 1]);
  });
});
