import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AI_FEATURE_LABELS } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog, EmptyState, ErrorState, FormError, PageHeader, Pagination, StatCard } from '@/components/common';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { formatDate } from '@/lib/utils';
import { AiConfigBanner, PrivacyNote, ScoreBar, SectionCard, useAiStatus } from '@/features/ai/components';
import { UsageChart } from '@/features/ai/LazyCharts';

const n = (x: number) => x.toLocaleString();
const chartData = (days: { day: string; requests: number; tokens: number }[]) => days.map((d) => ({ label: d.day.slice(5), requests: d.requests, tokens: d.tokens }));

export default function UsagePage() {
  const { user } = useAuth();
  const status = useAiStatus();
  return (
    <div>
      <PageHeader title="AI usage" description={user?.role === 'college_admin' ? 'Aggregate AI activity for your college. Individual students, questions and resumes are never shown.' : 'How much AI you have used today and over the last 30 days. Limits are per student and reset daily at 00:00 UTC.'} />
      <AiConfigBanner status={status.data} />
      {user?.role === 'college_admin' ? <CollegeUsage /> : <MyUsage />}
    </div>
  );
}

function MyUsage() {
  const qc = useQueryClient();
  const usage = useQuery({ queryKey: ['ai', 'usage'], queryFn: aiApi.usage });
  const [page, setPage] = useState(1);
  const calls = useQuery({ queryKey: ['ai', 'usage-calls', page], queryFn: () => aiApi.usageCalls({ page, limit: 8 }) });
  const [confirm, setConfirm] = useState(false);
  const wipe = useMutation({ mutationFn: aiApi.deleteAllData, onSuccess: () => { setConfirm(false); void qc.invalidateQueries({ queryKey: ['ai'] }); } });
  if (usage.isLoading) return <div className="space-y-4"><Skeleton className="h-32 w-full" /><Skeleton className="h-64 w-full" /></div>;
  if (usage.isError || !usage.data) return <ErrorState error={usage.error} onRetry={() => usage.refetch()} />;
  const u = usage.data; const t = u.today;
  const pct = (a: number, b: number) => Math.min(100, Math.round((a / b) * 100));
  return (
    <div className="space-y-6">
      <SectionCard title="Today" description={`Resets at ${new Date(t.resetsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (midnight UTC).`}>
        <div className="grid gap-6 md:grid-cols-2">
          <UsageMeter label="Requests today" value={t.requests} limit={t.requestLimit} percent={pct(t.requests, t.requestLimit)} />
          <UsageMeter label="Tokens today" value={t.tokens} limit={t.tokenLimit} percent={pct(t.tokens, t.tokenLimit)} />
        </div>
        {(t.requests >= t.requestLimit || t.tokens >= t.tokenLimit) && <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">You have reached today’s limit. AI features will work again after the reset.</p>}
      </SectionCard>
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Requests (30 days)" value={n(u.totals.requests)} /><StatCard label="Tokens (30 days)" value={n(u.totals.tokens)} /><StatCard label="Failed requests" value={n(u.totals.errors)} /><StatCard label="Avg. response time" value={`${(u.totals.averageLatencyMs / 1000).toFixed(1)} s`} />
      </div>
      <SectionCard title="Requests per day"><UsageChart data={chartData(u.last30Days)} /></SectionCard>
      <SectionCard title="By feature">
        {u.byFeature.length === 0 ? <EmptyState title="No AI activity yet" /> : (
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">AI usage by feature over the last 30 days</caption>
            <thead><tr className="border-b text-xs uppercase text-muted-foreground"><th className="py-2 font-medium">Feature</th><th className="py-2 text-right font-medium">Requests</th><th className="py-2 text-right font-medium">Tokens</th><th className="py-2 text-right font-medium">Errors</th></tr></thead>
            <tbody>{u.byFeature.map((f) => <tr key={f.feature} className="border-b last:border-0"><td className="py-2">{AI_FEATURE_LABELS[f.feature]}</td><td className="py-2 text-right tabular-nums">{n(f.requests)}</td><td className="py-2 text-right tabular-nums">{n(f.tokens)}</td><td className="py-2 text-right tabular-nums">{f.errors}</td></tr>)}</tbody></table></div>)}
      </SectionCard>
      <SectionCard title="Recent requests" description="Only metadata is stored here. Your questions, answers and resume text are never part of this log.">
        {calls.isLoading && <Skeleton className="h-24 w-full" />}
        {calls.data && calls.data.data.length === 0 && <EmptyState title="Nothing yet" />}
        {calls.data && calls.data.data.length > 0 && (
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Recent AI requests</caption>
            <thead><tr className="border-b text-xs uppercase text-muted-foreground"><th className="py-2 font-medium">When</th><th className="py-2 font-medium">Feature</th><th className="py-2 font-medium">Result</th><th className="py-2 text-right font-medium">Tokens</th><th className="py-2 text-right font-medium">Time</th></tr></thead>
            <tbody>{calls.data.data.map((c) => <tr key={c.id} className="border-b last:border-0"><td className="whitespace-nowrap py-2">{formatDate(c.createdAt)}</td><td className="py-2">{AI_FEATURE_LABELS[c.feature]}{c.streamed ? ' (streamed)' : ''}</td><td className="py-2"><Badge variant={c.status === 'success' ? 'success' : c.status === 'error' ? 'danger' : 'warning'}>{c.status === 'rate_limited' ? 'limit reached' : c.status}</Badge>{c.errorCode && <span className="ml-1 text-xs text-muted-foreground">{c.errorCode}</span>}</td><td className="py-2 text-right tabular-nums">{n(c.inputTokens + c.outputTokens)}</td><td className="py-2 text-right tabular-nums">{(c.latencyMs / 1000).toFixed(1)} s</td></tr>)}</tbody></table></div>)}
        <Pagination meta={calls.data?.meta} onPage={setPage} />
      </SectionCard>
      <SectionCard title="Your data and privacy"><PrivacyNote />
        <p className="mt-3 text-sm text-muted-foreground">You can delete everything you created with the AI tools (resumes and their stored files, analyses, job descriptions, conversations, skills, roadmaps and interviews) at any time. Usage counts are kept so daily limits stay fair, but they contain no content.</p>
        <Button className="mt-3" variant="destructive" onClick={() => setConfirm(true)}>Delete all my AI data</Button>
        {wipe.isSuccess && <p role="status" className="mt-2 text-sm text-green-700">Deleted: {Object.entries(wipe.data).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing to delete'}.</p>}
        {wipe.isError && <FormError message={errorMessage(wipe.error)} />}
      </SectionCard>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Delete all your AI data?" description="This permanently deletes your resumes (and securely erases the stored files), analyses, job descriptions, chat history, skills, roadmaps and interviews. This cannot be undone." confirmLabel="Delete everything" destructive loading={wipe.isPending} onConfirm={() => wipe.mutate()} />
    </div>
  );
}

const UsageMeter = ({ label, value, limit, percent }: { label: string; value: number; limit: number; percent: number }) => (
  <div><div className="flex justify-between text-sm"><span className="font-medium">{label}</span><span className="tabular-nums text-muted-foreground">{n(value)} / {n(limit)}</span></div>
    <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={limit}><div className={percent >= 90 ? 'h-full bg-red-600' : percent >= 70 ? 'h-full bg-amber-500' : 'h-full bg-primary'} style={{ width: `${percent}%` }} /></div></div>
);

function CollegeUsage() {
  const q = useQuery({ queryKey: ['ai', 'college-usage'], queryFn: aiApi.collegeUsage });
  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const u = q.data;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4"><StatCard label="Active students (30 days)" value={n(u.activeStudents)} /><StatCard label="Requests (30 days)" value={n(u.totals.requests)} /><StatCard label="Tokens (30 days)" value={n(u.totals.tokens)} /><StatCard label="Error rate" value={`${u.errorRate}%`} /></div>
      <SectionCard title="Requests per day"><UsageChart data={chartData(u.last30Days)} /></SectionCard>
      <SectionCard title="By feature">{u.byFeature.length === 0 ? <EmptyState title="No AI activity yet" /> : <ul className="space-y-3">{u.byFeature.map((f) => <li key={f.feature}><ScoreBar label={`${AI_FEATURE_LABELS[f.feature]} (${n(f.requests)} requests, ${n(f.tokens)} tokens)`} value={Math.round((f.requests / Math.max(1, u.totals.requests)) * 100)} neutral /></li>)}</ul>}</SectionCard>
    </div>
  );
}
