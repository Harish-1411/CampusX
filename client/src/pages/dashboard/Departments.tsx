import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState, Field, FormError, PageHeader, Pagination, TableSkeleton } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { departmentsApi, usersApi } from '@/services';
import type { Department } from '@/types/api';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter the department name'),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/, '2-12 letters, digits or hyphens'),
  description: z.string().trim().max(500).optional(),
  hodUserId: z.string().optional(),
});
type Values = z.infer<typeof schema>;

function DepartmentDialog({ department, onClose }: { department: Department | 'new'; onClose: () => void }) {
  const qc = useQueryClient();
  const editing = department !== 'new' ? department : null;
  const [error, setError] = useState<string | null>(null);
  const staff = useQuery({ queryKey: ['staff-for-hod'], queryFn: () => usersApi.list({ limit: 100 }) });
  const { register, handleSubmit, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: editing?.name ?? '', code: editing?.code ?? '', description: editing?.description ?? '', hodUserId: editing?.hodUserId?.id ?? '' },
  });
  const m = useMutation({
    mutationFn: (v: Values) => {
      const body = { name: v.name, code: v.code, ...(v.description ? { description: v.description } : {}), hodUserId: v.hodUserId || null };
      return editing ? departmentsApi.update(editing.id, body) : departmentsApi.create(body);
    },
    onSuccess: () => { toast.success(editing ? 'Department updated' : 'Department created'); qc.invalidateQueries({ queryKey: ['departments'] }); onClose(); },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? 'Edit department' : 'New department'}</DialogTitle><DialogDescription>Departments group your staff and students and appear on leaderboards.</DialogDescription></DialogHeader>
        <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => { setError(null); m.mutate(v); })}>
          <FormError message={error} />
          <Field label="Name" htmlFor="d-name" error={errors.name?.message}><Input id="d-name" {...register('name')} /></Field>
          <Field label="Code" htmlFor="d-code" error={errors.code?.message}><Input id="d-code" className="uppercase" {...register('code')} /></Field>
          <Field label="Head of department" htmlFor="d-hod">
            <Select id="d-hod" {...register('hodUserId')}>
              <option value="">Not assigned</option>
              {staff.data?.data.filter((u) => u.role === 'college_admin' || u.role === 'organizer').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
          <Field label="Description" htmlFor="d-desc" error={errors.description?.message}><Textarea id="d-desc" {...register('description')} /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={m.isPending}>{editing ? 'Save changes' : 'Create department'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Departments() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Department | 'new' | null>(null);
  const q = useQuery({ queryKey: ['departments', page], queryFn: () => departmentsApi.list({ page, limit: 15 }) });
  const toggle = useMutation({
    mutationFn: (d: Department) => (d.isActive ? departmentsApi.archive(d.id) : departmentsApi.update(d.id, { isActive: true })),
    onSuccess: (d) => { toast.success(d.isActive ? 'Department restored' : 'Department archived'); qc.invalidateQueries({ queryKey: ['departments'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Departments" description="Organise your college. Archived departments keep their history." actions={<Button onClick={() => setDialog('new')}><Plus className="h-4 w-4" /> New department</Button>} />
      <Card>
        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
          <EmptyState title="No departments yet" description="Add your first department to start organising staff and students." action={<Button onClick={() => setDialog('new')}>Create department</Button>} />
        ) : (
          <>
            <Table>
              <THead><TR><TH>Department</TH><TH>Head</TH><TH>Status</TH><TH className="text-right">Actions</TH></TR></THead>
              <TBody>
                {q.data!.data.map((d) => (
                  <TR key={d.id}>
                    <TD><p className="font-medium">{d.name}</p><p className="text-xs text-muted-foreground">{d.code}</p></TD>
                    <TD>{d.hodUserId?.name ?? '—'}</TD>
                    <TD><Badge variant={d.isActive ? 'success' : 'muted'}>{d.isActive ? 'Active' : 'Archived'}</Badge></TD>
                    <TD className="text-right"><div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setDialog(d)}>Edit</Button>
                      <Button size="sm" variant="outline" loading={toggle.isPending && toggle.variables?.id === d.id} onClick={() => toggle.mutate(d)}>{d.isActive ? 'Archive' : 'Restore'}</Button>
                    </div></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
      {dialog && <DepartmentDialog department={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}
