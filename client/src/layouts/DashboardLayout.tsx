import { Fragment, useEffect, useRef, useState } from 'react';
import { ChevronDown, LogOut, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ROLE_LABELS } from '@campusx/shared';
import { Logo } from '@/components/common/Logo';
import { useAuth } from '@/features/auth/AuthContext';
import { NotificationBell } from '@/features/notifications/NotificationBell';
import { ChatRealtime, useChatUnread } from '@/features/chat/ChatRealtime';
import { NAV } from '@/lib/nav';
import { cn } from '@/lib/utils';

function Breadcrumbs() {
  const { pathname } = useLocation();
  // Exact match first, otherwise the most specific section the path lives under (e.g. /app/ai/resumes/analyses/123 -> Resume analyzer).
  const current = NAV.find((n) => n.to === pathname) ?? [...NAV].filter((n) => n.to !== '/app' && pathname.startsWith(`${n.to}/`)).sort((a, b) => b.to.length - a.to.length)[0] ?? NAV[0]!;
  return (
    <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
      <ol className="flex items-center gap-2">
        <li><Link to="/app" className="hover:text-foreground">Dashboard</Link></li>
        {current.to !== '/app' && (<><li aria-hidden>/</li><li aria-current="page" className="font-medium text-foreground">{current.label}</li></>)}
      </ol>
    </nav>
  );
}

function UserMenu() {
  const { user, college, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  if (!user) return null;
  const initials = user.name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" className="flex items-center gap-2 rounded-md p-1.5 hover:bg-secondary">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy text-xs font-semibold text-white">{initials}</span>
        <span className="hidden text-left sm:block">
          <span className="block text-sm font-medium leading-tight">{user.name}</span>
          <span className="block text-xs leading-tight text-muted-foreground">{ROLE_LABELS[user.role]}</span>
        </span>
        <ChevronDown className="hidden h-4 w-4 text-muted-foreground sm:block" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-64 rounded-lg border bg-card p-1 shadow-lg">
          <div className="border-b px-3 py-2">
            <p className="truncate text-sm font-medium">{user.email}</p>
            <p className="truncate text-xs text-muted-foreground">{college?.name ?? 'Platform'}</p>
          </div>
          <button role="menuitem" className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-secondary" onClick={async () => { await logout(); navigate('/login'); }}>
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function DashboardLayout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => setMobileOpen(false), [pathname]);
  const items = NAV.filter((n) => user && n.roles.includes(user.role));
  const unread = useChatUnread().data?.unread ?? 0;

  const sidebar = (compact: boolean) => (
    <nav aria-label="Dashboard" className="flex flex-col gap-1 p-3">
      {items.map((item, i) => (
        <Fragment key={item.to}>
        {item.group && items[i - 1]?.group !== item.group && (compact
          ? <hr className="mx-3 my-2 border-white/10" aria-hidden />
          : <p className="mt-3 px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{item.group}</p>)}
        <NavLink to={item.to} end={item.end} title={compact ? item.label : undefined}
          className={({ isActive }) => cn('relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white', isActive && 'bg-primary text-white hover:bg-primary', compact && 'justify-center px-0')}>
          <item.icon className="h-4 w-4 shrink-0" aria-hidden />
          {!compact && item.label}
          {compact && <span className="sr-only">{item.label}</span>}
          {item.badge === 'chat' && unread > 0 && (
            <span data-testid="chat-unread" aria-label={`${unread} unread messages`} className={cn('flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-semibold text-white', compact ? 'absolute right-1 top-0.5 h-4 min-w-4 px-1 text-[10px]' : 'ml-auto')}>{unread > 99 ? '99+' : unread}</span>
          )}
        </NavLink>
        </Fragment>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className={cn('sticky top-0 hidden h-screen shrink-0 flex-col bg-navy transition-[width] md:flex', collapsed ? 'w-16' : 'w-60')}>
        <div className={cn('flex h-16 items-center border-b border-white/10 px-4', collapsed && 'justify-center px-0')}>
          {collapsed ? <Logo light className="[&>svg+*]:hidden" /> : <Logo light />}
        </div>
        <div className="flex-1 overflow-y-auto">{sidebar(collapsed)}</div>
        <button onClick={() => setCollapsed((c) => !c)} className="m-3 flex items-center justify-center gap-2 rounded-md py-2 text-xs text-slate-400 hover:bg-white/10 hover:text-white" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : (<><PanelLeftClose className="h-4 w-4" /> Collapse</>)}
        </button>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-navy/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute left-0 top-0 h-full w-64 bg-navy">
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
              <Logo light />
              <button onClick={() => setMobileOpen(false)} aria-label="Close menu" className="text-slate-300"><X className="h-5 w-5" /></button>
            </div>
            {sidebar(false)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b bg-background/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button className="rounded-md p-2 hover:bg-secondary md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
            <Breadcrumbs />
          </div>
          <div className="flex items-center gap-1"><NotificationBell /><UserMenu /></div>
        </header>
        <main className="flex-1 p-4 sm:p-6"><Outlet /></main>
        <ChatRealtime />
      </div>
    </div>
  );
}
