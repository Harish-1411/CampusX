import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FormError } from '@/components/common';
import { AuthLayout } from '@/layouts/PublicLayout';
import { errorMessage } from '@/lib/api';
import { collegesApi } from '@/services';
import { passwordSchema } from './AuthPages';

const schema = z.object({
  name: z.string().trim().min(3, 'Enter the full college name'),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/, '2-12 letters, digits or hyphens'),
  city: z.string().trim().optional(),
  state: z.string().trim().optional(),
  website: z.string().trim().url('Enter a full URL, e.g. https://college.edu').or(z.literal('')).optional(),
  adminName: z.string().trim().min(2, 'Enter the administrator name'),
  adminEmail: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: passwordSchema,
});
type Values = z.infer<typeof schema>;

export default function ApplyCollege() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = async (v: Values) => {
    setError(null);
    try {
      await collegesApi.apply({
        college: { name: v.name, code: v.code, ...(v.website ? { website: v.website } : {}), address: { ...(v.city ? { city: v.city } : {}), ...(v.state ? { state: v.state } : {}) } },
        admin: { name: v.adminName, email: v.adminEmail, password: v.password },
      });
      setDone(true);
    } catch (e) { setError(errorMessage(e)); }
  };

  if (done) {
    return (
      <AuthLayout title="Application received">
        <p className="text-muted-foreground">A platform administrator will review your college. You can sign in with the administrator account as soon as it is approved; we'll email you the decision.</p>
        <Button asChild className="mt-6"><Link to="/">Back to home</Link></Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout wide title="Register your college" subtitle="Create your college tenant. A platform administrator reviews every application.">
      <form className="space-y-6" noValidate onSubmit={handleSubmit(onSubmit)}>
        <FormError message={error} />
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 font-display text-base font-semibold">College</legend>
          <div className="sm:col-span-2"><Field label="College name" htmlFor="name" error={errors.name?.message}><Input id="name" {...register('name')} /></Field></div>
          <Field label="Short code" htmlFor="code" error={errors.code?.message} hint="Used in certificate numbers, e.g. VAIGAI."><Input id="code" className="uppercase" {...register('code')} /></Field>
          <Field label="Website (optional)" htmlFor="website" error={errors.website?.message}><Input id="website" type="url" placeholder="https://" {...register('website')} /></Field>
          <Field label="City" htmlFor="city"><Input id="city" {...register('city')} /></Field>
          <Field label="State" htmlFor="state"><Input id="state" {...register('state')} /></Field>
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 font-display text-base font-semibold">College administrator</legend>
          <Field label="Full name" htmlFor="adminName" error={errors.adminName?.message}><Input id="adminName" autoComplete="name" {...register('adminName')} /></Field>
          <Field label="Email" htmlFor="adminEmail" error={errors.adminEmail?.message}><Input id="adminEmail" type="email" autoComplete="email" {...register('adminEmail')} /></Field>
          <div className="sm:col-span-2"><Field label="Password" htmlFor="password" error={errors.password?.message} hint="At least 10 characters with upper case, lower case and a number."><Input id="password" type="password" autoComplete="new-password" {...register('password')} /></Field></div>
        </fieldset>
        <Button type="submit" className="w-full" loading={isSubmitting}>Submit application</Button>
      </form>
    </AuthLayout>
  );
}
