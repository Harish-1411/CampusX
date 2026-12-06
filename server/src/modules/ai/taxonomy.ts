import { CAREER_ROLES, type CareerRoleId, type SkillCategory } from '@campusx/shared';

/**
 * Reference data: what each career role typically asks for. This is a curated vocabulary, not a verdict: it is only
 * ever compared against what is actually written in the student's resume or profile, never presented as "their" result.
 * importance: 3 = core / expected, 2 = common, 1 = nice to have.
 */
export interface TaxonomySkill { name: string; category: SkillCategory; importance: 1 | 2 | 3; aliases: string[] }

const T = (name: string, importance: 1 | 2 | 3, ...aliases: string[]): TaxonomySkill => ({ name, category: 'technical', importance, aliases });
const S = (name: string, importance: 1 | 2 | 3, ...aliases: string[]): TaxonomySkill => ({ name, category: 'soft', importance, aliases });

const SOFT = {
  communication: S('Communication', 2, 'communication skills', 'verbal communication', 'written communication', 'effective communication'),
  teamwork: S('Teamwork', 2, 'team player', 'collaboration', 'collaborative', 'team work', 'cross-functional'),
  problemSolving: S('Problem Solving', 3, 'problem-solving', 'analytical skills', 'analytical thinking', 'troubleshooting'),
  timeManagement: S('Time Management', 1, 'time-management', 'prioritization', 'prioritisation'),
  adaptability: S('Adaptability', 1, 'quick learner', 'fast learner', 'learning agility', 'self-learner', 'willingness to learn'),
  leadership: S('Leadership', 1, 'team lead', 'led a team', 'mentoring', 'mentorship'),
  criticalThinking: S('Critical Thinking', 2, 'critical-thinking'),
  attention: S('Attention to Detail', 2, 'detail-oriented', 'detail oriented', 'attention-to-detail'),
  creativity: S('Creativity', 1, 'creative thinking', 'creative problem solving'),
  presentation: S('Presentation Skills', 1, 'public speaking', 'presenting', 'presentations'),
  empathy: S('Empathy', 1, 'user empathy', 'empathetic'),
  ownership: S('Ownership', 1, 'self-motivated', 'proactive', 'initiative'),
};

const GIT = T('Git', 3, 'github', 'gitlab', 'version control');
const SQL = T('SQL', 3, 'structured query language');
const REST = T('REST APIs', 3, 'rest api', 'restful', 'restful api', 'rest apis', 'api development');
const PY = T('Python', 3);

