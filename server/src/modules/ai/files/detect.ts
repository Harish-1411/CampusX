import { AI_LIMITS, RESUME_MIME } from '@campusx/shared';
import { Errors } from '../../../utils/errors';

export type DocKind = 'pdf' | 'docx' | 'txt';
export const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

const MAX_ZIP_ENTRIES = 2_000;
const MAX_UNCOMPRESSED_BYTES = 60 * 1024 * 1024;

/**
 * Reads a ZIP's central directory WITHOUT inflating anything, so a decompression bomb, an encrypted package or a macro
 * document is refused before mammoth/jszip ever touches it. Returns entry names and sizes.
 */
export function scanZip(buf: Buffer): { names: string[]; totalUncompressed: number } {
  const bad = () => Errors.badRequest('This file is not a valid Word (.docx) document.');
  const minEocd = 22;
  if (buf.length < minEocd) throw bad();
  let eocd = -1;
  for (let i = buf.length - minEocd; i >= Math.max(0, buf.length - minEocd - 65_535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw bad();
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw Errors.badRequest('ZIP64 documents are not supported.');
  if (total > MAX_ZIP_ENTRIES) throw Errors.badRequest('This document contains too many parts to be a resume.');
  if (cdOffset + cdSize > buf.length) throw bad();

  const names: string[] = [];
  let pos = cdOffset;
  let totalUncompressed = 0;
  for (let n = 0; n < total; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) throw bad();
    const flags = buf.readUInt16LE(pos + 8);
    const uncompressed = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    if (flags & 0x1) throw Errors.badRequest('Password-protected documents cannot be analyzed. Remove the password and upload again.');
    if (pos + 46 + nameLen > buf.length) throw bad();
    names.push(buf.toString('utf8', pos + 46, pos + 46 + nameLen));
    totalUncompressed += uncompressed;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) throw Errors.badRequest('This document expands to an unreasonable size and was rejected.');
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return { names, totalUncompressed };
}

export interface Detected { kind: DocKind; mime: string }

/**
 * Identifies a document by CONTENT. The declared Content-Type is never consulted, and the extension must agree with
 * the content. Throws a student-friendly 400 otherwise.
 */
export function detectDocument(buf: Buffer, fileName: string, allowed: readonly DocKind[]): Detected {
  const ext = extOf(fileName);
  const head = buf.subarray(0, 8);
  const isPdf = head.toString('latin1', 0, 5) === '%PDF-';
  const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;

  let detected: DocKind | null = null;
  if (isPdf && ext === 'pdf') detected = 'pdf';
  else if (isZip && ext === 'docx') detected = 'docx';
  else if (!isPdf && !isZip && ext === 'txt' && allowed.includes('txt')) {
    const sample = buf.subarray(0, 16_384);
    if (!sample.includes(0)) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(sample); detected = 'txt'; } catch { detected = null; }
    }
  }
  if (!detected || !allowed.includes(detected)) {
    const names = allowed.map((a) => (a === 'docx' ? 'DOCX' : a.toUpperCase())).join(', ').replace(/, ([^,]*)$/, ' or $1');
    throw Errors.badRequest(`Unsupported or mismatched file. Upload a ${names} file (the file’s content must match its extension).`);
  }

  if (detected === 'pdf') {
    // Encrypted PDFs declare /Encrypt in the trailer; we refuse them rather than guess.
    if (buf.includes('/Encrypt')) throw Errors.badRequest('Password-protected PDFs cannot be analyzed. Remove the password and upload again.');
  }
  if (detected === 'docx') {
    const { names } = scanZip(buf);
    const set = new Set(names.map((n) => n.toLowerCase()));
    if (!set.has('[content_types].xml') || !set.has('word/document.xml')) throw Errors.badRequest('This file is not a valid Word (.docx) document.');
    if (names.some((n) => /vbaproject\.bin$/i.test(n) || /^word\/activex/i.test(n))) throw Errors.badRequest('Documents that contain macros or ActiveX controls are not accepted.');
    if (names.some((n) => /(^|\/)\.\.(\/|$)|^\//.test(n))) throw Errors.badRequest('This document contains unsafe file paths.');
  }
  const mime = detected === 'pdf' ? RESUME_MIME.pdf : detected === 'docx' ? RESUME_MIME.docx : 'text/plain';
  return { kind: detected, mime };
}

export function assertSize(buf: Buffer, max = AI_LIMITS.resumeMaxBytes) {
  if (buf.length === 0) throw Errors.badRequest('The uploaded file is empty.');
  if (buf.length > max) throw Errors.badRequest(`The file is too large. The maximum size is ${Math.round(max / 1024 / 1024)} MB.`);
}
