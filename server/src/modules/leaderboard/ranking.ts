import { round4, type Criterion } from '@campusx/shared';

/**
 * Pure ranking engine (no database access), so every rule can be unit-tested.
 *
 *  - Only FINALIZED evaluations are passed in; drafts never influence a ranking.
 *  - A submission's score is the MEAN of its judges' weighted totals (not the sum), so a submission
 *    judged by 3 judges is never advantaged over one judged by 2.
 *  - A submission is ranked only when it is "complete": every assigned judge has finalized, or at least
 *    `minEvaluations` have (when configured). Everything else is reported as provisional with the reason.
 *  - Ties on the final score are broken by (1) the average percentage on each tie-break criterion in
 *    priority order, then (2) the EARLIER latest-submission time. Entries still equal share a rank
 *    ("1, 2, 2, 4") and are flagged `isTie`.
 */
export interface RankEval {
  judgeId: string;
  total: number;
  scores: { criterionId: string; score: number; maxScore: number; weight: number }[];
}

export interface RankSubmission {
  id: string;
  label: string;
  submittedAt: Date;
  assignedCount: number;
  evaluations: RankEval[];
  category?: string | null;
  collegeId?: string | null;
  collegeName?: string | null;
}

export interface RankConfig {
  criteria: Criterion[];
  minEvaluations: number;
  tieBreakCriterionIds: string[];
}

export interface CriterionResult {
  criterionId: string;
  name: string;
  weight: number;
  /** Average points contributed to the 0-100 total. */
  average: number;
  /** Average score as a percentage of the criterion maximum. */
  percent: number;
}

export interface RankedEntry {
  submissionId: string;
  label: string;
  rank: number;
  isTie: boolean;
  finalScore: number;
  judgeCount: number;
  assignedCount: number;
  criteria: CriterionResult[];
  tieBreakTrace: string[];
  submittedAt: Date;
  category: string | null;
  collegeId: string | null;
  collegeName: string | null;
}

export interface ProvisionalEntry {
  submissionId: string;
  label: string;
  finalScore: number | null;
  judgeCount: number;
  assignedCount: number;
  reason: 'no_judges_assigned' | 'awaiting_evaluations' | 'below_minimum';
}

