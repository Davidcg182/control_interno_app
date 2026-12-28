import type { EntityListDto, SetEntityStatusRequestDto } from '@app/platform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, type SubmitEvent, useId, useState } from 'react';
import { ApiProblem } from '@/api/client';
import {
  entitiesQueryOptions,
  inviteEntity,
  inviteHead,
  resendHeadInvitation,
  revokeHeadInvitation,
  setEntityStatus,
} from '@/api/entities';
import { useActor } from '@/api/session';
import { memberStateLabel } from '@/api/team';
import { useAttemptKey } from '@/api/use-attempt-key';
import { DecisionDialog } from '@/components/decision-dialog';
import { InvitationEmailStatus } from '@/components/invitation-email-status';
import { NoAccess } from '@/components/no-access';
import { TeamProblem } from '@/components/team-problem';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const Route = createFileRoute('/_authenticated/entities')({ component: EntitiesPage });

type EntityItem = EntityListDto['entities'][number];
type Head = EntityItem['heads'][number];

const dateFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' });

function EntitiesPage() {
  const { modules } = useActor();
  if (!modules.includes('operator')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Entidades</h1>
      <Entities />
    </section>
  );
}

function Entities() {
  const { capabilities } = useActor();
  const entities = useQuery(entitiesQueryOptions);
  if (entities.isPending) return <p className="text-muted-foreground">Cargando las entidades…</p>;
  if (entities.isError) {
    const { error } = entities;
    const correlationId = error instanceof ApiProblem ? error.correlationId : null;
    return (
      <Alert variant="destructive">
        <AlertTitle>No se pudieron cargar las entidades.</AlertTitle>
        {correlationId && <AlertDescription>Código para soporte: {correlationId}</AlertDescription>}
      </Alert>
    );
  }
  return (
    <>
      {/* Hiding a control is not the barrier: the API checks every capability. */}
      {capabilities.includes('operator:entity:invite') && <InviteEntityForm />}
      {entities.data.entities.length === 0 ? (
        <p className="text-muted-foreground">Aún no hay entidades.</p>
      ) : (
        entities.data.entities.map((entity) => <EntityCard key={entity.entityId} entity={entity} />)
      )}
    </>
  );
}

function Field({
  label,
  type = 'text',
  value,
  onChange,
}: {
  label: string;
  type?: 'text' | 'email';
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        required
        maxLength={type === 'email' ? 254 : 200}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

function InviteEntityForm() {
  const queryClient = useQueryClient();
  const attempt = useAttemptKey();
  const [entityName, setEntityName] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const invite = useMutation({
    mutationFn: (key: string) => inviteEntity({ entityName, name, email }, key),
    onSuccess: async () => {
      attempt.reset();
      setEntityName('');
      setName('');
      setEmail('');
      await queryClient.invalidateQueries({ queryKey: entitiesQueryOptions.queryKey });
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    invite.mutate(attempt.keyFor([entityName, name, email]));
  };

  return (
    <form
      aria-labelledby="invite-entity-title"
      className="flex max-w-xl flex-col gap-4"
      onSubmit={onSubmit}
    >
      <h2 id="invite-entity-title" className="text-lg font-semibold">
        Invitar entidad
      </h2>
      <Field label="Nombre de la entidad" value={entityName} onChange={setEntityName} />
      <Field label="Nombre del Jefe de Control" value={name} onChange={setName} />
      <Field label="Correo del Jefe de Control" type="email" value={email} onChange={setEmail} />
      {invite.isError && <TeamProblem error={invite.error} />}
      <Button type="submit" className="self-start" disabled={invite.isPending}>
        Invitar entidad
      </Button>
    </form>
  );
}

function EntityCard({ entity }: { entity: EntityItem }) {
  const { capabilities } = useActor();
  const queryClient = useQueryClient();
  const titleId = useId();
  const [inviting, setInviting] = useState(false);
  const change = useMutation({
    mutationFn: (apply: () => Promise<unknown>) => apply(),
    // Also after a refusal: the list must show what is stored.
    onSettled: () => queryClient.invalidateQueries({ queryKey: entitiesQueryOptions.queryKey }),
  });
  const statusChange = useMutation({
    mutationFn: (request: SetEntityStatusRequestDto) => setEntityStatus(entity.entityId, request),
    onSettled: () => queryClient.invalidateQueries({ queryKey: entitiesQueryOptions.queryKey }),
  });
  const canInvite = capabilities.includes('operator:head:invite');
  const isActive = entity.status === 'active';

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border p-4">
      <div>
        <h2 id={titleId} className="text-lg font-semibold">
          {entity.name}
        </h2>
        <p className="text-sm text-muted-foreground">
          Alta: {dateFormat.format(new Date(entity.createdAt))}
        </p>
        {entity.deactivation && <Deactivation {...entity.deactivation} />}
      </div>
      {capabilities.includes('operator:entity:deactivate') && (
        <StatusAction
          entity={entity}
          disabled={statusChange.isPending}
          onChange={statusChange.mutateAsync}
        />
      )}
      {/* The dialog already explains why a deactivation failed. */}
      {statusChange.isError && statusChange.variables.status === 'active' && (
        <TeamProblem error={statusChange.error} />
      )}
      {statusChange.isSuccess && statusChange.data.accounts === 'failed' && (
        <AccountsLeftOut
          status={statusChange.variables.status}
          onRetry={() => {
            statusChange.mutate(statusChange.variables);
          }}
        />
      )}
      {change.isError && <TeamProblem error={change.error} />}
      {entity.heads.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin jefes de control.</p>
      ) : (
        <ul className="flex flex-col divide-y text-sm">
          {entity.heads.map((head) => (
            <HeadRow key={head.userId} head={head}>
              {canInvite && head.status === 'invited' && (
                <HeadActions
                  entityId={entity.entityId}
                  head={head}
                  canResend={isActive}
                  disabled={change.isPending}
                  onAction={change.mutate}
                />
              )}
            </HeadRow>
          ))}
        </ul>
      )}
      {canInvite &&
        isActive &&
        (inviting ? (
          <InviteHeadForm
            entityId={entity.entityId}
            onClose={() => {
              setInviting(false);
            }}
          />
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              setInviting(true);
            }}
          >
            Invitar otro Jefe
          </Button>
        ))}
    </section>
  );
}

