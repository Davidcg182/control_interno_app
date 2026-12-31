import type { AuditDto, AuditParticipantsDto, AuditPlanFormDto } from '@app/audits/contracts';
import type { ActorDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { newAuditSteps, savedFiles, server } from '@/test/setup';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const auditor = ['audits:access', 'audits:audit:read'];
const head = [...auditor, 'audits:audit:create', 'audits:participant:assign_all'];
const ana = { userId: '00000000-0000-4000-8000-000000000005', displayName: 'Ana Auditora' };
const luis = { userId: '00000000-0000-4000-8000-000000000004', displayName: 'Luis Pérez' };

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
  canAssignLead: false,
  steps: newAuditSteps,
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

const candidatesRespond = () => {
  server.use(
    http.get('/api/audit-lead-candidates', () => HttpResponse.json({ candidates: [ana, luis] })),
  );
};

const chooseLead = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await screen.findByRole('option', { name });
  await user.selectOptions(screen.getByLabelText('Auditor líder'), name);
};

async function submitTitle(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  lead = ana.displayName,
) {
  await chooseLead(user, lead);
  const field = await screen.findByLabelText('Título');
  await user.clear(field);
  await user.type(field, title);
  await user.click(screen.getByRole('button', { name: 'Crear auditoría' }));
}

