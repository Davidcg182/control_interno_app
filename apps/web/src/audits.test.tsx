import type { AuditDto, AuditParticipantsDto } from '@app/audits/contracts';
import type { ActorDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const auditor = ['audits:access', 'audits:audit:create', 'audits:audit:read'];

const signedInWith = (capabilities: string[], modules = ['audits']) => {
  const actor: ActorDto = {
    userId: '00000000-0000-4000-8000-000000000001',
    entityId: '00000000-0000-4000-8000-000000000002',
    displayName: 'Ana Prueba',
    capabilities,
    modules,
  };
  server.use(http.get('/api/me', () => HttpResponse.json(actor)));
};

const auditOf = (overrides: Partial<AuditDto> = {}): AuditDto => ({
  id: '0193a5d0-0000-7000-8000-000000000010',
  title: 'Auditoría al proceso de contratación',
  type: 'internal_control',
  role: 'lead_auditor',
  createdAt: '2026-12-02T15:00:00.000Z',
  canManageParticipants: false,
  ...overrides,
});

const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, correlationId: 'corr-12345678' },
    {
      status,
      headers: { 'content-type': 'application/problem+json', 'x-correlation-id': 'corr-12345678' },
    },
  );

const listResponds = (audits: AuditDto[]) => {
  server.use(http.get('/api/audits', () => HttpResponse.json({ audits })));
};

function renderApp(path: string) {
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { router, user: userEvent.setup() };
}

interface SentCreate {
  contentType: string | null;
  key: string | null;
  body: unknown;
}

function createResponds(...responders: (() => Response)[]) {
  const sent: SentCreate[] = [];
  server.use(
    http.post('/api/audits', async ({ request }) => {
      sent.push({
        contentType: request.headers.get('content-type'),
        key: request.headers.get('idempotency-key'),
        body: await request.json(),
      });
      const respond = responders[Math.min(sent.length, responders.length) - 1];
      return respond ? respond() : HttpResponse.error();
    }),
  );
  return sent;
}

async function submitTitle(user: ReturnType<typeof userEvent.setup>, title: string) {
  const field = await screen.findByLabelText('Título');
  await user.clear(field);
  await user.type(field, title);
  await user.click(screen.getByRole('button', { name: 'Crear auditoría' }));
}

describe('audits list', () => {
  it('says there are no audits yet and offers a new one to who can create', async () => {
    signedInWith(auditor);
    listResponds([]);
    renderApp('/audits');

    expect(await screen.findByText('Aún no tienes auditorías.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nueva auditoría' }).getAttribute('href')).toBe(
      '/audits/new',
    );
  });

  it('offers no new audit without audits:audit:create', async () => {
    signedInWith(['audits:access', 'audits:audit:read']);
    listResponds([]);
    renderApp('/audits');

    await screen.findByText('Aún no tienes auditorías.');
    expect(screen.queryByRole('link', { name: 'Nueva auditoría' })).toBeNull();
  });

  it('shows each audit with its type and the role of the actor, linking to its detail', async () => {
    signedInWith(auditor);
    listResponds([auditOf(), auditOf({ id: auditOf().id.replace('10', '11'), role: 'auditor' })]);
    renderApp('/audits');

    const links = await screen.findAllByRole('link', { name: /Auditoría al proceso/ });
    expect(links[0]?.getAttribute('href')).toBe(`/audits/${auditOf().id}`);
    expect(screen.getAllByText('Control Interno de Gestión')).toHaveLength(2);
    expect(screen.getByText('Auditor líder')).toBeTruthy();
    expect(screen.getByText('Auditor acompañante')).toBeTruthy();
  });

  it('shows no audits content to a user without the module', async () => {
    signedInWith([], []);
    renderApp('/audits/new');

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
    expect(screen.queryByLabelText('Título')).toBeNull();
  });
});

