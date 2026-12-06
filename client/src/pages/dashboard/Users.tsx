import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { ASSIGNABLE_ROLES, ROLES, ROLE_LABELS, USER_STATUSES, type Role } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { ConfirmDialog, EmptyState, ErrorState, Field, FormError, PageHeader, Pagination, StatusBadge, TableSkeleton } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { formatDate, titleCase } from '@/lib/utils';
import { collegesApi, usersApi } from '@/services';
import type { User } from '@/types/api';
import { passwordSchema } from '../public/AuthPages';

const nameOf = (v: User['collegeId']) => (v && typeof v === 'object' ? v.name : '—');

function CreateUserDialog({ onClose }: { onClose: () => void }) {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const isSuper = me?.role === 'super_admin';
  const roles = ASSIGNABLE_ROLES[me!.role].filter((r) => r !== 'super_admin');
  const colleges = useQuery({ queryKey: ['colleges', 'active-list'], enabled: isSuper, queryFn: () => collegesApi.list({ status: 'active', limit: 100 }) });
  const schema = z.object({
    name: z.string().trim().min(2, 'Enter a name'),
    email: z.string().trim().toLowerCase().email('Enter a valid email address'),
    role: z.string().min(1),
    collegeId: isSuper ? z.string().min(1, 'Choose a college') : z.string().optional(),
    password: z.union([z.literal(''), passwordSchema]).optional(),
  });
  type V = z.infer<typeof schema>;
  const { register, handleSubmit, formState: { errors } } = useForm<V>({ resolver: zodResolver(schema), defaultValues: { role: roles.includes('student') ? 'student' : roles[0] } });
  const m = useMutation({
    mutationFn: (v: V) => usersApi.create({ name: v.name, email: v.email, role: v.role, ...(isSuper ? { collegeId: v.collegeId } : {}), ...(v.password ? { password: v.password } : {}) }),
    onSuccess: (u) => { toast.success(`${u.name} added`); qc.invalidateQueries({ queryKey: ['users'] }); qc.invalidateQueries({ queryKey: ['stats'] }); onClose(); },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a person</DialogTitle><DialogDescription>Leave the password empty and they will get an email to set their own.</DialogDescription></DialogHeader>
        <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => { setError(null); m.mutate(v); })}>
          <FormError message={error} />
          <Field label="Full name" htmlFor="u-name" error={errors.name?.message}><Input id="u-name" {...register('name')} /></Field>
          <Field label="Email" htmlFor="u-email" error={errors.email?.message}><Input id="u-email" type="email" {...register('email')} /></Field>
          <Field label="Role" htmlFor="u-role"><Select id="u-role" {...register('role')}>{roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></Field>
          {isSuper && (
            <Field label="College" htmlFor="u-college" error={errors.collegeId?.message}>
              <Select id="u-college" defaultValue="" {...register('collegeId')}><option value="" disabled>Choose a college</option>{colleges.data?.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            </Field>
          )}
          <Field label="Initial password (optional)" htmlFor="u-pass" error={errors.password?.message}><Input id="u-pass" type="password" autoComplete="new-password" {...register('password')} /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={m.isPending}>Add person</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RoleDialog({ target, onClose }: { target: User; onClose: () => void }) {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const options = ASSIGNABLE_ROLES[me!.role].filter((r) => r !== 'super_admin');
  const [role, setRole] = useState<Role>(target.role);
  const m = useMutation({
    mutationFn: () => usersApi.changeRole(target.id, role),
    onSuccess: () => { toast.success('Role updated. They will need to sign in again.'); qc.invalidateQueries({ queryKey: ['users'] }); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Change role</DialogTitle><DialogDescription>{target.name} · {target.email}</DialogDescription></DialogHeader>
        <Field label="New role" htmlFor="r-role"><Select id="r-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>{options.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></Field>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={role === target.role} onClick={() => m.mutate()}>Save role</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function UsersPage() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const isSuper = me?.role === 'super_admin';
  const [filters, setFilters] = useState({ search: '', role: '', status: '' });
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [roleTarget, setRoleTarget] = useState<User | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<User | null>(null);

  const q = useQuery({ queryKey: ['users', filters, page], queryFn: () => usersApi.list({ ...filters, page, limit: 15 }) });
  const suspend = useMutation({
    mutationFn: ({ u, reason }: { u: User; reason?: string }) => usersApi.suspend(u.id, reason),
    onSuccess: () => { toast.success('User suspended'); setSuspendTarget(null); qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reactivate = useMutation({
    mutationFn: (u: User) => usersApi.reactivate(u.id),
    onSuccess: () => { toast.success('User reactivated'); qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const manageable = (u: User) => u.id !== me?.id && ASSIGNABLE_ROLES[me!.role].includes(u.role);
  const set = (k: keyof typeof filters, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };

  return (
    <>
      <PageHeader title="People" description={isSuper ? 'Every account on the platform.' : 'Staff, judges and students of your college.'} actions={<Button onClick={() => setCreating(true)}><UserPlus className="h-4 w-4" /> Add person</Button>} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Input className="sm:max-w-xs" placeholder="Search name, email or roll number" aria-label="Search people" value={filters.search} onChange={(e) => set('search', e.target.value)} />
        <Select className="sm:w-48" aria-label="Filter by role" value={filters.role} onChange={(e) => set('role', e.target.value)}><option value="">All roles</option>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select>
        <Select className="sm:w-44" aria-label="Filter by status" value={filters.status} onChange={(e) => set('status', e.target.value)}><option value="">All statuses</option>{USER_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
      </div>
      <Card>
        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState title="No people match" description="Adjust the filters or add someone new." /> : (
          <>
            <Table>
              <THead><TR><TH>Name</TH><TH>Role</TH>{isSuper && <TH>College</TH>}<TH>Status</TH><TH>Last sign-in</TH><TH className="text-right">Actions</TH></TR></THead>
              <TBody>
                {q.data!.data.map((u) => (
                  <TR key={u.id}>
                    <TD><p className="font-medium">{u.name}</p><p className="text-xs text-muted-foreground">{u.email}</p></TD>
                    <TD>{ROLE_LABELS[u.role]}</TD>
                    {isSuper && <TD>{nameOf(u.collegeId)}</TD>}
                    <TD><StatusBadge status={u.status} /></TD>
                    <TD className="whitespace-nowrap">{formatDate(u.lastLoginAt)}</TD>
                    <TD className="text-right"><div className="flex justify-end gap-2">
                      {manageable(u) && (<>
                        <Button size="sm" variant="outline" onClick={() => setRoleTarget(u)}>Role</Button>
                        {u.status === 'suspended'
                          ? <Button size="sm" variant="outline" loading={reactivate.isPending && reactivate.variables?.id === u.id} onClick={() => reactivate.mutate(u)}>Reactivate</Button>
                          : <Button size="sm" variant="outline" onClick={() => setSuspendTarget(u)}>Suspend</Button>}
                      </>)}
                    </div></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
      {creating && <CreateUserDialog onClose={() => setCreating(false)} />}
      {roleTarget && <RoleDialog target={roleTarget} onClose={() => setRoleTarget(null)} />}
      {suspendTarget && (
        <ConfirmDialog open onOpenChange={(o) => !o && setSuspendTarget(null)} title="Suspend this person?" description={`${suspendTarget.name} will be signed out immediately and cannot sign in until reactivated.`}
          confirmLabel="Suspend" destructive reasonLabel="Reason (optional, kept in the audit log)" loading={suspend.isPending} onConfirm={(reason) => suspend.mutate({ u: suspendTarget, reason })} />
      )}
    </>
  );
}
