import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CheckCheck, Download, FileText, Image as ImageIcon, Loader2, Search, Smile, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { chatApi, type Attachment, type Receipt } from '@/lib/chat';
import { saveBlob, errorMessage } from '@/lib/api';
import { EMOJI_GROUPS } from '@/lib/emoji';
import { cn } from '@/lib/utils';

// --- formatting -------------------------------------------------------------
export const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export function dayLabel(iso: string, now = new Date()) {
  const d = new Date(iso); const diff = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (diff === 0) return 'Today'; if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
/** Short relative stamp for the conversation list: time today, weekday this week, otherwise date. */
export function listTime(iso: string, now = new Date()) {
  const d = new Date(iso); const days = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return timeOf(iso); if (days === 1) return 'Yesterday'; if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
export function lastSeenLabel(iso: string | null, now = new Date()) {
  if (!iso) return null;
  const mins = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'last seen just now';
  if (mins < 60) return `last seen ${mins} min ago`;
  const day = dayLabel(iso, now);
  return `last seen ${day === 'Today' ? 'today' : day === 'Yesterday' ? 'yesterday' : `on ${day}`} at ${timeOf(iso)}`;
}
export const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// --- avatar & presence ------------------------------------------------------
const PALETTE = ['bg-blue-600', 'bg-emerald-600', 'bg-violet-600', 'bg-amber-600', 'bg-rose-600', 'bg-cyan-700', 'bg-indigo-600', 'bg-teal-600'];
const colorOf = (s: string) => PALETTE[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length]!;

export function Avatar({ name, size = 'md', icon, online, className }: { name: string; size?: 'sm' | 'md' | 'lg'; icon?: ReactNode; online?: boolean; className?: string }) {
  const dims = { sm: 'h-7 w-7 text-[10px]', md: 'h-10 w-10 text-xs', lg: 'h-14 w-14 text-base' }[size];
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <span aria-hidden className={cn('flex items-center justify-center rounded-full font-semibold text-white', dims, icon ? 'bg-navy' : colorOf(name))}>{icon ?? initials(name)}</span>
      {online !== undefined && <PresenceDot online={online} className="absolute -bottom-0.5 -right-0.5" />}
    </span>
  );
}
export const PresenceDot = ({ online, className }: { online: boolean; className?: string }) => (
  <span role="img" aria-label={online ? 'Online' : 'Offline'} className={cn('h-3 w-3 rounded-full border-2 border-card', online ? 'bg-green-500' : 'bg-slate-300', className)} />
);

// --- receipts ---------------------------------------------------------------
export function ReceiptTicks({ receipt, pending, failed }: { receipt: Receipt | null; pending?: boolean; failed?: boolean }) {
  if (failed) return <span className="text-destructive" role="img" aria-label="Failed to send">!</span>;
  if (pending) return <Loader2 className="h-3 w-3 animate-spin opacity-70" aria-label="Sending" />;
  if (!receipt) return null;
  const group = receipt.total !== null && receipt.total > 1;
  const label = receipt.status === 'read' ? (group ? 'Read by everyone' : 'Read') : receipt.status === 'delivered' ? 'Delivered' : 'Sent';
  const detail = group && receipt.read !== null ? ` — read by ${receipt.read} of ${receipt.total}` : '';
  return (
    <span role="img" aria-label={label + detail} title={label + detail} data-status={receipt.status} className={cn('inline-flex', receipt.status === 'read' ? 'text-sky-300' : 'opacity-70')}>
      {receipt.status === 'sent' ? <Check className="h-3.5 w-3.5" /> : <CheckCheck className="h-3.5 w-3.5" />}
    </span>
  );
}

// --- safe text --------------------------------------------------------------
const URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi;
/**
 * Plain text with clickable http(s) links. Built from React nodes only — never innerHTML — so message content
 * cannot inject markup or `javascript:` URLs, whatever it contains.
 */
export function LinkifiedText({ text, className }: { text: string; className?: string }) {
  const parts: ReactNode[] = []; let last = 0; let i = 0;
  for (const m of text.matchAll(URL_RE)) {
    const raw = m[0]; const trimmed = raw.replace(/[.,;:!?)\]]+$/, ''); const start = m.index ?? 0;
    if (start > last) parts.push(<Fragment key={`t${i}`}>{text.slice(last, start)}</Fragment>);
    let safe = false; try { safe = ['http:', 'https:'].includes(new URL(trimmed).protocol); } catch { /* not a URL */ }
    parts.push(safe ? <a key={`a${i}`} href={trimmed} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 break-all">{trimmed}</a> : <Fragment key={`u${i}`}>{trimmed}</Fragment>);
    last = start + trimmed.length; i++;
  }
  if (last < text.length) parts.push(<Fragment key="end">{text.slice(last)}</Fragment>);
  return <span className={cn('whitespace-pre-wrap break-words', className)}>{parts}</span>;
}

/** Highlights every occurrence of `query` inside `text` (used by search results). */
export function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const lower = text.toLowerCase(); const q = query.toLowerCase(); const out: ReactNode[] = []; let pos = 0; let k = 0;
  for (let idx = lower.indexOf(q); idx >= 0; idx = lower.indexOf(q, pos)) {
    if (idx > pos) out.push(text.slice(pos, idx));
    out.push(<mark key={k++} className="rounded bg-amber-200 px-0.5 text-foreground">{text.slice(idx, idx + q.length)}</mark>);
    pos = idx + q.length;
  }
  out.push(text.slice(pos));
  return <>{out.map((n, j) => <Fragment key={j}>{n}</Fragment>)}</>;
}

