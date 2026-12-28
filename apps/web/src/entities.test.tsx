import type { ActorDto, EntityListDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const operatorCapabilities = [
  'operator:access',
  'operator:entity:read',
  'operator:entity:invite',
  'operator:head:invite',
  'operator:entity:deactivate',
];
const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;
const base = '/api/operator/entities';

type Head = EntityListDto['entities'][number]['heads'][number];
const head = (n: number, overrides: Partial<Head> = {}): Head => ({
  userId: id(n),
  displayName: `Jefa ${String(n)}`,
  email: `jefa${String(n)}@itagui.gov.co`,
  status: 'active',
  invitationExpiresAt: null,
  expired: false,
  emailStatus: null,
  ...overrides,
});
const invited = {
  status: 'invited',
  invitationExpiresAt: '2026-12-19T10:00:00.000Z',
  emailStatus: 'sent',
} as const;
const list: EntityListDto = {
  entities: [
    {
      entityId: id(1),
      name: 'Alcaldía de Itagüí',
      createdAt: '2026-12-14T15:00:00.000Z',
      status: 'active',
      deactivation: null,
      heads: [head(3), head(4, invited)],
    },
    {
      entityId: id(2),
      name: 'Alcaldía de Envigado',
      createdAt: '2026-12-02T15:00:00.000Z',
      status: 'active',
      deactivation: null,
      heads: [head(5, { ...invited, expired: true, emailStatus: 'failed' })],
    },
  ],
};

const signedInWith = (capabilities: string[], modules = ['operator']) => {
  const actor: ActorDto = {
    userId: id(8),
    entityId: id(9),
    displayName: 'Operador',
    capabilities,
    modules,
  };
  server.use(http.get('/api/me', () => HttpResponse.json(actor)));
};

const entitiesRespond = (body: EntityListDto = list) => {
  const requests = vi.fn();
  server.use(
    http.get(base, () => {
      requests();
      return HttpResponse.json(body);
    }),
  );
  return requests;
};

const problem = (status: number, code: string, extensions: object = {}) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, ...extensions },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function renderApp(path = '/entities') {
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { user: userEvent.setup() };
}

const entity = async (name: string) => within(await screen.findByRole('region', { name }));

async function inviteEntity(user: ReturnType<typeof userEvent.setup>) {
  const form = within(await screen.findByRole('form', { name: 'Invitar entidad' }));
  await user.type(form.getByLabelText('Nombre de la entidad'), 'Alcaldía de Barbosa');
  await user.type(form.getByLabelText('Nombre del Jefe de Control'), 'Marta Ruiz');
  await user.type(form.getByLabelText('Correo del Jefe de Control'), 'marta@barbosa.gov.co');
  await user.click(form.getByRole('button', { name: 'Invitar entidad' }));
}

