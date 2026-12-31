import type { CreateAuditRequestDto } from '@app/audits/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { type SubmitEvent, useState } from 'react';
import { auditQueryOptions, auditsQueryOptions, createAudit } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import { useAttemptKey } from '@/api/use-attempt-key';
import {
  isLeadNotAssignable,
  LeadSelect,
  leadNotAssignableMessage,
} from '@/components/lead-select';
import { NoAccess } from '@/components/no-access';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const Route = createFileRoute('/_authenticated/audits/new')({ component: NewAuditPage });

function NewAuditPage() {
  const { modules, capabilities } = useActor();
  // Hiding the form is not the barrier: the API checks audits:audit:create.
  if (!modules.includes('audits') || !capabilities.includes('audits:audit:create')) {
    return <NoAccess />;
  }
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
  const [leadUserId, setLeadUserId] = useState('');
  const attempt = useAttemptKey();
  const create = useMutation({
    mutationFn: (next: CreateAuditRequestDto) => createAudit(next, attempt.keyFor(next)),
    onSuccess: async (audit) => {
      queryClient.setQueryData(auditQueryOptions(audit.id).queryKey, audit);
      // Dropped, not just invalidated: a stale list without the new audit would read as a failure.
      queryClient.removeQueries({ queryKey: auditsQueryOptions.queryKey, exact: true });
      await navigate({ to: '/audits/$auditId/regulations', params: { auditId: audit.id } });
    },
  });

  const submit = () => {
    create.mutate({ title, leadUserId });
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
      <LeadSelect
        id="audit-lead"
        label="Auditor líder"
        value={leadUserId}
        onChange={setLeadUserId}
      />
      {create.isError && <CreateError error={create.error} onRetry={submit} />}
      <Button type="submit" className="self-start" disabled={create.isPending || leadUserId === ''}>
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
  if (isLeadNotAssignable(error)) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{leadNotAssignableMessage}</AlertDescription>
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
