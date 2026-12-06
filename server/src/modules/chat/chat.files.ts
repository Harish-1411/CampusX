import { CHAT_MIME_EXTENSIONS, CHAT_UPLOAD_RULES } from '@campusx/shared';

const startsWith = (b: Buffer, bytes: number[], offset = 0) => b.length >= offset + bytes.length && bytes.every((v, i) => b[offset + i] === v);
const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');

export const extensionOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/**
 * Identifies a file by its CONTENT (magic bytes), never by the client-supplied Content-Type or extension.
 * Returns null when the content is not one of the supported types, or when the extension contradicts the content.
 */
export function detectMime(buf: Buffer, fileName: string): string | null {
  const ext = extensionOf(fileName);
  let mime: string | null = null;

  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) mime = 'image/png';
  else if (startsWith(buf, [0xff, 0xd8, 0xff])) mime = 'image/jpeg';
  else if (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a') mime = 'image/gif';
  else if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') mime = 'image/webp';
  else if (ascii(buf, 0, 5) === '%PDF-') mime = 'application/pdf';
  else if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
    // Office Open XML files are ZIP archives; the part names in the local headers say which kind.
    const head = buf.toString('latin1');
    if (ext === 'docx' && head.includes('word/')) mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    else if (ext === 'pptx' && head.includes('ppt/')) mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    else if (ext === 'xlsx' && head.includes('xl/')) mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else if (['txt', 'log', 'md', 'csv'].includes(ext)) {
    const sample = buf.subarray(0, 16_384);
    if (!sample.includes(0)) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(sample); mime = ext === 'csv' ? 'text/csv' : 'text/plain'; } catch { mime = null; }
    }
  }
  if (!mime) return null;
  return CHAT_MIME_EXTENSIONS[mime]?.includes(ext) ? mime : null;
}

export const kindOfMime = (mime: string): 'image' | 'document' => (CHAT_UPLOAD_RULES.image.mimes.includes(mime) ? 'image' : 'document');
export const maxBytesFor = (mime: string) => CHAT_UPLOAD_RULES[kindOfMime(mime)].maxBytes;
/** Only raster images may be shown inline. Everything else is always a download. */
export const isInlineSafe = (mime: string) => CHAT_UPLOAD_RULES.image.mimes.includes(mime);
