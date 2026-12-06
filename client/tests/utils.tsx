import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';

export const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });

/** Renders a page inside providers; when `outlet` is given the page sees it as the AttendanceLayout's outlet context. */
export function renderPage(ui: ReactElement, opts: { route?: string; path?: string; outlet?: unknown; client?: QueryClient } = {}) {
  const client = opts.client ?? newClient();
  const page = opts.outlet ? (
    <Routes><Route element={<Outlet context={opts.outlet} />}><Route path={opts.path ?? '*'} element={ui} /></Route></Routes>
  ) : (
    <Routes><Route path={opts.path ?? '*'} element={ui} /></Routes>
  );
  return { client, ...render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[opts.route ?? '/']}>{page}</MemoryRouter></QueryClientProvider>) };
}

export const EVENT = { id: 'ev1', title: 'Hack Night', slug: 'hack-night', status: 'ongoing', startAt: '2026-11-21T09:00:00Z', endAt: '2026-11-21T17:00:00Z' };

export const SUMMARY = (over: Record<string, unknown> = {}, totals: Record<string, unknown> = {}) => ({
  eventId: 'ev1', status: 'ongoing', finalized: false, sessionId: null, generatedAt: '2026-11-21T10:00:00Z',
  totals: { registered: 10, checkedIn: 3, checkedOut: 1, currentlyInside: 2, pending: 7, late: 1, absent: 0, excused: 0, manuallyUpdated: 0, percentage: 30, sessionParticipationPercentage: 30, ...totals },
  sessions: [], byCollege: [{ id: 'c1', name: 'Alpha College', registered: 10, attended: 3, late: 1, percentage: 30 }], byDepartment: [{ id: 'd1', name: 'Computer Science', registered: 6, attended: 2, late: 0, percentage: 33.3 }],
  timeline: [], binMinutes: 15, recentActivity: [], ...over,
});
