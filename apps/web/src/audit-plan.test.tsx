import type {
  AuditDto,
  AuditPlanContentDto,
  AuditPlanDto,
  AuditPlanFormDto,
  AuditRegulationsDto,
} from '@app/audits/contracts';
import type { ActorDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { emptyPlan, newAuditSteps, savedFiles, server, unwrittenPlan } from '@/test/setup';

const auditId = '0193a5d0-0000-7000-8000-000000000010';
const planPath = `/api/audits/${auditId}/plan`;
const law87 = { code: 'LEY-87-1993', title: 'Ley 87 de 1993' };
const decree1083 = { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' };
const chosen = (norm: { code: string; title: string | null }) => ({
  ...norm,
  canRemove: true,
  usedInCriteria: [],
});
const savedAt = '2026-12-10T15:00:00.000Z';
const byLuis = { displayName: 'Luis Pérez', at: savedAt };
const emptyRow = {
  activity: '',
  auditee: '',
  auditor: '',
  date: '',
  startTime: '',
  endTime: '',
  place: '',
};

const problem = (status: number, code: string, extensions: object = {}) =>
  HttpResponse.json(
    {
      type: 'about:blank',
      title: 'Error',
      status,
      code,
      correlationId: 'corr-12345678',
      ...extensions,
    },
    {
      status,
      headers: { 'content-type': 'application/problem+json', 'x-correlation-id': 'corr-12345678' },
    },
  );

const planOf = (
  content: Partial<AuditPlanContentDto> = {},
  rest: Partial<AuditPlanDto> = {},
): AuditPlanDto => ({
  ...unwrittenPlan,
  revision: 1,
  canEdit: true,
  canManage: true,
  lastChange: byLuis,
  ...rest,
  content: { ...emptyPlan, ...content },
});

interface Opened {
  // Each reading in turn; the last one repeats.
  plans?: AuditPlanDto[];
  selected?: AuditRegulationsDto['selected'];
  form?: AuditPlanFormDto;
  title?: string;
  modules?: string[];
}

function openPlan({
  plans = [planOf({}, { revision: 0, lastChange: null })],
  selected = [chosen(law87)],
  form = { source: 'official', formVersion: '02', signers: [] },
  title = 'Contratación',
  modules = ['audits'],
}: Opened = {}) {
  const actor: ActorDto = {
    userId: '00000000-0000-4000-8000-000000000001',
    entityId: '00000000-0000-4000-8000-000000000002',
    displayName: 'Ana Prueba',
    capabilities: ['audits:access', 'audits:audit:read', 'audits:audit:update'],
    modules,
  };
  const audit: AuditDto = {
    id: auditId,
    title,
    type: 'internal_control',
    role: 'lead_auditor',
    createdAt: '2026-12-02T15:00:00.000Z',
    canManageParticipants: false,
    canAssignLead: false,
    steps: newAuditSteps,
  };
  const reads = vi.fn();
  const normReads = vi.fn();
  const downloads: unknown[] = [];
  server.use(
    http.get('/api/me', () => HttpResponse.json(actor)),
    http.get('/api/audits/:auditId', () => HttpResponse.json(audit)),
    http.get('/api/audits/:auditId/participants', () =>
      HttpResponse.json({
        participants: [
          { userId: actor.userId, displayName: 'Ana Prueba', role: 'lead_auditor' },
          { userId: actor.entityId, displayName: 'Luis Pérez', role: 'auditor' },
          { userId: auditId, displayName: 'Rosa Auxiliar', role: 'assistant' },
        ],
        canManage: true,
        candidates: [],
      }),
    ),
    http.get('/api/audits/:auditId/regulations', () => {
      normReads();
      return HttpResponse.json({
        selected,
        available: [law87, decree1083],
        canEdit: true,
        planApproved: false,
      });
    }),
    http.get(planPath, () => {
      reads();
      return HttpResponse.json(plans[Math.min(reads.mock.calls.length, plans.length) - 1]);
    }),
    http.get(`${planPath}/form`, () => HttpResponse.json(form)),
    http.post(`${planPath}/downloads`, async ({ request }) => {
      downloads.push(await request.json());
      return HttpResponse.arrayBuffer(new TextEncoder().encode('document').buffer);
    }),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [`/audits/${auditId}/plan`] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { router, user: userEvent.setup(), reads, normReads, downloads };
}

// Without an answer of its own, a saving answers what was sent, as the API does.
function savingResponds(respond?: () => Response) {
  const sent: { revision: number; content: AuditPlanContentDto }[] = [];
  server.use(
    http.put(planPath, async ({ request }) => {
      const body = (await request.json()) as (typeof sent)[number];
      sent.push(body);
      return (
        respond?.() ?? HttpResponse.json(planOf(body.content, { revision: body.revision + 1 }))
      );
    }),
  );
  return sent;
}

const field = (label: string) => screen.findByLabelText<HTMLInputElement>(label);
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar plan' });
// user-event types dates and times key by key; the value is what matters here.
const pick = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const group = (name: string) => within(screen.getByRole('group', { name }));

describe('writing the plan', () => {
  it('sends the whole plan with the revision it read, and says it was saved (CA1)', async () => {
    const { user, normReads } = openPlan();
    const sent = savingResponds();

    pick(await field('Fecha de inicio'), '2026-12-10');
    await user.type(await field('Objetivo'), 'Verificar{enter}el proceso');
    await user.type(await field('Otros documentos de referencia'), 'Manual');
    pick(await field('Hora de apertura'), '08:00');
    await user.click(screen.getByRole('button', { name: 'Agregar criterio' }));
    await user.selectOptions(group('Criterio 1').getByLabelText('Norma'), law87.title);
    await user.type(group('Criterio 1').getByLabelText('Texto'), 'Artículo 2');
    await user.click(screen.getByRole('button', { name: 'Agregar criterio' }));
    await user.type(group('Criterio 2').getByLabelText('Texto'), 'Manual interno');
    await user.click(screen.getByRole('button', { name: 'Agregar actividad' }));
    await user.type(group('Actividad 1').getByLabelText('Proceso o actividad'), 'Apertura');
    pick(group('Actividad 1').getByLabelText('Hora final'), '09:00');
    await user.click(saveButton());

    expect(await screen.findByText('Plan guardado.')).toBeTruthy();
    expect(sent).toEqual([
      {
        revision: 0,
        content: {
          ...emptyPlan,
          startDate: '2026-12-10',
          objective: 'Verificar\nel proceso',
          otherReferenceDocuments: 'Manual',
          openingTime: '08:00',
          criteria: [
            { regulationCode: law87.code, text: 'Artículo 2' },
            { regulationCode: null, text: 'Manual interno' },
          ],
          agenda: [{ ...emptyRow, activity: 'Apertura', endTime: '09:00' }],
        },
      },
    ]);
    expect(saveButton().disabled).toBe(true);
    // The norms say in which criteria they are used.
    expect(normReads).toHaveBeenCalledTimes(2);

    await user.type(await field('Alcance'), 'x');
    await user.click(saveButton());
    await vi.waitFor(() => {
      expect(sent.map((s) => s.revision)).toEqual([0, 1]);
    });
  });

  it('shows what is saved, its people and its norms, and who changed it last', async () => {
    openPlan({ plans: [planOf({ scope: 'Vigencia 2026' })] });

    expect((await field('Alcance')).value).toBe('Vigencia 2026');
    expect(saveButton().disabled).toBe(true);
    expect(await screen.findByText('Luis Pérez')).toBeTruthy();
    expect(screen.getByText('Ana Prueba', { selector: 'dd' })).toBeTruthy();
    expect(screen.queryByText('Rosa Auxiliar')).toBeNull();
    const norms = await screen.findByRole('list', { name: 'Normas de la auditoría' });
    expect(within(norms).getByText(law87.title)).toBeTruthy();
    expect(screen.getByText(/Último cambio: Luis Pérez, 10 de diciembre de 2026/)).toBeTruthy();
  });

  it('removes a criterion and an activity', async () => {
    const { user } = openPlan({
      plans: [
        planOf({
          criteria: [
            { regulationCode: null, text: 'a' },
            { regulationCode: null, text: 'b' },
          ],
          agenda: [
            { ...emptyRow, activity: 'x' },
            { ...emptyRow, activity: 'y' },
          ],
        }),
      ],
    });
    const sent = savingResponds();

    await user.click(await screen.findByRole('button', { name: 'Quitar criterio 1' }));
    await user.click(screen.getByRole('button', { name: 'Quitar actividad 1' }));
    await user.click(saveButton());

    await screen.findByText('Plan guardado.');
    expect(sent[0]?.content).toMatchObject({
      criteria: [{ regulationCode: null, text: 'b' }],
      agenda: [{ activity: 'y' }],
    });
  });

  it('offers only the norms of the audit, and keeps the one a criterion already has', async () => {
    openPlan({
      plans: [planOf({ criteria: [{ regulationCode: decree1083.code, text: '' }] })],
      selected: [chosen({ code: law87.code, title: null })],
    });

    await screen.findByRole('group', { name: 'Criterio 1' });
    await screen.findByRole('option', { name: law87.code });
    const norm = group('Criterio 1').getByLabelText<HTMLSelectElement>('Norma');
    expect([...norm.options].map((o) => o.text)).toEqual([
      'Sin norma',
      law87.code,
      decree1083.code,
    ]);
    expect(norm.value).toBe(decree1083.code);
  });

  it('keeps what was typed while it was being saved', async () => {
    const { user } = openPlan();
    let release = () => {};
    const sent: { revision: number }[] = [];
    server.use(
      http.put(planPath, async ({ request }) => {
        const body = (await request.json()) as { revision: number; content: AuditPlanContentDto };
        sent.push(body);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json(planOf(body.content, { revision: body.revision + 1 }));
      }),
    );

    await user.type(await field('Alcance'), 'a');
    await user.click(saveButton());
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    await user.type(await field('Alcance'), 'b');
    release();

    await vi.waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });
    expect((await field('Alcance')).value).toBe('ab');
    await user.click(saveButton());
    await vi.waitFor(() => {
      expect(sent.map((s) => s.revision)).toEqual([0, 1]);
    });
    release();
  });
});

describe('who only reads it (CA2)', () => {
  it('sees the plan without controls to change it', async () => {
    openPlan({
      plans: [
        planOf(
          {
            scope: 'Vigencia 2026',
            criteria: [{ regulationCode: law87.code, text: 'Artículo 2' }],
            agenda: [{ ...emptyRow, activity: 'Apertura' }],
          },
          { canEdit: false },
        ),
      ],
    });

    const scope = await field('Alcance');
    expect([scope.value, scope.readOnly]).toEqual(['Vigencia 2026', true]);
    expect((await field('Fecha de inicio')).readOnly).toBe(true);
    const criterion = group('Criterio 1');
    expect(await criterion.findByText(law87.title)).toBeTruthy();
    expect(criterion.queryByRole('combobox')).toBeNull();
    expect(
      group('Actividad 1').getByLabelText<HTMLInputElement>('Proceso o actividad').readOnly,
    ).toBe(true);
    expect(screen.queryByRole('button', { name: /^(Guardar|Agregar|Quitar)/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Descargar Word' })).toBeTruthy();
  });

  it('says the audit was not found when the API answers 404 (CA3)', async () => {
    openPlan();
    server.use(
      http.get('/api/audits/:auditId', () => problem(404, 'not_found')),
      http.get(planPath, () => problem(404, 'not_found')),
    );

    expect(await screen.findByText('No encontramos esta auditoría.')).toBeTruthy();
  });

  it('says so when the plan cannot be loaded', async () => {
    openPlan();
    server.use(http.get(planPath, () => problem(500, 'internal_error')));

    expect(await screen.findByText('No se pudo cargar el plan de la auditoría.')).toBeTruthy();
    expect(screen.getByText(/corr-12345678/)).toBeTruthy();
  });

  it('shows nothing to a user without the module', async () => {
    openPlan({ modules: [] });

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
  });
});

describe('when somebody else saved first (CA4)', () => {
  const conflict = async () => {
    const opened = openPlan({
      plans: [
        planOf({ scope: 'Antes' }),
        planOf({ scope: 'De Luis' }, { revision: 2, lastChange: byLuis }),
      ],
    });
    savingResponds(() => problem(409, 'plan_changed'));
    await opened.user.type(await field('Alcance'), ' y después');
    await opened.user.click(saveButton());
    await screen.findByText(/Luis Pérez guardó cambios en este plan/);
    return opened;
  };

  it('says who, and keeps what was written', async () => {
    await conflict();

    expect((await field('Alcance')).value).toBe('Antes y después');
  });

  it('loads what was saved only after confirming it', async () => {
    const { user } = await conflict();
    const load = () =>
      user.click(screen.getByRole('button', { name: 'Cargar la versión guardada' }));

    await load();
    await user.click(screen.getByRole('button', { name: 'Seguir escribiendo' }));
    expect((await field('Alcance')).value).toBe('Antes y después');
    await load();
    await user.click(screen.getByRole('button', { name: 'Descartar lo que escribí' }));

    expect((await field('Alcance')).value).toBe('De Luis');
    expect(screen.queryByText(/guardó cambios en este plan/)).toBeNull();
    const sent = savingResponds();
    await user.type(await field('Alcance'), '!');
    await user.click(saveButton());
    await vi.waitFor(() => {
      expect(sent).toMatchObject([{ revision: 2, content: { scope: 'De Luis!' } }]);
    });
  });
});

describe('what the API refuses', () => {
  it('marks each field whose date or time is out of order (CA8)', async () => {
    const { user } = openPlan({
      plans: [
        planOf({
          startDate: '2026-12-10',
          endDate: '2026-12-09',
          agenda: [emptyRow, { ...emptyRow, startTime: '10:00', endTime: '09:00' }],
        }),
      ],
    });
    savingResponds(() =>
      problem(400, 'plan_dates_out_of_order', { fields: ['endDate', 'agenda.1.endTime'] }),
    );
    const invalid = (input: HTMLElement) => input.getAttribute('aria-invalid') === 'true';

    await user.type(await field('Alcance'), 'x');
    await user.click(saveButton());

    await screen.findByText('No se guardó: revisa las fechas y horas marcadas.');
    const end = await field('Fecha de finalización');
    expect(invalid(end)).toBe(true);
    expect(screen.getByText('Debe ser igual o posterior a la fecha de inicio.').id).toBe(
      end.getAttribute('aria-describedby'),
    );
    const endTime = group('Actividad 2').getByLabelText('Hora final');
    expect(invalid(endTime)).toBe(true);
    expect(invalid(group('Actividad 1').getByLabelText('Hora final'))).toBe(false);

    pick(end, '2026-12-11');
    expect(invalid(end)).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Quitar actividad 1' }));
    expect(invalid(group('Actividad 1').getByLabelText('Hora final'))).toBe(true);
  });

  it.each([
    [409, 'plan_approved', /El plan ya está aprobado/],
    [409, 'criterion_regulation_not_chosen', /Un criterio usa una norma que ya no está/],
    [403, 'forbidden', /Ya no puedes editar este plan/],
    [400, 'validation_failed', /hay un dato que no se puede guardar/],
    [500, 'internal_error', /No se pudo guardar el plan.*corr-12345678/],
  ])('explains %i %s and keeps what was written', async (status, code, message) => {
    const { user } = openPlan({
      plans: [planOf(), planOf({}, { canEdit: status !== 403 && code !== 'plan_approved' })],
    });
    savingResponds(() => problem(status, code));

    await user.type(await field('Alcance'), 'Vigencia 2026');
    await user.click(saveButton());

    expect(await screen.findByText(message)).toBeTruthy();
    expect((await field('Alcance')).value).toBe('Vigencia 2026');
  });
});

describe('leaving with changes that are not saved (CA14)', () => {
  it('asks first, and stays or leaves as told', async () => {
    const { user, router } = openPlan();
    await user.type(await field('Alcance'), 'x');
    const leave = () => user.click(screen.getByRole('link', { name: '← Auditoría' }));

    await leave();
    const dialog = await screen.findByRole('dialog', { name: 'Tienes cambios sin guardar' });
    await user.click(within(dialog).getByRole('button', { name: 'Seguir escribiendo' }));
    expect(router.state.location.pathname).toBe(`/audits/${auditId}/plan`);
    expect((await field('Alcance')).value).toBe('x');

    await leave();
    await user.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe(`/audits/${auditId}`);
    });
  });

  it('does not ask when there is nothing to lose', async () => {
    const { user, router } = openPlan();
    await user.type(await field('Alcance'), 'x');
    await user.clear(await field('Alcance'));

    await user.click(screen.getByRole('link', { name: '← Auditoría' }));

    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe(`/audits/${auditId}`);
    });
  });
});