describe('new audit', () => {
  it('never shows the list from before the creation when going back to it', async () => {
    signedInWith(auditor);
    const created = auditOf({ title: 'Tesorería' });
    let listed: AuditDto[] = [];
    server.use(
      http.get('/api/audits', async () => {
        await delay(50);
        return HttpResponse.json({ audits: listed });
      }),
    );
    createResponds(() => {
      listed = [created];
      return HttpResponse.json(created, { status: 201 });
    });
    const { user } = renderApp('/audits');
    await screen.findByText('Aún no tienes auditorías.');

    await user.click(screen.getByRole('link', { name: 'Nueva auditoría' }));
    await submitTitle(user, 'Tesorería');
    await user.click(await screen.findByRole('link', { name: '← Auditorías' }));

    expect(screen.queryByText('Aún no tienes auditorías.')).toBeNull();
    expect(await screen.findByRole('link', { name: /Tesorería/ })).toBeTruthy();
  });

  it('sends the title as JSON with a UUID Idempotency-Key and opens the created audit', async () => {
    signedInWith(auditor);
    const created = auditOf({ title: 'Tesorería' });
    const sent = createResponds(() => HttpResponse.json(created, { status: 201 }));
    const detailRequests = vi.fn();
    server.use(
      http.get('/api/audits/:auditId', () => {
        detailRequests();
        return HttpResponse.json(created);
      }),
    );
    const { router, user } = renderApp('/audits/new');

    await submitTitle(user, 'Tesorería');

    expect(await screen.findByRole('heading', { name: 'Tesorería' })).toBeTruthy();
    expect(screen.getByText('Auditor líder')).toBeTruthy();
    expect(screen.getByText('Control Interno de Gestión')).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/audits/${created.id}`);
    expect(detailRequests).not.toHaveBeenCalled();
    expect(sent).toEqual([
      {
        contentType: 'application/json',
        key: expect.stringMatching(uuidPattern) as string,
        body: { title: 'Tesorería' },
      },
    ]);
  });

  it('retries with the same key after a network failure and uses a new key for a new title', async () => {
    signedInWith(auditor);
    const sent = createResponds(
      () => HttpResponse.error(),
      () => HttpResponse.error(),
      () => HttpResponse.error(),
    );
    const { user } = renderApp('/audits/new');

    await submitTitle(user, 'Tesorería');
    await user.click(await screen.findByRole('button', { name: 'Reintentar' }));
    await vi.waitFor(() => {
      expect(sent).toHaveLength(2);
    });
    await submitTitle(user, 'Contratación');
    await vi.waitFor(() => {
      expect(sent).toHaveLength(3);
    });

    expect(screen.getByText('No se pudo crear la auditoría. Intenta de nuevo.')).toBeTruthy();
    expect(sent[1]?.key).toBe(sent[0]?.key);
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
  });

  it('explains the title rule when the API rejects the title', async () => {
    signedInWith(auditor);
    createResponds(() => problem(400, 'validation_failed'));
    const { user } = renderApp('/audits/new');

    await submitTitle(user, 'ab');

    expect(await screen.findByText('El título debe tener entre 3 y 200 caracteres.')).toBeTruthy();
  });
});

describe('audit detail', () => {
  it('says the audit was not found when the API answers 404', async () => {
    signedInWith(auditor);
    server.use(http.get('/api/audits/:auditId', () => problem(404, 'not_found')));
    renderApp(`/audits/${auditOf().id}`);

    expect(await screen.findByText('No encontramos esta auditoría.')).toBeTruthy();
  });
});

describe('audit participants', () => {
  const lead = {
    userId: '00000000-0000-4000-8000-000000000001',
    displayName: 'Ana Líder',
    role: 'lead_auditor',
  } as const;
  const helper = {
    userId: '00000000-0000-4000-8000-000000000003',
    displayName: null,
    role: 'assistant',
  } as const;
  const candidate = {
    userId: '00000000-0000-4000-8000-000000000004',
    displayName: 'Luis Pérez',
    canEdit: true,
  };

  const detailResponds = (audit: AuditDto) => {
    server.use(http.get('/api/audits/:auditId', () => HttpResponse.json(audit)));
  };

  function participantsRespond(canManage: boolean) {
    const sent: [string, string][] = [];
    let participants: AuditParticipantsDto['participants'] = [lead, helper];
    server.use(
      http.get('/api/audits/:auditId/participants', () =>
        HttpResponse.json({
          participants,
          canManage,
          candidates: canManage ? [candidate] : [],
        }),
      ),
      http.put('/api/audits/:auditId/participants/:userId', ({ params }) => {
        sent.push(['PUT', String(params['userId'])]);
        const { userId, displayName } = candidate;
        participants = [...participants, { userId, displayName, role: 'auditor' }];
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete('/api/audits/:auditId/participants/:userId', ({ params }) => {
        sent.push(['DELETE', String(params['userId'])]);
        participants = participants.filter((p) => p.userId !== params['userId']);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    return sent;
  }

  it('lists who takes part, without controls for who cannot share', async () => {
    signedInWith(auditor);
    detailResponds(auditOf());
    participantsRespond(false);
    renderApp(`/audits/${auditOf().id}`);

    const list = await screen.findByRole('list', { name: 'Participantes' });
    expect(within(list).getByText('Ana Líder')).toBeTruthy();
    expect(within(list).getByText('Usuario deshabilitado')).toBeTruthy();
    expect(within(list).getByText('Auxiliar')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Agregar' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Quitar/ })).toBeNull();
  });

  it('lets who can share add a candidate and remove anyone but the lead', async () => {
    signedInWith(auditor);
    detailResponds(auditOf({ canManageParticipants: true }));
    const sent = participantsRespond(true);
    const { user } = renderApp(`/audits/${auditOf().id}`);

    await user.selectOptions(await screen.findByLabelText('Agregar participante'), 'Luis Pérez');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));
    await user.click(await screen.findByRole('button', { name: 'Quitar a Luis Pérez' }));

    await vi.waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Quitar a Luis Pérez' })).toBeNull();
    });
    expect(sent).toEqual([
      ['PUT', candidate.userId],
      ['DELETE', candidate.userId],
    ]);
    expect(screen.queryByRole('button', { name: 'Quitar a Ana Líder' })).toBeNull();
  });

  it('says so when the change fails', async () => {
    signedInWith(auditor);
    detailResponds(auditOf({ canManageParticipants: true }));
    participantsRespond(true);
    server.use(
      http.put('/api/audits/:auditId/participants/:userId', () => problem(403, 'forbidden')),
    );
    const { user } = renderApp(`/audits/${auditOf().id}`);

    await user.selectOptions(await screen.findByLabelText('Agregar participante'), 'Luis Pérez');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    expect(
      await screen.findByText('No se pudo actualizar los participantes. Intenta de nuevo.'),
    ).toBeTruthy();
  });

  it('tells who reads without taking part', async () => {
    signedInWith(auditor);
    detailResponds(auditOf({ role: null }));
    renderApp(`/audits/${auditOf().id}`);

    expect(await screen.findByText('No participas')).toBeTruthy();
  });
});