const mean = (xs: number[]) => (xs.length ? round4(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

function summarise(sub: RankSubmission, criteria: Criterion[]) {
  const finalScore = mean(sub.evaluations.map((e) => e.total));
  const results: CriterionResult[] = criteria.map((c) => {
    const rows = sub.evaluations.map((e) => e.scores.find((s) => s.criterionId === c.id)).filter(Boolean) as RankEval['scores'];
    return {
      criterionId: c.id, name: c.name, weight: c.weight,
      average: mean(rows.map((r) => (r.score / r.maxScore) * r.weight)),
      percent: mean(rows.map((r) => (r.score / r.maxScore) * 100)),
    };
  });
  return { finalScore, results };
}

interface Comparable {
  finalScore: number;
  criteria: CriterionResult[];
  submittedAt: Date;
}

/** -1: a ranks above b, 1: b above a, 0: still tied. `reason` explains tie-break decisions. */
export function compareEntries(a: Comparable, b: Comparable, tieBreakIds: string[]): { cmp: -1 | 0 | 1; reason?: string } {
  if (a.finalScore !== b.finalScore) return { cmp: a.finalScore > b.finalScore ? -1 : 1 };
  for (const id of tieBreakIds) {
    const ca = a.criteria.find((c) => c.criterionId === id);
    const cb = b.criteria.find((c) => c.criterionId === id);
    if (!ca || !cb || ca.percent === cb.percent) continue;
    return { cmp: ca.percent > cb.percent ? -1 : 1, reason: `${ca.name} (${Math.max(ca.percent, cb.percent)}% vs ${Math.min(ca.percent, cb.percent)}%)` };
  }
  const ta = a.submittedAt.getTime();
  const tb = b.submittedAt.getTime();
  if (ta !== tb) return { cmp: ta < tb ? -1 : 1, reason: 'earlier final submission' };
  return { cmp: 0 };
}

/** Assigns competition ranks (1, 2, 2, 4) to entries that are already sorted best-first. */
function assignRanks<T extends Comparable & { rank: number; isTie: boolean; tieBreakTrace: string[]; label: string }>(sorted: T[], tieBreakIds: string[]) {
  sorted.forEach((entry, i) => {
    entry.rank = i + 1;
    entry.isTie = false;
    entry.tieBreakTrace = [];
    if (i === 0) return;
    const prev = sorted[i - 1]!;
    const { cmp, reason } = compareEntries(prev, entry, tieBreakIds);
    if (cmp === 0) {
      entry.rank = prev.rank;
      entry.isTie = prev.isTie = true;
      entry.tieBreakTrace.push(`Tied with ${prev.label} on every criterion and submission time`);
      prev.tieBreakTrace.push(`Tied with ${entry.label} on every criterion and submission time`);
    } else if (reason && prev.finalScore === entry.finalScore) {
      prev.tieBreakTrace.push(`Ranked above ${entry.label} on equal score, decided by ${reason}`);
      entry.tieBreakTrace.push(`Ranked below ${prev.label} on equal score, decided by ${reason}`);
    }
  });
}

export function computeRanking(subs: RankSubmission[], cfg: RankConfig): { ranked: RankedEntry[]; provisional: ProvisionalEntry[] } {
  const ranked: RankedEntry[] = [];
  const provisional: ProvisionalEntry[] = [];

  for (const sub of subs) {
    const evalCount = sub.evaluations.length;
    const required = cfg.minEvaluations > 0 ? Math.min(cfg.minEvaluations, sub.assignedCount) : sub.assignedCount;
    const complete = sub.assignedCount > 0 && evalCount >= Math.max(1, required);
    if (!complete) {
      provisional.push({
        submissionId: sub.id, label: sub.label, judgeCount: evalCount, assignedCount: sub.assignedCount,
        finalScore: evalCount ? summarise(sub, cfg.criteria).finalScore : null,
        reason: sub.assignedCount === 0 ? 'no_judges_assigned' : evalCount === 0 ? 'awaiting_evaluations' : evalCount < required ? 'awaiting_evaluations' : 'below_minimum',
      });
      continue;
    }
    const { finalScore, results } = summarise(sub, cfg.criteria);
    ranked.push({
      submissionId: sub.id, label: sub.label, rank: 0, isTie: false, finalScore, judgeCount: evalCount, assignedCount: sub.assignedCount,
      criteria: results, tieBreakTrace: [], submittedAt: sub.submittedAt, category: sub.category ?? null, collegeId: sub.collegeId ?? null, collegeName: sub.collegeName ?? null,
    });
  }

  ranked.sort((a, b) => compareEntries(a, b, cfg.tieBreakCriterionIds).cmp || a.label.localeCompare(b.label));
  assignRanks(ranked, cfg.tieBreakCriterionIds);
  return { ranked, provisional };
}

/** Re-ranks the (already ranked) entries inside each group, e.g. per theme. Order and tie rules are identical. */
export function rankGroups(ranked: RankedEntry[], keyOf: (e: RankedEntry) => string | null, tieBreakIds: string[]): Record<string, RankedEntry[]> {
  const groups: Record<string, RankedEntry[]> = {};
  for (const e of ranked) {
    const key = keyOf(e);
    if (!key) continue;
    (groups[key] ??= []).push({ ...e, tieBreakTrace: [] });
  }
  for (const list of Object.values(groups)) assignRanks(list, tieBreakIds);
  return groups;
}

export interface CollegeRank {
  collegeId: string;
  collegeName: string | null;
  rank: number;
  bestScore: number;
  averageScore: number;
  teamCount: number;
  bestSubmissionId: string;
}

/** Colleges are ranked by their best team; ties are broken by the average score of all their ranked teams. */
export function collegeRanking(ranked: RankedEntry[]): CollegeRank[] {
  const by = new Map<string, RankedEntry[]>();
  for (const e of ranked) if (e.collegeId) by.set(e.collegeId, [...(by.get(e.collegeId) ?? []), e]);
  const rows = [...by.entries()].map(([collegeId, list]) => {
    const best = list.reduce((a, b) => (b.finalScore > a.finalScore ? b : a));
    return { collegeId, collegeName: best.collegeName, bestScore: best.finalScore, averageScore: mean(list.map((x) => x.finalScore)), teamCount: list.length, bestSubmissionId: best.submissionId, rank: 0 };
  });
  rows.sort((a, b) => b.bestScore - a.bestScore || b.averageScore - a.averageScore || (a.collegeName ?? '').localeCompare(b.collegeName ?? ''));
  rows.forEach((r, i) => {
    const p = rows[i - 1];
    r.rank = p && p.bestScore === r.bestScore && p.averageScore === r.averageScore ? p.rank : i + 1;
  });
  return rows;
}
