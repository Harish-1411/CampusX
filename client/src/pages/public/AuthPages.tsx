import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { validatePasswordStrength } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Field, FormError } from '@/components/common';
import { AuthLayout } from '@/layouts/PublicLayout';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { authApi, collegesApi } from '@/services';

export const passwordSchema = z.string().superRefine((v, ctx) => {
  const problem = validatePasswordStrength(v);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

const email = z.string().trim().toLowerCase().email('Enter a valid email address');

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ email, password: z.string().min(1, 'Enter your password') });
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  return (
    <AuthLayout title="Sign in" subtitle="Welcome back to CampusX.">
      <form className="space-y-4" noValidate onSubmit={handleSubmit(async (v) => {
        setError(null);
        try { await login(v.email, v.password); navigate((location.state as any)?.from ?? '/app', { replace: true }); }
        catch (e) { setError(errorMessage(e)); }
      })}>
        <FormError message={error} />
        <Field label="Email" htmlFor="email" error={errors.email?.message}><Input id="email" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} /></Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message}><Input id="password" type="password" autoComplete="current-password" aria-invalid={!!errors.password} {...register('password')} /></Field>
        <div className="text-right text-sm"><Link to="/forgot-password" className="text-primary hover:underline">Forgot your password?</Link></div>
        <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        New student? <Link to="/register" className="font-medium text-primary hover:underline">Create an account</Link><br />
        Representing a college? <Link to="/apply" className="font-medium text-primary hover:underline">Apply to join</Link>
      </p>
    </AuthLayout>
  );
}

export function Register() {
  const { registerStudent } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const colleges = useQuery({ queryKey: ['colleges-public', 'all'], queryFn: () => collegesApi.publicList({ limit: 100 }) });
  const schema = z.object({ name: z.string().trim().min(2, 'Enter your full name'), email, password: passwordSchema, collegeId: z.string().optional() });
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  return (
    <AuthLayout title="Create your student account" subtitle="Discover and join inter-college events.">
      <form className="space-y-4" noValidate onSubmit={handleSubmit(async (v) => {
        setError(null);
        try { await registerStudent({ name: v.name, email: v.email, password: v.password, ...(v.collegeId ? { collegeId: v.collegeId } : {}) }); navigate('/app', { replace: true }); }
        catch (e) { setError(errorMessage(e)); }
      })}>
        <FormError message={error} />
        <Field label="Full name" htmlFor="name" error={errors.name?.message}><Input id="name" autoComplete="name" {...register('name')} /></Field>
        <Field label="Email" htmlFor="email" error={errors.email?.message}><Input id="email" type="email" autoComplete="email" {...register('email')} /></Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message} hint="At least 10 characters with upper case, lower case and a number."><Input id="password" type="password" autoComplete="new-password" {...register('password')} /></Field>
        <Field label="Your college" htmlFor="collegeId" hint="Choose “Not listed” if your college has not joined yet; you can still join public events.">
          <Select id="collegeId" defaultValue="" {...register('collegeId')}>
            <option value="">Not listed / independent</option>
            {colleges.data?.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Button type="submit" className="w-full" loading={isSubmitting}>Create account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">Already registered? <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link></p>
    </AuthLayout>
  );
}

export function ForgotPassword() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ email });
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  return (
    <AuthLayout title="Reset your password" subtitle="We'll email you a link that is valid for 30 minutes.">
      {sent ? (
        <p role="status" className="rounded-md bg-accent p-4 text-sm text-accent-foreground">If an account exists for that email, a reset link is on its way. Check your inbox.</p>
      ) : (
        <form className="space-y-4" noValidate onSubmit={handleSubmit(async (v) => { setError(null); try { await authApi.forgot(v.email); setSent(true); } catch (e) { setError(errorMessage(e)); } })}>
          <FormError message={error} />
          <Field label="Email" htmlFor="email" error={errors.email?.message}><Input id="email" type="email" autoComplete="email" {...register('email')} /></Field>
          <Button type="submit" className="w-full" loading={isSubmitting}>Send reset link</Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm"><Link to="/login" className="font-medium text-primary hover:underline">Back to sign in</Link></p>
    </AuthLayout>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ newPassword: passwordSchema, confirm: z.string() }).refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  return (
    <AuthLayout title="Choose a new password">
      {!token ? <FormError message="This link is missing its token. Request a new reset link." /> : (
        <form className="space-y-4" noValidate onSubmit={handleSubmit(async (v) => {
          setError(null);
          try { await authApi.reset({ token, newPassword: v.newPassword }); navigate('/login', { replace: true }); }
          catch (e) { setError(errorMessage(e)); }
        })}>
          <FormError message={error} />
          <Field label="New password" htmlFor="newPassword" error={errors.newPassword?.message}><Input id="newPassword" type="password" autoComplete="new-password" {...register('newPassword')} /></Field>
          <Field label="Confirm password" htmlFor="confirm" error={errors.confirm?.message}><Input id="confirm" type="password" autoComplete="new-password" {...register('confirm')} /></Field>
          <Button type="submit" className="w-full" loading={isSubmitting}>Save password</Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm"><Link to="/forgot-password" className="font-medium text-primary hover:underline">Request a new link</Link></p>
    </AuthLayout>
  );
}
