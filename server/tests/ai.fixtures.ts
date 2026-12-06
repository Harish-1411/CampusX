import PDFDocument from 'pdfkit';
import JSZip from 'jszip';

/** Real file builders for tests: the parsers are exercised on genuine PDF / DOCX bytes. */
export function makePdf(lines: string[], opts: { pages?: number; password?: boolean } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, ...(opts.password ? { userPassword: 'secret', ownerPassword: 'secret' } : {}) });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const pages = opts.pages ?? 1;
    for (let p = 0; p < pages; p++) {
      if (p > 0) doc.addPage();
      doc.fontSize(11);
      for (const l of lines) doc.text(l);
    }
    doc.end();
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function makeDocx(paragraphs: string[], opts: { bullets?: string[]; table?: string[][]; extraFiles?: Record<string, string>; omitDocument?: boolean } = {}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`);
  zip.file('word/numbering.xml', `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`);
  const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const b = (t: string) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const tbl = opts.table ? `<w:tbl>${opts.table.map((r) => `<w:tr>${r.map((c) => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>` : '';
  const body = paragraphs.map(p).join('') + (opts.bullets ?? []).map(b).join('') + tbl;
  if (!opts.omitDocument) zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  for (const [name, content] of Object.entries(opts.extraFiles ?? {})) zip.file(name, content);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** A realistic student resume used across the AI tests. */
export const SAMPLE_RESUME_LINES = [
  'Priya Sharma',
  'priya.sharma@example.com | +91 98765 43210 | Madurai, Tamil Nadu',
  'github.com/priyasharma | linkedin.com/in/priya-sharma',
  'SUMMARY',
  'Final-year Computer Science student who builds full stack web applications with React and Node.js.',
  'EDUCATION',
  'B.E. Computer Science and Engineering, Thiagarajar College of Engineering, 2022 - 2026, CGPA 8.7',
  'SKILLS',
  'JavaScript, TypeScript, React, Node.js, Express, MongoDB, SQL, Git, Docker, REST APIs, Python',
  'EXPERIENCE',
  'Software Engineering Intern, Acme Technologies, Jun 2025 - Aug 2025',
  '- Built 6 REST API endpoints in Node.js and Express, reducing report generation time by 40%',
  '- Wrote Jest unit tests that raised coverage from 45% to 82%',
  'PROJECTS',
  'CampusConnect - Event management web app',
  '- Developed a React and MongoDB application used by 1,200 students with JWT authentication',
  'CERTIFICATIONS',
  'AWS Cloud Practitioner, Amazon Web Services, 2025',
];
