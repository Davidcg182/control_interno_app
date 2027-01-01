import type {
  AuditPlanContentDto,
  AuditPlanDto,
  PlanSuggestionDto,
  PlanSuggestionsDto,
} from '@app/audits/contracts';
import { auditPlanLimits } from '@app/audits/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { emptyPlan, newAuditSteps, server, unwrittenPlan } from '@/test/setup';

const auditId = '0193a5d0-0000-7000-8000-000000000010';
const planPath = `/api/audits/${auditId}/plan`;
const law87 = { code: 'LEY-87-1993', title: 'Ley 87 de 1993' };
const decree1083 = { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' };
const ready = { objective: 'Verificar', scope: 'Vigencia 2026' };

const resources: PlanSuggestionDto = {
  id: '0193a5d0-0000-7000-8000-000000000021',
  field: 'resources',
  text: 'Humanos\n- 1 auditor líder',
};
const risks: PlanSuggestionDto = {
  id: '0193a5d0-0000-7000-8000-000000000022',
  field: 'risksAndOpportunities',
  text: 'Del proceso auditado\n- <b>Pérdida</b> de datos',
};
const criterion: PlanSuggestionDto = {
  id: '0193a5d0-0000-7000-8000-000000000023',
  field: 'criteria',
  regulationCode: law87.code,
  text: 'art. 12, lit. e): Se verificará el cumplimiento.',
  citation: {
    label: 'Ley 87 de 1993, art. 12, lit. e)',
    leadIn: 'Serán funciones del auditor interno:',
    quote: 'Velar por las leyes',
  },
};
const all = [resources, risks, criterion];
const viewOf = (
  suggestions: PlanSuggestionDto[] = all,
  rest: Partial<PlanSuggestionsDto> = {},
): PlanSuggestionsDto => ({ suggestions, uncoveredCodes: [], discarded: 0, ...rest });

const problem = (status: number, code: string, extensions: object = {}) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, ...extensions },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

interface Opened {
  content?: Partial<AuditPlanContentDto>;
  canEdit?: boolean;
  norms?: (typeof law87)[];
  // What is waiting when the page opens.
  pending?: PlanSuggestionsDto;
  answer?: (useBackup: boolean) => Response | Promise<Response>;
}

