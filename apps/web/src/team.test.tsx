import type { ActorDto, TeamDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headCapabilities = [
  'platform:access',
  'platform:user:read',
  'platform:user:invite',
  'platform:user:disable',
  'platform:role:assign',
];

const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;
const roles = [
  { id: id(1), name: 'Jefe de Control', assignable: true },
  { id: id(2), name: 'Auditor', assignable: true },
];
const member = (
  n: number,
  overrides: Partial<TeamDto['members'][number]> = {},
): TeamDto['members'][number] => ({
  userId: id(n),
  displayName: `Persona ${String(n)}`,
  email: `persona${String(n)}@itagui.gov.co`,
  status: 'active',
  invitationExpiresAt: null,
  expired: false,
  roleId: id(2),
  manageable: true,
  emailStatus: null,
  ...overrides,
});
const team: TeamDto = {
  roles,
  members: [
    member(3, { roleId: id(1) }),
    member(4),
    member(5, {
      status: 'invited',
      invitationExpiresAt: '2026-12-19T10:00:00.000Z',
      emailStatus: 'sent',
    }),
    member(6, {
      status: 'invited',
      invitationExpiresAt: '2026-12-01T10:00:00.000Z',
      expired: true,
      emailStatus: 'failed',
    }),
    member(7, { status: 'disabled' }),
  ],
};

const signedInWith = (capabilities: string[], modules = ['platform']) => {
  const actor: ActorDto = {
    userId: id(3),
    entityId: id(9),
    displayName: 'Jefa',
    capabilities,
    modules,
  };
  server.use(http.get('/api/me', () => HttpResponse.json(actor)));
};

const problem = (status: number, code: string, extensions: object = {}) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, ...extensions },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

const teamResponds = (body: TeamDto = team) => {
  const requests = vi.fn();
  server.use(
    http.get('/api/team', () => {
      requests();
      return HttpResponse.json(body);
    }),
  );
  return requests;
};

function renderApp(path = '/team') {
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { user: userEvent.setup() };
}

const rowOf = async (name: string) => {
  const cell = await screen.findByRole('cell', { name });
  const row = cell.closest('tr');
  if (!row) throw new Error(`no row for ${name}`);
  return within(row);
};

async function invite(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('Nombre'), 'Luis Pérez');
  await user.type(screen.getByLabelText('Correo'), 'luis@itagui.gov.co');
  await user.selectOptions(screen.getByLabelText('Rol'), 'Auditor');
  await user.click(screen.getByRole('button', { name: 'Invitar' }));
}

