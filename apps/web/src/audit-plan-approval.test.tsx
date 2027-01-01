import type {
  ApproveAuditPlanRequestDto,
  AuditDto,
  AuditPlanContentDto,
  AuditPlanDto,
  AuditPlanFormDto,
  PlanDocumentDto,
} from '@app/audits/contracts';
import { maxSignedPlanDocumentBytes, signatureLimits } from '@app/audits/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { emptyPlan, newAuditSteps, savedFiles, server, unwrittenPlan } from '@/test/setup';

const auditId = '0193a5d0-0000-7000-8000-000000000010';
const planId = '0193a5d0-0000-7000-8000-000000000020';
const planPath = `/api/audits/${auditId}/plan`;
const law87 = { code: 'LEY-87-1993', title: 'Ley 87 de 1993' };
const at = '2026-12-10T15:00:00.000Z';
const byAna = { displayName: 'Ana Prueba', at };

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

const row = {
  activity: 'Apertura',
  auditee: 'Equipo',
  auditor: 'Ana',
  date: '2026-12-10',
  startTime: '08:00',
  endTime: '09:00',
  place: 'Sala',
};
const content: AuditPlanContentDto = {
  ...emptyPlan,
  objective: 'Verificar el proceso',
  processOwner: 'Carlos Proceso',
  criteria: [{ regulationCode: law87.code, text: 'Artículo 2' }],
  agenda: [row],
};

const draftPlan: AuditPlanDto = {
  ...unwrittenPlan,
  planId,
  content,
  revision: 3,
  canEdit: true,
  canManage: true,
  lastChange: byAna,
};

const documentOf = (n: number, kind: PlanDocumentDto['kind']): PlanDocumentDto => ({
  id: `0193a5d0-0000-7000-8000-00000000003${String(n)}`,
  kind,
  ...byAna,
});

type Approval = NonNullable<AuditPlanDto['approval']>;
const approvedPlan = (
  pendingSignatures: Approval['pendingSignatures'] = [],
  documents = [documentOf(1, 'approved')],
): AuditPlanDto => ({
  ...draftPlan,
  canEdit: false,
  approval: { ...byAna, pendingSignatures, documents },
});

const bothSigners: AuditPlanFormDto = {
  source: 'official',
  formVersion: '02',
  signers: ['lead_auditor', 'process_owner'],
};

interface Opened {
  plan?: AuditPlanDto;
  form?: AuditPlanFormDto;
  path?: 'plan' | 'regulations';
}

function open({ plan = draftPlan, form = bothSigners, path = 'plan' }: Opened = {}) {
  // What the API answers from now on; a test moves it forward.
  const api = { plan };
  const reads = { audit: vi.fn(), norms: vi.fn(), plan: vi.fn() };
  const steps = (): AuditDto['steps'] =>
    api.plan.approval
      ? newAuditSteps.map((s, i) => (i === 0 ? { ...s, status: 'completed' } : s))
      : newAuditSteps;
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
    http.get('/api/audits/:auditId', () => {
      reads.audit();
      return HttpResponse.json({
        id: auditId,
        title: 'Contratación',
        type: 'internal_control',
        role: 'lead_auditor',
        createdAt: at,
        canManageParticipants: false,
        canAssignLead: false,
        steps: steps(),
      } satisfies AuditDto);
    }),
    http.get('/api/audits/:auditId/participants', () =>
      HttpResponse.json({
        participants: [
          {
            userId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Ana Prueba',
            role: 'lead_auditor',
          },
        ],
        canManage: false,
        candidates: [],
      }),
    ),
    http.get('/api/audits/:auditId/regulations', () => {
      reads.norms();
      const planApproved = api.plan.approval !== null;
      return HttpResponse.json({
        selected: [{ ...law87, canRemove: true, usedInCriteria: [] }],
        available: [law87],
        canEdit: !planApproved,
        planApproved,
      });
    }),
    http.get(planPath, () => {
      reads.plan();
      return HttpResponse.json(api.plan);
    }),
    http.get(`${planPath}/form`, () => HttpResponse.json(form)),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [`/audits/${auditId}/${path}`] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { api, reads, user: userEvent.setup(), queryClient };
}

type Api = ReturnType<typeof open>['api'];