function open({
  content = ready,
  canEdit = true,
  norms = [law87, decree1083],
  pending = viewOf([]),
  answer = () => HttpResponse.json(viewOf()),
}: Opened = {}) {
  let plan: AuditPlanDto = {
    ...unwrittenPlan,
    revision: 1,
    canEdit,
    canManage: canEdit,
    content: { ...emptyPlan, ...content },
  };
  let waiting = pending;
  const reads = vi.fn();
  const keys: (string | null)[] = [];
  const saved: { content: AuditPlanContentDto; acceptedSuggestionIds?: string[] }[] = [];
  const rejected: unknown[] = [];
  server.use(
    http.get('/api/me', () =>
      HttpResponse.json({
        userId: '00000000-0000-4000-8000-000000000001',
        entityId: '00000000-0000-4000-8000-000000000002',
        displayName: 'Ana Prueba',
        capabilities: ['audits:access', 'audits:audit:read', 'audits:audit:update'],
        modules: ['audits'],
      }),
    ),
    http.get('/api/audits/:auditId', () =>
      HttpResponse.json({
        id: auditId,
        title: 'Talento humano',
        type: 'internal_control',
        role: 'lead_auditor',
        createdAt: '2026-12-02T15:00:00.000Z',
        canManageParticipants: false,
        canAssignLead: false,
        steps: newAuditSteps,
      }),
    ),
    http.get('/api/audits/:auditId/regulations', () =>
      HttpResponse.json({
        selected: norms.map((norm) => ({ ...norm, canRemove: true, usedInCriteria: [] })),
        available: [law87, decree1083],
        canEdit: true,
        planApproved: false,
      }),
    ),
    http.get(planPath, () => HttpResponse.json(plan)),
    http.put(planPath, async ({ request }) => {
      const body = (await request.json()) as (typeof saved)[number];
      saved.push(body);
      plan = { ...plan, revision: plan.revision + 1, content: body.content };
      waiting = {
        ...waiting,
        suggestions: waiting.suggestions.filter((s) => !body.acceptedSuggestionIds?.includes(s.id)),
      };
      return HttpResponse.json(plan);
    }),
    http.get(`${planPath}/suggestions`, () => {
      reads();
      return HttpResponse.json(waiting);
    }),
    http.post(`${planPath}/suggestions`, async ({ request }) => {
      keys.push(request.headers.get('idempotency-key'));
      const body = await request.text();
      return answer(body !== '' && (JSON.parse(body) as { useBackup: boolean }).useBackup);
    }),
    http.post(`${planPath}/suggestions/:id/rejection`, ({ params }) => {
      rejected.push(params['id']);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [`/audits/${auditId}/plan`] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { user: userEvent.setup(), reads, keys, saved, rejected };
}

const askButton = () => screen.findByRole<HTMLButtonElement>('button', { name: 'Sugerir con IA' });
const field = (label: string) => screen.findByLabelText<HTMLTextAreaElement>(label);
const cardOf = async (text: RegExp) => {
  const card = await waitFor(() => {
    const found = screen
      .getAllByRole('article', { name: 'Sugerencia de la IA' })
      .find((c) => text.test(c.textContent));
    if (!found) throw new Error(`No card with ${String(text)}`);
    return found;
  });
  return within(card);
};
const isEnabled = async () => {
  await waitFor(async () => {
    expect((await askButton()).disabled).toBe(false);
  });
};

describe('asking for suggestions', () => {
  it('shows each one under its field, with its source, and keeps nothing by itself (CA1, CA3)', async () => {
    const { user, keys, saved } = open();
    await isEnabled();

    await user.click(await askButton());

    const onLaw = await cardOf(/art\. 12/);
    expect(onLaw.getByText('Ley 87 de 1993, art. 12, lit. e)')).toBeTruthy();
    expect(onLaw.getByText('Ver texto de la norma')).toBeTruthy();
    expect(onLaw.getByText(/Velar por las leyes/)).toBeTruthy();
    expect(onLaw.getByText(/Introducción de la lista/).textContent).toContain(
      '«Serán funciones del auditor interno:»',
    );
    const onRisks = await cardOf(/Pérdida/);
    expect(onRisks.getByText(/<b>Pérdida<\/b> de datos/)).toBeTruthy();
    expect(onRisks.getByText(/matriz de riesgos/)).toBeTruthy();
    await cardOf(/auditor líder/);
    expect(keys).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    expect((await field('Recursos')).value).toBe('');
    expect(saved).toEqual([]);
  });

  it.each([
    [{ norms: [] }, /^Primero completa las normas de la auditoría\.$/],
    [{ content: { objective: 'a' } }, /^Primero completa el alcance\.$/],
    [{ content: {} }, /^Primero completa el objetivo y el alcance\.$/],
  ])('says what is missing (CA2) %#', async (opened, missing) => {
    open(opened);

    expect(await screen.findByText(missing)).toBeTruthy();
    expect((await askButton()).disabled).toBe(true);
  });

  it('asks to save first: it reads what is saved', async () => {
    const { user } = open();
    await isEnabled();

    await user.type(await field('Alcance'), 'x');

    expect((await askButton()).disabled).toBe(true);
    expect(screen.getByText(/Guarda el plan/)).toBeTruthy();
  });

  it('shows only the quote of what is no item of a list', async () => {
    open({
      pending: viewOf([
        { ...criterion, citation: { label: 'Ley 87, art. 14', quote: 'Publicar' } },
      ]),
    });

    const card = await cardOf(/art\. 14/);

    expect(card.getByText(/Publicar/)).toBeTruthy();
    expect(card.queryByText(/Introducción de la lista/)).toBeNull();
  });

  it('lets go on writing while it waits, and does not ask twice', async () => {
    let release = () => {};
    const waits = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user, keys } = open({
      pending: viewOf([resources]),
      answer: async () => {
        await waits;
        return HttpResponse.json(viewOf([risks]));
      },
    });
    await isEnabled();

    await user.click(await askButton());

    expect(await screen.findByText(/Puedes seguir escribiendo/)).toBeTruthy();
    expect(screen.queryByText(/versión gratuita/)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Pidiendo…' }).disabled).toBe(
      true,
    );
    // Deciding on the ones about to be replaced would be lost.
    expect(
      (await cardOf(/auditor líder/)).getByRole<HTMLButtonElement>('button', { name: 'Aceptar' })
        .disabled,
    ).toBe(true);
    await user.type(await field('Alcance'), ' y 2025');
    release();
    await cardOf(/Pérdida/);
    expect((await field('Alcance')).value).toBe('Vigencia 2026 y 2025');
    expect(screen.queryByText(/auditor líder/, { selector: 'p' })).toBeNull();
    expect(keys).toHaveLength(1);
  });

  it('goes on by itself with the free version when the main one ran out, and says so', async () => {
    let release = () => {};
    const waits = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user, keys } = open({
      answer: async (useBackup) => {
        if (!useBackup) return problem(503, 'assistant_backup_available');
        await waits;
        return HttpResponse.json(viewOf([risks]));
      },
    });
    await isEnabled();

    await user.click(await askButton());

    expect(
      await screen.findByText(/agotó su cupo.*versión gratuita.*más de un minuto/),
    ).toBeTruthy();
    release();
    await cardOf(/Pérdida/);
    expect(screen.queryByText(/agotó su cupo/)).toBeNull();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('says which norms had no article and how many were left out (CA3, CA4)', async () => {
    open({ pending: viewOf([resources], { uncoveredCodes: [decree1083.code], discarded: 2 }) });

    expect(await screen.findByText(/artículo aplicable.*Decreto 1083 de 2015/)).toBeTruthy();
    expect(screen.getByText(/2 sugerencias/)).toBeTruthy();
  });

  it.each([
    [503, 'assistant_busy', /no respondió.*Intenta de nuevo/],
    [503, 'service_limit_reached', /Comunícate con soporte/],
    [429, 'suggestions_daily_limit', /5 propuestas de hoy/],
    [429, 'rate_limited', /Espera un minuto/],
    [409, 'suggestions_need_plan_data', /plan guardado/],
    [500, 'internal_error', /No se pudieron pedir/],
  ])('says what to do on %i %s, and the plan stays (CA11)', async (status, code, message) => {
    const { user, keys } = open({ answer: () => problem(status, code) });
    await isEnabled();

    await user.click(await askButton());

    expect(await screen.findByText(message)).toBeTruthy();
    expect((await field('Alcance')).value).toBe(ready.scope);
    await user.click(await askButton());
    await waitFor(() => {
      expect(keys).toHaveLength(2);
    });
    // The same request, in case the first answer was lost.
    expect(keys[1]).toBe(keys[0]);
  });
});

describe('deciding on each one', () => {
  it('adds it to what was written, and sends which ones were accepted (CA5, CA7)', async () => {
    const { user, saved } = open({
      content: { ...ready, resources: 'Un portátil' },
      pending: viewOf(),
    });

    await user.click((await cardOf(/auditor líder/)).getByRole('button', { name: 'Aceptar' }));
    await user.click((await cardOf(/art\. 12/)).getByRole('button', { name: 'Aceptar' }));

    expect((await field('Recursos')).value).toBe(`Un portátil\n\n${resources.text}`);
    const added = within(screen.getByRole('group', { name: 'Criterio 1' }));
    expect(added.getByLabelText<HTMLSelectElement>('Norma').value).toBe(law87.code);
    expect(added.getByLabelText<HTMLTextAreaElement>('Texto').value).toBe(criterion.text);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Guardar plan' }));
    await screen.findByText('Plan guardado.');
    expect(saved[0]?.acceptedSuggestionIds).toEqual([resources.id, criterion.id]);
    expect(screen.getAllByRole('article')).toHaveLength(1);

    await user.type(await field('Alcance'), 'x');
    await user.click(screen.getByRole('button', { name: 'Guardar plan' }));
    await waitFor(() => {
      expect(saved).toHaveLength(2);
    });
    expect(saved[1]).not.toHaveProperty('acceptedSuggestionIds');
  });

  it('edits it by taking it and going to its field', async () => {
    const { user } = open({ pending: viewOf() });

    await user.click((await cardOf(/auditor líder/)).getByRole('button', { name: 'Editar' }));
    expect(document.activeElement).toBe(await field('Recursos'));
    await user.keyboard(' y dos más');
    expect((await field('Recursos')).value).toBe(`${resources.text} y dos más`);

    await user.click((await cardOf(/art\. 12/)).getByRole('button', { name: 'Editar' }));
    const added = within(screen.getByRole('group', { name: 'Criterio 1' }));
    expect(document.activeElement).toBe(added.getByLabelText('Texto'));
  });

  it('comes back if what it added is taken away without saving', async () => {
    const { user } = open({ pending: viewOf([resources]) });
    await user.click((await cardOf(/auditor líder/)).getByRole('button', { name: 'Aceptar' }));
    expect(screen.queryByRole('article')).toBeNull();

    await user.clear(await field('Recursos'));

    expect(await cardOf(/auditor líder/)).toBeTruthy();
  });

  it('rejects it at once, without touching the plan', async () => {
    const { user, rejected, reads } = open({ pending: viewOf() });

    await user.click((await cardOf(/Pérdida/)).getByRole('button', { name: 'Rechazar' }));

    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(2);
    });
    expect(rejected).toEqual([risks.id]);
    expect(reads).toHaveBeenCalledTimes(1);
    expect((await field('Riesgos y oportunidades')).value).toBe('');
  });

  it('says so when it could not be rejected, and keeps it', async () => {
    const { user } = open({ pending: viewOf([risks]) });
    server.use(
      http.post(`${planPath}/suggestions/:id/rejection`, () => problem(500, 'internal_error')),
    );

    await user.click((await cardOf(/Pérdida/)).getByRole('button', { name: 'Rechazar' }));

    expect(await screen.findByText(/No se pudo rechazar/)).toBeTruthy();
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('cannot be taken when it does not fit, and says why', async () => {
    open({
      content: { ...ready, resources: 'x'.repeat(auditPlanLimits.long - 5) },
      pending: viewOf([resources]),
    });

    const card = await cardOf(/auditor líder/);
    for (const name of ['Aceptar', 'Editar']) {
      expect(card.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    expect(card.getByText(/No cabe/)).toBeTruthy();
    expect(card.getByRole<HTMLButtonElement>('button', { name: 'Rechazar' }).disabled).toBe(false);
  });
});

describe('who does not write the plan (CA10)', () => {
  it('sees neither the button nor a suggestion, and nothing is asked', async () => {
    const { reads } = open({ canEdit: false, pending: viewOf() });

    await field('Alcance');
    expect(screen.queryByRole('button', { name: 'Sugerir con IA' })).toBeNull();
    expect(screen.queryByRole('article')).toBeNull();
    expect(reads).not.toHaveBeenCalled();
  });
});
