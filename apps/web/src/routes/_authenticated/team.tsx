import type { TeamDto } from '@app/platform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type SubmitEvent, useRef, useState } from 'react';
import { ApiProblem } from '@/api/client';
import { useActor } from '@/api/session';
import {
  changeMemberRole,
  emailStatusLabel,
  inviteMember,
  memberStateLabel,
  resendInvitation,
  revokeInvitation,
  setMemberStatus,
  teamQueryOptions,
} from '@/api/team';
import { NoAccess } from '@/components/no-access';
import { TeamProblem } from '@/components/team-problem';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const Route = createFileRoute('/_authenticated/team')({ component: TeamPage });

const selectStyle = 'h-8 rounded-lg border border-input bg-background px-2 text-sm';

function TeamPage() {
  const { modules } = useActor();
  if (!modules.includes('platform')) return <NoAccess />;
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Equipo</h1>
      <Team />
    </section>
  );
}

function Team() {
  const { capabilities } = useActor();
  const team = useQuery(teamQueryOptions);
  if (team.isPending) return <p className="text-muted-foreground">Cargando el equipo…</p>;
  if (team.isError) {
    const correlationId = team.error instanceof ApiProblem ? team.error.correlationId : null;
    return (
      <Alert variant="destructive">
        <AlertTitle>No se pudo cargar el equipo.</AlertTitle>
        {correlationId && <AlertDescription>Código para soporte: {correlationId}</AlertDescription>}
      </Alert>
    );
  }
  return (
    <>
      {/* Hiding a control is not the barrier: the API checks every capability. */}
      {capabilities.includes('platform:user:invite') && <InviteForm roles={team.data.roles} />}
      <Members team={team.data} />
    </>
  );
}

function InviteForm({ roles }: { roles: TeamDto['roles'] }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  // A retry of the same invitation must reuse its key, or a lost response would repeat it.
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const invite = useMutation({
    mutationFn: (key: string) => inviteMember({ name, email, roleId }, key),
    onSuccess: async () => {
      attempt.current = null;
      setName('');
      setEmail('');
      setRoleId('');
      await queryClient.invalidateQueries({ queryKey: teamQueryOptions.queryKey });
    },
  });

  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    const body = JSON.stringify([name, email, roleId]);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    invite.mutate(attempt.current.key);
  };

  return (
    <form className="flex max-w-xl flex-col gap-4" onSubmit={onSubmit}>
      <h2 className="text-lg font-semibold">Invitar a una persona</h2>
      <div className="flex flex-col gap-2">
        <Label htmlFor="invite-name">Nombre</Label>
        <Input
          id="invite-name"
          required
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="invite-email">Correo</Label>
        <Input
          id="invite-email"
          type="email"
          required
          aria-describedby="invite-email-hint"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
        <p id="invite-email-hint" className="text-sm text-muted-foreground">
          Utiliza un correo oficial asignado por la entidad, no uno personal. Un correo solo puede
          registrarse una vez en esta plataforma.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="invite-role">Rol</Label>
        <select
          id="invite-role"
          className={selectStyle}
          required
          value={roleId}
          onChange={(event) => {
            setRoleId(event.target.value);
          }}
        >
          <option value="">Elige un rol</option>
          {roles
            .filter((role) => role.assignable)
            .map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
        </select>
      </div>
      {invite.isError && <TeamProblem error={invite.error} />}
      <Button type="submit" className="self-start" disabled={invite.isPending}>
        Invitar
      </Button>
    </form>
  );
}

type Member = TeamDto['members'][number];

function Members({ team }: { team: TeamDto }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (apply: () => Promise<unknown>) => apply(),
    // Also after a refusal: the table must show what is stored, not what was picked.
    onSettled: () => queryClient.invalidateQueries({ queryKey: teamQueryOptions.queryKey }),
  });

  return (
    <div className="flex flex-col gap-3">
      {change.isError && <TeamProblem error={change.error} />}
      <table className="w-full text-left text-sm">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-2 pr-4 font-medium">Nombre</th>
            <th className="py-2 pr-4 font-medium">Correo</th>
            <th className="py-2 pr-4 font-medium">Rol</th>
            <th className="py-2 pr-4 font-medium">Estado</th>
            <th className="py-2 font-medium">Acciones</th>
          </tr>
        </thead>
        <tbody>
          {team.members.map((member) => (
            <tr key={member.userId} className="border-t">
              <td className="py-2 pr-4">{member.displayName}</td>
              <td className="py-2 pr-4">{member.email}</td>
              <td className="py-2 pr-4">
                <MemberRole
                  member={member}
                  roles={team.roles}
                  disabled={change.isPending}
                  onChange={(roleId) => {
                    change.mutate(() => changeMemberRole(member.userId, roleId));
                  }}
                />
              </td>
              <td className="py-2 pr-4">
                {memberStateLabel(member)}
                <EmailStatus member={member} />
              </td>
              <td className="py-2">
                <MemberActions
                  member={member}
                  disabled={change.isPending}
                  onAction={change.mutate}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MemberRole({
  member,
  roles,
  disabled,
  onChange,
}: {
  member: Member;
  roles: TeamDto['roles'];
  disabled: boolean;
  onChange: (roleId: string) => void;
}) {
  const { capabilities } = useActor();
  const current = roles.find((role) => role.id === member.roleId);
  const editable =
    member.manageable &&
    member.status !== 'invited' &&
    capabilities.includes('platform:role:assign');
  if (!editable) return <>{current?.name ?? 'Sin rol'}</>;
  return (
    <select
      aria-label={`Rol de ${member.displayName}`}
      className={selectStyle}
      disabled={disabled}
      value={member.roleId ?? ''}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      {!current && <option value="">Sin rol</option>}
      {roles
        .filter((role) => role.assignable || role.id === member.roleId)
        .map((role) => (
          <option key={role.id} value={role.id}>
            {role.name}
          </option>
        ))}
    </select>
  );
}

function EmailStatus({ member }: { member: Member }) {
  const label = emailStatusLabel(member);
  if (!label) return null;
  const failed = member.emailStatus === 'failed';
  return (
    <span className={`block text-xs ${failed ? 'text-destructive' : 'text-muted-foreground'}`}>
      {label}
    </span>
  );
}

function MemberActions({
  member,
  disabled,
  onAction,
}: {
  member: Member;
  disabled: boolean;
  onAction: (apply: () => Promise<unknown>) => void;
}) {
  const { capabilities } = useActor();
  if (!member.manageable) return null;
  const { userId, status } = member;
  const invited = status === 'invited';
  const needed = invited ? 'platform:user:invite' : 'platform:user:disable';
  if (!capabilities.includes(needed)) return null;
  const apply = () => {
    if (invited) return revokeInvitation(userId);
    return setMemberStatus(userId, status === 'active' ? 'disabled' : 'active');
  };
  const label = status === 'active' ? 'Deshabilitar' : 'Reactivar';
  return (
    <div className="flex gap-2">
      {invited && (
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => {
            // One key per click: the button stays disabled until the answer comes back.
            onAction(() => resendInvitation(userId, crypto.randomUUID()));
          }}
        >
          Reenviar
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => {
          onAction(apply);
        }}
      >
        {invited ? 'Anular invitación' : label}
      </Button>
    </div>
  );
}
