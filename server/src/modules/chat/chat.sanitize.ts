/**
 * Message text is stored and rendered as PLAIN TEXT (the client never uses innerHTML).
 * This is defence in depth: whatever a client sends, markup and invisible control characters never reach the database.
 */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
/** Bidirectional overrides (used for "trojan source" style spoofing), BOM, and line/paragraph separators. */
const BIDI = /[\u202A-\u202E\u2066-\u2069\uFEFF\u061C\u200E\u200F]/g;

export function sanitizeMessageBody(input: string): string {
  let s = String(input ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n');
  s = s.replace(CONTROL, '').replace(BIDI, '');
  // Remove whole script/style blocks, comments, then any remaining tags. Repeat so "<scr<b>ipt>" cannot reassemble itself.
  for (let i = 0; i < 4; i++) {
    const before = s;
    s = s
      .replace(/<\s*(script|style|iframe|object|embed)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\s*\/?\s*[a-zA-Z!?][^<>]*>/g, '');
    if (s === before) break;
  }
  s = s.replace(/<\s*\/?\s*(script|style|iframe|object|embed)\b[^>]*$/gi, ''); // unterminated opening tag at the end
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
}

/** One-line preview for conversation lists, reply quotes and notifications. */
export function previewOf(body: string, max = 140): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** A display file name that is safe to store and to put in a Content-Disposition header. */
export function safeFileName(raw: string | undefined): string {
  const base = String(raw ?? '').replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = base.replace(CONTROL, '').replace(BIDI, '').replace(/["<>:|?*\u2028\u2029]/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  const trimmed = cleaned.length > 120 ? `${cleaned.slice(0, 100)}${cleaned.slice(cleaned.lastIndexOf('.')).slice(0, 15)}` : cleaned;
  return trimmed || 'file';
}