function Deactivation({ at, note }: NonNullable<EntityItem['deactivation']>) {
  return (
    <>
      <p className="text-sm font-medium text-destructive">
        De baja desde el {dateFormat.format(new Date(at))}
      </p>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </>
  );
}

function StatusAction({
  entity,
  disabled,
  onChange,
}: {
  entity: EntityItem;
  disabled: boolean;
  onChange: (request: SetEntityStatusRequestDto) => Promise<unknown>;
}) {
  if (entity.status === 'deactivated') {
    return (
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={disabled}
        onClick={() => {
          // The card shows the failure.
          onChange({ status: 'active' }).catch(() => undefined);
        }}
      >
        Reactivar
      </Button>
    );
  }
  return (
    <div>
      <DecisionDialog
        action="Dar de baja"
        title="Dar de baja la entidad"
        warning={`Nadie de ${entity.name} podrá entrar y se anularán sus solicitudes de normas pendientes. Sus datos no se borran y puedes reactivarla.`}
        noteLabel="Nota (opcional, solo la ven los operadores)"
        noteRequired={false}
        submitLabel="Dar de baja"
        decide={({ note }) => onChange({ status: 'deactivated', note })}
        onDecided={() => Promise.resolve()}
        problem={TeamProblem}
      />
    </div>
  );
}

const accountsLeftOutTexts: Record<EntityItem['status'], string> = {
  deactivated:
    'Nadie de la entidad puede entrar, pero no pudimos desactivar todas sus cuentas de acceso.',
  active:
    'La entidad está activa, pero no pudimos reactivar todas sus cuentas: algunas personas todavía no podrán entrar.',
};

function AccountsLeftOut({
  status,
  onRetry,
}: {
  status: EntityItem['status'];
  onRetry: () => void;
}) {
  return (
    <Alert variant="destructive">
      <AlertDescription>
        <p>{accountsLeftOutTexts[status]}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          Reintentar
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function HeadRow({ head, children }: { head: Head; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 py-2">
      <div className="min-w-56 flex-1">
        <span className="block font-medium">{head.displayName}</span>
        <span className="block text-muted-foreground">{head.email}</span>
      </div>
      <div className="min-w-40">
        <span className="block">{memberStateLabel(head)}</span>
        <InvitationEmailStatus emailStatus={head.emailStatus} />
      </div>
      {children}
    </li>
  );
}

function HeadActions({
  entityId,
  head,
  canResend,
  disabled,
  onAction,
}: {
  entityId: string;
  head: Head;
  canResend: boolean;
  disabled: boolean;
  onAction: (apply: () => Promise<unknown>) => void;
}) {
  const { userId, displayName } = head;
  return (
    <div className="flex gap-2">
      {canResend && (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Reenviar a ${displayName}`}
          disabled={disabled}
          onClick={() => {
            // One key per click: the button stays disabled until the answer comes back.
            onAction(() => resendHeadInvitation(entityId, userId, crypto.randomUUID()));
          }}
        >
          Reenviar
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        aria-label={`Anular la invitación de ${displayName}`}
        disabled={disabled}
        onClick={() => {
          onAction(() => revokeHeadInvitation(entityId, userId));
        }}
      >
        Anular invitación
      </Button>
    </div>
  );
}

function InviteHeadForm({ entityId, onClose }: { entityId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const attempt = useAttemptKey();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const invite = useMutation({
    mutationFn: (key: string) => inviteHead(entityId, { name, email }, key),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: entitiesQueryOptions.queryKey });
      onClose();
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    invite.mutate(attempt.keyFor([name, email]));
  };

  return (
    <form className="flex max-w-xl flex-col gap-4" onSubmit={onSubmit}>
      <Field label="Nombre" value={name} onChange={setName} />
      <Field label="Correo" type="email" value={email} onChange={setEmail} />
      {invite.isError && <TeamProblem error={invite.error} />}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={invite.isPending}>
          Invitar
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
