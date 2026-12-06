import { ATS_DISCLAIMER, type AtsCategory, type AtsReport, type CareerRoleId, type ResumeExtraction, type ResumeStructure } from '@campusx/shared';
import type { ParsedResume } from './structure';
import { matchRoleSkills, roleSkills, weightedCoverage } from './taxonomy';

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(n)));

/** AI judgements (0-100) of things a script cannot measure. Everything else in the score is computed from the resume. */
export interface QualityRatings { experience: number | null; projects: number | null; relevance: number | null }

export const ATS_LABELS = {
  structure: 'Structure & sections', keywords: 'Role keywords', skills: 'Technical skills', education: 'Education', experience: 'Work experience',
  projects: 'Project descriptions', certifications: 'Certifications', formatting: 'Formatting compatibility', relevance: 'Role relevance',
} as const;

export const ATS_WEIGHTS = {
  structure: 12, keywords: 18, skills: 14, education: 8, experience: 12, projects: 12, certifications: 4, formatting: 10, relevance: 10,
} as const;

// ---------------------------------------------------------------------------
// Completeness (how much of a standard resume is present)
// ---------------------------------------------------------------------------
export function completenessScore(x: ResumeExtraction, s: ResumeStructure): { score: number; missing: string[] } {
  const missing: string[] = [];
  let score = 0;
  const add = (pts: number, ok: boolean, msg: string) => { if (ok) score += pts; else missing.push(msg); };

  add(5, !!x.personal.name, 'Your full name was not clearly found at the top of the resume.');
  add(5, s.hasEmail, 'No email address found.');
  add(5, s.hasPhone, 'No phone number found.');
  add(5, s.hasLinks, 'No profile links (LinkedIn, GitHub or portfolio) found.');
  add(5, !!x.summary, 'No professional summary or objective.');
  const edu = x.education.find((e) => e.institution && e.degree);
  if (edu) score += 15; else if (x.education.length) { score += 8; missing.push('Your education entry is missing a degree or qualification name.'); } else missing.push('No education section found.');
  const tech = x.skills.technical.length;
  score += Math.min(15, tech * 1.5);
  if (tech < 8) missing.push(tech === 0 ? 'No technical skills listed.' : `Only ${tech} technical skill${tech === 1 ? '' : 's'} listed; most resumes list 8 or more relevant ones.`);
  const work = x.experience.length + x.internships.length;
  add(15, work > 0, 'No work or internship experience found. If you have none yet, strong projects and certifications can compensate.');
  if (x.projects.length >= 2) score += 15; else if (x.projects.length === 1) { score += 8; missing.push('Only one project listed; two or three strengthen a student resume.'); } else missing.push('No projects section found.');
  add(5, x.certifications.length > 0, 'No certifications or courses listed.');
  score += Math.min(10, s.quantifiedBulletCount * 2.5);
  if (s.quantifiedBulletCount < 3) missing.push('Few measurable results (numbers, percentages, scale). Quantify your impact where you honestly can.');
  return { score: clamp(score), missing };
}

// ---------------------------------------------------------------------------
// ATS estimate
// ---------------------------------------------------------------------------
export interface AtsInput {
  text: string;
  parsed: ParsedResume;
  extracted: ResumeExtraction;
  targetRole: CareerRoleId | 'general';
  ratings: QualityRatings;
  hasTables: boolean;
}

