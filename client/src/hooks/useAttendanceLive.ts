import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { acquireSocket, releaseSocket } from '@/lib/socket';

export interface LiveUpdate { type: 'check_in' | 'check_out' | 'correction'; eventId: string; sessionId: string; at: string; attendee: { registrationId: string; name: string; state: string; isLate: boolean; method: string | null } }

/**
 * Subscribes to an event's live attendance feed and refreshes every attendance query when something happens.
 * `connected` is false while offline/rejected; screens then fall back to polling (see `liveRefetch`).
 */
export function useAttendanceLive(eventId: string, onUpdate?: (u: LiveUpdate) => void) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const cb = useRef(onUpdate);
  cb.current = onUpdate;

  useEffect(() => {
    if (!eventId) return;
    const s = acquireSocket();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => void qc.invalidateQueries({ queryKey: ['attendance', eventId] }), 350); };
    const subscribe = () => s.emit('attendance:subscribe', eventId, (r: { ok?: boolean } | undefined) => setConnected(!!r?.ok));
    const onConnect = () => { subscribe(); refresh(); };
    const onDisconnect = () => setConnected(false);
    const onMsg = (u: LiveUpdate) => { if (u.eventId !== eventId) return; cb.current?.(u); refresh(); };
    s.on('connect', onConnect); s.on('disconnect', onDisconnect); s.on('attendance:update', onMsg);
    if (s.connected) subscribe();
    return () => {
      clearTimeout(timer);
      s.off('connect', onConnect); s.off('disconnect', onDisconnect); s.off('attendance:update', onMsg);
      if (s.connected) s.emit('attendance:unsubscribe', eventId);
      releaseSocket();
    };
  }, [eventId, qc]);

  const liveRefetch: number | false = connected ? false : 15_000;
  return { connected, liveRefetch };
}