describe('the document of the plan', () => {
  const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });

  it.each([
    ['Descargar Word', 'docx'],
    ['Descargar PDF', 'pdf'],
  ])('%s saves the file with the title of the audit (CA1, CA2)', async (name, output) => {
    const saved = savedFiles();
    const { user, downloads } = openPlan({ title: 'Contratación 2026/2027: "obra"' });

    await user.click(await button(name));

    await vi.waitFor(() => {
      expect(saved.map((file) => file.name)).toEqual([
        `FO-EM-03 - Contratación 2026-2027- -obra-.${output}`,
      ]);
    });
    expect(await saved[0]?.blob.text()).toBe('document');
    expect(downloads).toEqual([{ output }]);
  });

  it('says the version it uses', async () => {
    openPlan();

    expect(await screen.findByText(/Formato oficial, versión 02/)).toBeTruthy();
    expect(screen.queryByText(/Formato provisional/)).toBeNull();
  });

  it('is not offered without norms, and leads to choose them (CA9)', async () => {
    openPlan({ selected: [] });

    await screen.findByText('Elige al menos una norma para descargar el plan.');
    for (const name of ['Descargar Word', 'Descargar PDF']) {
      expect((await button(name)).disabled).toBe(true);
    }
    const section = within(screen.getByRole('region', { name: 'Documento del plan' }));
    expect(section.getByRole('link', { name: 'Elegir normas' }).getAttribute('href')).toBe(
      `/audits/${auditId}/regulations`,
    );
  });

  it('is not offered with changes that are not saved: it would not have them (D14)', async () => {
    const { user } = openPlan();
    expect((await button('Descargar Word')).disabled).toBe(false);

    await user.type(await field('Alcance'), 'x');

    expect((await button('Descargar Word')).disabled).toBe(true);
    expect(screen.getByText('Guarda los cambios para descargar el plan.')).toBeTruthy();
  });

  it('warns that the form is provisional (CA5)', async () => {
    openPlan({ form: { source: 'provisional', formVersion: null, signers: [] } });

    expect(
      await screen.findByText('Formato provisional: tu entidad aún no ha cargado su FO-EM-03.'),
    ).toBeTruthy();
  });

  it('waits for one document before asking for another', async () => {
    const { user } = openPlan();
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
    [409, 'regulations_required', /La auditoría ya no tiene normas/],
    [503, 'reader_busy', /preparando otro documento/],
    [429, 'rate_limited', /Demasiadas descargas seguidas/],
    [404, 'not_found', /Ya no tienes acceso a esta auditoría/],
    [500, 'internal_error', /No se pudo preparar el documento.*corr-12345678/],
  ])('explains %i %s and saves nothing', async (status, code, message) => {
    const saved = savedFiles();
    const { user } = openPlan();
    server.use(http.post(`${planPath}/downloads`, () => problem(status, code)));

    await user.click(await button('Descargar PDF'));

    const section = within(screen.getByRole('region', { name: 'Documento del plan' }));
    expect((await section.findByRole('alert')).textContent).toMatch(message);
    expect(saved).toEqual([]);
  });
});
