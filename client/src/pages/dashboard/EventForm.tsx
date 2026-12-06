import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';
import { EVENT_CATEGORIES } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { ErrorState, Field, FormError, PageHeader, TableSkeleton } from '@/components/common';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { CATEGORY_LABELS, MODE_LABELS, fromLocalInput, toLocalInput } from '@/lib/events';
import { collegesApi, departmentsApi, eventsApi, usersApi } from '@/services';
import type { ManagedEvent } from '@/types/api';

const url = z.string().trim().url('Enter a full URL starting with https://').or(z.literal(''));
const schema = z.object({
  title: z.string().trim().min(3, 'Give the event a title (at least 3 characters)').max(150),
  category: z.enum(EVENT_CATEGORIES),
  mode: z.enum(['online', 'offline', 'hybrid']),
  visibility: z.enum(['public', 'private']),
  description: z.string().trim().max(10000).optional(),
  startAt: z.string().min(1, 'Choose when it starts'),
  endAt: z.string().min(1, 'Choose when it ends'),
  registrationOpensAt: z.string().min(1, 'Choose when registration opens'),
  registrationClosesAt: z.string().min(1, 'Choose when registration closes'),
  venueName: z.string().trim().max(150).optional(),
  venueAddress: z.string().trim().max(300).optional(),
  meetingUrl: url.optional(),
  bannerUrl: url.optional(),
  capacity: z.string().regex(/^\d{0,6}$/, 'Whole numbers only').optional(),
  participationType: z.enum(['individual', 'team']),
  teamMin: z.string().regex(/^\d{0,2}$/, 'Whole numbers only').optional(),
  teamMax: z.string().regex(/^\d{0,2}$/, 'Whole numbers only').optional(),
  allowExternalColleges: z.boolean(),
  eligibleCollegeIds: z.array(z.string()),
  departmentId: z.string().optional(),
  tags: z.string().optional(),
  organizerIds: z.array(z.string()),
}).superRefine((v, ctx) => {
  const t = (s: string) => new Date(s).getTime();
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.startAt && v.endAt && t(v.endAt) <= t(v.startAt)) bad('endAt', 'The event must end after it starts');
  if (v.registrationOpensAt && v.registrationClosesAt && t(v.registrationClosesAt) <= t(v.registrationOpensAt)) bad('registrationClosesAt', 'Registration must close after it opens');
  if (v.registrationClosesAt && v.endAt && t(v.registrationClosesAt) > t(v.endAt)) bad('registrationClosesAt', 'Registration must close before the event ends');
  if (v.participationType === 'team') {
    const min = Number(v.teamMin), max = Number(v.teamMax);
    if (!min) bad('teamMin', 'Enter a minimum team size');
    if (!max) bad('teamMax', 'Enter a maximum team size');
    else if (min && max < min) bad('teamMax', 'Must be at least the minimum');
  }
});
type V = z.infer<typeof schema>;

const LIMITED = new Set(['description', 'tags', 'bannerUrl', 'venueName', 'venueAddress', 'meetingUrl', 'capacity', 'registrationClosesAt']);