export function computeAts(i: AtsInput): Pick<AtsReport, 'overall' | 'categories' | 'matchedKeywords' | 'missingKeywords' | 'disclaimer'> {
  const { extracted: x, parsed: p } = i;
  const s = p.structure;
  const cats: AtsCategory[] = [];
  const push = (key: keyof typeof ATS_WEIGHTS, score: number, notes: string[]) => cats.push({ key, label: ATS_LABELS[key], score: clamp(score), weight: ATS_WEIGHTS[key], notes: notes.length ? notes : ['No issues found in this area.'] });

  // Role vocabulary coverage (computed against the resume text itself).
  const role = i.targetRole === 'general' ? null : i.targetRole;
  const { matched, missing } = role ? matchRoleSkills(i.text, role) : { matched: [], missing: [] };
  const techCoverage = role ? weightedCoverage(matched, roleSkills(role), 'technical') : null;

  // 1. Structure & section completeness
  const hasWork = !!(p.sections.experience?.length || p.sections.projects?.length);
  const coreChecks = [!!p.sections.education, !!p.sections.skills, hasWork, s.hasEmail && s.hasPhone];
  const structureNotes: string[] = [];
  if (!p.sections.education) structureNotes.push('No clearly labelled Education section was detected.');
  if (!p.sections.skills) structureNotes.push('No clearly labelled Skills section was detected.');
  if (!hasWork) structureNotes.push('No Experience or Projects section was detected.');
  if (!(s.hasEmail && s.hasPhone)) structureNotes.push('Email and phone number should both be readable as plain text.');
  if (p.noiseRatio > 0.15) structureNotes.push('Many lines contain mostly symbols, which suggests a layout that parsers read poorly.');
  push('structure', (coreChecks.filter(Boolean).length / coreChecks.length) * 100 - (p.noiseRatio > 0.15 ? 10 : 0), structureNotes.length ? structureNotes : ['All core sections were recognised.']);

  // 2. Keywords
  const techCount = x.skills.technical.length;
  const kwScore = techCoverage ?? Math.min(100, techCount * 8);
  push('keywords', kwScore, role
    ? [`${matched.filter((m) => m.category === 'technical').length} of ${roleSkills(role).filter((m) => m.category === 'technical').length} common ${role.replace('_', ' ')} keywords found (weighted by importance).`]
    : ['No target role was selected, so keywords are scored by how many distinct technical skills were found. Choose a role for role-specific keywords.']);

  // 3. Technical skills
  const soft = x.skills.soft.length;
  const skillsScore = 0.7 * Math.min(100, techCount * 10) + 0.15 * (soft >= 2 ? 100 : soft === 1 ? 50 : 0) + 0.15 * (p.sections.skills ? 100 : 0);
  push('skills', skillsScore, [`${techCount} technical and ${soft} soft skills identified.`, ...(techCount < 8 ? ['Listing 8-15 relevant technical skills is typical.'] : [])]);

  // 4. Education
  const e = x.education[0];
  const eduScore = !e ? 0 : 70 + (e.period ? 15 : 0) + (e.grade ? 15 : 0);
  push('education', eduScore, !e ? ['No education details were extracted.'] : [e.period ? '' : 'Add the study period (start and end year).', e.grade ? '' : 'Consider adding CGPA/percentage if it is strong.'].filter(Boolean));

  // 5. Experience (falls back to projects for freshers so they are not penalised twice)
  const workEntries = x.experience.length + x.internships.length;
  const quantScore = Math.min(100, (s.quantifiedBulletCount / 4) * 100);
  const verbScore = s.actionVerbRatio * 100;
  const expSource = workEntries > 0 ? i.ratings.experience : i.ratings.projects;
  const hasEvidence = workEntries > 0 || x.projects.length > 0;
  const expScore = !hasEvidence ? 0 : 0.5 * (expSource ?? 50) + 0.25 * quantScore + 0.25 * verbScore;
  push('experience', expScore, [
    workEntries > 0 ? `${workEntries} experience/internship entr${workEntries === 1 ? 'y' : 'ies'} found.` : x.projects.length ? 'No work experience found; scored using your project descriptions instead.' : 'No experience or projects found.',
    `${s.quantifiedBulletCount} measurable achievement${s.quantifiedBulletCount === 1 ? '' : 's'} and ${Math.round(verbScore)}% of bullets starting with action verbs.`,
  ]);

  // 6. Projects
  const n = x.projects.length;
  const detail = n ? x.projects.filter((pr) => pr.technologies.length > 0 && (pr.description || pr.highlights.length)).length / n : 0;
  const projScore = n === 0 ? 0 : 0.4 * Math.min(100, (n / 3) * 100) + 0.2 * detail * 100 + 0.4 * (i.ratings.projects ?? 50);
  push('projects', projScore, n === 0 ? ['No projects found.'] : [`${n} project${n === 1 ? '' : 's'} found; ${Math.round(detail * 100)}% list technologies and a description.`]);

  // 7. Certifications
  const c = x.certifications.length;
  push('certifications', c >= 2 ? 100 : c === 1 ? 70 : 0, [c ? `${c} certification${c === 1 ? '' : 's'} found.` : 'No certifications found (optional, but they help freshers).']);

  // 8. Formatting compatibility
  let fmt = 100;
  const fmtNotes: string[] = [];
  if (s.wordCount < 150) { fmt -= 30; fmtNotes.push('The resume is very short.'); }
  if (s.wordCount > 1000) { fmt -= 20; fmtNotes.push('The resume is very long; aim for one or two pages.'); }
  if (s.estimatedPages > 2) { fmt -= 15; fmtNotes.push(`Estimated at ${s.estimatedPages} pages; students should aim for one or two.`); }
  if (s.bulletCount < 4) { fmt -= 20; fmtNotes.push('Few bullet points were detected. Bullets make achievements easier to scan.'); }
  if (p.noiseRatio > 0.15) { fmt -= 20; fmtNotes.push('Symbol-heavy lines were detected (icons, tables, decorative characters).'); }
  if (i.hasTables) { fmt -= 20; fmtNotes.push('Tables can scramble reading order in an ATS.'); }
  if (!s.hasEmail) { fmt -= 10; fmtNotes.push('No readable email address.'); }
  push('formatting', fmt, fmtNotes.length ? fmtNotes : ['Text is machine-readable with a clean, scannable structure.']);

  // 9. Role relevance
  const aiRel = i.ratings.relevance;
  const rel = role ? (aiRel === null ? kwScore : 0.6 * aiRel + 0.4 * kwScore) : (aiRel ?? kwScore);
  push('relevance', rel, [role ? `Relevance to ${role.replace('_', ' ')} roles combines an AI judgement of your content with keyword coverage.` : 'Choose a target role to measure role-specific relevance.']);

  const overall = clamp(cats.reduce((sum, c2) => sum + (c2.weight * c2.score) / 100, 0));
  const techMissing = missing.filter((m) => m.category === 'technical').sort((a, b) => b.importance - a.importance).slice(0, 12).map((m) => m.name);
  return {
    overall,
    categories: cats,
    matchedKeywords: (role ? matched.filter((m) => m.category === 'technical').map((m) => m.name) : x.skills.technical).slice(0, 20),
    missingKeywords: techMissing,
    disclaimer: ATS_DISCLAIMER,
  };
}