describe('entities page', () => {
  it('shows nothing without the module, nor offers it', async () => {
    signedInWith([], ['audits', 'platform']);
    renderApp();
    expect(await screen.findByText('Sin acceso')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Entidades' })).toBeNull();
  });

  it('is the only module of the operator', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond();
    renderApp();

    const nav = within(await screen.findByRole('navigation', { name: 'Módulos' }));
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(['Entidades']);
  });

  it('lists each entity with its date and the state of its heads', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond();
    renderApp();

    const itagui = await entity('Alcaldía de Itagüí');
    expect(itagui.getByText('Alta: 14 de diciembre de 2026')).toBeTruthy();
    expect(itagui.getByText('jefa3@itagui.gov.co')).toBeTruthy();
    expect(itagui.getByText('Activo')).toBeTruthy();
    expect(itagui.getByText('Invitación pendiente')).toBeTruthy();
    expect(itagui.getByText('Correo enviado')).toBeTruthy();
    const envigado = await entity('Alcaldía de Envigado');
    expect(envigado.getByText('Invitación vencida')).toBeTruthy();
    expect(envigado.getByText('No se pudo enviar el correo')).toBeTruthy();
  });

  it('says there are no entities yet', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond({ entities: [] });
    renderApp();

    expect(await screen.findByText('Aún no hay entidades.')).toBeTruthy();
  });

  it('shows the support code when the list fails', async () => {
    signedInWith(operatorCapabilities);
    server.use(http.get(base, () => problem(403, 'forbidden')));
    renderApp();

    expect(await screen.findByText('No se pudieron cargar las entidades.')).toBeTruthy();
  });

  it('invites an entity, reusing the key only to retry the same request', async () => {
    signedInWith(operatorCapabilities);
    const listed = entitiesRespond();
    const sent: [string | null, unknown][] = [];
    server.use(
      http.post(base, async ({ request }) => {
        sent.push([request.headers.get('idempotency-key'), await request.json()]);
        if (sent.length === 1) return problem(500, 'internal_error');
        const created = { entityId: id(6), userId: id(6), emailStatus: 'sent' };
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    const { user } = renderApp();

    await inviteEntity(user);
    await screen.findByText('No se pudo completar la acción. Intenta de nuevo.');
    await user.click(screen.getByRole('button', { name: 'Invitar entidad' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(sent[0]).toEqual([
      expect.stringMatching(uuidPattern) as string,
      { entityName: 'Alcaldía de Barbosa', name: 'Marta Ruiz', email: 'marta@barbosa.gov.co' },
    ]);
    expect(sent[1]).toEqual(sent[0]);
    expect(screen.getByLabelText<HTMLInputElement>('Nombre de la entidad').value).toBe('');
  });

  it.each([
    [
      409,
      'email_already_registered',
      { registeredSince: '2026-12-02T15:00:00.000Z' },
      'Ese correo ya está registrado en la plataforma desde el 2 de diciembre de 2026.',
    ],
    [400, 'validation_failed', {}, 'Revisa los datos del formulario.'],
  ])('explains %i %s when inviting', async (status, code, extensions, message) => {
    signedInWith(operatorCapabilities);
    entitiesRespond();
    server.use(http.post(base, () => problem(status, code, extensions)));
    const { user } = renderApp();

    await inviteEntity(user);

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('invites another head into the entity whose button was pressed', async () => {
    signedInWith(operatorCapabilities);
    const listed = entitiesRespond();
    const sent: unknown[] = [];
    server.use(
      http.post(`${base}/:entityId/heads`, async ({ request, params }) => {
        const key = request.headers.get('idempotency-key');
        sent.push([params['entityId'], key, await request.json()]);
        const created = { entityId: id(2), userId: id(6), emailStatus: 'sent' };
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    const { user } = renderApp();
    const envigado = await entity('Alcaldía de Envigado');

    await user.click(envigado.getByRole('button', { name: 'Invitar otro Jefe' }));
    await user.type(envigado.getByLabelText('Nombre'), 'Juan Gil');
    await user.type(envigado.getByLabelText('Correo'), 'juan@envigado.gov.co');
    await user.click(envigado.getByRole('button', { name: 'Invitar' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(sent).toEqual([
      [
        id(2),
        expect.stringMatching(uuidPattern) as string,
        { name: 'Juan Gil', email: 'juan@envigado.gov.co' },
      ],
    ]);
    expect(envigado.queryByLabelText('Nombre')).toBeNull();
  });

  it('offers actions only on a pending invitation', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond();
    renderApp();

    const itagui = await entity('Alcaldía de Itagüí');
    expect(itagui.getAllByRole('button', { name: /Reenviar/ })).toHaveLength(1);
    expect(itagui.getAllByRole('button', { name: /Anular/ })).toHaveLength(1);
  });

  it('resends and revokes the invitation of a head, refreshing the list each time', async () => {
    signedInWith(operatorCapabilities);
    const listed = entitiesRespond();
    const sent: unknown[] = [];
    server.use(
      http.post(`${base}/:entityId/heads/:userId/resend`, ({ request }) => {
        const key = request.headers.get('idempotency-key');
        sent.push([new URL(request.url).pathname, uuidPattern.test(key ?? '')]);
        return HttpResponse.json({ userId: id(4), emailStatus: 'sent' }, { status: 201 });
      }),
      http.delete(`${base}/:entityId/heads/:userId`, ({ request }) => {
        sent.push(new URL(request.url).pathname);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp();
    const itagui = await entity('Alcaldía de Itagüí');

    await user.click(itagui.getByRole('button', { name: 'Reenviar a Jefa 4' }));
    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    await user.click(itagui.getByRole('button', { name: 'Anular la invitación de Jefa 4' }));
    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(3);
    });

    const path = `${base}/${id(1)}/heads/${id(4)}`;
    expect(sent).toEqual([[`${path}/resend`, true], path]);
  });

  it('explains that an invitation was emailed less than a minute ago', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond();
    server.use(
      http.post(`${base}/:entityId/heads/:userId/resend`, () => problem(429, 'resend_too_soon')),
    );
    const { user } = renderApp();
    const itagui = await entity('Alcaldía de Itagüí');

    await user.click(itagui.getByRole('button', { name: 'Reenviar a Jefa 4' }));

    expect(
      await itagui.findByText(
        'La invitación se envió hace menos de un minuto. Espera para reenviarla.',
      ),
    ).toBeTruthy();
  });
});

describe('deactivating and reactivating an entity', () => {
  const [itagui, envigado] = list.entities;
  if (!itagui || !envigado) throw new Error('two entities expected');
  const deactivated = (note: string | null = 'Falta de pago'): EntityListDto => ({
    entities: [
      {
        ...itagui,
        status: 'deactivated',
        deactivation: { at: '2026-12-27T15:00:00.000Z', note },
      },
      envigado,
    ],
  });

  // Answers each PUT with the next result, and the list with what that PUT left stored.
  const entityFollows = (initial: EntityListDto, results: ('synced' | 'failed')[]) => {
    const sent: unknown[] = [];
    let stored = initial;
    server.use(
      http.get(base, () => HttpResponse.json(stored)),
      http.put(`${base}/:entityId/status`, async ({ request, params }) => {
        const body = (await request.json()) as { status: string };
        sent.push([params['entityId'], body]);
        stored = body.status === 'active' ? list : deactivated();
        return HttpResponse.json({ accounts: results.shift() ?? 'synced' });
      }),
    );
    return sent;
  };

  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    const card = await entity('Alcaldía de Itagüí');
    await user.click(card.getByRole('button', { name: 'Dar de baja' }));
    return within(await screen.findByRole('dialog'));
  };

  it('warns first, then sends the note and shows since when it is deactivated', async () => {
    signedInWith(operatorCapabilities);
    const sent = entityFollows(list, []);
    const { user } = renderApp();

    const dialog = await openDialog(user);
    expect(
      dialog.getByText(
        'Nadie de Alcaldía de Itagüí podrá entrar y se anularán sus solicitudes de normas pendientes. Sus datos no se borran y puedes reactivarla.',
      ),
    ).toBeTruthy();
    expect(sent).toEqual([]);
    await user.type(
      dialog.getByLabelText('Nota (opcional, solo la ven los operadores)'),
      'Falta de pago',
    );
    await user.click(dialog.getByRole('button', { name: 'Dar de baja' }));

    const card = await entity('Alcaldía de Itagüí');
    expect(await card.findByText('De baja desde el 27 de diciembre de 2026')).toBeTruthy();
    expect(card.getByText('Falta de pago')).toBeTruthy();
    expect(sent).toEqual([[id(1), { status: 'deactivated', note: 'Falta de pago' }]]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(card.queryByText(/no pudimos/)).toBeNull();
  });

  it('does not require the note', async () => {
    signedInWith(operatorCapabilities);
    const sent = entityFollows(list, []);
    const { user } = renderApp();

    const dialog = await openDialog(user);
    await user.click(dialog.getByRole('button', { name: 'Dar de baja' }));

    await vi.waitFor(() => {
      expect(sent).toEqual([[id(1), { status: 'deactivated', note: '' }]]);
    });
  });

  it('offers a deactivated entity only to revoke an invitation and to come back', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond(deactivated(null));
    renderApp();

    const card = await entity('Alcaldía de Itagüí');
    expect(card.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Reactivar',
      'Anular invitación',
    ]);
    const other = await entity('Alcaldía de Envigado');
    expect(other.getByRole('button', { name: 'Dar de baja' })).toBeTruthy();
    expect(other.getByRole('button', { name: 'Invitar otro Jefe' })).toBeTruthy();
  });

  it('reactivates', async () => {
    signedInWith(operatorCapabilities);
    const sent = entityFollows(deactivated(), []);
    const { user } = renderApp();

    const card = await entity('Alcaldía de Itagüí');
    await user.click(card.getByRole('button', { name: 'Reactivar' }));

    expect(await card.findByRole('button', { name: 'Dar de baja' })).toBeTruthy();
    expect(card.queryByText(/De baja desde/)).toBeNull();
    expect(sent).toEqual([[id(1), { status: 'active' }]]);
  });

  it('says that some accounts were not disabled, and retries the same change', async () => {
    signedInWith(operatorCapabilities);
    const sent = entityFollows(list, ['failed', 'synced']);
    const { user } = renderApp();
    const dialog = await openDialog(user);
    await user.click(dialog.getByRole('button', { name: 'Dar de baja' }));
    const card = await entity('Alcaldía de Itagüí');
    const warning =
      'Nadie de la entidad puede entrar, pero no pudimos desactivar todas sus cuentas de acceso.';
    expect(await card.findByText(warning)).toBeTruthy();

    await user.click(card.getByRole('button', { name: 'Reintentar' }));

    await vi.waitFor(() => {
      expect(card.queryByText(warning)).toBeNull();
    });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it('says that some accounts were not enabled', async () => {
    signedInWith(operatorCapabilities);
    entityFollows(deactivated(), ['failed']);
    const { user } = renderApp();
    const card = await entity('Alcaldía de Itagüí');

    await user.click(card.getByRole('button', { name: 'Reactivar' }));

    expect(
      await card.findByText(
        'La entidad está activa, pero no pudimos reactivar todas sus cuentas: algunas personas todavía no podrán entrar.',
      ),
    ).toBeTruthy();
    expect(card.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });

  it('explains a change that failed, in the dialog and in the card', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond(deactivated());
    server.use(http.put(`${base}/:entityId/status`, () => problem(500, 'internal_error')));
    const { user } = renderApp();
    const message = 'No se pudo completar la acción. Intenta de nuevo.';

    const card = await entity('Alcaldía de Itagüí');
    await user.click(card.getByRole('button', { name: 'Reactivar' }));
    expect(await card.findByText(message)).toBeTruthy();

    const other = await entity('Alcaldía de Envigado');
    await user.click(other.getByRole('button', { name: 'Dar de baja' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Dar de baja' }));
    expect(await dialog.findByText(message)).toBeTruthy();
  });

  it('explains that nobody can be invited into an entity deactivated meanwhile', async () => {
    signedInWith(operatorCapabilities);
    entitiesRespond();
    server.use(
      http.post(`${base}/:entityId/heads/:userId/resend`, () => problem(409, 'entity_deactivated')),
    );
    const { user } = renderApp();
    const card = await entity('Alcaldía de Itagüí');

    await user.click(card.getByRole('button', { name: 'Reenviar a Jefa 4' }));

    expect(
      await card.findByText('La entidad está de baja. Reactívala para enviar invitaciones.'),
    ).toBeTruthy();
  });

  it('is not offered without the capability', async () => {
    signedInWith(operatorCapabilities.filter((c) => c !== 'operator:entity:deactivate'));
    entitiesRespond(deactivated());
    renderApp();

    const card = await entity('Alcaldía de Itagüí');
    expect(card.getByText('De baja desde el 27 de diciembre de 2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Dar de baja|Reactivar/ })).toBeNull();
  });
});