export const TAXONOMY: Record<CareerRoleId, TaxonomySkill[]> = {
  frontend: [
    T('HTML', 3, 'html5'), T('CSS', 3, 'css3'), T('JavaScript', 3, 'js', 'ecmascript', 'es6', 'es2015'), T('TypeScript', 3, 'ts'),
    T('React', 3, 'reactjs', 'react.js'), T('Responsive Design', 2, 'responsive web design', 'mobile-first', 'media queries'), { ...GIT },
    T('Next.js', 2, 'nextjs'), T('Tailwind CSS', 2, 'tailwind', 'tailwindcss'), { ...REST }, T('State Management', 2, 'redux', 'zustand', 'context api', 'recoil'),
    T('Testing', 2, 'jest', 'react testing library', 'vitest', 'unit testing', 'cypress', 'playwright'), T('Accessibility', 2, 'a11y', 'wcag', 'aria'),
    T('Web Performance', 1, 'performance optimization', 'lighthouse', 'core web vitals', 'lazy loading'), T('Vue', 1, 'vue.js', 'vuejs'), T('Angular', 1, 'angularjs'),
    T('Sass', 1, 'scss'), T('Vite', 1, 'webpack', 'bundler'), T('GraphQL', 1), T('Figma', 1), T('Browser DevTools', 1, 'chrome devtools'), T('npm', 1, 'yarn', 'pnpm'),
    SOFT.problemSolving, SOFT.communication, SOFT.teamwork, SOFT.attention, SOFT.creativity,
  ],
  backend: [
    T('Node.js', 3, 'nodejs', 'node'), T('Express', 2, 'express.js', 'expressjs', 'express js'), { ...PY, importance: 2 }, T('Java', 2, 'spring boot', 'Spring'), { ...SQL }, T('MongoDB', 2, 'mongoose', 'nosql'),
    T('PostgreSQL', 2, 'postgres'), T('MySQL', 1), { ...REST }, T('Authentication', 2, 'jwt', 'oauth', 'oauth2', 'authorization', 'rbac'), { ...GIT },
    T('Docker', 2, 'containers', 'containerization'), T('System Design', 1, 'scalability', 'distributed systems'), T('Redis', 1, 'caching'), T('Testing', 2, 'unit testing', 'jest', 'integration testing', 'pytest', 'junit'),
    T('CI/CD', 1, 'github actions', 'jenkins', 'continuous integration'), T('Microservices', 1, 'microservice'), T('Linux', 1, 'bash'), T('Message Queues', 1, 'kafka', 'rabbitmq', 'sqs'),
    T('GraphQL', 1), T('API Security', 1, 'owasp', 'rate limiting'), T('Cloud', 1, 'aws', 'azure', 'gcp', 'google cloud'), T('Database Design', 2, 'schema design', 'data modeling', 'data modelling', 'indexing'),
    SOFT.problemSolving, SOFT.communication, SOFT.teamwork, SOFT.criticalThinking, SOFT.ownership,
  ],
  fullstack: [
    T('HTML', 3, 'html5'), T('CSS', 3, 'css3'), T('JavaScript', 3, 'js', 'ecmascript', 'es6'), T('TypeScript', 2, 'ts'), T('React', 3, 'reactjs', 'react.js'), T('Node.js', 3, 'nodejs', 'node'),
    T('Express', 2, 'express.js', 'expressjs', 'express js'), T('MongoDB', 2, 'mongoose', 'nosql'), { ...SQL, importance: 2 }, { ...REST }, { ...GIT }, T('Authentication', 2, 'jwt', 'oauth', 'authorization', 'rbac'),
    T('Docker', 1, 'containers'), T('Testing', 2, 'jest', 'unit testing', 'cypress', 'playwright', 'vitest'), T('Responsive Design', 2, 'responsive web design', 'mobile-first'),
    T('Next.js', 1, 'nextjs'), T('CI/CD', 1, 'github actions', 'jenkins'), T('Cloud', 1, 'aws', 'azure', 'gcp', 'vercel', 'render'), T('Database Design', 1, 'schema design', 'data modeling'), T('System Design', 1),
    T('Tailwind CSS', 1, 'tailwind'), T('GraphQL', 1), T('Deployment', 2, 'deployed', 'hosting', 'netlify', 'heroku'),
    SOFT.problemSolving, SOFT.communication, SOFT.teamwork, SOFT.adaptability, SOFT.ownership,
  ],
  ai_ml: [
    { ...PY }, T('Machine Learning', 3, 'ml'), T('Deep Learning', 2, 'neural networks', 'cnn', 'rnn', 'lstm'), T('NumPy', 2), T('Pandas', 3), T('Scikit-learn', 3, 'sklearn', 'scikit learn'),
    T('TensorFlow', 2, 'keras'), T('PyTorch', 2, 'torch'), T('Statistics', 3, 'statistical analysis', 'probability', 'hypothesis testing'), T('Linear Algebra', 1, 'calculus'), { ...SQL, importance: 2 },
    T('Feature Engineering', 2, 'data preprocessing', 'data cleaning', 'data preparation'), T('NLP', 2, 'natural language processing', 'text mining', 'spacy', 'nltk'), T('Computer Vision', 1, 'opencv', 'image processing', 'object detection'),
    T('Model Evaluation', 2, 'cross-validation', 'cross validation', 'precision and recall', 'f1 score', 'hyperparameter tuning'), T('Jupyter', 1, 'jupyter notebook', 'colab', 'google colab'), { ...GIT, importance: 2 },
    T('MLOps', 1, 'mlflow', 'model deployment', 'model serving'), T('Docker', 1), T('LLMs', 1, 'large language models', 'langchain', 'prompt engineering', 'transformers', 'hugging face', 'huggingface', 'RAG', 'retrieval augmented generation'),
    T('Data Visualization', 1, 'matplotlib', 'seaborn', 'plotly', 'data visualisation'), T('Kaggle', 1),
    SOFT.problemSolving, SOFT.criticalThinking, SOFT.communication, SOFT.adaptability, SOFT.attention,
  ],
  data_analyst: [
    { ...SQL }, T('Excel', 3, 'microsoft excel', 'advanced excel', 'pivot tables', 'vlookup', 'xlookup'), { ...PY, importance: 2 }, T('Pandas', 2), T('Power BI', 3, 'powerbi', 'power-bi'), T('Tableau', 3),
    T('Statistics', 3, 'statistical analysis', 'hypothesis testing', 'regression'), T('Data Visualization', 3, 'data visualisation', 'dashboards', 'dashboard', 'matplotlib', 'seaborn'),
    T('Data Cleaning', 2, 'data wrangling', 'data preprocessing', 'data preparation', 'data cleansing'), T('ETL', 1, 'data pipelines', 'data pipeline'), T('A/B Testing', 1, 'ab testing', 'experimentation'),
    T('Google Sheets', 1), T('DAX', 1), T('Looker', 1, 'looker studio', 'data studio'), T('Business Analysis', 1, 'business intelligence', 'kpi', 'kpis', 'business metrics'), T('R', 1, 'r programming', 'rstudio'),
    T('Data Modeling', 1, 'data modelling', 'star schema'), T('Reporting', 2, 'report generation', 'automated reports'), { ...GIT, importance: 1 },
    S('Data Storytelling', 2, 'storytelling', 'insights', 'actionable insights'), SOFT.communication, SOFT.criticalThinking, SOFT.attention, SOFT.problemSolving,
  ],
  ui_ux: [
    T('Figma', 3), T('User Research', 3, 'user interviews', 'ux research', 'surveys'), T('Wireframing', 3, 'wireframes', 'wireframe'), T('Prototyping', 3, 'prototype', 'prototypes', 'interactive prototype'),
    T('Usability Testing', 2, 'user testing', 'usability studies'), T('Design Systems', 2, 'design system', 'component library', 'style guide'), T('Information Architecture', 2, 'user flows', 'user flow', 'sitemap', 'site map'),
    T('Interaction Design', 2, 'micro-interactions', 'microinteractions'), T('Visual Design', 2, 'ui design', 'typography', 'color theory', 'colour theory'), T('Accessibility', 2, 'wcag', 'a11y'),
    T('Design Thinking', 2, 'human-centered design', 'human centred design'), T('Adobe XD', 1), T('Sketch', 1), T('Adobe Creative Suite', 1, 'photoshop', 'illustrator', 'adobe photoshop', 'adobe illustrator'),
    T('Personas', 1, 'user personas', 'persona'), T('Journey Mapping', 1, 'user journey', 'customer journey', 'journey map'), T('Responsive Design', 1, 'mobile-first'), T('HTML', 1, 'html5'), T('CSS', 1, 'css3'),
    T('Case Studies', 2, 'case study', 'portfolio'), SOFT.empathy, SOFT.communication, SOFT.creativity, SOFT.teamwork, SOFT.presentation,
  ],
  cybersecurity: [
    T('Networking', 3, 'tcp/ip', 'computer networks', 'dns', 'http/https', 'osi model'), T('Linux', 3, 'kali linux', 'ubuntu'), T('Network Security', 3, 'network defense', 'intrusion detection', 'IDS/IPS', 'IDS', 'IPS'),
    T('Cryptography', 2, 'encryption', 'pki', 'hashing', 'tls', 'ssl'), T('Vulnerability Assessment', 2, 'vulnerability scanning', 'nessus', 'openvas', 'vapt'), T('Penetration Testing', 3, 'pentesting', 'pen testing', 'pentest', 'ethical hacking', 'red team'),
    T('OWASP', 2, 'owasp top 10', 'web application security', 'sql injection', 'xss'), { ...PY, importance: 2 }, T('SIEM', 1, 'splunk', 'elk', 'qradar', 'wazuh'), T('Incident Response', 2, 'incident handling', 'digital forensics', 'forensics'),
    T('Firewalls', 2, 'firewall', 'iptables', 'pfsense'), T('Wireshark', 1, 'packet analysis'), T('Nmap', 1), T('Burp Suite', 1, 'burp'), T('Metasploit', 1), T('Threat Modeling', 1, 'threat modelling', 'mitre att&ck'),
    T('Security Auditing', 1, 'risk assessment', 'compliance', 'iso 27001', 'nist'), T('Cloud Security', 1, 'aws security', 'azure security'), T('IAM', 1, 'identity and access management', 'access control'),
    T('Bash Scripting', 1, 'shell scripting', 'powershell', 'bash'), T('Malware Analysis', 1, 'reverse engineering'),
    SOFT.criticalThinking, SOFT.attention, SOFT.problemSolving, SOFT.communication, S('Ethical Judgment', 1, 'ethics', 'integrity'),
  ],
  software_tester: [
    T('Manual Testing', 3, 'functional testing', 'exploratory testing'), T('Test Case Design', 3, 'test cases', 'test case', 'test scenarios', 'test scripts'), T('Test Planning', 2, 'test plan', 'test strategy', 'test plans'),
    T('Selenium', 3, 'selenium webdriver'), T('Test Automation', 3, 'automation testing', 'automated testing', 'automation framework', 'test automation framework'), T('Bug Tracking', 2, 'jira', 'bugzilla', 'defect tracking', 'defect management', 'bug reports'),
    { ...SQL, importance: 2 }, T('API Testing', 3, 'postman', 'rest assured', 'restassured', 'soapui'), T('Agile', 2, 'scrum', 'kanban', 'sprint'), T('SDLC/STLC', 2, 'sdlc', 'stlc', 'software testing life cycle'),
    T('Regression Testing', 2, 'smoke testing', 'sanity testing', 'regression'), T('Performance Testing', 1, 'jmeter', 'load testing', 'stress testing', 'k6'), T('Cypress', 1, 'playwright'),
    T('Java', 2), { ...PY, importance: 1 }, { ...GIT, importance: 1 }, T('CI/CD', 1, 'jenkins', 'github actions'), T('BDD', 1, 'cucumber', 'gherkin', 'behavior driven'), T('TestNG', 1, 'junit', 'pytest'),
    T('Mobile Testing', 1, 'appium', 'android testing', 'ios testing'), T('Cross-Browser Testing', 1, 'browserstack', 'compatibility testing'), T('Test Management', 1, 'testrail', 'zephyr', 'qtest'),
    SOFT.attention, SOFT.criticalThinking, SOFT.communication, SOFT.problemSolving, SOFT.timeManagement,
  ],
};

