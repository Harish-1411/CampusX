import { Link, NavLink, Outlet } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/common/Logo';
import { useAuth } from '@/features/auth/AuthContext';
import { cn } from '@/lib/utils';

const links = [
  { to: '/', label: 'Home', end: true },
  { to: '/events', label: 'Explore events' },
  { to: '/colleges', label: 'Colleges' },
];

export function PublicLayout() {
  const { status } = useAuth();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
        <div className="container flex h-16 items-center justify-between">
          <Link to="/" aria-label="CampusX home"><Logo /></Link>
          <nav aria-label="Main" className="hidden gap-1 sm:flex">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cn('rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground', isActive && 'text-foreground')}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {status === 'authenticated' ? (
              <Button asChild size="sm"><Link to="/app">Open dashboard</Link></Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm"><Link to="/login">Sign in</Link></Button>
                <Button asChild size="sm"><Link to="/register">Create account</Link></Button>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="flex-1"><Outlet /></main>
      <footer className="border-t bg-navy text-slate-300">
        <div className="container flex flex-col gap-3 py-8 text-sm sm:flex-row sm:items-center sm:justify-between">
          <Logo light />
          <p>Inter-college events, hackathons and verified certificates.</p>
          <Link to="/apply" className="font-medium text-white underline-offset-4 hover:underline">Register your college</Link>
        </div>
      </footer>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children, wide }: { title: string; subtitle?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-screen flex-col">
      <div className="container flex h-16 items-center"><Link to="/" aria-label="CampusX home"><Logo /></Link></div>
      <div className="container flex flex-1 items-start justify-center pb-16 pt-6 sm:items-center">
        <div className={cn('w-full rounded-lg border bg-card p-6 sm:p-8', wide ? 'max-w-2xl' : 'max-w-md')}>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