// --- emoji picker -----------------------------------------------------------
export function EmojiPicker({ onPick, onClose, className }: { onPick: (e: string) => void; onClose: () => void; className?: string }) {
  const [q, setQ] = useState(''); const [group, setGroup] = useState(EMOJI_GROUPS[0]!.id);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [onClose]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? EMOJI_GROUPS.flatMap((g) => g.emojis).filter((x) => x.k.includes(needle)) : EMOJI_GROUPS.find((g) => g.id === group)!.emojis;
  return (
    <div ref={ref} role="dialog" aria-label="Emoji picker" className={cn('z-30 w-72 rounded-lg border bg-card p-2 shadow-lg', className)}>
      <div className="relative mb-2"><Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search emoji" aria-label="Search emoji" className="h-8 w-full rounded-md border border-input bg-background pl-7 pr-2 text-sm" /></div>
      {!needle && <div className="mb-1 flex gap-1 border-b pb-1" role="tablist" aria-label="Emoji categories">
        {EMOJI_GROUPS.map((g) => <button key={g.id} role="tab" aria-selected={g.id === group} aria-label={g.label} title={g.label} onClick={() => setGroup(g.id)} className={cn('flex-1 rounded p-1 text-base hover:bg-secondary', g.id === group && 'bg-accent')}>{g.icon}</button>)}
      </div>}
      <div className="grid max-h-44 grid-cols-8 gap-0.5 overflow-y-auto" role="listbox" aria-label="Emoji">
        {shown.map((x) => <button key={x.e} role="option" aria-selected={false} aria-label={x.k || x.e} onClick={() => onPick(x.e)} className="rounded p-1 text-lg hover:bg-secondary">{x.e}</button>)}
        {shown.length === 0 && <p className="col-span-8 p-3 text-center text-xs text-muted-foreground">No emoji found</p>}
      </div>
    </div>
  );
}
export const EmojiButton = ({ onClick, label = 'Add emoji' }: { onClick: () => void; label?: string }) => (
  <button type="button" onClick={onClick} aria-label={label} className="rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><Smile className="h-5 w-5" aria-hidden /></button>
);

// --- attachments ------------------------------------------------------------
/** Fetches the file with the Bearer token and shows it from memory (a plain <img src> cannot send the token). */
export function useAttachmentUrl(id: string, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null); const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return; let revoked: string | null = null; let cancelled = false;
    chatApi.download(id, true).then(({ blob }) => { if (cancelled) return; revoked = URL.createObjectURL(blob); setUrl(revoked); }).catch(() => !cancelled && setError(true));
    return () => { cancelled = true; if (revoked) URL.revokeObjectURL(revoked); };
  }, [id, enabled]);
  return { url, error };
}

export function AttachmentView({ attachment, mine }: { attachment: Attachment; mine?: boolean }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const isImage = attachment.kind === 'image';
  const { url, error } = useAttachmentUrl(attachment.id, isImage);
  const download = async () => { setBusy(true); setErr(null); try { const { blob } = await chatApi.download(attachment.id); saveBlob(blob, attachment.name); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };

  if (isImage) return (
    <div className="mt-1">
      {url ? <button onClick={() => setOpen(true)} aria-label={`Preview ${attachment.name}`} className="block overflow-hidden rounded-md"><img src={url} alt={attachment.name} className="max-h-56 max-w-full rounded-md object-cover" /></button>
        : <div className="flex h-24 w-40 items-center justify-center rounded-md bg-black/10 text-xs" aria-busy={!error}>{error ? <><ImageIcon className="mr-1 h-4 w-4" aria-hidden /> Couldn’t load</> : <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading image" />}</div>}
      <div className="mt-0.5 flex items-center gap-2 text-[11px] opacity-80"><span className="truncate">{attachment.name}</span><span>{fileSize(attachment.size)}</span>
        <button onClick={download} disabled={busy} className="inline-flex items-center gap-0.5 underline" aria-label={`Download ${attachment.name}`}><Download className="h-3 w-3" aria-hidden /> Download</button></div>
      {err && <p role="alert" className="text-[11px]">{err}</p>}
      <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle className="truncate pr-6">{attachment.name}</DialogTitle><DialogDescription>{fileSize(attachment.size)}</DialogDescription></DialogHeader>{url && <img src={url} alt={attachment.name} className="mx-auto max-h-[70vh] rounded-md" />}</DialogContent></Dialog>
    </div>
  );
  return (
    <div className="mt-1">
      <button onClick={download} disabled={busy} aria-label={`Download ${attachment.name}`} className={cn('flex w-full max-w-xs items-center gap-3 rounded-md border px-3 py-2 text-left text-sm', mine ? 'border-white/30 bg-white/10 hover:bg-white/20' : 'bg-secondary/60 hover:bg-secondary')}>
        {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <FileText className="h-5 w-5 shrink-0" aria-hidden />}
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{attachment.name}</span><span className="text-xs opacity-80">{fileSize(attachment.size)} · {attachment.name.split('.').pop()?.toUpperCase()}</span></span>
        <Download className="h-4 w-4 shrink-0" aria-hidden />
      </button>
      {err && <p role="alert" className="text-[11px]">{err}</p>}
    </div>
  );
}

export const CloseButton = ({ onClick, label }: { onClick: () => void; label: string }) => (
  <button type="button" onClick={onClick} aria-label={label} className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"><X className="h-4 w-4" aria-hidden /></button>
);