describe('audits list', () => {
  it('says there are no audits yet and offers a new one to who can create', async () => {
    signedInWith(head);
    listResponds([]);
    renderApp('/audits');

    expect(await screen.findByText('Aún no tienes auditorías.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nueva auditoría' }).getAttribute('href')).toBe(
      '/audits/new',
    );
  });

  it('offers no new audit without audits:audit:create', async () => {
    signedInWith(auditor);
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
    signedInWith(head);
    candidatesRespond();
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
    await user.click(await screen.findByRole('link', { name: 'Volver a la auditoría' }));
    await user.click(await screen.findByRole('link', { name: '← Auditorías' }));

    expect(screen.queryByText('Aún no tienes auditorías.')).toBeNull();
    expect(await screen.findByRole('link', { name: /Tesorería/ })).toBeTruthy();
  });

  it('sends title and lead as JSON with a UUID Idempotency-Key and opens the norms of the created audit (CA1)', async () => {
    signedInWith(head);
    candidatesRespond();
    const created = auditOf({ title: 'Tesorería', role: null, canAssignLead: false });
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

    expect(await screen.findByRole('heading', { name: 'Normas de la auditoría' })).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/audits/${created.id}/regulations`);
    await user.click(await screen.findByRole('link', { name: 'Volver a la auditoría' }));
    expect(await screen.findByRole('heading', { name: 'Tesorería' })).toBeTruthy();
    expect(screen.getByText('No participas')).toBeTruthy();
    expect(screen.getByText('Control Interno de Gestión')).toBeTruthy();
    expect(detailRequests).not.toHaveBeenCalled();
    expect(sent).toEqual([
      {
        contentType: 'application/json',
        key: expect.stringMatching(uuidPattern) as string,
        body: { title: 'Tesorería', leadUserId: ana.userId },
      },
    ]);
  });

  it('retries with the same key after a network failure and uses a new key for a new title', async () => {
    signedInWith(head);
    candidatesRespond();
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

  it('asks for the lead before sending, with nobody chosen beforehand', async () => {
    signedInWith(head);
    candidatesRespond();
    const sent = createResponds(() => HttpResponse.error());
    const { user } = renderApp('/audits/new');
    await screen.findByRole('option', { name: ana.displayName });

    await user.type(screen.getByLabelText('Título'), 'Tesorería');
    await user.click(screen.getByRole('button', { name: 'Crear auditoría' }));

    expect(screen.getByLabelText<HTMLSelectElement>('Auditor líder').value).toBe('');
    expect(sent).toEqual([]);
  });

  it('uses a new key when only the lead changes', async () => {
    signedInWith(head);
    candidatesRespond();
    const sent = createResponds(() => HttpResponse.error());
    const { user } = renderApp('/audits/new');

    await submitTitle(user, 'Tesorería');
    await screen.findByRole('button', { name: 'Reintentar' });
    await submitTitle(user, 'Tesorería', luis.displayName);
    await vi.waitFor(() => {
      expect(sent).toHaveLength(2);
    });

    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it('says so when the chosen lead cannot lead any more', async () => {
    signedInWith(head);
    candidatesRespond();
    createResponds(() => problem(422, 'lead_not_assignable'));
    const { user } = renderApp('/audits/new');

    await submitTitle(user, 'Tesorería');

    expect(
      await screen.findByText('Esa persona ya no puede liderar auditorías. Elige otra.'),
    ).toBeTruthy();
  });

  it('says so when the people who can lead cannot be loaded', async () => {
    signedInWith(head);
    server.use(http.get('/api/audit-lead-candidates', () => problem(500, 'internal_error')));
    renderApp('/audits/new');

    expect(
      await screen.findByText('No se pudo cargar quién puede liderar la auditoría.'),
    ).toBeTruthy();
  });

  it('shows no form to who cannot create audits', async () => {
    signedInWith(auditor);
    renderApp('/audits/new');

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
    expect(screen.queryByLabelText('Título')).toBeNull();
  });

  it('explains the title rule when the API rejects the title', async () => {
    signedInWith(head);
    candidatesRespond();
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

describe('audit steps', () => {
  const notice = 'Disponible próximamente';
  const showing = async (steps = newAuditSteps) => {
    signedInWith(auditor);
    server.use(http.get('/api/audits/:auditId', () => HttpResponse.json(auditOf({ steps }))));
    const app = renderApp(`/audits/${auditOf().id}`);
    const list = await screen.findByRole('list', { name: 'Pasos de la auditoría' });
    const step = (name: RegExp) => within(list).getByRole('button', { name });
    return { ...app, list, step };
  };

  it('shows the six steps in order with their number, name, form and status (CA1)', async () => {
    const { list } = await showing([
      { step: 'plan', status: 'completed' },
      { step: 'checklist', status: 'available' },
      ...newAuditSteps.slice(2),
    ]);

    const items = within(list).getAllByRole('listitem');
    const expected = [
      ['1', 'Plan de auditoría', 'FO-EM-03', 'Completado'],
      ['2', 'Lista de verificación', 'FO-EM-04', 'Habilitado'],
      ['3', 'Informe preliminar', 'FO-EM-05', 'Bloqueado'],
      ['4', 'Evaluación del auditor', 'FO-EM-06', 'Bloqueado'],
      ['5', 'Informe definitivo', 'FO-EM-05', 'Bloqueado'],
      ['6', 'Plan de mejoramiento', 'FO-EM-15', 'Bloqueado'],
    ];
    expect(items).toHaveLength(expected.length);
    expected.forEach((texts, index) => {
      for (const text of texts) {
        expect(within(items[index] as HTMLElement).getByText(text)).toBeTruthy();
      }
    });
    expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([
      null,
      'step',
      null,
      null,
      null,
      null,
    ]);
  });

  it('marks no current step once every one is completed (CA5)', async () => {
    const { list } = await showing(
      newAuditSteps.map(({ step }) => ({ step, status: 'completed' as const })),
    );

    expect(within(list).getAllByText('Completado')).toHaveLength(6);
    expect(list.querySelector('[aria-current]')).toBeNull();
  });

  it('says on hover that a step is not available yet (CA7)', async () => {
    const { user, step } = await showing();
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.hover(step(/Plan de auditoría/));

    expect((await screen.findByRole('tooltip')).textContent).toBe(notice);
  });

  it('says so on keyboard focus, and Escape closes it (CA7)', async () => {
    const { user, step } = await showing();

    while (document.activeElement !== step(/Plan de auditoría/)) await user.tab();
    expect((await screen.findByRole('tooltip')).textContent).toBe(notice);
    await user.keyboard('{Escape}');

    await vi.waitFor(() => {
      expect(screen.queryByRole('tooltip')).toBeNull();
    });
  });

  it('keeps saying so after a click, without leaving the audit (CA7)', async () => {
    const { user, step, router } = await showing();
    const { pathname } = router.state.location;

    for (const name of [/Plan de auditoría/, /Informe definitivo/]) {
      await user.click(step(name));

      expect(step(name).getAttribute('aria-disabled')).toBe('true');
      expect((await screen.findByRole('tooltip')).textContent).toBe(notice);
    }
    expect(router.state.location.pathname).toBe(pathname);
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

describe('changing the lead', () => {
  const lead = { ...ana, role: 'lead_auditor' } as const;

  const detailResponds = (canAssignLead: boolean) => {
    signedInWith(head);
    candidatesRespond();
    server.use(
      http.get('/api/audits/:auditId', () =>
        HttpResponse.json(auditOf({ role: null, canAssignLead })),
      ),
    );
  };

  const participantsRespond = (current: () => AuditParticipantsDto['participants']) => {
    server.use(
      http.get('/api/audits/:auditId/participants', () =>
        HttpResponse.json({ participants: current(), canManage: false, candidates: [] }),
      ),
    );
  };

  it('names another lead and shows the new one', async () => {
    detailResponds(true);
    let participants: AuditParticipantsDto['participants'] = [lead];
    participantsRespond(() => participants);
    const sent: unknown[] = [];
    server.use(
      http.put('/api/audits/:auditId/lead', async ({ request }) => {
        sent.push(await request.json());
        participants = [
          { ...ana, role: 'auditor' },
          { ...luis, role: 'lead_auditor' },
        ];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp(`/audits/${auditOf().id}`);

    const select = await screen.findByLabelText('Cambiar auditor líder');
    await within(select).findByRole('option', { name: luis.displayName });
    expect(within(select).queryByRole('option', { name: ana.displayName })).toBeNull();
    await user.selectOptions(select, luis.displayName);
    await user.click(screen.getByRole('button', { name: 'Cambiar líder' }));

    const list = screen.getByRole('list', { name: 'Participantes' });
    expect(await within(list).findByText('Auditor acompañante')).toBeTruthy();
    expect(sent).toEqual([{ userId: luis.userId }]);
  });

  it('offers no change to who cannot name the lead', async () => {
    detailResponds(false);
    participantsRespond(() => [lead]);
    renderApp(`/audits/${auditOf().id}`);

    await screen.findByRole('list', { name: 'Participantes' });
    expect(screen.queryByLabelText('Cambiar auditor líder')).toBeNull();
  });

  it('says so when the change fails', async () => {
    detailResponds(true);
    participantsRespond(() => [lead]);
    server.use(http.put('/api/audits/:auditId/lead', () => problem(422, 'lead_not_assignable')));
    const { user } = renderApp(`/audits/${auditOf().id}`);

    const select = await screen.findByLabelText('Cambiar auditor líder');
    await within(select).findByRole('option', { name: luis.displayName });
    await user.selectOptions(select, luis.displayName);
    await user.click(screen.getByRole('button', { name: 'Cambiar líder' }));

    expect(
      await screen.findByText('Esa persona ya no puede liderar auditorías. Elige otra.'),
    ).toBeTruthy();
  });
});

describe('the document of the plan', () => {
  const planPath = `/api/audits/${auditOf().id}/plan`;

  function openPlan(form: AuditPlanFormDto, title = auditOf().title) {
    signedInWith(auditor);
    server.use(
      http.get('/api/audits/:auditId', () => HttpResponse.json(auditOf({ title }))),
      http.get(`${planPath}/form`, () => HttpResponse.json(form)),
    );
    const sent: unknown[] = [];
    server.use(
      http.post(`${planPath}/downloads`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.arrayBuffer(new TextEncoder().encode('document').buffer);
      }),
    );
    return { sent, saved: savedFiles(), ...renderApp(`/audits/${auditOf().id}`) };
  }

  const official: AuditPlanFormDto = { source: 'official', formVersion: '02' };
  const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });

  it.each([
    ['Descargar Word', 'docx'],
    ['Descargar PDF', 'pdf'],
  ])('%s saves the file with the title of the audit (CA1, CA2)', async (name, output) => {
    const { user, sent, saved } = openPlan(official, 'Contratación 2026/2027: "obra"');

    await user.click(await button(name));

    await vi.waitFor(() => {
      expect(saved.map((file) => file.name)).toEqual([
        `FO-EM-03 - Contratación 2026-2027- -obra-.${output}`,
      ]);
    });
    expect(await saved[0]?.blob.text()).toBe('document');
    expect(sent).toEqual([{ output }]);
  });

  it('says which data it carries and the version it uses', async () => {
    openPlan(official);

    expect(await screen.findByText(/Formato oficial, versión 02/)).toBeTruthy();
    expect(screen.getByText(/auditor líder, los acompañantes y las normas/)).toBeTruthy();
    expect(screen.queryByText(/Formato provisional/)).toBeNull();
  });

  it('warns that the form is provisional (CA5)', async () => {
    openPlan({ source: 'provisional', formVersion: null });

    expect(
      await screen.findByText('Formato provisional: tu entidad aún no ha cargado su FO-EM-03.'),
    ).toBeTruthy();
  });

  it('waits for one document before asking for another', async () => {
    const { user } = openPlan(official);
    server.use(
      http.post(`${planPath}/downloads`, async () => {
        await delay('infinite');
        return new HttpResponse();
      }),
    );

    await user.click(await button('Descargar PDF'));

    expect((await button('Preparando el PDF…')).disabled).toBe(true);
    expect((await button('Descargar Word')).disabled).toBe(true);
  });

  it.each([
    [503, 'pdf_unavailable', /El PDF no está disponible en este momento. Descarga el Word/],
    [503, 'reader_busy', /preparando otro documento/],
    [429, 'rate_limited', /Demasiadas descargas seguidas/],
    [404, 'not_found', /Ya no tienes acceso a esta auditoría/],
    [500, 'internal_error', /No se pudo preparar el documento.*corr-12345678/],
  ])('explains %i %s and saves nothing', async (status, code, message) => {
    const { user, saved } = openPlan(official);
    server.use(http.post(`${planPath}/downloads`, () => problem(status, code)));

    await user.click(await button('Descargar PDF'));

    const section = within(screen.getByRole('region', { name: 'Documento del plan' }));
    expect((await section.findByRole('alert')).textContent).toMatch(message);
    expect(saved).toEqual([]);
  });
});
