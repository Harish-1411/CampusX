import type { ResumeStructure } from '@campusx/shared';
import { extractContacts } from './security';

/**
 * Deterministic analysis of the resume TEXT: which sections exist, how long it is, how many bullets are quantified...
 * These are measurements, not opinions, so they are computed locally and shown as-is.
 */
export const SECTION_PATTERNS: { key: string; label: string; re: RegExp; core: boolean }[] = [
  { key: 'summary', label: 'Summary / Objective', re: /^(?:professional\s+|career\s+)?(?:summary|objective|profile|about(?:\s+me)?|career objective)$/i, core: false },
  { key: 'education', label: 'Education', re: /^(?:education(?:al)?(?:\s+(?:background|qualifications?|details))?|academic(?:s|\s+(?:background|qualifications?|details))?|qualifications?)$/i, core: true },
  { key: 'skills', label: 'Skills', re: /^(?:(?:technical|key|core|professional)\s+)?skills?(?:\s*(?:&|and)\s*(?:tools|technologies|competencies))?$|^(?:technical\s+)?(?:competencies|proficiencies|tech\s+stack|technologies|tools(?:\s*(?:&|and)\s*technologies)?)$/i, core: true },
  { key: 'experience', label: 'Work Experience', re: /^(?:(?:work|professional|relevant|industry)\s+)?experience$|^(?:employment(?:\s+history)?|work\s+history|internships?(?:\s+experience)?|training(?:\s*(?:&|and)\s*internships?)?)$/i, core: true },
  { key: 'projects', label: 'Projects', re: /^(?:(?:academic|personal|key|major|technical|notable)\s+)?projects?(?:\s+experience)?$/i, core: true },
  { key: 'certifications', label: 'Certifications', re: /^(?:certifications?|certificates?|licen[sc]es?(?:\s*(?:&|and)\s*certifications?)?|courses?|online\s+courses?|training)$/i, core: false },
  { key: 'achievements', label: 'Achievements', re: /^(?:achievements?|awards?(?:\s*(?:&|and)\s*(?:honou?rs|achievements?))?|honou?rs|accomplishments?|extra[- ]?curricular(?:\s+activities)?|positions?\s+of\s+responsibility|leadership|activities|co-?curricular)$/i, core: false },
];

const ACTION_VERBS = new Set(('built developed designed implemented created led managed improved optimized optimised reduced increased launched delivered automated analyzed analysed deployed integrated tested engineered architected migrated refactored maintained collaborated coordinated organized organised presented researched trained mentored configured debugged established streamlined achieved authored contributed drove enhanced executed generated initiated produced resolved secured scaled simplified spearheaded supported wrote won secured published completed constructed formulated modelled modeled documented validated monitored administered conducted evaluated identified ported prototyped').split(' '));

const BULLET = /^\s*(?:[•●▪■◦○◆◇➢➤►▶➔→*·]|[-–—]\s|\d{1,2}[.)]\s)/;
const stripBullet = (l: string) => l.replace(BULLET, '').trim();
const HAS_METRIC = /(?:\d+(?:[.,]\d+)?\s*(?:%|\+|x\b|k\b|m\b|users?|students?|customers?|clients?|requests?|hours?|ms\b|seconds?|days?|weeks?|months?)|[$₹€£]\s?\d|\b(?!(?:19|20)\d{2}\b)\d{2,}\b)/i;

export interface ParsedResume {
  structure: ResumeStructure;
  /** Section key -> its lines (used for per-section checks). */
  sections: Record<string, string[]>;
  /** Fraction of lines that are mostly symbols/odd characters (a sign of a layout that parses badly). */
  noiseRatio: number;
  bullets: string[];
}

function headingKey(line: string): string | null {
  const t = line.replace(/[:：|_\-–—*#]+$/g, '').replace(/^[#*\s]+/, '').trim();
  if (t.length < 3 || t.length > 40) return null;
  for (const p of SECTION_PATTERNS) if (p.re.test(t)) return p.key;
  return null;
}

export function parseResume(text: string, opts: { pageCount?: number | null } = {}): ParsedResume {
  const lines = text.split('\n').map((l) => l.trim());
  const sections: Record<string, string[]> = {};
  let current: string | null = null;
  const bullets: string[] = [];
  let odd = 0, nonEmpty = 0;

  for (const line of lines) {
    if (!line) continue;
    nonEmpty++;
    const key = headingKey(line);
    if (key && !BULLET.test(line)) { current = key; sections[key] ??= []; continue; }
    if (current) sections[current]!.push(line);
    if (BULLET.test(line)) bullets.push(stripBullet(line));
    const alnum = (line.match(/[A-Za-z0-9]/g) ?? []).length;
    if (line.length >= 6 && alnum / line.length < 0.4 && !BULLET.test(line)) odd++;
  }
  // Bullets in experience/projects that were flattened into sentences still count as achievement lines.
  const proseAchievements = ['experience', 'projects'].flatMap((k) => (sections[k] ?? []).filter((l) => !BULLET.test(l) && l.split(' ').length >= 8));
  const achievementLines = [...bullets, ...proseAchievements];
  const quantified = achievementLines.filter((l) => HAS_METRIC.test(l)).length;
  const withVerb = achievementLines.filter((l) => ACTION_VERBS.has((l.split(/\s+/)[0] ?? '').toLowerCase().replace(/[^a-z]/g, ''))).length;

  const words = (text.match(/\b[\w'+#.-]+\b/g) ?? []).length;
  const contacts = extractContacts(text);
  const detected = SECTION_PATTERNS.filter((p) => sections[p.key]);
  const missingCore = SECTION_PATTERNS.filter((p) => p.core && !sections[p.key]);
  // "experience" and "projects" are interchangeable for students: only report one missing if both are.
  const missing = missingCore.filter((p) => !(['experience', 'projects'].includes(p.key) && (sections.experience || sections.projects)));
  const optionalMissing = SECTION_PATTERNS.filter((p) => !p.core && !sections[p.key] && ['summary', 'certifications'].includes(p.key));

  return {
    sections,
    bullets,
    noiseRatio: nonEmpty ? odd / nonEmpty : 0,
    structure: {
      sectionsDetected: detected.map((p) => p.label),
      missingSections: [...missing, ...optionalMissing].map((p) => p.label),
      wordCount: words,
      bulletCount: bullets.length,
      quantifiedBulletCount: quantified,
      actionVerbRatio: achievementLines.length ? Math.round((withVerb / achievementLines.length) * 100) / 100 : 0,
      estimatedPages: opts.pageCount ?? Math.max(1, Math.ceil(words / 550)),
      hasEmail: contacts.emails.length > 0,
      hasPhone: contacts.phones.length > 0,
      hasLinks: contacts.links.length > 0,
    },
  };
}
