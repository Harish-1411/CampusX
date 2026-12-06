import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ErrorState, Field, FormError, PageHeader, StatusBadge, TableSkeleton } from '@/components/common';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { collegesApi } from '@/services';

const optionalUrl = z.string().trim().url('Enter a full URL starting with https://').or(z.literal('')).optional();
const schema = z.object({
  website: optionalUrl, logoUrl: optionalUrl,
  contactEmail: z.string().trim().email('Enter a valid email address').or(z.literal('')).optional(),
  contactPhone: z.string().trim().max(20).optional(),
  signatoryName: z.string().trim().max(100).optional(), signatoryTitle: z.string().trim().max(100).optional(),
  line1: z.string().trim().max(200).optional(), city: z.string().trim().max(80).optional(), state: z.string().trim().max(80).optional(), postalCode: z.string().trim().max(12).optional(),
});
type V = z.infer<typeof schema>;

export default function CollegeProfile() {
  const { college, reload } = useAuth();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['college', college?.id], enabled: !!college, queryFn: () => collegesApi.get(college!.id) });
  const { register, handleSubmit, reset, formState: { errors, isDirty } } = useForm<V>({ resolver: zodResolver(schema) });
  useEffect(() => {
    const c = q.data;
    if (c) reset({ website: c.website ?? '', logoUrl: c.logoUrl ?? '', contactEmail: c.contactEmail ?? '', contactPhone: c.contactPhone ?? '', signatoryName: c.signatoryName ?? '', signatoryTitle: c.signatoryTitle ?? '', line1: c.address?.line1 ?? '', city: c.address?.city ?? '', state: c.address?.state ?? '', postalCode: c.address?.postalCode ?? '' });
  }, [q.data, reset]);

  const m = useMutation({
    mutationFn: (v: V) => {
      const { line1, city, state, postalCode, ...rest } = v;
      const clean = (o: Record<string, string | undefined>) => Object.fromEntries(Object.entries(o).filter(([, x]) => x));
      const address = clean({ line1, city, state, postalCode });
      return collegesApi.update(college!.id, { ...clean(rest), ...(Object.keys(address).length ? { address } : {}) });
    },
    onSuccess: () => { toast.success('College profile saved'); qc.invalidateQueries({ queryKey: ['college'] }); reload(); },
    onError: (e) => setError(errorMessage(e)),
  });

  if (q.isLoading) return <Card><TableSkeleton rows={5} /></Card>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const c = q.data!;
  return (
    <>
      <PageHeader title="College profile" description="This information appears on certificates and your public listing." />
      <form noValidate onSubmit={handleSubmit((v) => { setError(null); m.mutate(v); })} className="grid gap-6 lg:grid-cols-2">
        <FormError message={error} />
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{c.name}</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground"><span>Code: <b className="text-foreground">{c.code}</b></span><StatusBadge status={c.status} /><span>The name and code can only be changed by a platform administrator.</span></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Contact & web</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <Field label="Website" htmlFor="website" error={errors.website?.message}><Input id="website" type="url" {...register('website')} /></Field>
            <Field label="Logo URL" htmlFor="logoUrl" error={errors.logoUrl?.message} hint="Shown on certificates."><Input id="logoUrl" type="url" {...register('logoUrl')} /></Field>
            <Field label="Contact email" htmlFor="contactEmail" error={errors.contactEmail?.message}><Input id="contactEmail" type="email" {...register('contactEmail')} /></Field>
            <Field label="Contact phone" htmlFor="contactPhone"><Input id="contactPhone" {...register('contactPhone')} /></Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Address & signatory</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <Field label="Address" htmlFor="line1"><Input id="line1" {...register('line1')} /></Field>
            <div className="grid grid-cols-2 gap-4"><Field label="City" htmlFor="city"><Input id="city" {...register('city')} /></Field><Field label="State" htmlFor="state"><Input id="state" {...register('state')} /></Field></div>
            <Field label="Postal code" htmlFor="postalCode"><Input id="postalCode" {...register('postalCode')} /></Field>
            <Field label="Authorised signatory" htmlFor="signatoryName" hint="Printed on every certificate."><Input id="signatoryName" {...register('signatoryName')} /></Field>
            <Field label="Signatory title" htmlFor="signatoryTitle"><Input id="signatoryTitle" {...register('signatoryTitle')} /></Field>
          </CardContent>
        </Card>
        <div className="lg:col-span-2"><Button type="submit" loading={m.isPending} disabled={!isDirty}>Save changes</Button></div>
      </form>
    </>
  );
}
