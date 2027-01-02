import type { AnnualAuditPlansDto } from '@app/audits/contracts';
import type { ActorDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { savedFiles, server } from '@/test/setup';

const base = '/api/annual-audit-plans';
const reason = 'Se subió el archivo equivocado';
const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;
const thisYear = new Date().getFullYear();
const headCapabilities = [
  'audits:audit:read',
  'audits:annual_plan:read',
  'audits:annual_plan:register',
  'audits:annual_plan:annul',
];

type Version = AnnualAuditPlansDto['years'][number]['versions'][number];
const version = (n: number, overrides: Partial<Version> = {}): Version => ({
  id: id(n),
  version: n,
  status: 'effective',
  annullable: true,
  displayName: 'Marta Jefe',
  at: '2026-12-10T15:00:00Z',
  annulment: null,
  ...overrides,
});
const superseded = { status: 'superseded', annullable: false } as const;
const annulled = {
  status: 'annulled',
  annullable: false,
  annulment: { displayName: null, at: '2026-12-11T15:00:00Z', reason },
} as const;
const plansOf = (...versions: Version[]): AnnualAuditPlansDto => ({
  years: versions.length > 0 ? [{ year: thisYear, versions }] : [],
});

const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function setup(
  options: {
    plans?: AnnualAuditPlansDto;
    after?: AnnualAuditPlansDto;
    capabilities?: string[];
    at?: string;
  } = {},
) {
  const { plans = plansOf(), after = plansOf(version(1)) } = options;
  const actor: ActorDto = {
    userId: id(8),
    entityId: id(9),
    displayName: 'Marta Jefe',
    capabilities: options.capabilities ?? headCapabilities,
    modules: ['audits'],
  };
  const listed = vi.fn();
  const uploads: { year: unknown; type: string | null; key: string | null; body: string }[] = [];
  const annulments: { id: unknown; body: unknown }[] = [];
  server.use(
    http.get('/api/me', () => HttpResponse.json(actor)),
    http.get('/api/audits', () => HttpResponse.json({ audits: [] })),
    http.get(base, () => {
      listed();
      return HttpResponse.json(plans);
    }),
    http.post(`${base}/:year/versions`, async ({ request, params }) => {
      uploads.push({
        year: params.year,
        type: request.headers.get('content-type'),
        key: request.headers.get('idempotency-key'),
        body: await request.text(),
      });
      return HttpResponse.json(after, { status: 201 });
    }),
    http.put(`${base}/versions/:versionId/annulment`, async ({ request, params }) => {
      annulments.push({ id: params.versionId, body: await request.json() });
      return HttpResponse.json(after);
    }),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [options.at ?? '/audits/annual-plans'] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { user: userEvent.setup({ applyAccept: false }), listed, uploads, annulments };
}

const section = async () => within(await screen.findByRole('region', { name: 'Plan anual' }));
const pdf = (name = 'plan.pdf') => new File(['%PDF-1.7 plan'], name, { type: '' });

describe('the annual plan section', () => {
  it('opens from the audits, and goes back to them', async () => {
    const { user, listed } = setup({ at: '/audits' });

    const link = await screen.findByRole('link', { name: 'Plan anual' });
    expect(listed).not.toHaveBeenCalled();
    await user.click(link);
    await section();
    await user.click(screen.getByRole('link', { name: '← Auditorías' }));

    expect(await screen.findByText('Aún no tienes auditorías.')).toBeTruthy();
  });

  it.each(['/audits', '/audits/annual-plans'])(
    'is not offered, nor asked for, without its capability in %s (CA6)',
    async (at) => {
      const { listed } = setup({ at, capabilities: ['audits:audit:read', 'audits:audit:update'] });

      expect(
        await screen.findByText(at === '/audits' ? 'Aún no tienes auditorías.' : 'Sin acceso'),
      ).toBeTruthy();
      expect(screen.queryByText('Plan anual')).toBeNull();
      expect(listed).not.toHaveBeenCalled();
    },
  );

  it('says it is optional while there is none (CA13)', async () => {
    setup();

    expect(
      await (
        await section()
      ).findByText(
        'Aún no has cargado el plan anual. Es opcional: puedes crear auditorías sin él.',
      ),
    ).toBeTruthy();
  });

  it('only shows and downloads to who can read but not change it', async () => {
    setup({
      plans: plansOf(version(1)),
      capabilities: ['audits:audit:read', 'audits:annual_plan:read'],
    });
    const plan = await section();

    expect(await plan.findByRole('button', { name: /^Descargar/ })).toBeTruthy();
    expect(plan.queryByRole('button', { name: /^Anular/ })).toBeNull();
    expect(plan.queryByRole('button', { name: 'Subir plan anual' })).toBeNull();
  });

  it('shows the one in force, and the rest in the history (CA1, CA2)', async () => {
    const { user } = setup({
      plans: plansOf(version(3), version(2, annulled), version(1, superseded)),
    });
    const plan = await section();

    expect(await plan.findByText(`${String(thisYear)} · Versión 3 · Vigente`)).toBeTruthy();
    expect(plan.getByText(/La subió Marta Jefe el 10 de diciembre de 2026/)).toBeTruthy();
    expect(plan.queryByText(/Reemplazada/)).toBeNull();

    await user.click(plan.getByRole('button', { name: `Ver historial de ${String(thisYear)}` }));

    const history = within(plan.getByRole('list', { name: `Historial de ${String(thisYear)}` }));
    expect(history.getAllByRole('listitem')).toHaveLength(2);
    expect(history.getByText('Versión 2 · Anulada')).toBeTruthy();
    expect(history.getByText('Versión 1 · Reemplazada')).toBeTruthy();
    expect(history.getByText(/La anuló usuario deshabilitado el 11 de diciembre/)).toBeTruthy();
    expect(history.getByText(`Motivo: ${reason}`)).toBeTruthy();
    expect(history.queryByRole('button', { name: /^Anular/ })).toBeNull();
  });

  it('says when every version of a year is annulled', async () => {
    setup({ plans: plansOf(version(1, annulled)) });

    expect(
      await (await section()).findByText(`${String(thisYear)} · Sin plan vigente`),
    ).toBeTruthy();
  });

  it('downloads a version with its year and number (CA4)', async () => {
    const saved = savedFiles();
    server.use(
      http.get(`${base}/versions/${id(1)}/file`, () =>
        HttpResponse.arrayBuffer(new TextEncoder().encode('%PDF-1.7 plan').buffer),
      ),
    );
    const { user } = setup({ plans: plansOf(version(1)) });

    await user.click(await (await section()).findByRole('button', { name: /^Descargar/ }));

    await vi.waitFor(() => {
      expect(saved.map((f) => f.name)).toEqual([`plan-anual-${String(thisYear)}-v1.pdf`]);
    });
    expect(await saved[0]?.blob.text()).toBe('%PDF-1.7 plan');
  });

  it('says so when the list does not load', async () => {
    setup();
    server.use(http.get(base, () => problem(500, 'internal_error')));

    expect(await (await section()).findByText('No se pudo cargar el plan anual.')).toBeTruthy();
  });
});

describe('uploading the annual plan', () => {
  it('sends the PDF of this year, and shows what the answer brings (CA1)', async () => {
    const { user, uploads, listed } = setup();
    const plan = await section();
    expect((await plan.findByLabelText<HTMLInputElement>('Año')).value).toBe(String(thisYear));
    const submit = plan.getByRole<HTMLButtonElement>('button', { name: 'Subir plan anual' });
    expect(submit.disabled).toBe(true);

    await user.upload(plan.getByLabelText('Archivo del plan (.pdf)'), pdf());
    await user.click(submit);

    expect(await plan.findByText(`${String(thisYear)} · Versión 1 · Vigente`)).toBeTruthy();
    expect(uploads).toEqual([
      {
        year: String(thisYear),
        type: 'application/pdf',
        key: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
        body: '%PDF-1.7 plan',
      },
    ]);
    expect(listed).toHaveBeenCalledTimes(1);
    expect(plan.getByLabelText<HTMLInputElement>('Archivo del plan (.pdf)').value).toBe('');
  });

  it('warns which version it replaces, only in a year that has one (CA2)', async () => {
    const { user } = setup({ plans: plansOf(version(3), version(2, annulled)) });
    const plan = await section();
    const warning = 'Reemplaza la versión 3, que queda en el historial.';

    expect(await plan.findByText(warning)).toBeTruthy();
    await user.clear(plan.getByLabelText('Año'));
    await user.type(plan.getByLabelText('Año'), String(thisYear - 1));

    expect(plan.queryByText(warning)).toBeNull();
  });

  it('reuses the key to try the same file again', async () => {
    const keys: (string | null)[] = [];
    const { user } = setup();
    server.use(
      http.post(`${base}/:year/versions`, ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return problem(500, 'internal_error');
      }),
    );
    const plan = await section();
    await user.upload(await plan.findByLabelText('Archivo del plan (.pdf)'), pdf());

    await user.click(plan.getByRole('button', { name: 'Subir plan anual' }));
    expect(await plan.findByText(/No se pudo completar la acción/)).toBeTruthy();
    await user.click(plan.getByRole('button', { name: 'Subir plan anual' }));

    await vi.waitFor(() => {
      expect(keys).toHaveLength(2);
    });
    expect(keys[0]).toBe(keys[1]);
  });

  it('does not send a file that is too large or not a .pdf', async () => {
    const { user, uploads } = setup();
    const plan = await section();
    const field = await plan.findByLabelText('Archivo del plan (.pdf)');
    const large = pdf();
    Object.defineProperty(large, 'size', { value: 20 * 1024 * 1024 + 1 });

    await user.upload(field, large);
    expect(plan.getByText('El archivo es demasiado grande. El máximo es 20 MB.')).toBeTruthy();
    expect(plan.getByRole<HTMLButtonElement>('button', { name: 'Subir plan anual' }).disabled).toBe(
      true,
    );
    await user.upload(field, pdf('plan.docx'));
    expect(plan.getByText('Elige un archivo .pdf.')).toBeTruthy();
    expect(plan.getByRole<HTMLButtonElement>('button', { name: 'Subir plan anual' }).disabled).toBe(
      true,
    );
    expect(uploads).toEqual([]);
  });

  it.each([
    [400, 'not_a_pdf', 'No se subió: el archivo no es un PDF.'],
    [400, 'validation_failed', /Revisa los datos/],
    [413, 'payload_too_large', /demasiado grande/],
    [429, 'rate_limited', /Espera un minuto/],
  ])('explains a %s %s', async (status, code, message) => {
    const { user } = setup();
    server.use(http.post(`${base}/:year/versions`, () => problem(status, code)));
    const plan = await section();

    await user.upload(await plan.findByLabelText('Archivo del plan (.pdf)'), pdf());
    await user.click(plan.getByRole('button', { name: 'Subir plan anual' }));

    expect(await plan.findByText(message)).toBeTruthy();
  });
});

describe('annulling the annual plan (CA3)', () => {
  const open = async (user: ReturnType<typeof setup>['user']) => {
    await user.click(
      await (
        await section()
      ).findByRole('button', { name: `Anular la versión 2 de ${String(thisYear)}` }),
    );
    return within(screen.getByRole('dialog'));
  };

  it('says what will govern, asks for the reason and shows the result', async () => {
    const { user, annulments } = setup({
      plans: plansOf(version(2), version(1, superseded)),
      after: plansOf(version(2, annulled), version(1)),
    });
    const dialog = await open(user);

    expect(dialog.getByText(/Volverá a regir la versión 1\./)).toBeTruthy();
    const submit = dialog.getByRole<HTMLButtonElement>('button', { name: 'Anular versión' });
    await user.type(dialog.getByLabelText('Motivo'), 'corto');
    expect(submit.disabled).toBe(true);
    await user.clear(dialog.getByLabelText('Motivo'));
    await user.type(dialog.getByLabelText('Motivo'), reason);
    await user.click(submit);

    const plan = await section();
    expect(await plan.findByText(`${String(thisYear)} · Versión 1 · Vigente`)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(annulments).toEqual([{ id: id(2), body: { reason } }]);
  });

  it('says that the year will have none when it is the only one left', async () => {
    const { user } = setup({ plans: plansOf(version(2), version(1, annulled)) });

    expect((await open(user)).getByText(/El año quedará sin plan vigente\./)).toBeTruthy();
  });

  it('explains that somebody uploaded another one meanwhile', async () => {
    const { user } = setup({ plans: plansOf(version(2)) });
    server.use(http.put(`${base}/versions/:id/annulment`, () => problem(409, 'not_latest')));
    const dialog = await open(user);

    await user.type(dialog.getByLabelText('Motivo'), reason);
    await user.click(dialog.getByRole('button', { name: 'Anular versión' }));

    expect(await dialog.findByText(/Solo se puede anular la última versión/)).toBeTruthy();
  });
});
