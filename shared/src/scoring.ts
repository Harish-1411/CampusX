/**
 * Scoring rules shared by the server (authoritative) and the client (live preview).
 * All arithmetic is rounded to 4 decimals so that comparisons and ties are never decided by float noise.
 */
export interface Criterion {
  id: string;
  name: string;
  weight: number;
  maxScore: number;
}
export interface ScoreInput {
  criterionId: string;
  score: number;
  comment?: string;
}

export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10_000) / 10_000;
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const hasAtMost2Decimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/** Criteria are valid when names are unique, weights are positive and sum to exactly 100. */
export function validateCriteria(criteria: { name: string; weight: number; maxScore: number }[]): string[] {
  const errors: string[] = [];
  if (criteria.length === 0) return ['Add at least one judging criterion'];
  const names = new Set<string>();
  for (const c of criteria) {
    const key = c.name.trim().toLowerCase();
    if (!key) errors.push('Every criterion needs a name');
    else if (names.has(key)) errors.push(`Duplicate criterion name: ${c.name}`);
    names.add(key);
    if (!(c.weight > 0 && c.weight <= 100) || !hasAtMost2Decimals(c.weight)) errors.push(`${c.name || 'Criterion'}: weight must be between 0 and 100 (max 2 decimals)`);
    if (!(c.maxScore >= 1 && c.maxScore <= 1000)) errors.push(`${c.name || 'Criterion'}: maximum score must be between 1 and 1000`);
  }
  const total = round2(criteria.reduce((a, c) => a + c.weight, 0));
  if (total !== 100) errors.push(`Weights must add up to 100% (currently ${total}%)`);
  return errors;
}

/** Validates scores against the configured criteria. Drafts may be partial; final evaluations must be complete. */
export function validateScores(criteria: Criterion[], scores: ScoreInput[], opts: { requireAll: boolean }): string[] {
  const errors: string[] = [];
  const byId = new Map(criteria.map((c) => [c.id, c]));
  const seen = new Set<string>();
  for (const s of scores) {
    const c = byId.get(s.criterionId);
    if (!c) { errors.push('Unknown criterion in scores'); continue; }
    if (seen.has(s.criterionId)) { errors.push(`${c.name}: scored more than once`); continue; }
    seen.add(s.criterionId);
    if (typeof s.score !== 'number' || !Number.isFinite(s.score)) errors.push(`${c.name}: score must be a number`);
    else if (s.score < 0 || s.score > c.maxScore) errors.push(`${c.name}: score must be between 0 and ${c.maxScore}`);
    else if (!hasAtMost2Decimals(s.score)) errors.push(`${c.name}: use at most 2 decimal places`);
  }
  if (opts.requireAll) for (const c of criteria) if (!seen.has(c.id)) errors.push(`${c.name}: a score is required`);
  return errors;
}

/** Contribution of one score to the 0-100 total. */
export const contribution = (c: { weight: number; maxScore: number }, score: number) => (score / c.maxScore) * c.weight;

/** Weighted total on a 0-100 scale. Unscored criteria count as 0 (use `validateScores` to demand completeness). */
export function weightedTotal(criteria: Criterion[], scores: Pick<ScoreInput, 'criterionId' | 'score'>[]): number {
  const byId = new Map(scores.map((s) => [s.criterionId, s.score]));
  return round4(criteria.reduce((sum, c) => sum + contribution(c, byId.get(c.id) ?? 0), 0));
}
