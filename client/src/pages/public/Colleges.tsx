import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorState, Pagination, TableSkeleton } from '@/components/common';
import { collegesApi } from '@/services';

export default function CollegesPublic() {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const q = useQuery({ queryKey: ['colleges-public', debounced, page], queryFn: () => collegesApi.publicList({ search: debounced, page, limit: 12 }) });

  return (
    <div className="container py-12">
      <h1 className="text-3xl font-semibold">Colleges on CampusX</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">Every college listed here has been reviewed and approved by a platform administrator.</p>
      <div className="relative mt-6 max-w-md">
        <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden />
        <Input className="pl-9" placeholder="Search by name, code or city" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search colleges" />
      </div>
      <Card className="mt-6">
        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
          <EmptyState title="No colleges found" description={debounced ? 'Try a different search term.' : 'No college has been approved yet.'} action={!debounced ? <Link to="/apply" className="text-sm font-medium text-primary hover:underline">Be the first to register</Link> : undefined} />
        ) : (
          <>
            <ul className="divide-y">
              {q.data!.data.map((c) => (
                <li key={c.id} className="flex items-center gap-4 px-5 py-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent font-display text-sm font-semibold text-accent-foreground">{c.code.slice(0, 3)}</span>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.name}</p>
                    <p className="text-sm text-muted-foreground">{[c.address?.city, c.address?.state].filter(Boolean).join(', ') || 'Location not provided'}</p>
                  </div>
                  {c.website && <a href={c.website} target="_blank" rel="noopener noreferrer" className="ml-auto text-sm font-medium text-primary hover:underline">Website</a>}
                </li>
              ))}
            </ul>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
