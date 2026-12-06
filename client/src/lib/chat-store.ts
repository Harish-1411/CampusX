import { useSyncExternalStore } from 'react';
import type { Presence } from './chat-types';

/**
 * Tiny external store for ephemeral realtime state that must not live in the query cache:
 * who is typing where, and who is online. Updates are coalesced into new immutable snapshots.
 */
type Typing = Record<string, Record<string, { name: string; until: number }>>;
interface State { typing: Typing; presence: Record<string, Presence>; connected: boolean }

let state: State = { typing: {}, presence: {}, connected: false };
const subs = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const TYPING_TTL = 6000;

export const chatStore = {
  get: () => state,
  setConnected: (connected: boolean) => { if (state.connected !== connected) set({ connected }); },
  setTyping(conversationId: string, userId: string, name: string, isTyping: boolean) {
    const room = { ...(state.typing[conversationId] ?? {}) };
    if (isTyping) room[userId] = { name, until: Date.now() + TYPING_TTL }; else delete room[userId];
    set({ typing: { ...state.typing, [conversationId]: room } });
    if (isTyping) setTimeout(() => chatStore.expireTyping(), TYPING_TTL + 50);
  },
  /** A typing indicator that never receives "stop" (closed tab, lost connection) disappears on its own. */
  expireTyping() {
    const now = Date.now();
    let changed = false;
    const next: Typing = {};
    for (const [c, users] of Object.entries(state.typing)) {
      next[c] = {};
      for (const [u, v] of Object.entries(users)) { if (v.until > now) next[c]![u] = v; else changed = true; }
    }
    if (changed) set({ typing: next });
  },
  setPresence(userId: string, p: Presence) { set({ presence: { ...state.presence, [userId]: p } }); },
  mergePresence(map: Record<string, Presence>) { set({ presence: { ...state.presence, ...map } }); },
  reset() { state = { typing: {}, presence: {}, connected: false }; subs.forEach((f) => f()); },
};

export const useChatStore = <T,>(select: (s: State) => T): T => useSyncExternalStore(subscribe, () => select(state), () => select(state));
export const useTypingNames = (conversationId: string | undefined, me?: string): string[] =>
  useSyncExternalStore(subscribe, () => state.typing, () => state.typing) && conversationId
    ? Object.entries(state.typing[conversationId] ?? {}).filter(([u, v]) => u !== me && v.until > Date.now()).map(([, v]) => v.name)
    : [];
