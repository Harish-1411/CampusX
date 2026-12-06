import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, CornerUpLeft, Flag, Loader2, Megaphone, MoreHorizontal, Pencil, Smile, Trash2, Copy } from 'lucide-react';
import { QUICK_REACTIONS } from '@/lib/emoji';
import type { Message } from '@/lib/chat';
import { cn } from '@/lib/utils';
import { AttachmentView, Avatar, EmojiPicker, LinkifiedText, ReceiptTicks, dayLabel, timeOf } from './chat-ui';

export interface MessageActions {
  me: string;
  canReact: boolean;
  isModerator: boolean;
  isGroup: boolean;
  onReply: (m: Message) => void;
  onEdit: (m: Message) => void;
  onDelete: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onReport: (m: Message) => void;
  onJump: (messageId: string) => void;
  onRetry: (m: Message) => void;
}

const Bubble = memo(function Bubble({ m, grouped, actions, highlighted }: { m: Message; grouped: boolean; actions: MessageActions; highlighted: boolean }) {
  const mine = m.sender.id === actions.me;
  const [menu, setMenu] = useState(false); const [picker, setPicker] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [menu]);

  if (m.kind === 'system') return <li data-message-id={m.id} className="my-2 text-center text-xs text-muted-foreground">{m.body}</li>;

  const canEdit = mine && !m.deleted && !m.pending && !m.failed;
  const canDelete = !m.deleted && !m.pending && (mine || actions.isModerator);
  const canReport = !mine && !m.deleted && !m.pending;
  const announcement = m.kind === 'announcement';

  return (
    <li data-message-id={m.id} id={`msg-${m.id}`} className={cn('group flex gap-2 px-1', mine ? 'flex-row-reverse' : 'flex-row', grouped ? 'mt-0.5' : 'mt-3', highlighted && 'rounded-lg bg-amber-100/70 transition-colors')}>
      {!mine && actions.isGroup ? (grouped ? <span className="w-7 shrink-0" /> : <Avatar name={m.sender.name} size="sm" className="mt-5" />) : null}
      <div className={cn('flex max-w-[85%] flex-col sm:max-w-[72%]', mine ? 'items-end' : 'items-start')}>
        {!grouped && !mine && actions.isGroup && <p className="mb-0.5 ml-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{m.sender.name}{['organizer', 'college_admin'].includes(m.sender.role) && <span className="rounded bg-accent px-1 text-[10px] font-semibold text-accent-foreground">{m.sender.role === 'organizer' ? 'Organizer' : 'Admin'}</span>}</p>}
        <div className={cn('relative', mine ? 'flex-row-reverse' : 'flex-row', 'flex items-start gap-1')}>
          <div className={cn('rounded-2xl px-3 py-2 text-sm shadow-sm', mine ? 'rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm border bg-card', announcement && 'border-2 border-amber-400 bg-amber-50 text-foreground', m.failed && 'opacity-80 ring-1 ring-destructive')}>
            {announcement && <p className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-amber-800"><Megaphone className="h-3.5 w-3.5" aria-hidden /> Announcement</p>}
            {m.replyTo && (
              <button onClick={() => !m.replyTo!.deleted && actions.onJump(m.replyTo!.messageId)} aria-label={`Jump to the message from ${m.replyTo.senderName}`} className={cn('mb-1.5 block w-full rounded-md border-l-4 px-2 py-1 text-left text-xs', mine && !announcement ? 'border-white/60 bg-white/15' : 'border-primary bg-secondary/70 text-foreground')}>
                <span className="block font-semibold">{m.replyTo.senderName || 'Message'}</span>
                <span className={cn('line-clamp-2', m.replyTo.deleted && 'italic opacity-70')}>{m.replyTo.deleted ? 'Original message deleted' : m.replyTo.preview}</span>
              </button>
            )}
            {m.deleted ? <span className="italic opacity-70">This message was deleted</span> : (
              <>
                {m.body && <LinkifiedText text={m.body} />}
                {m.attachments.map((a) => <AttachmentView key={a.id} attachment={a} mine={mine && !announcement} />)}
              </>
            )}
            <span className={cn('mt-1 flex items-center justify-end gap-1 text-[10px]', mine && !announcement ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
              {m.editedAt && !m.deleted && <span>edited</span>}
              <time dateTime={m.createdAt}>{timeOf(m.createdAt)}</time>
              {mine && !m.deleted && <ReceiptTicks receipt={m.receipt} pending={m.pending} failed={m.failed} />}
            </span>
            {m.failed && <button onClick={() => actions.onRetry(m)} className="mt-1 text-xs font-medium text-destructive underline">Not sent. Tap to retry</button>}
          </div>

          {!m.deleted && !m.pending && (
            <div ref={menuRef} className="relative flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
              {actions.canReact && <button aria-label="Add reaction" onClick={() => { setPicker((p) => !p); setMenu(false); }} className="rounded p-1 text-muted-foreground hover:bg-secondary"><Smile className="h-4 w-4" aria-hidden /></button>}
              <button aria-label="Reply" onClick={() => actions.onReply(m)} className="rounded p-1 text-muted-foreground hover:bg-secondary"><CornerUpLeft className="h-4 w-4" aria-hidden /></button>
              <button aria-label="More actions" aria-haspopup="menu" aria-expanded={menu} onClick={() => { setMenu((o) => !o); setPicker(false); }} className="rounded p-1 text-muted-foreground hover:bg-secondary"><MoreHorizontal className="h-4 w-4" aria-hidden /></button>
              {picker && (
                <div className={cn('absolute bottom-full z-20 mb-1', mine ? 'right-0' : 'left-0')}>
                  <div className="mb-1 flex gap-0.5 rounded-full border bg-card p-1 shadow-md" role="group" aria-label="Quick reactions">
                    {QUICK_REACTIONS.map((e) => <button key={e} aria-label={`React with ${e}`} onClick={() => { actions.onReact(m, e, !m.reactions.find((r) => r.emoji === e)?.reactedByMe); setPicker(false); }} className="rounded-full px-1.5 py-0.5 text-lg hover:bg-secondary">{e}</button>)}
                  </div>
                  <MorePicker onPick={(e) => { actions.onReact(m, e, true); setPicker(false); }} />
                </div>
              )}
              {menu && (
                <div role="menu" className={cn('absolute top-full z-20 mt-1 w-40 rounded-md border bg-card p-1 text-sm shadow-lg', mine ? 'right-0' : 'left-0')}>
                  {m.body && <MenuItem icon={Copy} label="Copy text" onClick={() => { void navigator.clipboard?.writeText(m.body); setMenu(false); }} />}
                  {canEdit && <MenuItem icon={Pencil} label="Edit" onClick={() => { actions.onEdit(m); setMenu(false); }} />}
                  {canDelete && <MenuItem icon={Trash2} label="Delete" danger onClick={() => { actions.onDelete(m); setMenu(false); }} />}
                  {canReport && <MenuItem icon={Flag} label="Report" onClick={() => { actions.onReport(m); setMenu(false); }} />}
                </div>
              )}
            </div>
          )}
        </div>
        {m.reactions.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Reactions">
            {m.reactions.map((r) => (
              <button key={r.emoji} disabled={!actions.canReact} aria-pressed={r.reactedByMe} aria-label={`${r.emoji} ${r.count} ${r.count === 1 ? 'reaction' : 'reactions'}${r.reactedByMe ? ', including yours' : ''}`} onClick={() => actions.onReact(m, r.emoji, !r.reactedByMe)}
                className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs', r.reactedByMe ? 'border-primary bg-accent text-accent-foreground' : 'bg-card hover:bg-secondary')}>
                <span>{r.emoji}</span><span className="tabular-nums">{r.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </li>
  );
});

function MorePicker({ onPick }: { onPick: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button onClick={() => setOpen(true)} className="rounded-md border bg-card px-2 py-1 text-xs shadow-md hover:bg-secondary">More emoji…</button>;
  return <EmojiPicker onPick={onPick} onClose={() => setOpen(false)} />;
}
const MenuItem = ({ icon: Icon, label, onClick, danger }: { icon: typeof Copy; label: string; onClick: () => void; danger?: boolean }) => (
  <button role="menuitem" onClick={onClick} className={cn('flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-secondary', danger && 'text-destructive')}><Icon className="h-4 w-4" aria-hidden /> {label}</button>
);

export interface MessageListProps {
  messages: Message[];
  actions: MessageActions;
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  firstUnreadSeq: number | null;
  focusId: string | null;
  isGroup: boolean;
}

export function MessageList({ messages, actions, hasMore, loadingOlder, onLoadOlder, firstUnreadSeq, focusId, isGroup }: MessageListProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const prevHeight = useRef(0); const prevCount = useRef(0); const prevLast = useRef<string | null>(null);
  const [atBottom, setAtBottom] = useState(true); const [flash, setFlash] = useState<string | null>(null);

  const onScroll = useCallback(() => {
    const el = scroller.current; if (!el) return;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    if (el.scrollTop < 60 && hasMore && !loadingOlder) { prevHeight.current = el.scrollHeight; onLoadOlder(); }
  }, [hasMore, loadingOlder, onLoadOlder]);

  // Keep the viewport stable when older messages are prepended; follow the conversation when a new one arrives and you are at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    const last = messages[messages.length - 1];
    if (prevCount.current === 0) el.scrollTop = el.scrollHeight;
    else if (prevHeight.current && el.scrollHeight > prevHeight.current && messages[0]?.id !== undefined && last?.id === prevLast.current) { el.scrollTop += el.scrollHeight - prevHeight.current; }
    else if (last && last.id !== prevLast.current && (atBottom || last.sender.id === actions.me)) el.scrollTop = el.scrollHeight;
    prevHeight.current = 0; prevCount.current = messages.length; prevLast.current = last?.id ?? null;
  }, [messages, atBottom, actions.me]);

  const jump = useCallback((id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' }); setFlash(id); setTimeout(() => setFlash(null), 1600);
  }, []);
  useEffect(() => { if (focusId) jump(focusId); }, [focusId, jump, messages.length]); // retries while older pages load in
  const withJump = { ...actions, onJump: jump };

  let lastDay = ''; let dividerShown = false;
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto px-3 py-4 sm:px-5">
        {hasMore && <div className="mb-3 flex justify-center">{loadingOlder ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading earlier messages" /> : <button onClick={onLoadOlder} className="rounded-full border bg-card px-3 py-1 text-xs hover:bg-secondary">Load earlier messages</button>}</div>}
        {!hasMore && messages.length > 0 && <p className="mb-3 text-center text-xs text-muted-foreground">Beginning of the conversation</p>}
        <ul role="log" aria-live="polite" aria-label="Messages" className="flex flex-col">
          {messages.map((m, i) => {
            const day = dayLabel(m.createdAt); const showDay = day !== lastDay; lastDay = day;
            const prev = messages[i - 1];
            const grouped = !showDay && !!prev && prev.sender.id === m.sender.id && prev.kind === m.kind && m.kind === 'text' && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
            const showUnread = !dividerShown && firstUnreadSeq !== null && m.seq >= firstUnreadSeq && m.sender.id !== actions.me; if (showUnread) dividerShown = true;
            return (
              <Fragment key={m.id}>
                {showDay && <li role="separator" aria-label={day} className="my-3 flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" /><span className="rounded-full bg-secondary px-2.5 py-0.5 font-medium">{day}</span><span className="h-px flex-1 bg-border" /></li>}
                {showUnread && <li role="separator" aria-label="New messages" className="my-3 flex items-center gap-3 text-xs font-semibold text-primary"><span className="h-px flex-1 bg-primary/40" />New messages<span className="h-px flex-1 bg-primary/40" /></li>}
                <Bubble m={m} grouped={grouped} actions={{ ...withJump, isGroup }} highlighted={flash === m.id} />
              </Fragment>
            );
          })}
        </ul>
      </div>
      {!atBottom && <button onClick={() => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); }} aria-label="Scroll to latest message" className="absolute bottom-3 right-4 flex h-9 w-9 items-center justify-center rounded-full border bg-card shadow-md hover:bg-secondary"><ArrowDown className="h-4 w-4" aria-hidden /></button>}
    </div>
  );
}
