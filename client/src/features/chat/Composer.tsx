import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { FileText, Loader2, Megaphone, Paperclip, Pencil, Send, X } from 'lucide-react';
import { CHAT_LIMITS, CHAT_MIME_EXTENSIONS, CHAT_UPLOAD_RULES } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { chatApi, type Attachment, type Message } from '@/lib/chat';
import { acquireSocket, releaseSocket } from '@/lib/socket';
import { cn } from '@/lib/utils';
import { CloseButton, EmojiButton, EmojiPicker, fileSize } from './chat-ui';

const ACCEPT = Object.values(CHAT_MIME_EXTENSIONS).flat().map((e) => `.${e}`).join(',');
const ALLOWED_EXT = new Set(Object.values(CHAT_MIME_EXTENSIONS).flat());

/** Early, friendly feedback. The server re-validates everything by content, so this is convenience, not security. */
export function checkFile(file: File): string | null {
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  if (!ALLOWED_EXT.has(ext)) return `“${file.name}” is not a supported file type.`;
  const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
  const max = isImage ? CHAT_UPLOAD_RULES.image.maxBytes : CHAT_UPLOAD_RULES.document.maxBytes;
  if (file.size === 0) return `“${file.name}” is empty.`;
  if (file.size > max) return `“${file.name}” is too large (${isImage ? 'images' : 'documents'} can be up to ${Math.round(max / 1048576)} MB).`;
  return null;
}

interface Pending { key: string; name: string; size: number; status: 'uploading' | 'done' | 'error'; attachment?: Attachment; error?: string; file: File }
export interface SendPayload { body: string; attachmentIds: string[]; attachments: Attachment[]; replyTo?: Message; replyToId?: string; kind: 'text' | 'announcement' }

const drafts = new Map<string, string>(); // survives switching conversations within the session

export interface ComposerProps {
  conversationId: string;
  disabledReason: string | null;
  canAnnounce: boolean;
  replyTo: Message | null; onCancelReply: () => void;
  editing: Message | null; onCancelEdit: () => void;
  onSend: (p: SendPayload) => Promise<void>;
  onSaveEdit: (m: Message, body: string) => Promise<void>;
}

