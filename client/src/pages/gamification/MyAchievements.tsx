import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { Medal, Star, Trophy } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { EmptyState, ErrorState, PageHeader, Pagination, StatCard, TableSkeleton } from '@/components/common';
import { BadgeIcon } from '@/components/gamification/BadgeIcon';
import { errorMessage } from '@/lib/api';
import { gamificationApi } from '@/lib/gamification';
import { cn, formatDate } from '@/lib/utils';

type Tab = 'badges' | 'history' | 'rules';

export default function MyAchievements() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('badges');
  const profile = useQuery({ queryKey: ['my-profile'], queryFn: gamificationApi.profile });
  // Opening this page asks the server to check for anything verified but not yet rewarded. It is idempotent: it can never award twice.
  const refresh = useMutation({
    mutationFn: () => gamificationApi.refresh(),
    onSuccess: (r) => {
      if (r.awarded > 0) { toast.success(`You earned ${r.points} new point${r.points === 1 ? '' : 's'}${r.newBadges.length ? ` and ${r.newBadges.length === 1 ? 'a badge' : r.newBadges.length + ' badges'}: ${r.newBadges.join(', ')}` : ''}!`); qc.invalidateQueries({ queryKey: ['my-profile'] }); qc.invalidateQueries({ queryKey: ['my-history'] }); }
    },
  });
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; refresh.mutate(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const vis = useMutation({
    mutationFn: (v: 'visible' | 'anonymous') => gamificationApi.setVisibility(v),
    onSuccess: () => { toast.success('Leaderboard privacy updated'); qc.invalidateQueries({ queryKey: ['my-profile'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (profile.isLoading) return <><PageHeader title="Points & achievements" /><TableSkeleton rows={4} /></>;
  if (profile.isError) return <><PageHeader title="Points & achievements" /><ErrorState error={profile.error} onRetry={() => profile.refetch()} /></>;
  const p = profile.data!;

  return (
    <>
      <PageHeader title="Points & achievements" description="Everything here is earned from activity CampusX has verified — nothing can be claimed manually."
        actions={<Button asChild variant="outline"><Link to="/app/leaderboard"><Trophy className="h-4 w-4" /> Leaderboard</Link></Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total points" value={p.totalPoints} />
        <StatCard label="This month" value={p.monthlyPoints} />
        <StatCard label="College rank" value={p.rank ? `#${p.rank.rank}` : '—'} hint={p.rank ? `of ${p.rank.of} students with points` : p.hasCollege ? 'Earn points to be ranked' : 'Join a college to be ranked'} />
        <StatCard label="Badges" value={`${p.badges.length}${p.badges.length + p.progress.length ? ` / ${p.badges.length + p.progress.length}` : ''}`} />
      </div>

      <div className="mb-4 flex gap-1 border-b" role="tablist" aria-label="Achievements">
        {([['badges', 'Badges'], ['history', 'History'], ['rules', 'How points work']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>
        ))}
      </div>

      {tab === 'badges' && (
        <div className="space-y-6">
          <section aria-labelledby="earned-h">
            <h2 id="earned-h" className="mb-3 font-display text-lg font-semibold">Earned</h2>
            {p.badges.length === 0 ? <Card><EmptyState title="No badges yet" description="Attend events, earn certificates and complete career activities to unlock badges." /></Card> : (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {p.badges.map((b) => (
                  <li key={b.id}><Card className="flex gap-3 p-4"><BadgeIcon icon={b.icon} /><div className="min-w-0"><p className="font-semibold">{b.name}</p><p className="text-sm text-muted-foreground">{b.description}</p><p className="mt-1 text-xs text-muted-foreground">Earned {formatDate(b.awardedAt)}{b.reason ? ` · ${b.reason}` : ''}</p></div></Card></li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="progress-h">
            <h2 id="progress-h" className="mb-3 font-display text-lg font-semibold">In progress</h2>
            {p.progress.length === 0 ? <p className="text-sm text-muted-foreground">{p.hasCollege ? 'You have earned every available badge. Well done!' : 'Badges are offered by colleges. Join a college to see them.'}</p> : (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {p.progress.map((b) => (
                  <li key={b.badgeId}>
                    <Card className="flex gap-3 p-4">
                      <BadgeIcon icon={b.icon} locked />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">{b.name}</p><p className="text-sm text-muted-foreground">{b.criteriaText}</p>
                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label={`${b.name} progress`} aria-valuemin={0} aria-valuemax={b.threshold} aria-valuenow={b.current}>
                          <div className="h-full rounded-full bg-primary" style={{ width: `${b.percent}%` }} />
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{b.current} / {b.threshold} ({b.percent}%)</p>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Card className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div><p className="font-medium">Leaderboard privacy</p><p className="text-sm text-muted-foreground">Choose whether other students see your name on leaderboards. Staff of your college can always see it.</p></div>
            <Select aria-label="Leaderboard visibility" className="w-52" value={p.leaderboardVisibility} disabled={vis.isPending} onChange={(e) => vis.mutate(e.target.value as 'visible' | 'anonymous')}>
              <option value="visible">Show my name</option><option value="anonymous">Appear as “Anonymous student”</option>
            </Select>
          </Card>
        </div>
      )}
      {tab === 'history' && <History />}
      {tab === 'rules' && (
        <Card>
          <div className="space-y-1 p-5"><h2 className="font-display text-lg font-semibold">How points are calculated</h2><p className="text-sm text-muted-foreground">Points are added only when CampusX can verify the activity from its own records. Each qualifying activity pays once.</p></div>
          <ul className="divide-y border-t">
            {p.rules.map((r) => (
              <li key={r.key} className="flex flex-col gap-1 p-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0"><p className="font-medium">{r.label} {!r.active && <Badge variant="muted">Not counting</Badge>}</p><p className="text-sm text-muted-foreground">{r.description}</p>{r.maxPerUser && <p className="text-xs text-muted-foreground">Counts for your first {r.maxPerUser} only.</p>}</div>
                <p className="flex shrink-0 items-center gap-1 text-lg font-semibold"><Star className="h-4 w-4 text-amber-500" aria-hidden />{r.active ? `+${r.points}` : '0'}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<'' | 'points' | 'badge'>('');
  const q = useQuery({ queryKey: ['my-history', page, kind], queryFn: () => gamificationApi.history({ page, limit: 10, kind: kind || undefined }) });
  return (
    <Card>
      <div className="flex items-center justify-between gap-2 p-4">
        <h2 className="font-display text-lg font-semibold">Activity history</h2>
        <Select aria-label="Filter history" className="w-40" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setPage(1); }}><option value="">Points & badges</option><option value="points">Points only</option><option value="badge">Badges only</option></Select>
      </div>
      {q.isLoading ? <TableSkeleton rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState title="Nothing here yet" description="Your points and badges will be listed here with the reason for each." /> : (
        <>
          <ul className="divide-y border-t">
            {q.data!.data.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 gap-3"><span aria-hidden className="mt-0.5 text-amber-600">{a.kind === 'badge' ? <Medal className="h-5 w-5" /> : <Star className="h-5 w-5" />}</span>
                  <div className="min-w-0"><p className="font-medium">{a.kind === 'badge' ? `Badge: ${a.title}` : a.title}</p><p className="text-sm text-muted-foreground">{a.reason}</p><p className="text-xs text-muted-foreground">{formatDate(a.awardedAt)}</p></div></div>
                {a.kind === 'points' && <span className="shrink-0 font-semibold text-green-700">+{a.points}</span>}
              </li>
            ))}
          </ul>
          <Pagination meta={q.data!.meta} onPage={setPage} />
        </>
      )}
    </Card>
  );
}
