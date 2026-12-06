import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Field, FormError, PageHeader } from '@/components/common';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage, setAccessToken } from '@/lib/api';
import { authApi, usersApi } from '@/services';
import { passwordSchema } from '../public/AuthPages';

const list = (s?: string) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const profileSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name'),
  phone: z.string().trim().max(20).optional(),
  bio: z.string().trim().max(500, 'Keep it under 500 characters').optional(),
  skills: z.string().optional().refine((v) => list(v).length <= 20, 'At most 20 skills'),
  interests: z.string().optional().refine((v) => list(v).length <= 20, 'At most 20 interests'),
  githubUrl: z.string().trim().url('Enter a full URL').refine((u) => /^https?:\/\/(www\.)?github\.com\//i.test(u), 'Must be a github.com link').or(z.literal('')).optional(),
  linkedinUrl: z.string().trim().url('Enter a full URL').refine((u) => /^https?:\/\/([\w-]+\.)?linkedin\.com\//i.test(u), 'Must be a linkedin.com link').or(z.literal('')).optional(),
  profileVisibility: z.enum(['private', 'public']),
});
type PV = z.infer<typeof profileSchema>;

function ProfileForm() {
  const { user, reload } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isDirty }, reset } = useForm<PV>({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: user!.name, phone: user!.phone ?? '', bio: user!.bio ?? '', skills: user!.skills.join(', '), interests: user!.interests.join(', '), githubUrl: user!.githubUrl ?? '', linkedinUrl: user!.linkedinUrl ?? '', profileVisibility: user!.profileVisibility },
  });
  const m = useMutation({
    mutationFn: (v: PV) => usersApi.updateProfile({
      name: v.name, skills: list(v.skills), interests: list(v.interests), profileVisibility: v.profileVisibility,
      ...(v.phone ? { phone: v.phone } : {}), ...(v.bio ? { bio: v.bio } : {}), ...(v.githubUrl ? { githubUrl: v.githubUrl } : {}), ...(v.linkedinUrl ? { linkedinUrl: v.linkedinUrl } : {}),
    }),
    onSuccess: async (_u, v) => { toast.success('Profile saved'); await reload(); reset(v); },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader><CardTitle>Profile</CardTitle><CardDescription>Your role, college and points are managed by the platform and cannot be edited here.</CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-4 sm:grid-cols-2" noValidate onSubmit={handleSubmit((v) => { setError(null); m.mutate(v); })}>
          <div className="sm:col-span-2"><FormError message={error} /></div>
          <Field label="Full name" htmlFor="p-name" error={errors.name?.message}><Input id="p-name" {...register('name')} /></Field>
          <Field label="Phone" htmlFor="p-phone"><Input id="p-phone" {...register('phone')} /></Field>
          <div className="sm:col-span-2"><Field label="Bio" htmlFor="p-bio" error={errors.bio?.message}><Textarea id="p-bio" {...register('bio')} /></Field></div>
          <Field label="Skills" htmlFor="p-skills" error={errors.skills?.message} hint="Separate with commas."><Input id="p-skills" {...register('skills')} /></Field>
          <Field label="Interests" htmlFor="p-int" error={errors.interests?.message} hint="Separate with commas."><Input id="p-int" {...register('interests')} /></Field>
          <Field label="GitHub" htmlFor="p-gh" error={errors.githubUrl?.message}><Input id="p-gh" type="url" placeholder="https://github.com/username" {...register('githubUrl')} /></Field>
          <Field label="LinkedIn" htmlFor="p-li" error={errors.linkedinUrl?.message}><Input id="p-li" type="url" placeholder="https://linkedin.com/in/username" {...register('linkedinUrl')} /></Field>
          <Field label="Profile visibility" htmlFor="p-vis" hint="Public profiles can be shared through your Innovation Passport."><Select id="p-vis" {...register('profileVisibility')}><option value="private">Private</option><option value="public">Public</option></Select></Field>
          <div className="sm:col-span-2"><Button type="submit" loading={m.isPending} disabled={!isDirty}>Save profile</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

function SecurityForm() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: passwordSchema });
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const change = useMutation({
    mutationFn: authApi.changePassword,
    onSuccess: (r) => { setAccessToken(r.accessToken); toast.success('Password changed. Other devices were signed out.'); reset(); },
    onError: (e) => setError(errorMessage(e)),
  });
  const all = useMutation({
    mutationFn: authApi.logoutAll,
    onSuccess: async () => { await logout(); navigate('/login'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader><CardTitle>Security</CardTitle><CardDescription>Changing your password signs you out everywhere else.</CardDescription></CardHeader>
      <CardContent className="space-y-6">
        <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => { setError(null); change.mutate(v); })}>
          <FormError message={error} />
          <Field label="Current password" htmlFor="s-cur" error={errors.currentPassword?.message}><Input id="s-cur" type="password" autoComplete="current-password" {...register('currentPassword')} /></Field>
          <Field label="New password" htmlFor="s-new" error={errors.newPassword?.message}><Input id="s-new" type="password" autoComplete="new-password" {...register('newPassword')} /></Field>
          <Button type="submit" loading={change.isPending}>Change password</Button>
        </form>
        <div className="border-t pt-4">
          <p className="mb-2 text-sm text-muted-foreground">Lost a device or used a shared computer? End every session.</p>
          <Button variant="outline" loading={all.isPending} onClick={() => all.mutate()}>Sign out of all devices</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Profile() {
  return (
    <>
      <PageHeader title="My profile" />
      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]"><ProfileForm /><SecurityForm /></div>
    </>
  );
}