export default function EventForm() {
  const { id } = useParams();
  const editing = !!id;
  const { user, college } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const isAdmin = user?.role === 'college_admin';

  const existing = useQuery({ queryKey: ['event', id], enabled: editing, queryFn: () => eventsApi.get(id!) });
  const departments = useQuery({ queryKey: ['departments', 'for-form'], queryFn: () => departmentsApi.list({ isActive: 'true', limit: 100 }) });
  const colleges = useQuery({ queryKey: ['colleges-public', 'all'], queryFn: () => collegesApi.publicList({ limit: 100 }), staleTime: 5 * 60_000 });
  const staff = useQuery({ queryKey: ['users', 'organizers'], enabled: isAdmin, queryFn: () => usersApi.list({ limit: 100 }) });

  const defaults = useMemo<V>(() => {
    const e = existing.data;
    const day = 86_400_000;
    const soon = (d: number) => toLocalInput(new Date(Date.now() + d * day).toISOString());
    return {
      title: e?.title ?? '', category: e?.category ?? 'workshop', mode: e?.mode ?? 'offline', visibility: e?.visibility ?? 'public',
      description: e?.description ?? '',
      startAt: e ? toLocalInput(e.startAt) : soon(14), endAt: e ? toLocalInput(e.endAt) : toLocalInput(new Date(Date.now() + 14 * day + 4 * 3_600_000).toISOString()),
      registrationOpensAt: e ? toLocalInput(e.registrationOpensAt) : toLocalInput(new Date().toISOString()), registrationClosesAt: e ? toLocalInput(e.registrationClosesAt) : soon(10),
      venueName: e?.venue?.name ?? '', venueAddress: e?.venue?.address ?? '', meetingUrl: e?.meetingUrl ?? '', bannerUrl: e?.bannerUrl ?? '',
      capacity: e?.capacity ? String(e.capacity) : '', participationType: e?.participationType ?? 'individual',
      teamMin: String(e?.teamSize?.min ?? 2), teamMax: String(e?.teamSize?.max ?? 4),
      allowExternalColleges: e?.allowExternalColleges ?? false,
      eligibleCollegeIds: (e?.eligibleCollegeIds ?? []).map((c) => (typeof c === 'string' ? c : c.id)),
      departmentId: e?.departmentId ? (typeof e.departmentId === 'string' ? e.departmentId : e.departmentId.id) : '',
      tags: (e?.tags ?? []).join(', '),
      organizerIds: (e?.organizerIds ?? []).map((o) => (typeof o === 'string' ? o : o.id)),
    };
  }, [existing.data]);

  const { register, handleSubmit, watch, reset, setValue, formState: { errors, isDirty } } = useForm<V>({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => reset(defaults), [defaults, reset]);
  const mode = watch('mode');
  const type = watch('participationType');
  const eligible = watch('eligibleCollegeIds');
  const organizers = watch('organizerIds');

  const fullEdit = !editing || ['draft', 'rejected'].includes(existing.data?.status ?? 'draft');
  const lock = (name: string) => !fullEdit && !LIMITED.has(name);

  const toBody = (v: V, e?: ManagedEvent) => {
    const tags = (v.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean);
    const venue = { ...(v.venueName ? { name: v.venueName } : {}), ...(v.venueAddress ? { address: v.venueAddress } : {}) };
    const all: Record<string, unknown> = {
      title: v.title, category: v.category, mode: v.mode, visibility: v.visibility,
      startAt: fromLocalInput(v.startAt), endAt: fromLocalInput(v.endAt), registrationOpensAt: fromLocalInput(v.registrationOpensAt), registrationClosesAt: fromLocalInput(v.registrationClosesAt),
      participationType: v.participationType, allowExternalColleges: v.allowExternalColleges, eligibleCollegeIds: v.eligibleCollegeIds, tags,
      ...(v.participationType === 'team' ? { teamSize: { min: Number(v.teamMin), max: Number(v.teamMax) } } : {}),
    };
    const nullable = (k: string, val?: string) => { all[k] = val ? val : e ? null : undefined; };
    nullable('description', v.description); nullable('meetingUrl', v.meetingUrl); nullable('bannerUrl', v.bannerUrl); nullable('departmentId', v.departmentId);
    all.capacity = v.capacity ? Number(v.capacity) : e ? null : undefined;
    if (Object.keys(venue).length) all.venue = venue;
    if (isAdmin && v.organizerIds.length) all.organizerIds = v.organizerIds;
    if (e && !fullEdit) return Object.fromEntries(Object.entries(all).filter(([k]) => ['description', 'tags', 'bannerUrl', 'venue', 'meetingUrl', 'capacity', 'registrationClosesAt'].includes(k)));
    return Object.fromEntries(Object.entries(all).filter(([, x]) => x !== undefined));
  };

  const save = useMutation({
    mutationFn: (v: V) => (editing ? eventsApi.update(id!, toBody(v, existing.data)) : eventsApi.create(toBody(v))),
    onSuccess: (e) => {
      toast.success(editing ? 'Event updated' : 'Draft created. Review it, then submit it for approval.');
      qc.invalidateQueries({ queryKey: ['events'] }); qc.invalidateQueries({ queryKey: ['event', e.id] }); qc.invalidateQueries({ queryKey: ['stats'] });
      navigate(`/app/events/${e.id}`);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  if (editing && existing.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (editing && existing.isError) return <Card><ErrorState error={existing.error} onRetry={() => existing.refetch()} /></Card>;
  if (editing && !['draft', 'rejected', 'approved', 'published', 'registration_open'].includes(existing.data!.status)) {
    return <Card><div className="p-8 text-center"><p className="font-medium">This event can no longer be edited.</p><Button asChild className="mt-4"><Link to={`/app/events/${id}`}>Back to event</Link></Button></div></Card>;
  }

  const toggle = (name: 'eligibleCollegeIds' | 'organizerIds', current: string[], v: string) =>
    setValue(name, current.includes(v) ? current.filter((x) => x !== v) : [...current, v], { shouldDirty: true });

  return (
    <>
      <PageHeader title={editing ? 'Edit event' : 'New event'} description={editing && !fullEdit ? 'This event is approved, so only the fields that do not change what was approved can be edited.' : 'Fill in the details. Nothing is public until the event is approved and published.'} />
      <form noValidate onSubmit={handleSubmit((v) => { setError(null); save.mutate(v); })} className="space-y-6">
        <FormError message={error} />

        <Card>
          <CardHeader><CardTitle>Basics</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Title" htmlFor="title" error={errors.title?.message}><Input id="title" disabled={lock('title')} {...register('title')} /></Field></div>
            <Field label="Category" htmlFor="category"><Select id="category" disabled={lock('category')} {...register('category')}>{EVENT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select></Field>
            <Field label="Format" htmlFor="mode"><Select id="mode" disabled={lock('mode')} {...register('mode')}>{Object.entries(MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <div className="sm:col-span-2"><Field label="Description" htmlFor="description" error={errors.description?.message} hint="At least 20 characters are needed to submit for approval."><Textarea id="description" rows={6} {...register('description')} /></Field></div>
            <Field label="Tags" htmlFor="tags" hint="Comma separated, e.g. ai, robotics"><Input id="tags" {...register('tags')} /></Field>
            <Field label="Banner image URL (optional)" htmlFor="bannerUrl" error={errors.bannerUrl?.message}><Input id="bannerUrl" type="url" {...register('bannerUrl')} /></Field>
            <Field label="Department (optional)" htmlFor="departmentId"><Select id="departmentId" disabled={lock('departmentId')} {...register('departmentId')}><option value="">None</option>{departments.data?.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Schedule & venue</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts" htmlFor="startAt" error={errors.startAt?.message}><Input id="startAt" type="datetime-local" disabled={lock('startAt')} {...register('startAt')} /></Field>
            <Field label="Ends" htmlFor="endAt" error={errors.endAt?.message}><Input id="endAt" type="datetime-local" disabled={lock('endAt')} {...register('endAt')} /></Field>
            <Field label="Registration opens" htmlFor="registrationOpensAt" error={errors.registrationOpensAt?.message}><Input id="registrationOpensAt" type="datetime-local" disabled={lock('registrationOpensAt')} {...register('registrationOpensAt')} /></Field>
            <Field label="Registration closes" htmlFor="registrationClosesAt" error={errors.registrationClosesAt?.message} hint="Must be before the event ends."><Input id="registrationClosesAt" type="datetime-local" {...register('registrationClosesAt')} /></Field>
            {mode !== 'online' && (<>
              <Field label="Venue" htmlFor="venueName" error={errors.venueName?.message}><Input id="venueName" placeholder="e.g. Seminar Hall A" {...register('venueName')} /></Field>
              <Field label="Address (optional)" htmlFor="venueAddress"><Input id="venueAddress" {...register('venueAddress')} /></Field>
            </>)}
            {mode !== 'offline' && <div className="sm:col-span-2"><Field label="Meeting link" htmlFor="meetingUrl" error={errors.meetingUrl?.message} hint="Only shown to registered participants and organizers."><Input id="meetingUrl" type="url" placeholder="https://" {...register('meetingUrl')} /></Field></div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Registration</CardTitle><CardDescription>Capacity counts participants. When it is full, new registrants join an automatic waitlist.</CardDescription></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Capacity" htmlFor="capacity" error={errors.capacity?.message} hint="Leave empty for unlimited seats. Raising it promotes the waitlist."><Input id="capacity" inputMode="numeric" {...register('capacity')} /></Field>
            <Field label="Participation" htmlFor="participationType"><Select id="participationType" disabled={lock('participationType')} {...register('participationType')}><option value="individual">Individual</option><option value="team">Teams</option></Select></Field>
            {type === 'team' && (<>
              <Field label="Minimum team size" htmlFor="teamMin" error={errors.teamMin?.message}><Input id="teamMin" inputMode="numeric" disabled={lock('teamSize')} {...register('teamMin')} /></Field>
              <Field label="Maximum team size" htmlFor="teamMax" error={errors.teamMax?.message}><Input id="teamMax" inputMode="numeric" disabled={lock('teamSize')} {...register('teamMax')} /></Field>
            </>)}
            <Field label="Visibility" htmlFor="visibility"><Select id="visibility" disabled={lock('visibility')} {...register('visibility')}><option value="public">Public: listed for all colleges</option><option value="private">Private: only my college</option></Select></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" disabled={lock('allowExternalColleges')} {...register('allowExternalColleges')} />Allow students from other colleges</label>
            <fieldset className="sm:col-span-2" disabled={lock('eligibleCollegeIds')}>
              <legend className="text-sm font-medium">Restrict to specific colleges (optional)</legend>
              <p className="mb-2 text-xs text-muted-foreground">If you pick colleges here, only those colleges (plus yours) can register, even if "allow other colleges" is on.</p>
              <div className="max-h-44 overflow-y-auto rounded-md border bg-card p-2">
                {colleges.data?.data.filter((c) => c.id !== college?.id).map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-secondary"><input type="checkbox" className="h-4 w-4 accent-primary" checked={eligible.includes(c.id)} onChange={() => toggle('eligibleCollegeIds', eligible, c.id)} />{c.name}</label>
                ))}
                {colleges.data && colleges.data.data.filter((c) => c.id !== college?.id).length === 0 && <p className="p-2 text-sm text-muted-foreground">No other colleges have joined yet.</p>}
              </div>
            </fieldset>
            {isAdmin && (
              <fieldset className="sm:col-span-2" disabled={lock('organizerIds')}>
                <legend className="text-sm font-medium">Organizers</legend>
                <p className="mb-2 text-xs text-muted-foreground">Organizers can manage this event. If none is selected, you are the organizer.</p>
                <div className="max-h-44 overflow-y-auto rounded-md border bg-card p-2">
                  {staff.data?.data.filter((u) => u.role === 'organizer' || u.role === 'college_admin').map((u) => (
                    <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-secondary"><input type="checkbox" className="h-4 w-4 accent-primary" checked={organizers.includes(u.id)} onChange={() => toggle('organizerIds', organizers, u.id)} />{u.name} <span className="text-xs text-muted-foreground">{u.email}</span></label>
                  ))}
                </div>
              </fieldset>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-wrap gap-3">
          <Button type="submit" size="lg" loading={save.isPending} disabled={editing && !isDirty}>{editing ? 'Save changes' : 'Create draft'}</Button>
          <Button asChild type="button" variant="outline" size="lg"><Link to={editing ? `/app/events/${id}` : '/app/events'}>Cancel</Link></Button>
        </div>
      </form>
    </>
  );
}
