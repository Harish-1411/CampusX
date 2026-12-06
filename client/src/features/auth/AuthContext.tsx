import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { can, type Permission } from '@campusx/shared';
import { refreshSession, setAccessToken, setSessionLostHandler } from '@/lib/api';
import { authApi } from '@/services';
import type { CollegeSummary, User } from '@/types/api';

interface AuthState {
  status: 'loading' | 'authenticated' | 'anonymous';
  user: User | null;
  college: CollegeSummary | null;
  login: (email: string, password: string) => Promise<User>;
  registerStudent: (body: Record<string, unknown>) => Promise<User>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
  hasPermission: (p: Permission) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [college, setCollege] = useState<CollegeSummary | null>(null);

  const clear = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setCollege(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  const load = useCallback(async () => {
    const me = await authApi.me();
    setUser(me.user);
    setCollege(me.college);
    setStatus('authenticated');
    return me.user;
  }, []);

  useEffect(() => {
    setSessionLostHandler(clear);
    let cancelled = false;
    (async () => {
      const session = await refreshSession(); // restores the session from the httpOnly refresh cookie
      if (cancelled) return;
      if (!session) return setStatus('anonymous');
      try { await load(); } catch { clear(); }
    })();
    return () => { cancelled = true; setSessionLostHandler(null); };
  }, [clear, load]);

  const value = useMemo<AuthState>(() => ({
    status, user, college,
    async login(email, password) {
      const res = await authApi.login({ email, password });
      setAccessToken(res.accessToken);
      return load();
    },
    async registerStudent(body) {
      const res = await authApi.register(body);
      setAccessToken(res.accessToken);
      return load();
    },
    async logout() {
      try { await authApi.logout(); } finally { clear(); }
    },
    reload: async () => { await load(); },
    hasPermission: (p) => (user ? can(user.role, p) : false),
  }), [status, user, college, load, clear]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
