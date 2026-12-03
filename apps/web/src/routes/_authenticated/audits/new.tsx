import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { type SubmitEvent, useRef, useState } from 'react';
import { auditQueryOptions, auditsQueryOptions, createAudit } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { NoAccess } from '@/components/no-access';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const Route = createFileRoute('/_authenticated/audits/new')({ component: NewAuditPage });

function NewAuditPage() {
  const { modules } = useActor();
  if (!modules.includes('audits')) return <NoAccess />;
  return (
    <section className="flex max-w-xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Nueva auditoría</h1>
      <NewAuditForm />
    </section>
  );
}

function NewAuditForm() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  // A retry of the same title must reuse its key, or a lost response would create a duplicate.
  const attempt = useRef<{ title: string; key: string } | null>(null);
  const create = useMutation({
    mutationFn: (next: { title: string; key: string }) => createAudit(next.title, next.key),
    onSuccess: async (audit) => {
      queryClient.setQueryData(auditQueryOptions(audit.id).queryKey, audit);
      // Dropped, not just invalidated: a stale list without the new audit would read as a failure.
      queryClient.removeQueries({ queryKey: auditsQueryOptions.queryKey, exact: true });
      await navigate({ to: '/audits/$auditId', params: { auditId: audit.id } });
    },
  });

  const submit = () => {
    if (attempt.current?.title !== title) attempt.current = { title, key: crypto.randomUUID() };
    create.mutate(attempt.current);
  };

  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    submit();
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="audit-title">Título</Label>
        <Input
          id="audit-title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      </div>
      {create.isError && <CreateError error={create.error} onRetry={submit} />}
      <Button type="submit" className="self-start" disabled={create.isPending}>
        Crear auditoría
      </Button>
    </form>
  );
}

function CreateError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  if (error instanceof ApiProblem && error.status === 400) {
    return (
      <Alert variant="destructive">
        <AlertDescription>El título debe tener entre 3 y 200 caracteres.</AlertDescription>
      </Alert>
    );
  }
  const correlationId = error instanceof ApiProblem ? error.correlationId : null;
  return (
    <Alert variant="destructive">
      <AlertTitle>No se pudo crear la auditoría. Intenta de nuevo.</AlertTitle>
      {correlationId && <AlertDescription>Código para soporte: {correlationId}</AlertDescription>}
      <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onRetry}>
        Reintentar
      </Button>
    </Alert>
  );
}