export const roleSkills = (role: CareerRoleId) => TAXONOMY[role];
export const isRoleId = (v: string): v is CareerRoleId => CAREER_ROLES.some((r) => r.id === v);

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const reCache = new Map<string, RegExp>();
/** Terms that are also ordinary English words are matched with their exact capitalisation ("Express", not "to express an idea"). */
const CASE_SENSITIVE = new Set(['Express', 'Spring', 'IDS', 'IPS', 'IDS/IPS', 'RAG']);

/** Case-insensitive match that does not fire inside other words: "Java" ≠ "JavaScript", "SQL" ≠ "MySQL", "Express" ≠ "expression". */
export function termRegex(term: string): RegExp {
  let re = reCache.get(term);
  if (!re) {
    re = new RegExp(`(?<![\\w+#.\\-])${escape(term).replace(/\s+/g, '\\s+')}(?![\\w+#]|\\.\\w)`, CASE_SENSITIVE.has(term) ? '' : 'i');
    reCache.set(term, re);
  }
  return re;
}

export const skillTerms = (s: Pick<TaxonomySkill, 'name' | 'aliases'>) => [s.name, ...s.aliases];
export const textHasSkill = (text: string, s: Pick<TaxonomySkill, 'name' | 'aliases'>) => skillTerms(s).some((t) => t.length >= 2 && termRegex(t).test(text));