// Each request that reaches the route, and the plan it leaves behind.
function approvingResponds(api: Api, respond: (() => Response | undefined)[] = []) {
  const sent: { body: ApproveAuditPlanRequestDto; key: string | null }[] = [];
  server.use(
    http.post(`${planPath}/approval`, async ({ request }) => {
      const body = (await request.json()) as ApproveAuditPlanRequestDto;
      sent.push({ body, key: request.headers.get('idempotency-key') });
      const refused = respond[sent.length - 1]?.();
      if (refused) return refused;
      const { lead_auditor: lead, process_owner: owner } = body.signatures;
      api.plan = approvedPlan([
        ...(lead ? [] : (['lead_auditor'] as const)),
        ...(owner ? [] : (['process_owner'] as const)),
      ]);
      return HttpResponse.json(api.plan);
    }),
  );
  return sent;
}

const approveButton = () =>
  screen.findByRole<HTMLButtonElement>('button', { name: 'Aprobar plan' });
const dialog = () => within(screen.getByRole('dialog'));
const boxes = { lead: 'Firma del auditor líder', owner: 'Firma del líder del proceso' };
const boxOf = (name: string) => dialog().getByRole('img', { name });

// jsdom has no layout: the box is shown at half its size, to see that the points are scaled.
function draw(name: string, points: [number, number][]) {
  const box = boxOf(name);
  box.getBoundingClientRect = () => new DOMRect(10, 20, 300, 100);
  const pointer = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', [x, y]: [number, number]) =>
    fireEvent[type](box, {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 10 + x / 2,
      clientY: 20 + y / 2,
    });
  const [first = [0, 0]] = points;
  pointer('pointerDown', first);
  for (const point of points.slice(1)) pointer('pointerMove', point);
  pointer('pointerUp', points.at(-1) ?? first);
}

const line: [number, number][] = [
  [100, 100],
  [200, 60],
  [300, 100],
];

