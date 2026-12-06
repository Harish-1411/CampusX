import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { History, Pencil, Plus } from 'lucide-react';
import { BADGE_ICONS, BADGE_METRICS, BADGE_METRIC_LABELS, POINT_RULE_CATALOG, POINT_RULE_KEYS, type BadgeIcon as BadgeIconName, type BadgeMetric, type PointRuleKey } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState, ErrorState, Field, FormError, PageHeader, Pagination, StatCard, TableSkeleton } from '@/components/common';
import { BadgeIcon } from '@/components/gamification/BadgeIcon';
import { errorMessage } from '@/lib/api';
import { gamificationApi, type BadgeDef, type RuleView } from '@/lib/gamification';
import { cn, formatDate } from '@/lib/utils';

type Tab = 'rules' | 'badges' | 'awards' | 'reports';
const TABS: [Tab, string][] = [['rules', 'Point rules'], ['badges', 'Badges'], ['awards', 'Award history'], ['reports', 'Reports']];

export default function GamificationAdmin() {
  const [tab, setTab] = useState<Tab>('rules');
  return (
    <>
      <PageHeader title="Points & badges" description="Decide what earns points in your college and which badges students can unlock. Only activities CampusX can verify are available."
        actions={<Button asChild variant="outline"><Link to="/app/audit?actionPrefix=gamification."><History className="h-4 w-4" /> Audit trail</Link></Button>} />
      <div className="mb-4 flex flex-wrap gap-1 border-b" role="tablist" aria-label="Points and badges">
        {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>)}
      </div>
      {tab === 'rules' && <Rules />}{tab === 'badges' && <Badges />}{tab === 'awards' && <Awards />}{tab === 'reports' && <Reports />}
    </>
  );
}

// ---------------------------------------------------------------------------
function Rules() {
  const q = useQuery({ queryKey: ['gam-rules'], queryFn: gamificationApi.rules });
  if (q.isLoading) return <TableSkeleton rows={5} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <Card>
      <div className="p-5"><h2 className="font-display text-lg font-semibold">Point rules</h2><p className="text-sm text-muted-foreground">Changes apply to future awards only. Each qualifying activity pays once per student; a cap limits repeatable activities.</p></div>
      <ul className="divide-y border-t">{q.data!.map((r) => <RuleRow key={`${r.key}-${r.points}-${r.active}-${r.maxPerUser}`} rule={r} />)}</ul>
    </Card>
  );
}