/** Splits a role's vocabulary into what the text mentions and what it does not. */
export function matchRoleSkills(text: string, role: CareerRoleId) {
  const matched: TaxonomySkill[] = [];
  const missing: TaxonomySkill[] = [];
  for (const s of roleSkills(role)) (textHasSkill(text, s) ? matched : missing).push(s);
  return { matched, missing };
}

/** Weighted coverage (0-100) of a role's technical vocabulary (soft skills are reported separately and not used for keyword scoring). */
export function weightedCoverage(matched: TaxonomySkill[], all: TaxonomySkill[], category?: SkillCategory): number {
  const pool = category ? all.filter((s) => s.category === category) : all;
  const total = pool.reduce((a, s) => a + s.importance, 0);
  if (!total) return 0;
  const got = matched.filter((s) => (category ? s.category === category : true)).reduce((a, s) => a + s.importance, 0);
  return Math.round((got / total) * 100);
}

// ---------------------------------------------------------------------------
// Canonical skill names (so "ReactJS", "react.js" and "React" are one skill)
// ---------------------------------------------------------------------------
const aliasMap = new Map<string, { name: string; category: SkillCategory }>();
// Pass 1: aliases. Pass 2: canonical names, which always win over any other skill's alias ("HTML" is HTML, whatever else lists it).
for (const list of Object.values(TAXONOMY)) for (const s of list) for (const t of s.aliases) if (!aliasMap.has(t.toLowerCase())) aliasMap.set(t.toLowerCase(), { name: s.name, category: s.category });
for (const list of Object.values(TAXONOMY)) for (const s of list) aliasMap.set(s.name.toLowerCase(), { name: s.name, category: s.category });

