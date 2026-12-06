import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { EVENT_CATEGORIES } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, ErrorState, Pagination } from '@/components/common';
import { EventCard, EventCardSkeleton } from '@/components/common/EventCard';
import { CATEGORY_LABELS, MODE_LABELS } from '@/lib/events';
import { cn } from '@/lib/utils';
import { catalogApi, collegesApi } from '@/services';
import { useAuth } from '@/features/auth/AuthContext';

const PAGE_SIZE = 12;

export default function Explore() {
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const get = (k: string, d = '') => params.get(k) ?? d;
  const categories = useMemo(() => get('category').split(',').filter(Boolean), [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = Math.max(1, Number(get('page', '1')) || 1);

  // The search box is debounced so we don't query on every keystroke.
  const [text, setText] = useState(get('q'));
  useEffect(() => {
    const t = setTimeout(() => { if (text !== get('q')) update({ q: text, page: '' }); }, 350);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setText(get('q')), [params.get('q')]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const toggleCategory = (c: string) => update({ category: (categories.includes(c) ? categories.filter((x) => x !== c) : [...categories, c]).join(',') });

  const query = {
    q: get('q'), category: get('category'), mode: get('mode'), participation: get('participation'), collegeId: get('collegeId'),
    when: get('when', 'current'), sort: get('sort', 'soonest'), registrationOpen: get('open') === '1' ? 'true' : '', page, limit: PAGE_SIZE,
  };
  const events = useQuery({ queryKey: ['catalog', query, user?.id], queryFn: () => catalogApi.list(query), placeholderData: (prev) => prev });
  const colleges = useQuery({ queryKey: ['colleges-public', 'all'], queryFn: () => collegesApi.publicList({ limit: 100 }), staleTime: 5 * 60_000 });

  const activeFilters = ['category', 'mode', 'participation', 'collegeId', 'open', 'q'].filter((k) => get(k)).length + (get('when', 'current') !== 'current' ? 1 : 0);
  const [showFilters, setShowFilters] = useState(false);

  const filters = (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Select aria-label="Format" value={get('mode')} onChange={(e) => update({ mode: e.target.value })}>
        <option value="">Any format</option>
        {Object.entries(MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
      <Select aria-label="Participation" value={get('participation')} onChange={(e) => update({ participation: e.target.value })}>
        <option value="">Individual or team</option><option value="individual">Individual</option><option value="team">Team</option>
      </Select>
      <Select aria-label="College" value={get('collegeId')} onChange={(e) => update({ collegeId: e.target.value })}>
        <option value="">Any college</option>
        {colleges.data?.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <Select aria-label="When" value={get('when', 'current')} onChange={(e) => update({ when: e.target.value === 'current' ? '' : e.target.value })}>
        <option value="current">Upcoming & ongoing</option><option value="upcoming">Starting later</option><option value="ongoing">Happening now</option><option value="past">Past events</option><option value="all">All dates</option>
      </Select>
    </div>
  );

  return (
    <div className="container py-10">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-semibold">Explore events</h1>
        <p className="mt-2 text-muted-foreground">Hackathons, symposiums, workshops and competitions from colleges across CampusX.</p>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input className="pl-9" placeholder="Search by title, topic or tag" aria-label="Search events" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <Select className="sm:w-52" aria-label="Sort by" value={get('sort', 'soonest')} onChange={(e) => update({ sort: e.target.value === 'soonest' ? '' : e.target.value })}>
          <option value="soonest">Starting soonest</option><option value="closing">Registration closing soon</option><option value="newest">Recently published</option><option value="latest">Latest start date</option>
        </Select>
        <Button variant="outline" className="sm:hidden" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}><SlidersHorizontal className="h-4 w-4" /> Filters{activeFilters ? ` (${activeFilters})` : ''}</Button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Categories">
        {EVENT_CATEGORIES.map((c) => (
          <button key={c} onClick={() => toggleCategory(c)} aria-pressed={categories.includes(c)}
            className={cn('rounded-full border px-3 py-1 text-sm transition-colors', categories.includes(c) ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground')}>
            {CATEGORY_LABELS[c]}
          </button>
        ))}
      </div>

      <div className={cn('mt-4', !showFilters && 'hidden sm:block')}>{filters}</div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={get('open') === '1'} onChange={(e) => update({ open: e.target.checked ? '1' : '' })} />
          Only events open for registration
        </label>
        {activeFilters > 0 && <Button variant="ghost" size="sm" onClick={() => { setText(''); setParams({}, { replace: true }); }}><X className="h-4 w-4" /> Clear all filters</Button>}
      </div>

      <div className="mt-6" aria-live="polite">
        {events.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <EventCardSkeleton key={i} />)}</div>
        ) : events.isError ? (
          <div className="rounded-lg border bg-card"><ErrorState error={events.error} onRetry={() => events.refetch()} /></div>
        ) : events.data!.data.length === 0 ? (
          <div className="rounded-lg border bg-card">
            <EmptyState title="No events match your filters" description={activeFilters ? 'Try removing a filter or searching for something broader.' : 'No events have been published yet. Check back soon.'} action={activeFilters ? <Button variant="outline" onClick={() => { setText(''); setParams({}, { replace: true }); }}>Clear filters</Button> : undefined} />
          </div>
        ) : (
          <>
            <p className="mb-3 text-sm text-muted-foreground">{events.data!.meta.total} event{events.data!.meta.total === 1 ? '' : 's'}</p>
            <div className={cn('grid gap-4 md:grid-cols-2 xl:grid-cols-3', events.isFetching && 'opacity-70 transition-opacity')}>
              {events.data!.data.map((e) => <EventCard key={e.id} event={e} />)}
            </div>
            <div className="mt-6 overflow-hidden rounded-lg border bg-card"><Pagination meta={events.data!.meta} onPage={(p) => update({ page: p > 1 ? String(p) : '' })} /></div>
          </>
        )}
      </div>
    </div>
  );
}