function RuleRow({ rule }: { rule: RuleView }) {
  const qc = useQueryClient();
  const [points, setPoints] = useState(String(rule.points));
  const [cap, setCap] = useState(rule.maxPerUser ? String(rule.maxPerUser) : '');
  const [active, setActive] = useState(rule.active);
  const invalid = !/^\d+$/.test(points) || Number(points) > 1000 || (cap !== '' && (!/^\d+$/.test(cap) || Number(cap) < 1));
  const dirty = Number(points) !== rule.points || active !== rule.active || (cap === '' ? null : Number(cap)) !== rule.maxPerUser;
  const m = useMutation({
    mutationFn: () => gamificationApi.updateRule(rule.key, { points: Number(points), active, maxPerUser: cap === '' ? null : Number(cap) }),
    onSuccess: () => { toast.success(`${rule.label} updated`); qc.invalidateQueries({ queryKey: ['gam-rules'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const id = `rule-${rule.key}`;
  return (
    <li className="grid gap-3 p-5 lg:grid-cols-[1fr_auto] lg:items-end">
      <div><p className="font-medium">{rule.label} <Badge variant="muted">{rule.group === 'events' ? 'Events' : 'Career'}</Badge></p><p className="text-sm text-muted-foreground">{rule.description}</p></div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><label htmlFor={`${id}-pts`} className="text-xs font-medium">Points</label><Input id={`${id}-pts`} inputMode="numeric" className="w-24" value={points} onChange={(e) => setPoints(e.target.value)} aria-invalid={invalid} /></div>
        <div className="space-y-1"><label htmlFor={`${id}-cap`} className="text-xs font-medium">Max per student</label><Input id={`${id}-cap`} inputMode="numeric" className="w-28" placeholder="No limit" value={cap} onChange={(e) => setCap(e.target.value)} /></div>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} aria-label={`${rule.label} active`} /> Active</label>
        <Button size="sm" disabled={!dirty || invalid} loading={m.isPending} onClick={() => m.mutate()} aria-label={`Save ${rule.label}`}>Save</Button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
function Badges() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['gam-badges'], queryFn: () => gamificationApi.badges(true) });
  const [editing, setEditing] = useState<BadgeDef | 'new' | null>(null);
  const toggle = useMutation({
    mutationFn: (b: BadgeDef) => gamificationApi.updateBadge(b.id, { active: !b.active }),
    onSuccess: (b) => { toast.success(b.active ? 'Badge activated' : 'Badge deactivated — already earned badges are kept'); qc.invalidateQueries({ queryKey: ['gam-badges'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> New badge</Button></div>
      <Card>
        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.length === 0 ? <EmptyState title="No badges" /> : (
          <ul className="divide-y">
            {q.data!.map((b) => (
              <li key={b.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <BadgeIcon icon={b.icon} locked={!b.active} />
                <div className="min-w-0 flex-1"><p className="font-semibold">{b.name} {!b.active && <Badge variant="muted">Inactive</Badge>} {b.isDefault && <Badge variant="muted">Default</Badge>}</p>
                  <p className="text-sm text-muted-foreground">{b.description}</p><p className="text-xs text-muted-foreground">{b.criteriaText} · awarded {b.awardedCount ?? 0} time{b.awardedCount === 1 ? '' : 's'}</p></div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(b)} aria-label={`Edit ${b.name}`}><Pencil className="h-4 w-4" /> Edit</Button>
                  <Button size="sm" variant="outline" loading={toggle.isPending && toggle.variables?.id === b.id} onClick={() => toggle.mutate(b)} aria-label={`${b.active ? 'Deactivate' : 'Activate'} ${b.name}`}>{b.active ? 'Deactivate' : 'Activate'}</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && <BadgeDialog badge={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); qc.invalidateQueries({ queryKey: ['gam-badges'] }); }} />}
    </>
  );
}

function BadgeDialog({ badge, onClose, onSaved }: { badge: BadgeDef | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(badge?.name ?? '');
  const [description, setDescription] = useState(badge?.description ?? '');
  const [icon, setIcon] = useState<BadgeIconName>(badge?.icon ?? 'award');
  const [metric, setMetric] = useState<BadgeMetric>(badge?.criteria.metric ?? 'total_points');
  const [threshold, setThreshold] = useState(String(badge?.criteria.threshold ?? 100));
  const [ruleKey, setRuleKey] = useState<PointRuleKey>(badge?.criteria.ruleKey ?? 'attendance_verified');
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), description: description.trim(), icon, criteria: { metric, threshold: Number(threshold), ...(metric === 'activity_count' ? { ruleKey } : {}) } };
      return badge ? gamificationApi.updateBadge(badge.id, body) : gamificationApi.createBadge(body);
    },
    onSuccess: () => { toast.success(badge ? 'Badge updated' : 'Badge created'); onSaved(); },
    onError: (e) => setError(errorMessage(e)),
  });
  const invalid = name.trim().length < 2 || description.trim().length < 3 || !/^\d+$/.test(threshold) || Number(threshold) < 1 || Number(threshold) > 100000;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{badge ? 'Edit badge' : 'New badge'}</DialogTitle><DialogDescription>Badges are awarded automatically once a student meets the criteria. Changes apply to future awards.</DialogDescription></DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setError(null); m.mutate(); }}>
          <Field label="Name" htmlFor="b-name"><Input id="b-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Description" htmlFor="b-desc"><Textarea id="b-desc" rows={2} value={description} maxLength={240} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Field label="Icon" htmlFor="b-icon"><Select id="b-icon" value={icon} onChange={(e) => setIcon(e.target.value as BadgeIconName)}>{BADGE_ICONS.map((i) => <option key={i} value={i}>{i}</option>)}</Select></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Criteria" htmlFor="b-metric"><Select id="b-metric" value={metric} onChange={(e) => setMetric(e.target.value as BadgeMetric)}>{BADGE_METRICS.map((k) => <option key={k} value={k}>{BADGE_METRIC_LABELS[k]}</option>)}</Select></Field>
            <Field label="Threshold" htmlFor="b-th"><Input id="b-th" inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} /></Field>
          </div>
          {metric === 'activity_count' && <Field label="Counted activity" htmlFor="b-rule"><Select id="b-rule" value={ruleKey} onChange={(e) => setRuleKey(e.target.value as PointRuleKey)}>{POINT_RULE_KEYS.map((k) => <option key={k} value={k}>{POINT_RULE_CATALOG[k].label}</option>)}</Select></Field>}
          <FormError message={error} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={m.isPending} disabled={invalid}>{badge ? 'Save badge' : 'Create badge'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
function Awards() {
  const [f, setF] = useState({ q: '', kind: '', ruleKey: '' });
  const [applied, setApplied] = useState(f);
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['gam-awards', applied, page], queryFn: () => gamificationApi.awards({ q: applied.q || undefined, kind: applied.kind || undefined, ruleKey: applied.ruleKey || undefined, page, limit: 15 }) });
  return (
    <>
      <Card className="mb-4 p-4">
        <form role="search" aria-label="Filter awards" className="grid gap-3 sm:grid-cols-[1fr_10rem_14rem_auto]" onSubmit={(e) => { e.preventDefault(); setApplied(f); setPage(1); }}>
          <Input aria-label="Student name" placeholder="Student name" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <Select aria-label="Kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="">Points & badges</option><option value="points">Points</option><option value="badge">Badges</option></Select>
          <Select aria-label="Rule" value={f.ruleKey} onChange={(e) => setF({ ...f, ruleKey: e.target.value })}><option value="">Any rule</option>{POINT_RULE_KEYS.map((k) => <option key={k} value={k}>{POINT_RULE_CATALOG[k].label}</option>)}</Select>
          <Button type="submit">Filter</Button>
        </form>
      </Card>
      <Card>
        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState title="No awards found" description="Awards appear here as students earn points and badges." /> : (
          <>
            <div className="overflow-x-auto"><Table>
              <THead><TR><TH>When</TH><TH>Student</TH><TH>Award</TH><TH>Why</TH><TH className="text-right">Points</TH></TR></THead>
              <TBody>{q.data!.data.map((a) => (
                <TR key={a.id}><TD className="whitespace-nowrap">{formatDate(a.awardedAt)}</TD><TD className="font-medium">{a.student?.name ?? '—'}</TD>
                  <TD>{a.kind === 'badge' ? <Badge variant="warning">Badge · {a.title}</Badge> : a.title}</TD><TD className="text-muted-foreground">{a.reason}</TD><TD className="text-right tabular-nums">{a.kind === 'points' ? `+${a.points}` : '—'}</TD></TR>
              ))}</TBody>
            </Table></div>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------
function Reports() {
  const q = useQuery({ queryKey: ['gam-report'], queryFn: gamificationApi.report });
  if (q.isLoading) return <TableSkeleton rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const maxPts = Math.max(1, ...r.byRule.map((x) => x.points));
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Points awarded" value={r.totals.pointsAwarded} /><StatCard label="Active students" value={`${r.totals.activeStudents} / ${r.totals.students}`} hint="Students with at least one award" />
        <StatCard label="Awards" value={r.totals.awards} /><StatCard label="Badges awarded" value={r.totals.badgesAwarded} />
      </div>
      <Card className="p-5"><h2 className="mb-3 font-display text-lg font-semibold">Points by activity</h2>
        {r.byRule.length === 0 ? <p className="text-sm text-muted-foreground">No points have been awarded yet.</p> : (
          <ul className="space-y-3">{r.byRule.map((x) => (
            <li key={x.ruleKey}><div className="flex justify-between text-sm"><span>{x.label}</span><span className="tabular-nums text-muted-foreground">{x.points} pts · {x.awards} awards</span></div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary" aria-hidden><div className="h-full rounded-full bg-primary" style={{ width: `${(x.points / maxPts) * 100}%` }} /></div></li>
          ))}</ul>)}
      </Card>
      <Card className="p-5"><h2 className="mb-3 font-display text-lg font-semibold">Badges awarded</h2>
        {r.badges.length === 0 ? <p className="text-sm text-muted-foreground">No badges have been awarded yet.</p> : <ul className="grid gap-2 sm:grid-cols-2">{r.badges.map((b) => <li key={b.key} className="flex justify-between rounded-md border p-3 text-sm"><span>{b.name}</span><strong>{b.awarded}</strong></li>)}</ul>}
      </Card>
    </div>
  );
}