describe('what a plan needs to be approved (CA2)', () => {
  it('lists the empty boxes, takes the person to each one, and does not approve', async () => {
    const { user } = open({
      plan: {
        ...draftPlan,
        content: { ...content, scope: '', agenda: [row, { ...row, place: '' }] },
        missing: ['scope', 'agenda.1.place', 'referenceDocuments'],
      },
    });

    expect((await approveButton()).disabled).toBe(true);
    const list = screen.getByRole('list', { name: 'Falta para aprobar' });
    await user.click(within(list).getByRole('link', { name: 'Alcance' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Alcance'));
    await user.click(within(list).getByRole('link', { name: 'Actividad 2: lugar' }));
    expect(document.activeElement).toBe(
      within(screen.getByRole('group', { name: 'Actividad 2' })).getByLabelText('Lugar'),
    );
    expect(
      within(list).getByRole('link', { name: 'Al menos una norma' }).getAttribute('href'),
    ).toBe(`/audits/${auditId}/regulations`);
  });

  it('takes the person to where the first criterion and activity are added', async () => {
    const { user } = open({
      plan: {
        ...draftPlan,
        content: { ...content, criteria: [], agenda: [] },
        missing: ['criteria', 'agenda'],
      },
    });

    await user.click(await screen.findByRole('link', { name: 'Al menos un criterio' }));
    expect(document.activeElement?.textContent).toBe('Agregar criterio');
    await user.click(screen.getByRole('link', { name: 'Al menos una actividad en la agenda' }));
    expect(document.activeElement?.textContent).toBe('Agregar actividad');
  });

  it('asks to save first', async () => {
    const { user } = open();

    await vi.waitFor(async () => {
      expect((await approveButton()).disabled).toBe(false);
    });
    await user.type(screen.getByLabelText('Alcance'), 'x');
    expect((await approveButton()).disabled).toBe(true);
    expect(screen.getByText('Guarda los cambios para aprobar el plan.')).toBeTruthy();
  });

  it('asks for the official form', async () => {
    open({ form: { source: 'provisional', formVersion: null, signers: ['lead_auditor'] } });

    expect(await screen.findByText(/Para aprobar hace falta el formato oficial/)).toBeTruthy();
    expect((await approveButton()).disabled).toBe(true);
  });

  it('is not offered to who only reads the plan (CA1)', async () => {
    open({ plan: { ...draftPlan, canEdit: false, canManage: false, missing: ['scope'] } });

    await screen.findByLabelText('Alcance');
    expect(screen.queryByRole('button', { name: 'Aprobar plan' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Falta para aprobar' })).toBeNull();
  });
});

describe('approving', () => {
  it('says who signs, that it locks the plan and which signatures are left (CA4)', async () => {
    const { user } = open();
    await user.click(await approveButton());

    expect(dialog().getByText('Ana Prueba')).toBeTruthy();
    expect(dialog().getByText('Carlos Proceso')).toBeTruthy();
    expect(dialog().getByText(/no se podrán cambiar/)).toBeTruthy();
    const pending = () => dialog().getByRole('status').textContent;
    expect(pending()).toContain('la del auditor líder y la del líder del proceso');
    draw(boxes.lead, line);
    await waitFor(() => {
      expect(pending()).toContain('Quedará pendiente la del líder del proceso');
    });
    draw(boxes.owner, line);
    await waitFor(() => {
      expect(pending()).toBe('');
    });
  });

  it.each([
    ['approved here', []],
    ['approved by somebody else', [() => problem(409, 'plan_approved')]],
  ])('does not ask for the suggestions of a plan %s', async (_case, respond) => {
    const { api, reads, user } = open();
    const suggestionReads = vi.fn();
    server.use(
      http.get(`${planPath}/suggestions`, () => {
        suggestionReads();
        return api.plan.approval
          ? problem(409, 'plan_approved')
          : HttpResponse.json({ suggestions: [], uncoveredCodes: [], discarded: 0 });
      }),
    );
    approvingResponds(
      api,
      respond.map((refuse) => () => {
        api.plan = approvedPlan();
        return refuse();
      }),
    );
    await user.click(await approveButton());
    const normsBefore = reads.norms.mock.calls.length;
    await user.click(dialog().getByRole('button', { name: 'Aprobar y bloquear' }));

    await screen.findByText(/Versión 1, aprobada por Ana Prueba/);
    await vi.waitFor(() => {
      expect(reads.norms.mock.calls.length).toBeGreaterThan(normsBefore);
    });
    expect(suggestionReads).toHaveBeenCalledOnce();
  });

  it('sends the points in the units of the box, and shows the approved plan (CA3, CA5)', async () => {
    const { api, reads, user } = open();
    const sent = approvingResponds(api);
    await user.click(await approveButton());
    draw(boxes.lead, line);
    draw(boxes.owner, [
      [-40, 50],
      [700, 300],
    ]);
    await user.click(dialog().getByRole('button', { name: 'Aprobar y bloquear' }));

    expect(
      await screen.findByText(/Versión 1, aprobada por Ana Prueba el 10 de diciembre/),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent).toEqual([
      {
        body: {
          revision: 3,
          signatures: {
            lead_auditor: [line],
            process_owner: [
              [
                [0, 50],
                [600, 200],
              ],
            ],
          },
        },
        key: expect.any(String) as string,
      },
    ]);
    expect(screen.queryByText(/Falta la firma/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Guardar plan' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Descargar Word' })).toBeNull();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Alcance').readOnly).toBe(true);
    // The step is completed and the norms are locked too.
    await waitFor(() => {
      expect([reads.audit.mock.calls.length, reads.norms.mock.calls.length]).toEqual([2, 2]);
    });
  });

  it.each([
    ['none', [], 'del auditor líder y del líder del proceso'],
    ['one', [boxes.owner], 'del auditor líder'],
  ])('with %s drawn, says which signature is missing (CA4)', async (_, drawn, missing) => {
    const { api, user } = open();
    const sent = approvingResponds(api);
    await user.click(await approveButton());
    for (const name of drawn) draw(name, line);
    await user.click(dialog().getByRole('button', { name: 'Aprobar y bloquear' }));

    expect(await screen.findByText(`Falta la firma ${missing}.`)).toBeTruthy();
    expect(Object.keys(sent[0]?.body.signatures ?? {})).toHaveLength(drawn.length);
  });

  it('draws again what was erased, and forgets it when the dialog closes (CA13)', async () => {
    const { api, user, queryClient } = open();
    const sent = approvingResponds(api);
    await user.click(await approveButton());
    draw(boxes.lead, [
      [1, 1],
      [500, 199],
    ]);
    await user.click(dialog().getByRole('button', { name: 'Borrar firma del auditor líder' }));
    draw(boxes.lead, line);
    draw(boxes.owner, line);
    await user.click(dialog().getByRole('button', { name: 'Cancelar' }));
    await user.click(await approveButton());
    draw(boxes.lead, line);
    await user.click(dialog().getByRole('button', { name: 'Aprobar y bloquear' }));

    await screen.findByText(/aprobada por/);
    expect(sent.map((s) => s.body.signatures)).toEqual([{ lead_auditor: [line] }]);
    // The strokes do not outlive the dialog, not even in the memory of the requests.
    await waitFor(() => {
      expect(queryClient.getMutationCache().getAll()).toEqual([]);
    });
  });

  it('keeps a very long signature within what the API takes', async () => {
    const { api, user } = open();
    const sent = approvingResponds(api);
    await user.click(await approveButton());
    const long = Array.from({ length: signatureLimits.points + 500 }, (_, i): [number, number] => [
      i % 2 === 0 ? 0 : 600,
      i % 200,
    ]);
    draw(boxes.lead, long);
    await user.click(dialog().getByRole('button', { name: 'Aprobar y bloquear' }));

    await screen.findByText(/aprobada por/);
    const points = sent[0]?.body.signatures.lead_auditor?.[0] ?? [];
    expect(points.length).toBeGreaterThan(signatureLimits.points / 2);
    expect(points.length).toBeLessThanOrEqual(signatureLimits.points);
    expect(points.at(-1)).toEqual(long.at(-1));
  });

  it('offers only the boxes the form has', async () => {
    const { user } = open({ form: { ...bothSigners, signers: ['process_owner'] } });
    await user.click(await approveButton());

    expect(dialog().getAllByRole('img')).toEqual([boxOf(boxes.owner)]);
  });

  it('tries again with the same signatures and key if the PDF was not available', async () => {
    const { api, user } = open();
    const sent = approvingResponds(api, [() => problem(503, 'pdf_unavailable')]);
    await user.click(await approveButton());
    draw(boxes.lead, line);
    const send = dialog().getByRole('button', { name: 'Aprobar y bloquear' });
    await user.click(send);

    expect(await dialog().findByText(/No se aprobó.*PDF/)).toBeTruthy();
    await user.click(send);
    await screen.findByText(/aprobada por/);
    expect(sent[1]).toEqual(sent[0]);
  });

  it.each([
    [409, 'plan_changed', /cambiaron mientras/],
    [409, 'plan_approved', /ya estaba aprobado/],
    [400, 'plan_incomplete', /Faltan datos/],
    [409, 'official_form_required', /formato oficial/],
  ])(
    'on %i %s closes, reads the plan again and says why (CA6, CA7)',
    async (status, code, text) => {
      const { api, reads, user } = open();
      approvingResponds(api, [
        () => {
          api.plan = {
            ...draftPlan,
            revision: 4,
            content: { ...content, scope: 'De otra persona' },
          };
          return problem(status, code);
        },
      ]);
      await user.click(await approveButton());
      await user.click(dialog().getByRole('button', { name: 'Aprobar y bloquear' }));

      const alert = await screen.findByText(text, { selector: '[role=alert] *' });
      expect(alert).toBeTruthy();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(reads.plan).toHaveBeenCalledTimes(2);
      expect((await screen.findByLabelText<HTMLTextAreaElement>('Alcance')).value).toBe(
        'De otra persona',
      );
    },
  );
});

describe('an approved plan', () => {
  it('is downloaded as the document that was approved (CA12)', async () => {
    const saved = savedFiles();
    const { user } = open({ plan: approvedPlan() });
    const asked: string[] = [];
    server.use(
      http.post(`${planPath}/documents/:documentId/downloads`, ({ params }) => {
        asked.push(String(params['documentId']));
        return HttpResponse.arrayBuffer(new TextEncoder().encode('%PDF-').buffer);
      }),
    );

    await user.click(await screen.findByRole('button', { name: /^Descargar PDF/ }));
    await waitFor(() => {
      expect(saved.map((s) => s.name)).toEqual(['FO-EM-03 - Contratación - versión 1.pdf']);
    });
    expect(asked).toEqual([documentOf(1, 'approved').id]);
  });

  it('takes the signed document after confirming it has both signatures, and another (CA8)', async () => {
    const { api, user } = open({ plan: approvedPlan(['process_owner']) });
    const sent: { type: string | null; key: string | null; bytes: string }[] = [];
    server.use(
      http.post(`${planPath}/versions/${planId}/signed-documents`, async ({ request }) => {
        sent.push({
          type: request.headers.get('content-type'),
          key: request.headers.get('idempotency-key'),
          bytes: await request.text(),
        });
        api.plan = approvedPlan(
          [],
          [...sent.map((_, i) => documentOf(9 - i, 'signed')).reverse(), documentOf(1, 'approved')],
        );
        return HttpResponse.json(api.plan, { status: 201 });
      }),
    );
    const upload = async (text: string) => {
      const file = new File([text], 'firmado.pdf');
      await user.upload(await screen.findByLabelText('Documento firmado (.pdf)'), file);
      const send = screen.getByRole<HTMLButtonElement>('button', {
        name: 'Subir documento firmado',
      });
      expect(send.disabled).toBe(true);
      await user.click(screen.getByRole('checkbox', { name: /trae las dos firmas/ }));
      await user.click(send);
    };

    expect(await screen.findByText('Falta la firma del líder del proceso.')).toBeTruthy();
    await upload('%PDF-1');
    await waitFor(() => {
      expect(screen.queryByText(/Falta la firma/)).toBeNull();
    });
    expect(screen.getAllByRole('button', { name: /^Descargar PDF/ })).toHaveLength(2);

    await upload('%PDF-2');
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /^Descargar PDF/ })).toHaveLength(3);
    });
    expect(sent).toMatchObject([
      { type: 'application/pdf', bytes: '%PDF-1' },
      { type: 'application/pdf', bytes: '%PDF-2' },
    ]);
    expect(sent[0]?.key).not.toBe(sent[1]?.key);
  });

  it('says why a signed document was refused (CA9)', async () => {
    const { user } = open({ plan: approvedPlan(['process_owner']) });
    server.use(
      http.post(`${planPath}/versions/${planId}/signed-documents`, () => problem(400, 'not_a_pdf')),
    );
    const input = await screen.findByLabelText('Documento firmado (.pdf)');
    const confirm = screen.getByRole('checkbox', { name: /trae las dos firmas/ });
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Subir documento firmado' });

    const huge = new File(['%PDF-'], 'grande.pdf');
    Object.defineProperty(huge, 'size', { value: maxSignedPlanDocumentBytes + 1 });
    await user.upload(input, huge);
    await user.click(confirm);
    expect(screen.getByText(/El máximo es 20 MB/)).toBeTruthy();
    expect(send.disabled).toBe(true);

    await user.upload(input, new File(['foto'], 'foto.pdf'));
    if (!(confirm as HTMLInputElement).checked) await user.click(confirm);
    await user.click(send);
    expect(await screen.findByText(/no es un PDF/)).toBeTruthy();
  });

  it('starts a new version with a reason, and keeps the annulled one (CA10)', async () => {
    const { api, user } = open({
      plan: { ...approvedPlan(), revision: 7, content: { ...content, scope: 'Aprobado' } },
    });
    const sent: unknown[] = [];
    const reason = 'Cambió la fecha de cierre';
    const savedWith: unknown[] = [];
    server.use(
      http.post(`${planPath}/versions`, async ({ request }) => {
        sent.push(await request.json());
        api.plan = {
          ...draftPlan,
          planId: '0193a5d0-0000-7000-8000-000000000021',
          version: 2,
          revision: 1,
          content: { ...content, scope: 'Aprobado' },
          previousVersions: [
            {
              planId,
              version: 1,
              annulment: { ...byAna, reason },
              documents: [documentOf(1, 'approved')],
            },
          ],
        };
        return HttpResponse.json(api.plan, { status: 201 });
      }),
      http.put(planPath, async ({ request }) => {
        const body = (await request.json()) as { revision: number };
        savedWith.push(body.revision);
        return HttpResponse.json({ ...api.plan, revision: body.revision + 1 });
      }),
    );

    await user.click(await screen.findByRole('button', { name: 'Crear una versión nueva' }));
    expect(dialog().getByText(/pasos siguientes se pausan/)).toBeTruthy();
    await user.type(dialog().getByLabelText('Motivo'), 'corto');
    const create = dialog().getByRole<HTMLButtonElement>('button', { name: 'Crear versión' });
    expect(create.disabled).toBe(true);
    await user.clear(dialog().getByLabelText('Motivo'));
    await user.type(dialog().getByLabelText('Motivo'), reason);
    await user.click(dialog().getByRole('button', { name: 'Crear versión' }));

    const previous = await screen.findByRole('list', { name: 'Versiones anteriores' });
    expect(sent).toEqual([{ reason }]);
    expect(within(previous).getByText(/Versión 1/)).toBeTruthy();
    expect(within(previous).getByText(new RegExp(reason))).toBeTruthy();
    expect(within(previous).getByRole('button', { name: /^Descargar PDF/ })).toBeTruthy();
    expect((await approveButton()).disabled).toBe(false);
    // The new version counts its own revisions.
    await user.type(screen.getByLabelText('Alcance'), '!');
    await user.click(screen.getByRole('button', { name: 'Guardar plan' }));
    await waitFor(() => {
      expect(savedWith).toEqual([1]);
    });
  });

  it('is read and downloaded by who cannot change it, with what is missing (CA1)', async () => {
    open({ plan: { ...approvedPlan(['lead_auditor']), canManage: false } });

    expect(await screen.findByText('Falta la firma del auditor líder.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Descargar PDF/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Subir documento firmado' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Crear una versión nueva' })).toBeNull();
  });

  it('locks its norms and says why (CA5)', async () => {
    open({ plan: approvedPlan(), path: 'regulations' });

    expect(await screen.findByText(/El plan ya está aprobado/)).toBeTruthy();
    expect(screen.getByText(law87.title)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