describe('team page', () => {
  it('shows nothing of the team without the module', async () => {
    signedInWith([], ['audits']);
    renderApp();

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Equipo' })).toBeNull();
  });

  it('lists members and invitations with their role and state', async () => {
    signedInWith(headCapabilities);
    teamResponds();
    renderApp();

    expect((await rowOf('Persona 4')).getByText('Activo')).toBeTruthy();
    expect((await rowOf('Persona 5')).getByText('Invitación pendiente')).toBeTruthy();
    expect((await rowOf('Persona 6')).getByText('Invitación vencida')).toBeTruthy();
    expect((await rowOf('Persona 7')).getByText('Deshabilitado')).toBeTruthy();
    expect((await rowOf('Persona 5')).getByText('Auditor')).toBeTruthy();
  });

  it('suggests an official email', async () => {
    signedInWith(headCapabilities);
    teamResponds();
    renderApp();

    expect(
      await screen.findByText(
        'Utiliza un correo oficial asignado por la entidad, no uno personal. Un correo solo puede registrarse una vez en esta plataforma.',
      ),
    ).toBeTruthy();
  });

  it('invites with an Idempotency-Key and refreshes the list', async () => {
    signedInWith(headCapabilities);
    const listed = teamResponds();
    const sent: [string | null, unknown][] = [];
    server.use(
      http.post('/api/team/invitations', async ({ request }) => {
        sent.push([request.headers.get('idempotency-key'), await request.json()]);
        return HttpResponse.json({ userId: id(8), emailStatus: 'sent' }, { status: 201 });
      }),
    );
    const { user } = renderApp();

    await invite(user);

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(sent).toEqual([
      [
        expect.stringMatching(uuidPattern) as string,
        { name: 'Luis Pérez', email: 'luis@itagui.gov.co', roleId: id(2) },
      ],
    ]);
    expect(screen.getByLabelText<HTMLInputElement>('Nombre').value).toBe('');
  });

  it.each([
    [
      'email_already_registered',
      { registeredSince: '2026-12-02T15:00:00.000Z' },
      'Ese correo ya está registrado en la plataforma desde el 2 de diciembre de 2026.',
    ],
    ['admin_limit_reached', {}, 'Una entidad tiene como máximo dos jefes de control.'],
    ['cannot_grant_role', {}, 'No puedes asignar un rol con permisos que no tienes.'],
    ['validation_failed', {}, 'Revisa los datos del formulario.'],
    ['internal_error', {}, 'No se pudo completar la acción. Intenta de nuevo.'],
  ])('explains %s when inviting', async (code, extensions, message) => {
    signedInWith(headCapabilities);
    teamResponds();
    server.use(http.post('/api/team/invitations', () => problem(409, code, extensions)));
    const { user } = renderApp();

    await invite(user);

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it.each([
    [
      'Persona 4',
      'Deshabilitar',
      'PUT',
      `/api/team/members/${id(4)}/status`,
      { status: 'disabled' },
    ],
    ['Persona 7', 'Reactivar', 'PUT', `/api/team/members/${id(7)}/status`, { status: 'active' }],
    ['Persona 5', 'Anular invitación', 'DELETE', `/api/team/invitations/${id(5)}`, null],
  ])('%s: %s', async (name, action, method, path, body) => {
    signedInWith(headCapabilities);
    teamResponds();
    const sent: unknown[] = [];
    server.use(
      http.all('/api/team/*', async ({ request }) => {
        sent.push([
          request.method,
          new URL(request.url).pathname,
          request.method === 'PUT' ? await request.json() : null,
        ]);
        return request.method === 'PUT'
          ? HttpResponse.json({ account: 'synced' })
          : new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp();

    await user.click((await rowOf(name)).getByRole('button', { name: action }));

    await vi.waitFor(() => {
      expect(sent).toEqual([[method, path, body]]);
    });
  });

  it.each([
    [
      'Persona 4',
      'Deshabilitar',
      { status: 'disabled' },
      'Esta persona ya no puede entrar a la plataforma, pero no pudimos desactivar su cuenta de acceso.',
    ],
    [
      'Persona 7',
      'Reactivar',
      { status: 'active' },
      'No pudimos reactivar su cuenta de acceso: todavía no podrá entrar.',
    ],
  ])(
    'warns that the account of %s was left out and retries it',
    async (name, action, body, text) => {
      signedInWith(headCapabilities);
      teamResponds();
      const sent: unknown[] = [];
      server.use(
        http.put('/api/team/members/:userId/status', async ({ request, params }) => {
          sent.push([params['userId'], await request.json()]);
          return HttpResponse.json({ account: sent.length === 1 ? 'failed' : 'synced' });
        }),
      );
      const { user } = renderApp();

      await user.click((await rowOf(name)).getByRole('button', { name: action }));
      const warning = within(await screen.findByRole('alert'));
      expect(warning.getByText(name)).toBeTruthy();
      expect(warning.getByText(text)).toBeTruthy();
      await user.click(warning.getByRole('button', { name: 'Reintentar' }));

      await vi.waitFor(() => {
        expect(screen.queryByRole('alert')).toBeNull();
      });
      const userId = name === 'Persona 4' ? id(4) : id(7);
      expect(sent).toEqual([
        [userId, body],
        [userId, body],
      ]);
    },
  );

  it('tells whether each invitation email went out and offers to resend it', async () => {
    signedInWith(headCapabilities);
    teamResponds();
    renderApp();

    const sent = await rowOf('Persona 5');
    const failed = await rowOf('Persona 6');
    expect(sent.getByText('Correo enviado')).toBeTruthy();
    expect(sent.getByRole('button', { name: 'Reenviar' })).toBeTruthy();
    expect(failed.getByText('No se pudo enviar el correo')).toBeTruthy();
    expect(failed.getByRole('button', { name: 'Reenviar' })).toBeTruthy();
    expect((await rowOf('Persona 4')).queryByRole('button', { name: 'Reenviar' })).toBeNull();
  });

  it('offers to resend an invitation from before emails existed, without an email status', async () => {
    signedInWith(headCapabilities);
    teamResponds({ roles, members: [member(5, { status: 'invited' })] });
    renderApp();

    const row = await rowOf('Persona 5');
    expect(row.getByRole('button', { name: 'Reenviar' })).toBeTruthy();
    expect(row.queryByText('Correo enviado')).toBeNull();
    expect(row.queryByText('No se pudo enviar el correo')).toBeNull();
  });

  it('resends with an Idempotency-Key and refreshes the list', async () => {
    signedInWith(headCapabilities);
    const listed = teamResponds();
    const sent: [string, string | null][] = [];
    server.use(
      http.post('/api/team/invitations/:userId/resend', ({ request }) => {
        sent.push([new URL(request.url).pathname, request.headers.get('idempotency-key')]);
        return HttpResponse.json({ userId: id(6), emailStatus: 'sent' }, { status: 201 });
      }),
    );
    const { user } = renderApp();

    await user.click((await rowOf('Persona 6')).getByRole('button', { name: 'Reenviar' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(sent).toEqual([
      [`/api/team/invitations/${id(6)}/resend`, expect.stringMatching(uuidPattern) as string],
    ]);
  });

  it('explains that an invitation was emailed less than a minute ago', async () => {
    signedInWith(headCapabilities);
    teamResponds();
    server.use(
      http.post('/api/team/invitations/:userId/resend', () => problem(429, 'resend_too_soon')),
    );
    const { user } = renderApp();

    await user.click((await rowOf('Persona 5')).getByRole('button', { name: 'Reenviar' }));

    expect(
      await screen.findByText(
        'La invitación se envió hace menos de un minuto. Espera para reenviarla.',
      ),
    ).toBeTruthy();
  });

  it('changes a role and explains why the last head cannot lose theirs', async () => {
    signedInWith(headCapabilities);
    teamResponds();
    const sent: unknown[] = [];
    server.use(
      http.put('/api/team/members/:userId/role', async ({ request, params }) => {
        sent.push([params['userId'], await request.json()]);
        return problem(409, 'last_admin_required');
      }),
    );
    const { user } = renderApp();

    await user.selectOptions(await screen.findByLabelText('Rol de Persona 3'), 'Auditor');

    expect(await screen.findByText('Debe haber al menos un jefe de control.')).toBeTruthy();
    expect(sent).toEqual([[id(3), { roleId: id(2) }]]);
  });

  it('offers no control the actor lacks the capability or the rank for', async () => {
    signedInWith(['platform:access', 'platform:user:read']);
    teamResponds({ roles, members: [member(4, { manageable: false })] });
    renderApp();

    await rowOf('Persona 4');
    expect(screen.queryByRole('button', { name: 'Invitar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deshabilitar' })).toBeNull();
    expect(screen.queryByLabelText('Rol de Persona 4')).toBeNull();
  });
});
