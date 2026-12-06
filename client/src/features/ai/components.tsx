import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, CheckCircle2, Copy, FileUp, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { AI_LIMITS, AI_PRIVACY_NOTE, type AiStatus, type JobStage, type JobStatus } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { aiApi } from '@/lib/ai';
import { cn } from '@/lib/utils';

export const useAiStatus = () => useQuery({ queryKey: ['ai', 'status'], queryFn: aiApi.status, staleTime: 60_000 });

/** Shown whenever the server reports that no AI provider is configured. Nothing on these pages pretends otherwise. */
export function AiConfigBanner({ status }: { status?: AiStatus }) {
  if (!status || status.configured) return null;
  return (
    <div role="alert" className="mb-6 flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <div className="text-sm">
        <p className="font-semibold">AI features are not configured</p>
        <p className="mt-1">{status.message}</p>
        {status.missing.length > 0 && <p className="mt-2">Missing: {status.missing.map((m) => <code key={m} className="mr-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs">{m}</code>)}</p>}
      </div>
    </div>
  );
}

export const PrivacyNote = () => (
  <p className="flex items-start gap-2 text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /><span>{AI_PRIVACY_NOTE}</span></p>
);

// ---------------------------------------------------------------------------
export const scoreTone = (n: number | null | undefined) =>
  n == null ? { label: 'Not scored', text: 'text-muted-foreground', stroke: 'stroke-slate-300', bar: 'bg-slate-300' }
  : n >= 75 ? { label: 'Strong', text: 'text-green-700', stroke: 'stroke-green-600', bar: 'bg-green-600' }
  : n >= 50 ? { label: 'Fair', text: 'text-amber-700', stroke: 'stroke-amber-500', bar: 'bg-amber-500' }
  : { label: 'Needs work', text: 'text-red-700', stroke: 'stroke-red-600', bar: 'bg-red-600' };

/** Circular score. The number AND a text label are shown, so meaning never depends on colour alone. */
export function ScoreRing({ value, label, size = 120, caption }: { value: number | null | undefined; label: string; size?: number; caption?: string }) {
  const tone = scoreTone(value);
  const r = 44, c = 2 * Math.PI * r, pct = Math.max(0, Math.min(100, value ?? 0));
  return (
    <figure className="flex flex-col items-center gap-1" role="img" aria-label={value == null ? `${label}: not available` : `${label}: ${value} out of 100, ${tone.label}`}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" width={size} height={size} className="-rotate-90" aria-hidden>
          <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="stroke-secondary" />
          <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} className={cn('transition-[stroke-dashoffset] duration-700', tone.stroke)} />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-display text-2xl font-semibold tabular-nums">{value == null ? '–' : value}</span>
          <span className={cn('text-[11px] font-medium', tone.text)}>{tone.label}</span>
        </div>
      </div>
      <figcaption className="text-sm font-medium">{label}</figcaption>
      {caption && <span className="max-w-[10rem] text-center text-xs text-muted-foreground">{caption}</span>}
    </figure>
  );
}

export function ScoreBar({ label, value, hint, neutral }: { label: string; value: number; hint?: string; neutral?: boolean }) {
  const tone = scoreTone(value);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm"><span className="font-medium">{label}</span><span className={cn('tabular-nums', neutral ? 'text-muted-foreground' : tone.text)}>{neutral ? `${value}%` : `${value}/100 · ${tone.label}`}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn('h-full rounded-full', neutral ? 'bg-primary' : tone.bar)} style={{ width: `${value}%` }} />
      </div>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export const Chips = ({ items, variant = 'default', empty }: { items: string[]; variant?: 'default' | 'good' | 'bad' | 'warn'; empty?: string }) =>
  items.length === 0 ? <p className="text-sm text-muted-foreground">{empty ?? 'None'}</p> : (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((t) => (
        <li key={t} className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', variant === 'good' && 'bg-green-100 text-green-800', variant === 'bad' && 'bg-red-100 text-red-800', variant === 'warn' && 'bg-amber-100 text-amber-900', variant === 'default' && 'bg-accent text-accent-foreground')}>{t}</li>
      ))}
    </ul>
  );

export const BulletList = ({ items, empty }: { items: string[]; empty?: string }) =>
  items.length === 0 ? <p className="text-sm text-muted-foreground">{empty ?? 'Nothing to show.'}</p> : (
    <ul className="space-y-1.5 text-sm">{items.map((t) => <li key={t} className="flex gap-2"><span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /><span>{t}</span></li>)}</ul>
  );

// ---------------------------------------------------------------------------
const STEPS: { stage: JobStage; label: string }[] = [
  { stage: 'queued', label: 'Queued' }, { stage: 'extracting', label: 'Reading document' }, { stage: 'analyzing', label: 'AI analysis' }, { stage: 'scoring', label: 'Scoring' }, { stage: 'done', label: 'Done' },
];

