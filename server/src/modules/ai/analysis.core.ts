import type { AtsReport, CareerRoleId, LanguageSuggestion, ResumeExtraction, ResumeStructure } from '@campusx/shared';
import type { AnalysisAi } from './schemas';
import { completenessScore, computeAts } from './scoring';
import { detectInjection, extractContacts, normalizeForSearch, sourceContains } from './security';
import { parseResume } from './structure';
import { canonicalSkill, skillPresent } from './taxonomy';

export interface AnalysisResult {
  extracted: ResumeExtraction;
  structure: ResumeStructure;
  completenessScore: number;
  ats: AtsReport;
  missingInformation: string[];
  languageSuggestions: LanguageSuggestion[];
  formattingRecommendations: string[];
  skillsCount: number;
  injectionSuspected: boolean;
  /** How many AI-claimed items were discarded because they do not appear in the resume text. */
  droppedUngrounded: number;
}

const uniqBy = <T>(items: T[], key: (t: T) => string) => { const seen = new Set<string>(); return items.filter((i) => { const k = key(i); if (!k || seen.has(k)) return false; seen.add(k); return true; }); };
const dedupeText = (items: string[], max: number) => uniqBy(items, (s) => s.toLowerCase().slice(0, 48)).slice(0, max);

/**
 * "Never fabricate": the AI proposes, the resume disposes. Every entity the model reports (name, institution, employer,
 * project, certification, skill, quoted snippet) must literally appear in the resume text or it is discarded.
 * Contact details never come from the AI at all; they are read locally from the text.
 */
export function groundExtraction(ai: AnalysisAi, text: string): { extracted: ResumeExtraction; dropped: number } {
  const norm = normalizeForSearch(text);
  const has = (s: string | null | undefined): s is string => !!s && sourceContains(norm, s);
  const keep = (s: string | null | undefined) => (has(s) ? s : null);
  let dropped = 0;
  const gate = <T>(items: T[], ok: (t: T) => boolean) => items.filter((i) => { const good = ok(i); if (!good) dropped++; return good; });
  const contacts = extractContacts(text);
  const parsed = parseResume(text);

  // De-duplicate by canonical identity ("ReactJS" = "React") but keep the student's own wording for display.
  const skillList = (names: string[]) => uniqBy(gate(names, (n) => skillPresent(text, n) || has(n)).map((n) => n.trim()), (n) => canonicalSkill(n).key);

  const exp = (e: AnalysisAi['experience'][number]) => ({ title: e.title, organization: keep(e.organization), period: keep(e.period), highlights: e.highlights });
  const experience = gate(ai.experience, (e) => has(e.title) || has(e.organization)).map(exp);
  const internships = gate(ai.internships, (e) => has(e.title) || has(e.organization)).map(exp);

  // Evaluate every gate BEFORE reading `dropped`, so the count is complete.
  const education = gate(ai.education, (e) => has(e.institution)).map((e) => ({ institution: e.institution, degree: keep(e.degree), field: keep(e.field), period: keep(e.period), grade: keep(e.grade) }));
  const technical = skillList(ai.skills.technical);
  const soft = skillList(ai.skills.soft);
  const projects = gate(ai.projects, (p) => has(p.name)).map((p) => ({ name: p.name, description: p.description, technologies: skillList(p.technologies), highlights: p.highlights }));
  const certifications = gate(ai.certifications, (c) => has(c.name)).map((c) => ({ name: c.name, issuer: keep(c.issuer), year: keep(c.year) }));

  return {
    dropped,
    extracted: {
      personal: { name: keep(ai.name), email: contacts.emails[0] ?? null, phone: contacts.phones[0] ?? null, location: keep(ai.location), links: contacts.links },
      summary: parsed.sections.summary?.length ? ai.summary : null,
      education, skills: { technical, soft }, experience, internships, projects, certifications,
    },
  };
}

export function buildAnalysisResult(input: { text: string; pageCount: number | null; hasTables: boolean; ai: AnalysisAi; targetRole: CareerRoleId | 'general'; extraSuspicion?: boolean }): AnalysisResult {
  const { text } = input;
  const parsed = parseResume(text, { pageCount: input.pageCount });
  const { extracted, dropped } = groundExtraction(input.ai, text);
  const completeness = completenessScore(extracted, parsed.structure);
  const core = computeAts({ text, parsed, extracted, targetRole: input.targetRole, ratings: input.ai.quality, hasTables: input.hasTables });

  const weakest = [...core.categories].sort((a, b) => a.score - b.score).filter((c) => c.score < 60).slice(0, 3);
  const weaknesses = dedupeText([...input.ai.weaknesses, ...weakest.map((c) => `${c.label} scored ${c.score}/100: ${c.notes[0] ?? 'needs attention.'}`)], 10);
  const suggestions = dedupeText([
    ...input.ai.atsSuggestions,
    ...(core.missingKeywords.length ? [`If you genuinely have these skills, list them where they apply: ${core.missingKeywords.slice(0, 6).join(', ')}.`] : []),
  ], 10);
  const injection = detectInjection(text);

  const ats: AtsReport = {
    overall: core.overall, categories: core.categories,
    strengths: dedupeText(input.ai.strengths, 8), weaknesses, suggestions,
    matchedKeywords: core.matchedKeywords, missingKeywords: core.missingKeywords,
    actionPlan: input.ai.actionPlan, disclaimer: core.disclaimer,
  };

  const norm = normalizeForSearch(text);
  return {
    extracted, structure: parsed.structure, completenessScore: completeness.score, ats,
    missingInformation: dedupeText([...completeness.missing, ...input.ai.missingInformation], 12),
    languageSuggestions: input.ai.languageSuggestions.filter((s) => sourceContains(norm, s.original)).slice(0, 10),
    formattingRecommendations: dedupeText([...(input.hasTables ? ['Replace tables with a simple single-column layout.'] : []), ...input.ai.formattingRecommendations], 8),
    skillsCount: extracted.skills.technical.length + extracted.skills.soft.length,
    injectionSuspected: injection.suspected || !!input.extraSuspicion,
    droppedUngrounded: dropped,
  };
}
