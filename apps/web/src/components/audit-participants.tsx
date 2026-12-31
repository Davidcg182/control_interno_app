import type { AuditParticipantsDto } from '@app/audits/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import {
  addParticipant,
  assignLead,
  auditParticipantsQueryOptions,
  auditRoleLabels,
  auditsQueryOptions,
  removeParticipant,
} from '@/api/audits';
import {
  isLeadNotAssignable,
  LeadSelect,
  leadNotAssignableMessage,
} from '@/components/lead-select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

export function AuditParticipants({
  auditId,
  canAssignLead,
}: {
  auditId: string;
  canAssignLead: boolean;
}) {
  const listed = useQuery(auditParticipantsQueryOptions(auditId));
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Participantes</h2>
      {listed.isPending && <p className="text-muted-foreground">Cargando participantes…</p>}
      {listed.isError && (
        <Alert variant="destructive">
          <AlertDescription>No se pudieron cargar los participantes.</AlertDescription>
        </Alert>
      )}
      {listed.data && <Participants auditId={auditId} {...listed.data} />}
      {listed.data && canAssignLead && (
        <ChangeLead
          auditId={auditId}
          currentLeadId={listed.data.participants.find((p) => p.role === 'lead_auditor')?.userId}
        />
      )}
    </section>
  );
}

function Participants({
  auditId,
  participants,
  canManage,
  candidates,
}: { auditId: string } & AuditParticipantsDto) {
  const queryClient = useQueryClient();
  // Sharing changes the list, the audit's own view and what the lists of audits show.
  const change = useMutation({
    mutationFn: ({ userId, add }: { userId: string; add: boolean }) =>
      add ? addParticipant(auditId, userId) : removeParticipant(auditId, userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: auditsQueryOptions.queryKey }),
  });

  return (
    <>
      <ul aria-label="Participantes" className="flex flex-col gap-2">
        {participants.map(({ userId, displayName, role }) => {
          const name = displayName ?? 'Usuario deshabilitado';
          return (
            <li key={userId} className="flex items-center gap-3">
              <span>{name}</span>
              <span className="text-sm text-muted-foreground">{auditRoleLabels[role]}</span>
              {canManage && role !== 'lead_auditor' && (
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-auto"
                  aria-label={`Quitar a ${name}`}
                  disabled={change.isPending}
                  onClick={() => {
                    change.mutate({ userId, add: false });
                  }}
                >
                  Quitar
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {canManage && (
        <AddParticipant
          candidates={candidates}
          pending={change.isPending}
          onAdd={(userId) => {
            change.mutate({ userId, add: true });
          }}
        />
      )}
      {change.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            No se pudo actualizar los participantes. Intenta de nuevo.
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

function ChangeLead({
  auditId,
  currentLeadId,
}: {
  auditId: string;
  currentLeadId: string | undefined;
}) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState('');
  const change = useMutation({
    mutationFn: (userId: string) => assignLead(auditId, userId),
    onSuccess: async () => {
      setSelected('');
      await queryClient.invalidateQueries({ queryKey: auditsQueryOptions.queryKey });
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    change.mutate(selected);
  };
  return (
    <form className="flex max-w-xl flex-col gap-3" onSubmit={onSubmit}>
      <LeadSelect
        id="audit-new-lead"
        label="Cambiar auditor líder"
        value={selected}
        onChange={setSelected}
        currentLeadId={currentLeadId}
      />
      <Button type="submit" className="self-start" disabled={change.isPending || selected === ''}>
        Cambiar líder
      </Button>
      {change.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {isLeadNotAssignable(change.error)
              ? leadNotAssignableMessage
              : 'No se pudo cambiar el líder. Intenta de nuevo.'}
          </AlertDescription>
        </Alert>
      )}
    </form>
  );
}

function AddParticipant({
  candidates,
  pending,
  onAdd,
}: {
  candidates: AuditParticipantsDto['candidates'];
  pending: boolean;
  onAdd: (userId: string) => void;
}) {
  const [selected, setSelected] = useState('');
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    onAdd(selected);
    setSelected('');
  };
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={onSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="participant">Agregar participante</Label>
        <select
          id="participant"
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={selected}
          onChange={(event) => {
            setSelected(event.target.value);
          }}
        >
          <option value="">Elige una persona</option>
          {candidates.map(({ userId, displayName }) => (
            <option key={userId} value={userId}>
              {displayName}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={pending || selected === ''}>
        Agregar
      </Button>
    </form>
  );
}
