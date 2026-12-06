import { describe, expect, it } from 'vitest';
import { DEFAULT_JUDGING_CRITERIA, round4, validateCriteria, validateScores, weightedTotal, type Criterion } from '@campusx/shared';

const criteria: Criterion[] = DEFAULT_JUDGING_CRITERIA.map((c, i) => ({ id: `c${i + 1}`, ...c }));
const scoresOf = (...v: number[]) => v.map((score, i) => ({ criterionId: `c${i + 1}`, score }));

describe('default judging criteria', () => {
  it('match the specification and add up to 100%', () => {
    expect(DEFAULT_JUDGING_CRITERIA.map((c) => [c.name, c.weight])).toEqual([
      ['Innovation', 25], ['Technical Implementation', 25], ['Problem Solving', 20], ['User Experience', 15], ['Presentation', 15],
    ]);
    expect(validateCriteria([...DEFAULT_JUDGING_CRITERIA])).toEqual([]);
  });
});

describe('validateCriteria', () => {
  it.each([
    ['empty', [], /at least one/i],
    ['weights not summing to 100', [{ name: 'A', weight: 60, maxScore: 10 }, { name: 'B', weight: 30, maxScore: 10 }], /add up to 100%.*90%/],
    ['weights over 100', [{ name: 'A', weight: 70, maxScore: 10 }, { name: 'B', weight: 50, maxScore: 10 }], /120%/],
    ['duplicate names (case-insensitive)', [{ name: 'A', weight: 50, maxScore: 10 }, { name: 'a', weight: 50, maxScore: 10 }], /duplicate/i],
    ['zero weight', [{ name: 'A', weight: 0, maxScore: 10 }, { name: 'B', weight: 100, maxScore: 10 }], /weight must be/],
    ['bad max score', [{ name: 'A', weight: 100, maxScore: 0 }], /maximum score/],
    ['blank name', [{ name: ' ', weight: 100, maxScore: 10 }], /needs a name/],
  ])('rejects %s', (_n, input, re) => {
    expect(validateCriteria(input as any).join('|')).toMatch(re as RegExp);
  });
  it('accepts decimal weights that add up exactly', () => {
    expect(validateCriteria([{ name: 'A', weight: 33.33, maxScore: 5 }, { name: 'B', weight: 33.33, maxScore: 5 }, { name: 'C', weight: 33.34, maxScore: 5 }])).toEqual([]);
  });
});

describe('weightedTotal', () => {
  it('computes the weighted percentage using each criterion\'s own maximum', () => {
    // 8/10*25 + 7/10*25 + 9/10*20 + 6/10*15 + 10/10*15 = 20 + 17.5 + 18 + 9 + 15
    expect(weightedTotal(criteria, scoresOf(8, 7, 9, 6, 10))).toBe(79.5);
    expect(weightedTotal(criteria, scoresOf(10, 10, 10, 10, 10))).toBe(100);
    expect(weightedTotal(criteria, scoresOf(0, 0, 0, 0, 0))).toBe(0);
  });
  it('handles criteria with different maximum scores', () => {
    const mixed: Criterion[] = [{ id: 'a', name: 'A', weight: 60, maxScore: 5 }, { id: 'b', name: 'B', weight: 40, maxScore: 100 }];
    expect(weightedTotal(mixed, [{ criterionId: 'a', score: 4 }, { criterionId: 'b', score: 50 }])).toBe(68); // 48 + 20
  });
  it('is free of floating point noise', () => {
    const c: Criterion[] = [{ id: 'a', name: 'A', weight: 33.33, maxScore: 10 }, { id: 'b', name: 'B', weight: 66.67, maxScore: 10 }];
    expect(weightedTotal(c, [{ criterionId: 'a', score: 7.1 }, { criterionId: 'b', score: 8.3 }])).toBe(round4(0.71 * 33.33 + 0.83 * 66.67));
    expect(weightedTotal(criteria, scoresOf(7.7, 7.7, 7.7, 7.7, 7.7))).toBe(77);
  });
  it('counts unscored criteria as zero (drafts)', () => {
    expect(weightedTotal(criteria, scoresOf(10))).toBe(25);
  });
});

describe('validateScores', () => {
  it('accepts a complete, in-range evaluation', () => {
    expect(validateScores(criteria, scoresOf(8, 7, 9, 6, 10), { requireAll: true })).toEqual([]);
    expect(validateScores(criteria, scoresOf(0, 10, 5.25, 6, 10), { requireAll: true })).toEqual([]);
  });
  it('rejects scores above the maximum or below zero', () => {
    expect(validateScores(criteria, scoresOf(11, 7, 9, 6, 10), { requireAll: true }).join()).toMatch(/Innovation: score must be between 0 and 10/);
    expect(validateScores(criteria, scoresOf(-1, 7, 9, 6, 10), { requireAll: true })).toHaveLength(1);
  });
  it('rejects NaN, Infinity, strings and too many decimals', () => {
    expect(validateScores(criteria, scoresOf(NaN, 7, 9, 6, 10), { requireAll: true })).toHaveLength(1);
    expect(validateScores(criteria, scoresOf(Infinity, 7, 9, 6, 10), { requireAll: true })).toHaveLength(1);
    expect(validateScores(criteria, [{ criterionId: 'c1', score: '8' as any }], { requireAll: false })).toHaveLength(1);
    expect(validateScores(criteria, scoresOf(7.123), { requireAll: false }).join()).toMatch(/2 decimal/);
  });
  it('rejects unknown and duplicate criteria', () => {
    expect(validateScores(criteria, [{ criterionId: 'zzz', score: 5 }], { requireAll: false }).join()).toMatch(/Unknown criterion/);
    expect(validateScores(criteria, [{ criterionId: 'c1', score: 5 }, { criterionId: 'c1', score: 6 }], { requireAll: false }).join()).toMatch(/more than once/);
  });
  it('demands every criterion only for final evaluations', () => {
    expect(validateScores(criteria, scoresOf(8, 7), { requireAll: false })).toEqual([]);
    expect(validateScores(criteria, scoresOf(8, 7), { requireAll: true })).toHaveLength(3);
  });
});
