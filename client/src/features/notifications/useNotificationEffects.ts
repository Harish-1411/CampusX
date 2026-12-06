import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { notificationsApi, type NotificationItem } from '@/lib/attendance';
import { acquireSocket, releaseSocket } from '@/lib/socket';
import { browserNotificationsSupported, playNotificationSound } from '@/lib/sound';
import { activeConversation } from '@/features/chat/ChatRealtime';

export const PREFS_KEY = ['notification-preferences'] as const;
export const usePreferences = () => useQuery({ queryKey: PREFS_KEY, queryFn: notificationsApi.preferences, staleTime: 5 * 60_000 });

/**
 * Reacts to live `notification:new` pushes: refreshes the centre, plays the chime, shows a toast or, when the tab is in
 * the background, an operating-system notification — each only if the user's preferences allow it.
 * Browser notifications use the standard Notification API (works while the app is open in a tab or window).
 */
export function useNotificationEffects() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const prefs = usePreferences();
  const prefsRef = useRef(prefs.data);
  prefsRef.current = prefs.data;

  useEffect(() => {
    const socket = acquireSocket();
    const onNew = (n: NotificationItem) => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      const p = prefsRef.current;
      const isChat = n.category === 'chat';
      const watching = isChat && !!n.meta?.conversationId && activeConversation.id === n.meta.conversationId && document.visibilityState === 'visible';
      if (watching) return; // you are looking at that conversation: no noise (reading it clears the notification)
      if (p?.soundEnabled !== false) playNotificationSound();
      const hidden = document.visibilityState === 'hidden';
      if (hidden && p?.browser.enabled && browserNotificationsSupported() && Notification.permission === 'granted') {
        try {
          const shown = new Notification(n.title, { body: p.browser.previews ? n.message : 'You have a new notification', tag: n.id, icon: '/favicon.svg' });
          shown.onclick = () => { window.focus(); if (n.link) navigate(n.link); shown.close(); };
        } catch { /* some browsers only allow notifications from a service worker */ }
        return;
      }
      toast.info(n.title, { description: n.message, action: n.link ? { label: 'Open', onClick: () => navigate(n.link!) } : undefined });
    };
    socket.on('notification:new', onNew);
    return () => { socket.off('notification:new', onNew); releaseSocket(); };
  }, [qc, navigate]);
}