/** Real progress: the stage comes from the server, which records each step as it happens. */
export function JobProgress({ stage, status, error }: { stage: JobStage; status: JobStatus; error?: { code: string; message: string } | null }) {
  const idx = STEPS.findIndex((s) => s.stage === stage);
  const failed = status === 'failed';
  return (
    <div role="status" aria-live="polite" className="rounded-lg border bg-card p-4">
      <ol className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {STEPS.map((s, i) => {
          const done = status === 'completed' || i < idx; const current = i === idx && !failed && status !== 'completed';
          return (
            <li key={s.stage} className={cn('flex items-center gap-1.5', done ? 'text-green-700' : current ? 'font-medium text-foreground' : 'text-muted-foreground')} aria-current={current ? 'step' : undefined}>
              {done ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : current ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : failed && i === idx ? <XCircle className="h-4 w-4 text-red-600" aria-hidden /> : <span className="h-4 w-4 rounded-full border" aria-hidden />}
              {s.label}
            </li>
          );
        })}
      </ol>
      {failed && <p role="alert" className="mt-3 text-sm text-red-700">{error?.message ?? 'The analysis failed.'}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
/** "PDF", "PDF or DOCX", "PDF, DOCX or TXT". */
export const formatList = (items: readonly string[]) => { const u = items.map((a) => a.toUpperCase()); return u.length < 2 ? u.join('') : `${u.slice(0, -1).join(', ')} or ${u[u.length - 1]}`; };

export function formatBytes(n: number) { return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`; }

export function validateResumeFile(file: File, allowed: readonly string[] = ['pdf', 'docx'], maxBytes: number = AI_LIMITS.resumeMaxBytes): string | null {
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  if (!allowed.includes(ext)) return `Unsupported file type. Upload a ${formatList(allowed)} file.`;
  if (file.size === 0) return 'This file is empty.';
  if (file.size > maxBytes) return `This file is ${formatBytes(file.size)}. The maximum size is ${formatBytes(maxBytes)}.`;
  return null;
}

/** Drag-and-drop AND click/keyboard upload. Validates type and size before anything leaves the browser (the server re-checks by content). */
export function UploadDropzone({ onFile, busy, allowed = ['pdf', 'docx'], maxBytes = AI_LIMITS.resumeMaxBytes, title = 'Drag and drop your resume here', hint, id = 'resume-file' }: {
  onFile: (file: File) => void; busy?: boolean; allowed?: readonly string[]; maxBytes?: number; title?: string; hint?: ReactNode; id?: string;
}) {
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const take = useCallback((files: FileList | null) => {
    const f = files?.[0]; if (!f) return;
    const problem = validateResumeFile(f, allowed, maxBytes);
    setError(problem);
    if (!problem) onFile(f);
  }, [allowed, maxBytes, onFile]);
  return (
    <div>
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) take(e.dataTransfer.files); }}
        className={cn('flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-8 text-center transition-colors', over ? 'border-primary bg-accent' : 'border-input bg-card', busy && 'opacity-70')}
        data-testid="dropzone"
      >
        {busy ? <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden /> : <FileUp className="h-8 w-8 text-primary" aria-hidden />}
        <p className="font-medium">{busy ? 'Uploading and reading your file…' : title}</p>
        <p className="text-sm text-muted-foreground">{formatList(allowed)} · up to {formatBytes(maxBytes)}{hint ? <> · {hint}</> : null}</p>
        <input ref={input} id={id} type="file" className="sr-only" aria-label={`Choose a ${formatList(allowed)} file to upload`} accept={allowed.map((a) => `.${a}`).join(',')} disabled={busy} onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>Choose a file</Button>
      </div>
      <p role="alert" className={cn('mt-2 text-sm text-red-700', !error && 'sr-only')}>{error ?? ''}</p>
    </div>
  );
}

export function CopyButton({ text, label = 'Copy', className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(t); }, [copied]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* ignore */ } ta.remove(); }
    setCopied(true);
  };
  return (
    <Button type="button" variant="ghost" size="sm" onClick={copy} className={className} aria-label={copied ? 'Copied' : label}>
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}<span className="ml-1">{copied ? 'Copied' : label}</span>
    </Button>
  );
}

const MarkdownImpl = lazy(() => import('./Markdown'));
/** Markdown renders from a lazily loaded chunk; until it arrives the raw text is shown so nothing flashes empty. */
export const Markdown = ({ children }: { children: string }) => (
  <Suspense fallback={<div className="whitespace-pre-wrap text-sm">{children}</div>}><MarkdownImpl>{children}</MarkdownImpl></Suspense>
);

export const SectionCard = ({ title, description, children, actions, className }: { title: string; description?: string; children: ReactNode; actions?: ReactNode; className?: string }) => (
  <section className={cn('rounded-lg border bg-card', className)}>
    <header className="flex items-start justify-between gap-3 p-5 pb-3">
      <div><h2 className="font-display text-base font-semibold">{title}</h2>{description && <p className="text-sm text-muted-foreground">{description}</p>}</div>
      {actions}
    </header>
    <div className="p-5 pt-2">{children}</div>
  </section>
);
