import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Award, FileDown, Save } from 'lucide-react';
import { DEFAULT_ACCENT_COLOR, ISSUABLE_CERTIFICATE_TYPES, TEMPLATE_PLACEHOLDERS, renderTemplateText, type IssuableCertificateType } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';

import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState, ErrorState, Field, PageHeader, Pagination, StatCard, TableSkeleton } from '@/components/common';
import { CertificatePreview } from '@/components/certificates/CertificatePreview';
import { errorMessage } from '@/lib/api';
import { certificatesApi, type IssueResult, type TemplateInput } from '@/lib/certificates';
import { gamificationApi } from '@/lib/gamification';
import { eventsApi } from '@/services';
import { cn } from '@/lib/utils';

const TYPE_LABEL: Record<IssuableCertificateType, string> = { participation: 'Participation', completion: 'Completion' };

/** Per-event certificate workspace: design + eligibility rules, who is eligible, and issuing. */
export default function EventCertificates() {
  const { id = '' } = useParams();
  const [type, setType] = useState<IssuableCertificateType>('participation');
  const event = useQuery({ queryKey: ['event', id], queryFn: () => eventsApi.get(id) });

  return (
    <>
      <PageHeader title={event.data ? `Certificates — ${event.data.title}` : 'Certificates'} description="Design the certificate, set who is eligible, then issue. Eligibility always comes from verified registrations and attendance."
        actions={<Button asChild variant="outline"><Link to={`/app/events/${id}`}><ArrowLeft className="h-4 w-4" /> Back to event</Link></Button>} />
      <div className="mb-4 flex gap-1 border-b" role="tablist" aria-label="Certificate type">
        {ISSUABLE_CERTIFICATE_TYPES.map((t) => (
          <button key={t} role="tab" aria-selected={type === t} onClick={() => setType(t)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', type === t ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{TYPE_LABEL[t]}</button>
        ))}
      </div>
      <TemplatePanel key={type} eventId={id} type={type} eventTitle={event.data?.title ?? 'Your event'} />
      <Roster key={`r-${type}`} eventId={id} type={type} />
      <PointsSync eventId={id} />
    </>
  );
}

function TemplatePanel({ eventId, type, eventTitle }: { eventId: string; type: IssuableCertificateType; eventTitle: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cert-template', eventId, type], queryFn: () => certificatesApi.template(eventId, type) });
  const [f, setF] = useState<TemplateInput | null>(null);
  useEffect(() => {
    if (q.data) { const t = q.data.template; setF({ active: t.active, title: t.title, bodyText: t.bodyText, footerText: t.footerText ?? '', signatoryName: t.signatoryName ?? '', signatoryTitle: t.signatoryTitle ?? '', accentColor: t.accentColor || DEFAULT_ACCENT_COLOR, eligibility: t.eligibility, autoIssue: t.autoIssue }); }
  }, [q.data]);
  const save = useMutation({
    mutationFn: (body: TemplateInput) => certificatesApi.saveTemplate(eventId, type, { ...body, footerText: body.footerText || null, signatoryName: body.signatoryName || null, signatoryTitle: body.signatoryTitle || null }),
    onSuccess: () => { toast.success('Template saved'); qc.invalidateQueries({ queryKey: ['cert-template', eventId] }); qc.invalidateQueries({ queryKey: ['cert-roster', eventId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const sample = useMutation({ mutationFn: () => certificatesApi.previewSample(eventId, type), onError: (e) => toast.error(errorMessage(e)) });

  const preview = useMemo(() => {
    if (!f || !q.data) return null;
    const college = q.data.college;
    const vars = { recipient: 'Sample Student', event: eventTitle, college: college.name, date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }) };
    return { title: f.title, recipientName: vars.recipient, collegeName: college.name, bodyText: renderTemplateText(f.bodyText, vars), typeLabel: TYPE_LABEL[type], certificateNumber: 'CX-SAMPLE-000000', verifyUrl: null, issuedAt: new Date().toISOString(), accentColor: f.accentColor, signatoryName: f.signatoryName || college.signatoryName, signatoryTitle: f.signatoryTitle || college.signatoryTitle, footerText: f.footerText, sample: true };
  }, [f, q.data, eventTitle, type]);

  if (q.isLoading || (!f && !q.isError)) return <Card className="mb-6 p-6"><div role="status" aria-label="Loading template" className="h-40 animate-pulse rounded bg-secondary" /></Card>;
  if (q.isError) return <div className="mb-6"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  if (!f || !preview) return null;
  const set = (p: Partial<TemplateInput>) => setF({ ...f, ...p });
  const el = f.eligibility;
  const setEl = (p: Partial<typeof el>) => set({ eligibility: { ...el, ...p } });

  return (
    <Card className="mb-6 p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">{TYPE_LABEL[type]} certificate template</h2>
        {q.data!.template.isDefault && <Badge variant="muted">Using built-in defaults — not saved yet</Badge>}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(f); }} aria-label="Certificate template">
          <Field label="Title" htmlFor="tpl-title"><Input id="tpl-title" value={f.title} maxLength={100} onChange={(e) => set({ title: e.target.value })} /></Field>
          <Field label="Wording" htmlFor="tpl-body" hint={`Placeholders: ${TEMPLATE_PLACEHOLDERS.join(' ')}`}><Textarea id="tpl-body" rows={3} value={f.bodyText} maxLength={600} onChange={(e) => set({ bodyText: e.target.value })} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Signatory name" htmlFor="tpl-sig" hint={q.data!.college.signatoryName ? `Default: ${q.data!.college.signatoryName}` : 'Defaults to your college’s signatory'}><Input id="tpl-sig" value={f.signatoryName ?? ''} maxLength={100} onChange={(e) => set({ signatoryName: e.target.value })} /></Field>
            <Field label="Signatory title" htmlFor="tpl-sigt"><Input id="tpl-sigt" value={f.signatoryTitle ?? ''} maxLength={100} onChange={(e) => set({ signatoryTitle: e.target.value })} /></Field>
            <Field label="Footer note" htmlFor="tpl-foot"><Input id="tpl-foot" value={f.footerText ?? ''} maxLength={200} onChange={(e) => set({ footerText: e.target.value })} /></Field>
            <Field label="Accent colour" htmlFor="tpl-color"><Input id="tpl-color" type="color" className="h-10 p-1" value={f.accentColor} onChange={(e) => set({ accentColor: e.target.value })} /></Field>
          </div>

          <fieldset className="space-y-3 rounded-md border p-4">
            <legend className="px-1 text-sm font-semibold">Eligibility</legend>
            <p className="text-xs text-muted-foreground">Students need a confirmed registration and the event must be completed. Attendance below comes only from check-ins recorded by organisers.</p>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={el.requireAttendance} onChange={(e) => setEl({ requireAttendance: e.target.checked })} /> Require verified attendance</label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Minimum attendance (%)" htmlFor="tpl-pct"><Input id="tpl-pct" type="number" min={0} max={100} disabled={!el.requireAttendance} value={el.minAttendancePercent} onChange={(e) => setEl({ minAttendancePercent: Number(e.target.value) })} /></Field>
              <Field label="Minimum sessions attended" htmlFor="tpl-min"><Input id="tpl-min" type="number" min={0} max={100} disabled={!el.requireAttendance} value={el.minSessionsAttended} onChange={(e) => setEl({ minSessionsAttended: Number(e.target.value) })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!el.requireAttendance} checked={el.includeLate} onChange={(e) => setEl({ includeLate: e.target.checked })} /> Count late arrivals as attended</label>
          </fieldset>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.autoIssue} onChange={(e) => set({ autoIssue: e.target.checked })} /> Issue automatically to every eligible student when the event is marked completed</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Template is active (switch off to stop issuing)</label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={save.isPending}><Save className="h-4 w-4" /> Save template</Button>
            <Button type="button" variant="outline" loading={sample.isPending} onClick={() => sample.mutate()}><FileDown className="h-4 w-4" /> Download sample PDF</Button>
          </div>
        </form>
        <div><p className="mb-2 text-sm font-medium text-muted-foreground">Live preview (sample data)</p><CertificatePreview data={preview} /></div>
      </div>
    </Card>
  );
}

function Roster({ eventId, type }: { eventId: string; type: IssuableCertificateType }) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'eligible' | 'pending' | 'issued' | 'ineligible'>('all');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<IssueResult | null>(null);
  const q = useQuery({ queryKey: ['cert-roster', eventId, type, filter, term, page], queryFn: () => certificatesApi.roster(eventId, { type, filter: filter === 'all' ? undefined : filter, q: term || undefined, page, limit: 20 }) });
  const issue = useMutation({
    mutationFn: (b: { userIds?: string[]; all?: boolean }) => certificatesApi.issue(eventId, { type, ...b }),
    onSuccess: (r) => { setResult(r); setPicked(new Set()); toast.success(r.issued ? `Issued ${r.issued} certificate${r.issued === 1 ? '' : 's'}` : 'Nothing new to issue'); qc.invalidateQueries({ queryKey: ['cert-roster', eventId] }); qc.invalidateQueries({ queryKey: ['certificates'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rows = q.data?.data ?? [];
  const selectable = rows.filter((r) => r.eligible && !r.certificate);
  const s = q.data?.summary;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <Card className="mb-6">
      <div className="space-y-4 p-5">
        <h2 className="font-display text-lg font-semibold">Eligible students</h2>
        <div className="grid gap-4 sm:grid-cols-4">
          <StatCard label="Registered" value={s?.registered ?? '—'} /><StatCard label="Eligible" value={s?.eligible ?? '—'} />
          <StatCard label="Issued" value={s?.issued ?? '—'} /><StatCard label="Waiting to be issued" value={s?.pending ?? '—'} />
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <form className="flex gap-2" role="search" onSubmit={(e) => { e.preventDefault(); setTerm(search); setPage(1); }}>
            <Input aria-label="Search students" placeholder="Name or roll number" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56" />
            <Button type="submit" variant="outline">Search</Button>
          </form>
          <Select aria-label="Show" value={filter} onChange={(e) => { setFilter(e.target.value as typeof filter); setPage(1); }} className="w-44">
            <option value="all">Everyone</option><option value="eligible">Eligible</option><option value="pending">Waiting to be issued</option><option value="issued">Issued</option><option value="ineligible">Not eligible</option>
          </Select>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" disabled={picked.size === 0} loading={issue.isPending && !!issue.variables?.userIds} onClick={() => issue.mutate({ userIds: [...picked] })}>Issue to selected ({picked.size})</Button>
            <Button disabled={!s || s.pending === 0} loading={issue.isPending && !!issue.variables?.all} onClick={() => issue.mutate({ all: true })}><Award className="h-4 w-4" /> Issue to all eligible{s ? ` (${s.pending})` : ''}</Button>
          </div>
        </div>
      </div>
      {result && (
        <div role="status" className="mx-5 mb-4 rounded-md border bg-secondary/40 p-3 text-sm">
          Issued {result.issued}, already issued {result.alreadyIssued}, not eligible {result.ineligible}{result.failed ? `, failed ${result.failed}` : ''}.
        </div>
      )}
      {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : rows.length === 0 ? (
        <EmptyState title="No students to show" description={s && s.registered === 0 ? 'Nobody has a confirmed registration for this event.' : 'Try a different filter or search.'} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <THead><TR><TH className="w-10"><span className="sr-only">Select</span></TH><TH>Student</TH><TH>Attendance</TH><TH>Eligibility</TH><TH>Certificate</TH></TR></THead>
              <TBody>
                {rows.map((r) => (
                  <TR key={r.userId}>
                    <TD><input type="checkbox" aria-label={`Select ${r.name}`} disabled={!r.eligible || !!r.certificate} checked={picked.has(r.userId)} onChange={() => toggle(r.userId)} /></TD>
                    <TD><div className="font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{[r.rollNumber, r.department].filter(Boolean).join(' · ')}</div></TD>
                    <TD>{r.attendedSessions}/{r.totalSessions} sessions ({r.attendancePercent}%)</TD>
                    <TD>{r.eligible ? <Badge variant="success">Eligible</Badge> : <div><Badge variant="muted">Not eligible</Badge><p className="mt-1 text-xs text-muted-foreground">{r.reasons.join('; ')}</p></div>}</TD>
                    <TD>{r.certificate ? <span className="font-mono text-xs">{r.certificate.certificateNumber}</span> : <span className="text-muted-foreground">—</span>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          {selectable.length > 0 && <div className="px-5 pt-3"><Button variant="ghost" size="sm" onClick={() => setPicked(new Set(selectable.map((r) => r.userId)))}>Select all {selectable.length} on this page</Button></div>}
          <Pagination meta={q.data!.meta} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

function PointsSync({ eventId }: { eventId: string }) {
  const m = useMutation({
    mutationFn: () => gamificationApi.syncEvent(eventId),
    onSuccess: (r) => toast.success(r.awarded ? `Awarded ${r.points} points across ${r.awarded} new awards` : 'Everyone is already up to date'),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div><h2 className="font-display text-base font-semibold">Achievement points</h2><p className="text-sm text-muted-foreground">Points for verified attendance are awarded automatically. Use this to catch up anyone still missing, for example after corrections. Safe to repeat — nobody is paid twice.</p></div>
      <Button variant="outline" loading={m.isPending} onClick={() => m.mutate()}>Award outstanding points</Button>
    </Card>
  );
}