export const slugSkill = (name: string) => name.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[^a-z0-9+#. -]/g, '').replace(/ /g, '-').slice(0, 60);

/** Every identity a taxonomy skill is known by: its own key plus the canonical key of each alias ("cypress" counts toward "Testing"). */
export const skillKeys = (s: Pick<TaxonomySkill, 'name' | 'aliases'>): Set<string> => new Set([slugSkill(s.name), ...skillTerms(s).map((t) => canonicalSkill(t).key)]);

export function canonicalSkill(raw: string): { key: string; name: string; category: SkillCategory | null } {
  const cleaned = raw.trim().replace(/\s+/g, ' ').replace(/^[•\-–—*·\s]+|[.,;:\s]+$/g, '').slice(0, 60);
  const hit = aliasMap.get(cleaned.toLowerCase());
  if (hit) return { key: slugSkill(hit.name), name: hit.name, category: hit.category };
  return { key: slugSkill(cleaned), name: cleaned, category: null };
}

// ---------------------------------------------------------------------------
// Alias-aware "is this skill mentioned in the text?" for arbitrary skill names (taxonomy or free text)
// ---------------------------------------------------------------------------
const aliasesByName = new Map<string, Set<string>>();
for (const list of Object.values(TAXONOMY)) for (const s of list) {
  const set = aliasesByName.get(s.name.toLowerCase()) ?? new Set<string>();
  for (const t of skillTerms(s)) set.add(t);
  aliasesByName.set(s.name.toLowerCase(), set);
}

export function skillPresent(text: string, skillName: string): boolean {
  const name = skillName.trim();
  if (name.length < 2) return false;
  const canon = canonicalSkill(name).name;
  const terms = new Set<string>([name, canon, ...(aliasesByName.get(canon.toLowerCase()) ?? [])]);
  for (const t of terms) if (t.length >= 2 && termRegex(t).test(text)) return true;
  return false;
}
