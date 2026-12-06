import { AI_LIMITS } from '@campusx/shared';
import { Errors } from '../../../utils/errors';
import { countInvisible, sanitizeText } from '../security';
import type { DocKind } from './detect';

export interface ExtractedDocument { text: string; pageCount: number | null; warnings: string[]; hasTables: boolean }

const withTimeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Errors.badRequest(`Reading this ${what} took too long. Try exporting it again or uploading a simpler file.`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });

const unreadable = (what: string) => Errors.badRequest(`CampusX could not read this ${what}. It may be damaged, so try exporting it again.`);

async function extractPdf(buf: Buffer): Promise<{ text: string; pageCount: number }> {
  // The legacy build is the one that supports every Node version this project allows (>= 20).
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0, stopAtErrors: false, enableXfa: false,
  });
  let doc: any;
  try { doc = await withTimeout<any>(task.promise, 20_000, 'PDF'); }
  catch (e: any) {
    if (e?.name === 'PasswordException') throw Errors.badRequest('Password-protected PDFs cannot be analyzed. Remove the password and upload again.');
    if (e?.statusCode) throw e;
    throw unreadable('PDF');
  }
  try {
    const pages: number = doc.numPages;
    if (pages > AI_LIMITS.resumeMaxPages) throw Errors.badRequest(`This PDF has ${pages} pages. Resumes longer than ${AI_LIMITS.resumeMaxPages} pages are not supported.`);
    const out: string[] = [];
    for (let i = 1; i <= pages; i++) {
      const page = await withTimeout<any>(doc.getPage(i), 10_000, 'PDF');
      const content = await withTimeout<any>(page.getTextContent(), 10_000, 'PDF');
      let line = '';
      let lastY: number | null = null;
      for (const item of content.items as any[]) {
        if (typeof item.str !== 'string') continue;
        const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) { if (line) out.push(line); line = ''; }
        line += line && item.str && !/\s$/.test(line) && !/^\s/.test(item.str) && Math.abs((y ?? 0) - (lastY ?? 0)) <= 3 ? ` ${item.str}` : item.str;
        if (item.hasEOL) { if (line) out.push(line); line = ''; }
        if (y !== null) lastY = y;
      }
      if (line) out.push(line);
      out.push('');
      page.cleanup?.();
    }
    return { text: out.join('\n'), pageCount: pages };
  } finally {
    try { await doc.destroy(); } catch { /* ignore */ }
  }
}

const decodeEntities = (s: string) =>
  s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

/** HTML from mammoth -> plain text that keeps what ATS cares about: headings, bullets, line breaks and table cells. */
export function htmlToText(html: string): { text: string; hasTables: boolean } {
  const hasTables = /<table[\s>]/i.test(html);
  const t = html
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|h[1-6]|li|tr|ul|ol|div|table)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return { text: decodeEntities(t), hasTables };
}

async function extractDocx(buf: Buffer): Promise<{ text: string; hasTables: boolean }> {
  const mammoth: any = (await import('mammoth')).default ?? (await import('mammoth'));
  try {
    const res = await withTimeout<any>(mammoth.convertToHtml({ buffer: buf }), 20_000, 'document');
    return htmlToText(String(res.value ?? ''));
  } catch (e: any) {
    if (e?.statusCode) throw e;
    throw unreadable('document');
  }
}

/** Extracts and sanitises text. Throws a clear 400 when there is no usable text (e.g. a scanned PDF). */
export async function extractDocument(buf: Buffer, kind: DocKind, maxChars: number = AI_LIMITS.resumeTextMaxChars): Promise<ExtractedDocument> {
  const warnings: string[] = [];
  let raw = '';
  let pageCount: number | null = null;
  let hasTables = false;
  if (kind === 'pdf') { const r = await extractPdf(buf); raw = r.text; pageCount = r.pageCount; }
  else if (kind === 'docx') { const r = await extractDocx(buf); raw = r.text; hasTables = r.hasTables; }
  else raw = buf.toString('utf8');

  const text = sanitizeText(raw, maxChars);
  if (raw.length > maxChars) warnings.push(`The document is very long; only the first ${maxChars.toLocaleString('en-US')} characters were read.`);
  if (text.replace(/\s/g, '').length < 80) {
    throw Errors.badRequest(kind === 'pdf'
      ? 'No selectable text was found in this PDF. Scanned or image-only PDFs cannot be analyzed (OCR is not supported). Export a text-based PDF from Word or Google Docs and upload that.'
      : 'No readable text was found in this file.');
  }
  if (countInvisible(raw) >= 20) warnings.push('Many invisible characters were found and removed. Hidden text is ignored by CampusX and can be rejected by employers’ systems.');
  if (hasTables) warnings.push('This document uses tables. Many applicant tracking systems read tables poorly; consider a single-column layout.');
  return { text, pageCount, warnings, hasTables };
}
