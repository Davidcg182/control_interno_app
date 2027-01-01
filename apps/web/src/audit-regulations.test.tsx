import type { AuditDto, AuditRegulationsDto } from '@app/audits/contracts';
import type { ActorDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { newAuditSteps, server } from '@/test/setup';

const auditId = '0193a5d0-0000-7000-8000-000000000010';
const law87 = { code: 'LEY-87-1993', title: 'Ley 87 de 1993' };
const law1474 = { code: 'LEY-1474-2011', title: 'Ley 1474 de 2011' };
const decree1083 = { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' };
const available = [decree1083, law1474, law87];
const mine = (norm: typeof law87) => ({ ...norm, canRemove: true, usedInCriteria: [] });
const ofSomebodyElse = (norm: typeof law87) => ({ ...mine(norm), canRemove: false });

const auditor = ['audits:access', 'audits:audit:read', 'audits:audit:update'];
const onlyWhoAdded = 'Solo quien la agregó o el Jefe puede quitarla';

const signedInWith = (capabilities: string[], modules = ['audits']) => {
  const actor: ActorDto = {
    userId: '00000000-0000-4000-8000-000000000001',
    entityId: '00000000-0000-4000-8000-000000000002',
    displayName: 'Ana Prueba',
    capabilities,
    modules,
  };
  const audit: AuditDto = {
    id: auditId,
    title: 'Contratación',
    type: 'internal_control',
    role: 'auditor',
    createdAt: '2026-12-02T15:00:00.000Z',
    canManageParticipants: false,
    canAssignLead: false,
    steps: newAuditSteps,
  };
  server.use(
    http.get('/api/me', () => HttpResponse.json(actor)),
    http.get('/api/audits/:auditId', () => HttpResponse.json(audit)),
  );
};

const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, correlationId: 'corr-12345678' },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

// Answers each reading in turn; the last one repeats.
function regulationsRespond(...answers: Partial<AuditRegulationsDto>[]) {
  const reads = vi.fn();
  server.use(
    http.get('/api/audits/:auditId/regulations', () => {
      reads();
      const answer = answers[Math.min(reads.mock.calls.length, answers.length) - 1];
      return HttpResponse.json({
        selected: [],
        available,
        canEdit: true,
        planApproved: false,
        ...answer,
      });
    }),
  );
  return reads;
}

function changeResponds(respond: () => Response) {
  const sent: unknown[] = [];
  server.use(
    http.patch('/api/audits/:auditId/regulations', async ({ request }) => {
      sent.push(await request.json());
      return respond();
    }),
  );
  return sent;
}

function renderApp(path: string) {
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { router, user: userEvent.setup() };
}

const openNorms = () => renderApp(`/audits/${auditId}/regulations`);
const norm = (name: string) => screen.findByRole<HTMLInputElement>('checkbox', { name });
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar normas' });

describe('choosing the norms of an audit', () => {
  it('saves the chosen norms and goes to the audit, which lists them (CA1, CA2)', async () => {
    signedInWith(auditor);
    const reads = regulationsRespond({});
    const sent = changeResponds(() =>
      HttpResponse.json({
        selected: [mine(decree1083), mine(law87)],
        available,
        canEdit: true,
        planApproved: false,
      }),
    );
    const { router, user } = openNorms();

    await user.click(await norm(law87.title));
    await user.click(await norm(decree1083.title));
    await user.click(saveButton());

    const list = await screen.findByRole('list', { name: 'Normas de la auditoría' });
    expect(within(list).getByText(law87.title)).toBeTruthy();
    expect(within(list).getByText(decree1083.title)).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/audits/${auditId}`);
    expect(sent).toEqual([{ add: ['DEC-1083-2015', 'LEY-87-1993'], remove: [] }]);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('lets them leave without choosing, and the audit says the norms are missing (CA1, CA2)', async () => {
    signedInWith(auditor);
    regulationsRespond({});
    const { user } = openNorms();

    await norm(law87.title);
    expect(saveButton().disabled).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Elegir después' }));

    expect(await screen.findByText('Faltan las normas')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Elegir normas' }).getAttribute('href')).toBe(
      `/audits/${auditId}/regulations`,
    );
  });

  it('sends only what changes, and blocks the norms of somebody else (CA4)', async () => {
    signedInWith(auditor);
    regulationsRespond({ selected: [ofSomebodyElse(law1474), mine(law87)] });
    const sent = changeResponds(() =>
      HttpResponse.json({
        selected: [mine(decree1083)],
        available,
        canEdit: true,
        planApproved: false,
      }),
    );
    const { user } = openNorms();

    const blocked = await norm(law1474.title);
    expect([blocked.checked, blocked.disabled]).toEqual([true, true]);
    expect(screen.getAllByText(onlyWhoAdded)).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Volver a la auditoría' })).toBeTruthy();
    await user.click(await norm(law87.title));
    await user.click(await norm(decree1083.title));
    await user.click(saveButton());

    await screen.findByRole('link', { name: 'Cambiar normas' });
    expect(sent).toEqual([{ add: ['DEC-1083-2015'], remove: ['LEY-87-1993'] }]);
  });

  it('saves only with changes and with at least one norm left (CA5)', async () => {
    signedInWith(auditor);
    regulationsRespond({ selected: [mine(law87)] });
    const { user } = openNorms();

    await norm(law87.title);
    expect(saveButton().disabled).toBe(true);
    await user.click(await norm(law87.title));
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText('La auditoría debe tener al menos una norma.')).toBeTruthy();
    await user.click(await norm(decree1083.title));
    expect(saveButton().disabled).toBe(false);
    await user.click(await norm(decree1083.title));
    await user.click(await norm(law87.title));
    expect(saveButton().disabled).toBe(true);
  });

  it('blocks a norm used in the criteria of the plan, and says in which (CA6)', async () => {
    signedInWith(auditor);
    regulationsRespond({
      selected: [
        { ...ofSomebodyElse(decree1083), usedInCriteria: [3] },
        { ...mine(law1474), usedInCriteria: [1, 2, 4] },
        { ...mine(law87), usedInCriteria: [2] },
      ],
    });
    openNorms();

    const blocked = await norm(law87.title);
    expect([blocked.checked, blocked.disabled]).toEqual([true, true]);
    expect(screen.getByText('Usada en el criterio 2 del plan')).toBeTruthy();
    expect(screen.getByText('Usada en los criterios 1, 2 y 4 del plan')).toBeTruthy();
    // One that somebody else added says both things.
    expect(screen.getByText('Usada en el criterio 3 del plan')).toBeTruthy();
    expect(screen.getAllByText(onlyWhoAdded)).toHaveLength(1);
  });

  it('keeps a norm that is no longer in force without blocking other changes (CA7)', async () => {
    signedInWith(auditor);
    regulationsRespond({
      selected: [{ code: law87.code, title: null, canRemove: true, usedInCriteria: [] }],
      available: [decree1083],
    });
    const sent = changeResponds(() =>
      HttpResponse.json({
        selected: [mine(decree1083)],
        available: [decree1083],
        canEdit: true,
        planApproved: false,
      }),
    );
    const { user } = openNorms();

    expect((await norm(law87.code)).checked).toBe(true);
    expect(screen.getByText('Ya no está vigente')).toBeTruthy();
    await user.click(await norm(decree1083.title));
    await user.click(saveButton());

    await screen.findByRole('link', { name: 'Cambiar normas' });
    expect(sent).toEqual([{ add: ['DEC-1083-2015'], remove: [] }]);
  });

  it.each([
    [400, 'unknown_regulation_codes', 'Una de las normas ya no está vigente.'],
    [403, 'regulation_not_removable', 'No puedes quitar una norma que agregó otra persona.'],
    [409, 'regulations_required', 'La auditoría debe conservar al menos una norma.'],
    [409, 'regulation_in_use', 'Una de las normas que quitaste se usa en un criterio del plan.'],
  ])('explains a %i %s and reads the list again', async (status, code, message) => {
    signedInWith(auditor);
    const reads = regulationsRespond(
      { selected: [mine(law87)] },
      { selected: [ofSomebodyElse(law87)], available: [law87] },
    );
    changeResponds(() => problem(status, code));
    const { router, user } = openNorms();

    await user.click(await norm(decree1083.title));
    await user.click(saveButton());

    expect(await screen.findByText(new RegExp(message))).toBeTruthy();
    await vi.waitFor(() => {
      expect(screen.queryByRole('checkbox', { name: decree1083.title })).toBeNull();
    });
    expect((await norm(law87.title)).disabled).toBe(true);
    expect(saveButton().disabled).toBe(true);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe(`/audits/${auditId}/regulations`);
  });

  it('keeps what was chosen when the change cannot be saved', async () => {
    signedInWith(auditor);
    regulationsRespond({});
    changeResponds(() => HttpResponse.error());
    const { user } = openNorms();

    await user.click(await norm(law87.title));
    await user.click(saveButton());

    expect(
      await screen.findByText('No se pudieron guardar las normas. Intenta de nuevo.'),
    ).toBeTruthy();
    expect((await norm(law87.title)).checked).toBe(true);
    expect(saveButton().disabled).toBe(false);
  });

  it('does not undo the choice when somebody else added the same norm meanwhile (CA6)', async () => {
    signedInWith(auditor);
    regulationsRespond({}, { selected: [ofSomebodyElse(law87)], available: [law87] });
    changeResponds(() => problem(400, 'unknown_regulation_codes'));
    const { user } = openNorms();

    await user.click(await norm(law87.title));
    await user.click(await norm(decree1083.title));
    await user.click(saveButton());

    await screen.findByText(onlyWhoAdded);
    expect((await norm(law87.title)).checked).toBe(true);
    expect(saveButton().disabled).toBe(true);
  });

  it('sends the head to «Normas» for a missing norm', async () => {
    signedInWith([...auditor, 'regulations:request:create'], ['audits', 'regulations']);
    regulationsRespond({});
    const { user } = openNorms();

    await user.click(await screen.findByRole('link', { name: 'Solicítala en «Normas»' }));
    expect(await screen.findByRole('heading', { name: 'Normas', level: 1 })).toBeTruthy();
  });

  it('tells an auditor to ask the head for a missing norm', async () => {
    signedInWith(auditor);
    regulationsRespond({});
    openNorms();

    expect(await screen.findByText(/Pídela al Jefe de Control/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Solicítala en «Normas»' })).toBeNull();
  });

  it('says so when there are no norms in force', async () => {
    signedInWith(auditor);
    regulationsRespond({ available: [] });
    openNorms();

    expect(await screen.findByText('Aún no hay normas vigentes.')).toBeTruthy();
  });

  it('shows the assistant the norms without controls (CA8)', async () => {
    signedInWith(['audits:access', 'audits:audit:read']);
    regulationsRespond({ selected: [ofSomebodyElse(law87)], canEdit: false, planApproved: false });
    openNorms();

    const list = await screen.findByRole('list', { name: 'Normas de la auditoría' });
    expect(within(list).getByText(law87.title)).toBeTruthy();
    expect(within(list).queryByText(decree1083.title)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Guardar normas' })).toBeNull();
    expect(screen.queryByText(onlyWhoAdded)).toBeNull();
  });

  it('says the audit was not found when the API answers 404 (CA9)', async () => {
    signedInWith(auditor);
    server.use(http.get('/api/audits/:auditId/regulations', () => problem(404, 'not_found')));
    openNorms();

    expect(await screen.findByText('No encontramos esta auditoría.')).toBeTruthy();
  });

  it('shows nothing to a user without the module', async () => {
    signedInWith([], []);
    openNorms();

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
  });
});

describe('the norms in the audit detail', () => {
  it('offers the assistant only to see them (CA8)', async () => {
    signedInWith(['audits:access', 'audits:audit:read']);
    regulationsRespond({ selected: [ofSomebodyElse(law87)], canEdit: false, planApproved: false });
    renderApp(`/audits/${auditId}`);

    expect(await screen.findByText(law87.title)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver normas' })).toBeTruthy();
    expect(screen.queryByText('Faltan las normas')).toBeNull();
  });

  it('marks a norm that is no longer in force (CA7)', async () => {
    signedInWith(auditor);
    regulationsRespond({
      selected: [{ code: law87.code, title: null, canRemove: true, usedInCriteria: [] }],
    });
    renderApp(`/audits/${auditId}`);

    expect(await screen.findByText(law87.code)).toBeTruthy();
    expect(screen.getByText('Ya no está vigente')).toBeTruthy();
  });

  it('says so when they cannot be loaded', async () => {
    signedInWith(auditor);
    server.use(http.get('/api/audits/:auditId/regulations', () => problem(500, 'internal_error')));
    renderApp(`/audits/${auditId}`);

    expect(
      await screen.findByText('No se pudieron cargar las normas de la auditoría.'),
    ).toBeTruthy();
  });
});
