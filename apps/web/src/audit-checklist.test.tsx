import type { AuditDto, ChecklistDto, ChecklistItemDto } from '@app/audits/contracts';
import type { ActorDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { newAuditSteps, savedFiles, server } from '@/test/setup';

const auditId = '0193a5d0-0000-7000-8000-000000000010';
const path = `/api/audits/${auditId}/checklist`;
const idOf = (n: number) => `0193a5d0-0000-7000-8000-00000000010${String(n)}`;
const article2 = { regulationCode: 'LEY-87-1993', text: 'Artículo 2' };
const manual = { regulationCode: null, text: 'Manual interno' };

const itemOf = (n: number, item: Partial<ChecklistItemDto> = {}): ChecklistItemDto => ({
  id: idOf(n),
  phase: 'plan',
  question: `Pregunta ${String(n)}`,
  criterion: null,
  revision: 1,
  criterionInPlan: null,
  lastChange: { displayName: 'Luis Pérez', at: '2027-01-02T15:00:00.000Z' },
  ...item,
});
const checklistOf = (
  items: ChecklistItemDto[] = [],
  rest: Partial<ChecklistDto> = {},
): ChecklistDto => ({
  status: 'available',
  canEdit: true,
  criteria: [article2, manual],
  items,
  ...rest,
});
const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

interface Sent {
  method: string;
  path: string;
  body: unknown;
  key: string | null;
}

// Each reading in turn, and the last one repeats; each change answers the next of `answers`.
function openChecklist(
  lists: ChecklistDto[] = [checklistOf()],
  answers: (ChecklistDto | Response)[] = [],
) {
  const actor: ActorDto = {
    userId: idOf(8),
    entityId: idOf(9),
    displayName: 'Ana Prueba',
    capabilities: ['audits:access', 'audits:audit:read', 'audits:checklist:update'],
    modules: ['audits'],
  };
  const audit: AuditDto = {
    id: auditId,
    title: 'Contratación',
    type: 'internal_control',
    role: 'assistant',
    createdAt: '2026-12-02T15:00:00.000Z',
    canManageParticipants: false,
    canAssignLead: false,
    steps: newAuditSteps,
  };
  const reads = vi.fn();
  const sent: Sent[] = [];
  const change = async ({ request }: { request: Request }) => {
    const text = await request.text();
    sent.push({
      method: request.method,
      path: new URL(request.url).pathname.replace(path, ''),
      body: text === '' ? null : (JSON.parse(text) as unknown),
      key: request.headers.get('idempotency-key'),
    });
    const answer = answers[Math.min(sent.length, answers.length) - 1];
    return answer instanceof Response ? answer.clone() : HttpResponse.json(answer);
  };
  server.use(
    http.get('/api/me', () => HttpResponse.json(actor)),
    http.get('/api/audits/:auditId', () => HttpResponse.json(audit)),
    http.get('/api/audits/:auditId/regulations', () =>
      HttpResponse.json({
        selected: [
          { code: 'LEY-87-1993', title: 'Ley 87 de 1993', canRemove: false, usedInCriteria: [1] },
        ],
        available: [],
        canEdit: false,
        planApproved: true,
      }),
    ),
    http.get(path, () => {
      reads();
      return HttpResponse.json(lists[Math.min(reads.mock.calls.length, lists.length) - 1]);
    }),
    http.get(`${path}/form`, () => HttpResponse.json({ source: 'provisional', formVersion: null })),
    http.post(`${path}/items`, change),
    http.put(`${path}/items/:itemId`, change),
    http.put(`${path}/items/:itemId/position`, change),
    http.delete(`${path}/items/:itemId`, change),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [`/audits/${auditId}/checklist`] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { router, user: userEvent.setup(), reads, sent };
}

const phase = async (name: string) => within(await screen.findByRole('region', { name }));
const questions = (within_: Awaited<ReturnType<typeof phase>>) =>
  within_.queryAllByRole('listitem').map((li) => li.querySelector('p')?.textContent);
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const questionBox = () => screen.findByLabelText<HTMLTextAreaElement>('Pregunta');

describe('the checklist', () => {
  it('shows the questions by phase, with how many each has', async () => {
    openChecklist([
      checklistOf([
        itemOf(1, { criterion: article2, criterionInPlan: true }),
        itemOf(2),
        itemOf(3, { phase: 'act' }),
      ]),
    ]);

    const plan = await phase('Planear (2)');
    expect(questions(plan)).toEqual(['Pregunta 1', 'Pregunta 2']);
    expect(await plan.findByText('Criterio: Ley 87 de 1993 · Artículo 2')).toBeTruthy();
    expect(plan.getByText('Sin criterio')).toBeTruthy();
    expect(questions(await phase('Actuar (1)'))).toEqual(['Pregunta 3']);
    expect((await phase('Hacer (0)')).getByText('Aún no hay preguntas.')).toBeTruthy();
    expect(screen.queryByText(/ya no está en el plan/)).toBeNull();
  });

  it('adds a question to its phase and stays ready for the next one (CA1)', async () => {
    const added = itemOf(1, { phase: 'do', criterion: article2, criterionInPlan: true });
    const { user, sent } = openChecklist([checklistOf()], [checklistOf([added])]);

    await user.click(await button('Agregar pregunta en Hacer'));
    await user.type(await questionBox(), 'Pregunta 1');
    await user.selectOptions(
      screen.getByLabelText('Criterio del plan'),
      'Ley 87 de 1993 · Artículo 2',
    );
    await user.click(await button('Guardar pregunta'));

    expect(questions(await phase('Hacer (1)'))).toEqual(['Pregunta 1']);
    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/items',
        body: { phase: 'do', question: 'Pregunta 1', criterion: article2 },
        key: expect.any(String) as string,
      },
    ]);
    expect((await questionBox()).value).toBe('');
    expect(document.activeElement).toBe(await questionBox());
    expect(screen.getByRole('status').textContent).toBe('Pregunta guardada.');

    await user.type(await questionBox(), 'Pregunta 1');
    await user.click(await button('Guardar pregunta'));
    await waitFor(() => {
      expect(sent).toHaveLength(2);
    });
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it('retries an unanswered addition with the same key (CA9)', async () => {
    const { user, sent } = openChecklist(
      [checklistOf()],
      [problem(500, 'internal_error'), checklistOf([itemOf(1)])],
    );

    await user.click(await button('Agregar pregunta en Planear'));
    await user.type(await questionBox(), 'Pregunta 1');
    await user.click(await button('Guardar pregunta'));
    expect(await screen.findByText(/No se pudo guardar/)).toBeTruthy();
    expect((await questionBox()).value).toBe('Pregunta 1');
    await user.click(await button('Guardar pregunta'));

    expect(questions(await phase('Planear (1)'))).toEqual(['Pregunta 1']);
    expect(sent[1]?.key).toBe(sent[0]?.key);
  });

  it('edits a question in its place, also of another phase', async () => {
    const { user, sent } = openChecklist(
      [checklistOf([itemOf(1)])],
      [checklistOf([itemOf(1, { phase: 'check', question: 'Otra', revision: 2 })])],
    );

    await user.click(await button('Editar pregunta 1 de Planear'));
    await user.clear(await questionBox());
    expect((await button('Guardar pregunta')).hasAttribute('disabled')).toBe(true);
    await user.type(await questionBox(), 'Otra');
    await user.selectOptions(screen.getByLabelText('Fase'), 'Verificar');
    await user.click(await button('Guardar pregunta'));

    expect(questions(await phase('Verificar (1)'))).toEqual(['Otra']);
    expect(screen.queryByLabelText('Pregunta')).toBeNull();
    expect(sent).toMatchObject([
      {
        method: 'PUT',
        path: `/items/${idOf(1)}`,
        body: { revision: 1, phase: 'check', question: 'Otra', criterion: null },
      },
    ]);
  });

  it('moves a question by naming the one it goes after, and keeps the focus', async () => {
    const [a, b, c] = [itemOf(1), itemOf(2), itemOf(3)];
    const { user, sent } = openChecklist(
      [checklistOf([a, b, c])],
      [checklistOf([b, a, c]), checklistOf([b, c, a]), checklistOf([b, a, c])],
    );
    const order = async () => questions(await phase('Planear (3)'));

    await user.click(await button('Bajar pregunta 1 de Planear'));
    await waitFor(async () => {
      expect(await order()).toEqual(['Pregunta 2', 'Pregunta 1', 'Pregunta 3']);
    });
    expect(document.activeElement).toBe(await button('Bajar pregunta 2 de Planear'));
    await user.keyboard('{Enter}');
    await waitFor(async () => {
      expect(await order()).toEqual(['Pregunta 2', 'Pregunta 3', 'Pregunta 1']);
    });
    await user.click(await button('Subir pregunta 3 de Planear'));
    await waitFor(() => {
      expect(sent).toHaveLength(3);
    });

    expect(sent.map(({ path, body }) => [path, body])).toEqual([
      [`/items/${idOf(1)}/position`, { afterItemId: idOf(2) }],
      [`/items/${idOf(1)}/position`, { afterItemId: idOf(3) }],
      [`/items/${idOf(1)}/position`, { afterItemId: idOf(2) }],
    ]);
    await user.click(await button('Subir pregunta 1 de Planear'));
    expect(sent).toHaveLength(3);
  });

  it('puts first the one that goes up from the second place', async () => {
    const [a, b] = [itemOf(1), itemOf(2)];
    const { user, sent } = openChecklist([checklistOf([a, b])], [checklistOf([b, a])]);

    await user.click(await button('Subir pregunta 2 de Planear'));

    await waitFor(() => {
      expect(sent).toMatchObject([{ body: { afterItemId: null } }]);
    });
  });

  it('removes a question only after confirming it', async () => {
    const { user, sent } = openChecklist([checklistOf([itemOf(1)])], [checklistOf()]);

    await user.click(await button('Quitar pregunta 1 de Planear'));
    await user.click(await button('Cancelar'));
    expect(sent).toEqual([]);
    await user.click(await button('Quitar pregunta 1 de Planear'));
    await user.click(await button('Quitar pregunta'));

    expect(await screen.findByRole('region', { name: 'Planear (0)' })).toBeTruthy();
    expect(sent).toMatchObject([{ method: 'DELETE', path: `/items/${idOf(1)}` }]);
  });

  it('reads it again only when asked', async () => {
    const { user, reads } = openChecklist([checklistOf(), checklistOf([itemOf(1)])]);
    await phase('Planear (0)');

    window.dispatchEvent(new Event('focus'));
    expect(reads).toHaveBeenCalledTimes(1);
    await user.click(await button('Actualizar'));

    expect(await screen.findByRole('region', { name: 'Planear (1)' })).toBeTruthy();
  });
});

describe('a question somebody else changed (CA5)', () => {
  const theirs = itemOf(1, { question: 'La de Luis', revision: 2 });

  async function conflict(answers: (ChecklistDto | Response)[] = []) {
    const opened = openChecklist(
      [checklistOf([itemOf(1)]), checklistOf([theirs])],
      [problem(409, 'checklist_item_changed'), ...answers],
    );
    await opened.user.click(await button('Editar pregunta 1 de Planear'));
    await opened.user.clear(await questionBox());
    await opened.user.type(await questionBox(), 'La mía');
    await opened.user.click(await button('Guardar pregunta'));
    await screen.findByText(/Luis Pérez el .* cambió esta pregunta/);
    return opened;
  }

  it('shows both texts and loses none', async () => {
    await conflict();

    expect(screen.getByText('La de Luis')).toBeTruthy();
    expect((await questionBox()).value).toBe('La mía');
  });

  it('can be replaced on purpose', async () => {
    const { user, sent } = await conflict([
      checklistOf([itemOf(1, { question: 'La mía', revision: 3 })]),
    ]);

    await user.click(await button('Guardar la mía'));

    await waitFor(() => {
      expect(screen.queryByLabelText('Pregunta')).toBeNull();
    });
    expect(sent[1]?.body).toMatchObject({ revision: 2, question: 'La mía' });
    expect(questions(await phase('Planear (1)'))).toEqual(['La mía']);
  });

  it('can be left as it is', async () => {
    const { user, sent } = await conflict();

    await user.click(await button('Dejar la guardada'));

    expect(questions(await phase('Planear (1)'))).toEqual(['La de Luis']);
    expect(screen.queryByLabelText('Pregunta')).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('keeps what was written when the question was removed', async () => {
    const { user } = openChecklist(
      [checklistOf([itemOf(1)]), checklistOf()],
      [problem(404, 'not_found')],
    );
    await user.click(await button('Editar pregunta 1 de Planear'));
    await user.type(await questionBox(), ' y más');
    await user.click(await button('Guardar pregunta'));

    expect(await screen.findByText(/quitó esta pregunta/)).toBeTruthy();
    expect((await questionBox()).value).toBe('Pregunta 1 y más');
  });
});

describe('leaving what is half written', () => {
  it('asks before going to another page, another question or cancelling', async () => {
    const { user, router } = openChecklist([checklistOf([itemOf(1), itemOf(2)])]);
    await user.click(await button('Editar pregunta 1 de Planear'));
    await user.type(await questionBox(), ' y más');

    for (const leave of [
      () => screen.getByRole('link', { name: '← Auditoría' }),
      () => screen.getByRole('button', { name: 'Editar pregunta 2 de Planear' }),
      () => screen.getByRole('button', { name: 'Cancelar' }),
    ]) {
      await user.click(leave());
      await user.click(await button('Seguir escribiendo'));
      expect((await questionBox()).value).toBe('Pregunta 1 y más');
    }
    await user.click(await button('Editar pregunta 2 de Planear'));
    await user.click(await button('Descartar lo que escribí'));
    expect((await questionBox()).value).toBe('Pregunta 2');

    await user.click(screen.getByRole('link', { name: '← Auditoría' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/audits/${auditId}`);
    });
  });
});

describe('a criterion that is no longer in the plan (CA8)', () => {
  const old = { regulationCode: 'LEY-87-1993', text: 'Artículo 9' };

  it('is marked, counted and kept while only the text changes', async () => {
    const item = itemOf(1, { criterion: old, criterionInPlan: false });
    const { user, sent } = openChecklist(
      [checklistOf([item, itemOf(2, { criterion: manual, criterionInPlan: true })])],
      [checklistOf([item])],
    );

    expect(
      await screen.findByText('1 pregunta tiene un criterio que ya no está en el plan.'),
    ).toBeTruthy();
    expect((await phase('Planear (2)')).getAllByText('Criterio retirado del plan')).toHaveLength(1);
    await user.click(await button('Editar pregunta 1 de Planear'));
    const criteria = screen.getByLabelText<HTMLSelectElement>('Criterio del plan');
    expect([...criteria.options].map((option) => option.text)).toEqual([
      'Sin criterio',
      'Ley 87 de 1993 · Artículo 2',
      'Sin norma · Manual interno',
      'Ley 87 de 1993 · Artículo 9 (retirado del plan)',
    ]);
    expect(criteria.selectedOptions[0]?.text).toContain('retirado');
    await user.type(await questionBox(), '?');
    await user.click(await button('Guardar pregunta'));

    await waitFor(() => {
      expect(sent).toMatchObject([{ body: { question: 'Pregunta 1?', criterion: old } }]);
    });
  });
});

describe('who cannot change it now', () => {
  const noControls = () => {
    expect(
      screen.queryByRole('button', { name: /^(Agregar|Editar|Subir|Bajar|Quitar)/ }),
    ).toBeNull();
  };

  it('only reads it without the permission, and downloads it (CA2)', async () => {
    openChecklist([checklistOf([itemOf(1)], { canEdit: false })]);

    expect(questions(await phase('Planear (1)'))).toEqual(['Pregunta 1']);
    noControls();
    expect(await button('Descargar Word')).toBeTruthy();
  });

  it('sees it paused while the plan changes, with the way to the plan (CA6)', async () => {
    openChecklist([checklistOf([itemOf(1)], { status: 'locked', canEdit: false, criteria: [] })]);

    expect(await screen.findByText(/La lista está en pausa/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ir al plan' }).getAttribute('href')).toBe(
      `/audits/${auditId}/plan`,
    );
    expect(questions(await phase('Planear (1)'))).toEqual(['Pregunta 1']);
    noControls();
    expect(screen.queryByRole('button', { name: /^Descargar/ })).toBeNull();
  });

  it('is told that it opens with the approved plan', async () => {
    openChecklist([checklistOf([], { status: 'locked', canEdit: false, criteria: [] })]);

    expect(await screen.findByText(/se habilita cuando el plan esté aprobado/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: /Planear/ })).toBeNull();
  });

  it('keeps what was being written when the plan is reopened meanwhile', async () => {
    const { user } = openChecklist(
      [checklistOf(), checklistOf([], { status: 'locked', canEdit: false, criteria: [] })],
      [problem(409, 'checklist_locked')],
    );
    await user.click(await button('Agregar pregunta en Planear'));
    await user.type(await questionBox(), 'Pregunta 1');
    await user.click(await button('Guardar pregunta'));

    expect(await screen.findByText(/se habilita cuando el plan esté aprobado/)).toBeTruthy();
    expect((await questionBox()).value).toBe('Pregunta 1');
  });
});

describe('the document of the checklist', () => {
  it('is downloaded with the name of the form and the audit (CA11)', async () => {
    const saved = savedFiles();
    const { user } = openChecklist();
    const outputs: unknown[] = [];
    server.use(
      http.post(`${path}/downloads`, async ({ request }) => {
        outputs.push(await request.json());
        return HttpResponse.arrayBuffer(new TextEncoder().encode('document').buffer);
      }),
    );

    expect(
      await screen.findByText('Formato provisional: tu entidad aún no ha cargado su FO-EM-04.'),
    ).toBeTruthy();
    await user.click(await button('Descargar PDF'));

    await waitFor(() => {
      expect(saved.map(({ name }) => name)).toEqual(['FO-EM-04 - Contratación.pdf']);
    });
    expect(outputs).toEqual([{ output: 'pdf' }]);

    await user.click(await button('Agregar pregunta en Planear'));
    await user.type(await questionBox(), 'a');
    expect((await button('Descargar Word')).hasAttribute('disabled')).toBe(true);
  });
});