export function Composer({ conversationId, disabledReason, canAnnounce, replyTo, onCancelReply, editing, onCancelEdit, onSend, onSaveEdit }: ComposerProps) {
  const [text, setText] = useState(() => drafts.get(conversationId) ?? '');
  const [files, setFiles] = useState<Pending[]>([]);
  const [emoji, setEmoji] = useState(false); const [announce, setAnnounce] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [drag, setDrag] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null); const fileInput = useRef<HTMLInputElement>(null);
  const typingSent = useRef(0); const stopTimer = useRef<ReturnType<typeof setTimeout>>();
  const socketRef = useRef<ReturnType<typeof acquireSocket> | null>(null);

  useEffect(() => { socketRef.current = acquireSocket(); return () => { socketRef.current = null; releaseSocket(); }; }, []);
  // Switching conversation: load that conversation's draft, drop attachments that belong to the previous one.
  useEffect(() => { setText(drafts.get(conversationId) ?? ''); setFiles([]); setError(null); setAnnounce(false); }, [conversationId]);
  useEffect(() => { if (editing) { setText(editing.body); setFiles([]); area.current?.focus(); } else if (!editing) setText(drafts.get(conversationId) ?? ''); }, [editing, conversationId]);
  useEffect(() => { if (replyTo) area.current?.focus(); }, [replyTo]);
  useEffect(() => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; } }, [text]);
  useEffect(() => () => clearTimeout(stopTimer.current), []);

  const stopTyping = useCallback(() => { clearTimeout(stopTimer.current); if (typingSent.current) { typingSent.current = 0; socketRef.current?.emit('typing:stop', { conversationId }); } }, [conversationId]);
  const onChange = (v: string) => {
    setText(v); if (!editing) drafts.set(conversationId, v); setError(null);
    if (!v.trim() || editing) return stopTyping();
    const now = Date.now();
    if (now - typingSent.current > 2500) { typingSent.current = now; socketRef.current?.emit('typing:start', { conversationId }); }
    clearTimeout(stopTimer.current); stopTimer.current = setTimeout(stopTyping, 3000);
  };

  const upload = useCallback(async (p: Pending) => {
    setFiles((f) => f.map((x) => (x.key === p.key ? { ...x, status: 'uploading', error: undefined } : x)));
    try { const attachment = await chatApi.upload(conversationId, p.file); setFiles((f) => f.map((x) => (x.key === p.key ? { ...x, status: 'done', attachment } : x))); }
    catch (e) { setFiles((f) => f.map((x) => (x.key === p.key ? { ...x, status: 'error', error: errorMessage(e) } : x))); }
  }, [conversationId]);

  const addFiles = (list: FileList | File[]) => {
    setError(null);
    const incoming = [...list]; const room = CHAT_LIMITS.maxAttachmentsPerMessage - files.length;
    if (incoming.length > room) setError(`You can attach up to ${CHAT_LIMITS.maxAttachmentsPerMessage} files per message.`);
    for (const file of incoming.slice(0, Math.max(0, room))) {
      const problem = checkFile(file);
      if (problem) { setError(problem); continue; }
      const p: Pending = { key: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`, name: file.name, size: file.size, status: 'uploading', file };
      setFiles((f) => [...f, p]); void upload(p);
    }
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (!disabledReason && !editing && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); };
  const onPaste = (e: ClipboardEvent) => { const fs = [...e.clipboardData.files]; if (fs.length && !disabledReason && !editing) { e.preventDefault(); addFiles(fs); } };

  const uploading = files.some((f) => f.status === 'uploading');
  const ready = files.filter((f) => f.status === 'done').map((f) => f.attachment!.id);
  const canSend = !busy && !uploading && !disabledReason && (editing ? text.trim().length > 0 : text.trim().length > 0 || ready.length > 0) && text.length <= CHAT_LIMITS.maxMessageLength;

  const submit = async () => {
    if (!canSend) return;
    setBusy(true); setError(null); stopTyping();
    try {
      if (editing) { await onSaveEdit(editing, text.trim()); onCancelEdit(); }
      else {
        await onSend({ body: text.trim(), attachmentIds: ready, attachments: files.filter((f) => f.status === 'done').map((f) => f.attachment!), replyTo: replyTo ?? undefined, replyToId: replyTo?.id, kind: announce ? 'announcement' : 'text' });
        setText(''); drafts.delete(conversationId); setFiles([]); setAnnounce(false); onCancelReply();
      }
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); area.current?.focus(); }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
    if (e.key === 'Escape') { if (editing) onCancelEdit(); else if (replyTo) onCancelReply(); }
  };
  const insert = (e: string) => {
    const el = area.current; const s = el?.selectionStart ?? text.length; const t = el?.selectionEnd ?? text.length;
    onChange(text.slice(0, s) + e + text.slice(t)); setEmoji(false);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(s + e.length, s + e.length); });
  };

  if (disabledReason) return <div role="status" className="border-t bg-secondary/50 px-4 py-3 text-center text-sm text-muted-foreground">{disabledReason}</div>;

  const over = text.length > CHAT_LIMITS.maxMessageLength - 200;
  return (
    <div className={cn('relative border-t bg-card', drag && 'ring-2 ring-inset ring-primary')} onDragOver={(e) => { e.preventDefault(); if (!editing) setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
      {replyTo && <div className="flex items-start gap-2 border-b bg-secondary/50 px-4 py-2 text-xs"><div className="min-w-0 flex-1 border-l-4 border-primary pl-2"><p className="font-semibold">Replying to {replyTo.sender.name}</p><p className="truncate text-muted-foreground">{replyTo.body || '📎 Attachment'}</p></div><CloseButton onClick={onCancelReply} label="Cancel reply" /></div>}
      {editing && <div className="flex items-center gap-2 border-b bg-amber-50 px-4 py-2 text-xs"><Pencil className="h-3.5 w-3.5" aria-hidden /><p className="flex-1 font-medium">Editing message</p><CloseButton onClick={onCancelEdit} label="Cancel editing" /></div>}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 border-b px-4 py-2" aria-label="Attachments to send">
          {files.map((f) => (
            <li key={f.key} className={cn('flex max-w-[16rem] items-center gap-2 rounded-md border px-2 py-1 text-xs', f.status === 'error' && 'border-destructive bg-red-50')}>
              {f.status === 'uploading' ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-label="Uploading" /> : <FileText className="h-4 w-4 shrink-0" aria-hidden />}
              <span className="min-w-0"><span className="block truncate font-medium">{f.name}</span><span className={cn('block', f.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>{f.status === 'error' ? f.error : fileSize(f.size)}</span></span>
              {f.status === 'error' && <button onClick={() => void upload(f)} className="underline">Retry</button>}
              <CloseButton onClick={() => setFiles((x) => x.filter((y) => y.key !== f.key))} label={`Remove ${f.name}`} />
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="px-4 pt-2 text-xs text-destructive">{error}</p>}
      <div className="flex items-end gap-1 p-2 sm:p-3">
        {!editing && <>
          <input ref={fileInput} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose files to attach" data-testid="file-input" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
          <button type="button" onClick={() => fileInput.current?.click()} aria-label="Attach a file" className="rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><Paperclip className="h-5 w-5" aria-hidden /></button>
        </>}
        <div className="relative"><EmojiButton onClick={() => setEmoji((o) => !o)} />{emoji && <EmojiPicker className="absolute bottom-full left-0 mb-2" onPick={insert} onClose={() => setEmoji(false)} />}</div>
        <textarea ref={area} value={text} onChange={(e) => onChange(e.target.value)} onKeyDown={onKey} onPaste={onPaste} onBlur={stopTyping} rows={1} maxLength={CHAT_LIMITS.maxMessageLength + 100}
          aria-label="Message" placeholder={editing ? 'Edit your message' : drag ? 'Drop files to attach' : 'Write a message'} className="max-h-40 min-h-[40px] flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm" />
        <Button type="button" size="icon" onClick={() => void submit()} disabled={!canSend} loading={busy} aria-label={editing ? 'Save changes' : 'Send message'} className="h-10 w-10 shrink-0">{!busy && <Send className="h-4 w-4" aria-hidden />}</Button>
      </div>
      <div className="flex items-center justify-between px-4 pb-2 text-[11px] text-muted-foreground">
        <span>{editing ? 'Enter to save · Esc to cancel' : 'Enter to send · Shift+Enter for a new line'}</span>
        <span className="flex items-center gap-3">
          {canAnnounce && !editing && <label className="flex cursor-pointer items-center gap-1 font-medium text-foreground"><input type="checkbox" checked={announce} onChange={(e) => setAnnounce(e.target.checked)} /><Megaphone className="h-3.5 w-3.5" aria-hidden /> Send as announcement</label>}
          {over && <span className={cn(text.length > CHAT_LIMITS.maxMessageLength && 'font-semibold text-destructive')} aria-live="polite">{text.length}/{CHAT_LIMITS.maxMessageLength}</span>}
        </span>
      </div>
      {drag && <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-primary/10 text-sm font-medium text-primary"><X className="hidden" />Drop files to attach</div>}
    </div>
  );
}
