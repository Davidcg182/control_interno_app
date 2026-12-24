import type { ActorDto } from '@app/platform/contracts';
import type {
  CorpusSourceOverviewDto,
  CorpusVersionComparisonDto,
  PendingRegulationRequestDto,
} from '@app/regulations/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const base = '/api/operator/regulations';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;
const allCapabilities = [
  'regulations:access',
  'regulations:source:read',
  'regulations:source:create',
  'regulations:source:retire',
  'regulations:source:reactivate',
  'regulations:request:resolve',
  'regulations:version:ingest',
  'regulations:version:approve',
  'regulations:version:dismiss',
];

const law = (overrides: Partial<CorpusSourceOverviewDto> = {}): CorpusSourceOverviewDto => ({
  code: 'LEY-87-1993',
  title: 'Ley 87 de 1993',
  kind: 'law',
  url: 'https://cancilleria.gov.co/ley_0087_1993.htm',
  articlePrefixes: [],
  state: { status: 'effective', versionId: id(1), effectiveFrom: '2026-12-09' },
  approvals: [
    {
      versionId: id(1),
      effectiveFrom: '2026-12-09',
      approvedBy: 'Olga Operadora',
      note: 'Carga inicial',
    },
  ],
  retirements: [],
  candidates: [],
  ...overrides,
});
const guide = (overrides: Partial<CorpusSourceOverviewDto> = {}): CorpusSourceOverviewDto => ({
  ...law(),
  code: 'GUIA-AUD-DAFP',
  title: 'Guía del DAFP',
  kind: 'guide',
  url: 'https://www.funcionpublica.gov.co/guias',
  state: { status: 'none' },
  approvals: [],
  loadedOfficialVersion: '5',
  ...overrides,
});
const candidate = {
  versionId: id(2),
  retrievedAt: '2026-12-22T15:00:00.000Z',
  articleCount: 34,
  chunkCount: 90,
  indexableCount: 80,
};
const ingestion = (
  overrides: Partial<NonNullable<CorpusSourceOverviewDto['lastIngestion']>>,
): NonNullable<CorpusSourceOverviewDto['lastIngestion']> => ({
  id: id(3),
  status: 'running',
  startedAt: '2026-12-23T15:00:00.000Z',
  ...overrides,
});

const comparison: CorpusVersionComparisonDto = {
  source: { code: 'LEY-87-1993', title: 'Ley 87 de 1993', url: law().url },
  version: {
    versionId: id(2),
    status: 'candidate',
    retrievedAt: candidate.retrievedAt,
    articleCount: 34,
    articlePrefixes: ['12', '13'],
  },
  base: { versionId: id(1), effectiveFrom: '2026-12-09', articlePrefixes: [] },
  units: [
    { unit: { kind: 'article', article: '1' }, change: 'same', before: 'Igual', after: 'Igual' },
    {
      unit: { kind: 'article', article: '12' },
      change: 'changed',
      before: 'Texto anterior',
      after: '<b>Texto nuevo</b>',
    },
    { unit: { kind: 'article', article: '13' }, change: 'added', after: 'Artículo agregado' },
    { unit: { kind: 'section', section: 'closing' }, change: 'removed', before: 'Publíquese' },
  ],
};

const signedInWith = (capabilities = allCapabilities, modules = ['operator', 'regulations']) => {
  const actor: ActorDto = {
    userId: id(8),
    entityId: id(9),
    displayName: 'Olga Operadora',
    capabilities,
    modules,
  };
  server.use(http.get('/api/me', () => HttpResponse.json(actor)));
  pendingRespond([]);
};

const pendingRequest = (
  overrides: Partial<PendingRegulationRequestDto> = {},
): PendingRegulationRequestDto => ({
  id: id(5),
  entityId: id(6),
  entityName: 'Alcaldía de Itagüí',
  kind: 'change',
  norm: 'Ley 87 de 1993',
  sourceCode: 'LEY-87-1993',
  articlePrefixes: ['5', '12'],
  reason: 'Auditoría de Talento Humano',
  requestedAt: '2026-12-23T15:00:00.000Z',
  ...overrides,
});

const pendingRespond = (...answers: PendingRegulationRequestDto[][]) => {
  const requests = vi.fn();
  server.use(
    http.get(`${base}/requests`, () => {
      const answer = answers[Math.min(requests.mock.calls.length, answers.length - 1)];
      requests();
      return HttpResponse.json({ requests: answer });
    }),
  );
  return requests;
};

// Each answer once; the last one keeps answering.
const sourcesRespond = (...answers: CorpusSourceOverviewDto[][]) => {
  const requests = vi.fn();
  server.use(
    http.get(base, () => {
      const answer = answers[Math.min(requests.mock.calls.length, answers.length - 1)];
      requests();
      return HttpResponse.json({ sources: answer });
    }),
  );
  return requests;
};

const compared = (body: CorpusVersionComparisonDto = comparison) => {
  server.use(http.get(`${base}/versions/:versionId/comparison`, () => HttpResponse.json(body)));
};

const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

interface Sent {
  path: string;
  key: string | null;
  body: unknown;
}

const accept = (method: 'post' | 'put', path: string, status: number, body: object) => {
  const sent: Sent[] = [];
  server.use(
    http[method](`${base}${path}`, async ({ request }) => {
      sent.push({
        path: new URL(request.url).pathname.slice(base.length),
        key: request.headers.get('idempotency-key'),
        body: await request.json().catch(() => null),
      });
      return HttpResponse.json(body, { status });
    }),
  );
  return sent;
};

function renderApp(path = '/regulations') {
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { router, user: userEvent.setup() };
}

const card = async (name: string) => within(await screen.findByRole('region', { name }));

describe('regulations page', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows nothing without the module, nor offers it (CA1)', async () => {
    signedInWith([], ['audits', 'platform']);
    renderApp();

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Normas' })).toBeNull();
  });

  it('shows the state of each norm, who approved it and why (CA3)', async () => {
    signedInWith();
    sourcesRespond([
      law(),
      law({
        code: 'LEY-1-2027',
        title: 'Ley 1 de 2027',
        state: { status: 'scheduled', versionId: id(4), effectiveFrom: '2027-02-01' },
      }),
      law({
        code: 'LEY-2-1990',
        title: 'Ley 2 de 1990',
        state: { status: 'retired', retiredFrom: '2026-12-10' },
        retirements: [
          { retiredFrom: '2026-12-10', retiredBy: 'Olga Operadora', note: 'Derogada por la Ley 3' },
        ],
      }),
      guide(),
    ]);
    renderApp();

    const effective = await card('Ley 87 de 1993');
    expect(effective.getByText('Vigente desde el 9 de diciembre de 2026')).toBeTruthy();
    expect(effective.getByText(/Aprobada por Olga Operadora.*Carga inicial/)).toBeTruthy();
    expect(
      (await card('Ley 1 de 2027')).getByText('Programada: rige desde el 1 de febrero de 2027'),
    ).toBeTruthy();
    const retired = await card('Ley 2 de 1990');
    expect(retired.getByText('Retirada desde el 10 de diciembre de 2026')).toBeTruthy();
    expect(retired.getByText(/Retirada por Olga Operadora.*Derogada por la Ley 3/)).toBeTruthy();
    expect((await card('Guía del DAFP')).getByText('Sin versión aprobada')).toBeTruthy();
    expect(screen.getByText('No hay versiones por revisar.')).toBeTruthy();
  });

  it('lists first what awaits a decision, with its link (CA7)', async () => {
    signedInWith();
    compared();
    sourcesRespond([law({ candidates: [candidate] })]);
    const { user } = renderApp();

    await user.click(await screen.findByRole('link', { name: 'Revisar Ley 87 de 1993' }));

    expect(await screen.findByRole('heading', { name: 'Ley 87 de 1993', level: 1 })).toBeTruthy();
  });

  it('registers a decree with the articles that apply (CA3)', async () => {
    signedInWith();
    const listed = sourcesRespond([]);
    const sent = accept('post', '/sources', 201, { code: 'DEC-648-2017' });
    const { user } = renderApp();
    const form = within(await screen.findByRole('form', { name: 'Registrar norma' }));

    await user.selectOptions(form.getByLabelText('Tipo'), 'Decreto');
    await user.type(form.getByLabelText('Código'), 'DEC-648-2017');
    await user.type(form.getByLabelText('Título'), 'Decreto 648 de 2017');
    await user.type(form.getByLabelText('Enlace oficial'), 'https://cancilleria.gov.co/d.htm');
    await user.type(form.getByLabelText(/Artículos que se cargan/), '2.2.21., 2.2.22.');
    await user.type(form.getByLabelText(/Decreto que lo compila/), 'DEC-1083-2015');
    await user.click(form.getByRole('button', { name: 'Registrar norma' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(sent).toEqual([
      {
        path: '/sources',
        key: expect.stringMatching(uuidPattern) as string,
        body: {
          kind: 'decree',
          code: 'DEC-648-2017',
          title: 'Decreto 648 de 2017',
          url: 'https://cancilleria.gov.co/d.htm',
          articlePrefixes: ['2.2.21.', '2.2.22.'],
          compilesInto: 'DEC-1083-2015',
        },
      },
    ]);
    expect(form.getByLabelText<HTMLInputElement>('Código').value).toBe('');
  });

  it.each([
    [409, 'source_already_registered', 'Esa norma ya está registrada.'],
    [400, 'source_host_not_allowed', /no está entre los sitios oficiales permitidos/],
    [400, 'unknown_compiles_into', /Registra primero el decreto que la compila/],
    [500, 'internal_error', 'No se pudo completar la acción. Intenta de nuevo.'],
  ])('explains %i %s when registering', async (status, code, message) => {
    signedInWith();
    sourcesRespond([]);
    server.use(http.post(`${base}/sources`, () => problem(status, code)));
    const { user } = renderApp();
    const form = within(await screen.findByRole('form', { name: 'Registrar norma' }));

    await user.type(form.getByLabelText('Código'), 'LEY-87-1993');
    await user.type(form.getByLabelText('Título'), 'Ley 87 de 1993');
    await user.type(form.getByLabelText('Enlace oficial'), 'https://cancilleria.gov.co/l.htm');
    await user.click(form.getByRole('button', { name: 'Registrar norma' }));

    expect(await form.findByText(message)).toBeTruthy();
  });

  it('follows an ingestion until it ends, and then stops asking (CA4)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    signedInWith();
    const running = law({ lastIngestion: ingestion({}) });
    const done = law({
      lastIngestion: ingestion({
        status: 'created',
        versionId: id(2),
        finishedAt: '2026-12-23T15:01:00.000Z',
      }),
      candidates: [candidate],
    });
    const listed = sourcesRespond([law()], [running], [running], [done]);
    const sent = accept('post', '/sources/:code/ingestions', 202, { ingestionId: id(3) });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    renderApp();
    const norm = await card('Ley 87 de 1993');

    await user.click(norm.getByRole('button', { name: 'Buscar cambios' }));

    expect(await norm.findByText(/Cargando el texto/)).toBeTruthy();
    expect(norm.getByRole<HTMLButtonElement>('button', { name: 'Buscar cambios' }).disabled).toBe(
      true,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await norm.findByText(/Última carga.*encontró un texto nuevo/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Revisar Ley 87 de 1993' })).toBeTruthy();
    const calls = listed.mock.calls.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(listed).toHaveBeenCalledTimes(calls);
    expect(sent).toMatchObject([
      {
        path: '/sources/LEY-87-1993/ingestions',
        key: expect.stringMatching(uuidPattern) as string,
      },
    ]);
  });

  it.each([
    ['fetch_timeout', /El sitio oficial no respondió a tiempo/],
    ['embedding_unavailable', /El servicio de IA que indexa el texto no respondió/],
    ['embedding_quota_exhausted', /Se agotó el cupo diario del servicio de IA/],
    ['time_limit_exceeded', /superó los 10 minutos/],
    ['interrupted', /se interrumpió/],
    ['read_no_text', /El PDF no tiene texto/],
  ] as const)('explains a failed ingestion: %s (CA6)', async (failure, message) => {
    signedInWith();
    sourcesRespond([law({ lastIngestion: ingestion({ status: 'failed', failure }) })]);
    renderApp();

    const norm = await card('Ley 87 de 1993');
    expect(norm.getByText(message)).toBeTruthy();
    expect(norm.getByRole<HTMLButtonElement>('button', { name: 'Buscar cambios' }).disabled).toBe(
      false,
    );
  });

  it('uploads the PDF of a guide with its version (CA5)', async () => {
    signedInWith();
    const listed = sourcesRespond([guide()]);
    const received: unknown[] = [];
    server.use(
      http.post(`${base}/sources/:code/files`, async ({ request, params }) => {
        const { searchParams } = new URL(request.url);
        received.push([
          params['code'],
          Object.fromEntries(searchParams),
          request.headers.get('content-type'),
          uuidPattern.test(request.headers.get('idempotency-key') ?? ''),
          await request.text(),
        ]);
        return HttpResponse.json({ ingestionId: id(3) }, { status: 202 });
      }),
    );
    const { user } = renderApp();
    const norm = await card('Guía del DAFP');
    expect(norm.getByText('Versión cargada: 5')).toBeTruthy();
    expect(norm.getByRole('link', { name: 'Página oficial' }).getAttribute('href')).toBe(
      guide().url,
    );
    expect(norm.queryByRole('button', { name: 'Buscar cambios' })).toBeNull();

    const pdf = new File(['%PDF-1.7'], 'Guía V6.pdf', { type: 'application/pdf' });
    await user.upload(norm.getByLabelText('Archivo PDF'), pdf);
    await user.type(norm.getByLabelText('Versión que dice la guía'), '6');
    await user.click(norm.getByRole('button', { name: 'Cargar PDF' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(received).toEqual([
      [
        'GUIA-AUD-DAFP',
        { officialVersion: '6', fileName: 'Guía V6.pdf' },
        'application/pdf',
        true,
        '%PDF-1.7',
      ],
    ]);
  });

  it('explains a PDF that the API refuses for its size', async () => {
    signedInWith();
    sourcesRespond([guide()]);
    server.use(http.post(`${base}/sources/:code/files`, () => problem(413, 'payload_too_large')));
    const { user } = renderApp();
    const norm = await card('Guía del DAFP');

    await user.upload(
      norm.getByLabelText('Archivo PDF'),
      new File(['%PDF-'], 'g.pdf', { type: 'application/pdf' }),
    );
    await user.type(norm.getByLabelText('Versión que dice la guía'), '6');
    await user.click(norm.getByRole('button', { name: 'Cargar PDF' }));

    expect(await norm.findByText('El PDF supera los 20 MB.')).toBeTruthy();
  });

  it('retires a norm only after a warning (CA9)', async () => {
    signedInWith();
    const listed = sourcesRespond([law()]);
    const sent = accept('post', '/sources/:code/retirements', 201, {
      code: 'LEY-87-1993',
      retiredFrom: '2027-01-01',
    });
    const { user } = renderApp();

    await user.click((await card('Ley 87 de 1993')).getByRole('button', { name: 'Retirar' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Retirar Ley 87 de 1993' }));
    expect(
      dialog.getByText(/afecta a todas las entidades.*Se puede reactivar después/),
    ).toBeTruthy();
    expect(sent).toEqual([]);
    await user.type(dialog.getByLabelText('Retirada desde'), '2027-01-01');
    await user.type(dialog.getByLabelText('Motivo'), 'Derogada');
    await user.click(dialog.getByRole('button', { name: 'Retirar norma' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(sent).toMatchObject([
      {
        path: '/sources/LEY-87-1993/retirements',
        body: { retiredFrom: '2027-01-01', note: 'Derogada' },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  const retiredLaw = (overrides: Partial<CorpusSourceOverviewDto> = {}) =>
    law({
      state: { status: 'retired', retiredFrom: '2026-12-10' },
      retirements: [{ retiredFrom: '2026-12-10', retiredBy: 'Olga Operadora', note: 'Error' }],
      ...overrides,
    });

  it('reactivates a retired norm, and says that the search awaits calibration (CA13, CA14)', async () => {
    signedInWith();
    const listed = sourcesRespond([retiredLaw()], [law()]);
    const sent = accept('post', '/sources/:code/reactivations', 201, {
      code: 'LEY-87-1993',
      effectiveFrom: '2026-12-20',
    });
    const { user } = renderApp();
    const norm = await card('Ley 87 de 1993');
    expect(norm.queryByRole('button', { name: 'Retirar' })).toBeNull();

    await user.click(norm.getByRole('button', { name: 'Reactivar' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Reactivar Ley 87 de 1993' }));
    await user.type(dialog.getByLabelText('Rige desde'), '2026-12-20');
    await user.type(dialog.getByLabelText('Motivo'), 'Se retiró por error');
    await user.click(dialog.getByRole('button', { name: 'Reactivar norma' }));

    const notice = await screen.findByText(/Falta recalibrar la búsqueda/);
    expect(notice.textContent).toContain('LEY-87-1993');
    expect(listed).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([
      {
        path: '/sources/LEY-87-1993/reactivations',
        key: expect.stringMatching(uuidPattern) as string,
        body: { effectiveFrom: '2026-12-20', note: 'Se retiró por error' },
      },
    ]);
  });

  it('does not offer it again when a later reactivation is already scheduled', async () => {
    signedInWith();
    const [approval] = law().approvals;
    if (!approval) throw new Error('approval');
    sourcesRespond([
      retiredLaw({ approvals: [approval, { ...approval, effectiveFrom: '2027-03-01' }] }),
    ]);
    renderApp();

    const norm = await card('Ley 87 de 1993');
    expect(norm.getByText(/rige desde el 1 de marzo de 2027/)).toBeTruthy();
    expect(norm.queryByRole('button', { name: 'Reactivar' })).toBeNull();
  });

  it('changes the articles starting from the ones loaded (CA8)', async () => {
    signedInWith();
    const listed = sourcesRespond([law({ articlePrefixes: ['5', '12'] }), guide()]);
    const sent = accept('post', '/sources/:code/ingestions', 202, { ingestionId: id(3) });
    const { user } = renderApp();
    const norm = await card('Ley 87 de 1993');
    expect(norm.getByText('Artículos cargados: 5, 12')).toBeTruthy();
    expect(
      (await card('Guía del DAFP')).queryByRole('button', { name: 'Cambiar artículos' }),
    ).toBeNull();

    await user.click(norm.getByRole('button', { name: 'Cambiar artículos' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Cambiar los artículos de Ley 87 de 1993' }),
    );
    expect(dialog.getByText(/dejará de citarse.*cuota del día/)).toBeTruthy();
    const field = dialog.getByLabelText<HTMLInputElement>('Artículos');
    expect(field.value).toBe('5, 12');
    await user.clear(field);
    await user.type(field, '5, 12, 13');
    await user.click(dialog.getByRole('button', { name: 'Cargar estos artículos' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(sent).toEqual([
      {
        path: '/sources/LEY-87-1993/ingestions',
        key: expect.stringMatching(uuidPattern) as string,
        body: { articlePrefixes: ['5', '12', '13'] },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('explains articles that are not numbers', async () => {
    signedInWith();
    sourcesRespond([law()]);
    server.use(
      http.post(`${base}/sources/:code/ingestions`, () => problem(400, 'validation_failed')),
    );
    const { user } = renderApp();

    await user.click(
      (await card('Ley 87 de 1993')).getByRole('button', { name: 'Cambiar artículos' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Artículos'), 'art. 5');
    await user.click(dialog.getByRole('button', { name: 'Cargar estos artículos' }));

    expect(await dialog.findByText(/Escribe solo los números/)).toBeTruthy();
  });

  it('names the articles that the norm does not have (CA9)', async () => {
    signedInWith();
    sourcesRespond([
      law({
        lastIngestion: ingestion({
          status: 'failed',
          failure: 'no_articles_in_scope',
          missingArticles: ['99', '2.2.6'],
        }),
      }),
    ]);
    renderApp();

    expect(
      (await card('Ley 87 de 1993')).getByText(/La norma no tiene estos artículos: 99, 2\.2\.6/),
    ).toBeTruthy();
  });

  it.each([
    ['Atendida', 'fulfilled'],
    ['Rechazar', 'rejected'],
  ])('answers the request of an entity: %s (CA5)', async (action, outcome) => {
    signedInWith();
    sourcesRespond([law()]);
    const pending = pendingRespond([pendingRequest()], []);
    const sent = accept('put', '/requests/:entityId/:requestId/resolution', 200, {
      requestId: id(5),
      status: outcome,
    });
    const { user } = renderApp();
    const request = within(
      await screen.findByRole('listitem', { name: 'Ley 87 de 1993, Alcaldía de Itagüí' }),
    );
    expect(request.getByText(/Cambiar los artículos: 5, 12/)).toBeTruthy();
    expect(request.getByText(/Auditoría de Talento Humano/)).toBeTruthy();

    await user.click(request.getByRole('button', { name: action }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Respuesta'), 'Rige desde enero');
    await user.click(dialog.getByRole('button', { name: 'Enviar respuesta' }));

    expect(await screen.findByText('No hay solicitudes pendientes.')).toBeTruthy();
    expect(pending).toHaveBeenCalledTimes(2);
    expect(sent).toMatchObject([
      {
        path: `/requests/${id(6)}/${id(5)}/resolution`,
        body: { outcome, response: 'Rige desde enero' },
      },
    ]);
  });

  it('explains a request that the entity cancelled in the meantime (CA6)', async () => {
    signedInWith();
    sourcesRespond([law()]);
    pendingRespond([pendingRequest()]);
    server.use(
      http.put(`${base}/requests/:entityId/:requestId/resolution`, () =>
        problem(409, 'request_closed'),
      ),
    );
    const { user } = renderApp();

    await user.click(await screen.findByRole('button', { name: 'Atendida' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Respuesta'), 'Lista');
    await user.click(dialog.getByRole('button', { name: 'Enviar respuesta' }));

    expect(await dialog.findByText('Esta solicitud ya se cerró.')).toBeTruthy();
  });

  it('offers no action to who can only read', async () => {
    signedInWith(['regulations:access', 'regulations:source:read']);
    sourcesRespond([law({ candidates: [candidate] }), guide()]);
    renderApp();

    await card('Ley 87 de 1993');
    expect(screen.queryByRole('form', { name: 'Registrar norma' })).toBeNull();
    expect(screen.queryByText('Solicitudes pendientes')).toBeNull();
    for (const name of ['Buscar cambios', 'Cambiar artículos', 'Retirar', 'Cargar PDF']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('says when the list could not be loaded', async () => {
    signedInWith();
    server.use(http.get(base, () => problem(500, 'internal_error')));
    renderApp();

    expect(await screen.findByText('No se pudieron cargar las normas.')).toBeTruthy();
  });
});

describe('version review page', () => {
  const path = `/regulations/versions/${id(2)}`;

  it('opens on the changes, with before and after as plain text (CA7)', async () => {
    signedInWith();
    compared();
    const { user } = renderApp(path);

    expect(await screen.findByText('1 cambiado, 1 nuevo, 1 eliminado, 1 sin cambios')).toBeTruthy();
    expect(
      screen.getByText(/Se compara con la versión que rige desde el 9 de diciembre de 2026/),
    ).toBeTruthy();
    const changed = within(screen.getByRole('region', { name: 'Artículo 12' }));
    expect(changed.getByText('Texto anterior')).toBeTruthy();
    expect(changed.getByText('<b>Texto nuevo</b>')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Cierre' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Artículo 1' })).toBeNull();

    await user.selectOptions(screen.getByLabelText('Mostrar'), 'Todo el texto');

    expect(screen.getByRole('region', { name: 'Artículo 1' })).toBeTruthy();
  });

  it('approves with a date and a reason after the warning, and goes back (CA7)', async () => {
    signedInWith();
    compared();
    sourcesRespond([law()]);
    const sent = accept('put', '/versions/:versionId/approval', 200, {
      versionId: id(2),
      sourceCode: 'LEY-87-1993',
      effectiveFrom: '2027-01-01',
    });
    const { user, router } = renderApp(path);

    await user.click(await screen.findByRole('button', { name: 'Aprobar' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Aprobar Ley 87 de 1993' }));
    expect(dialog.getByText(/no se puede deshacer.*todas las entidades/)).toBeTruthy();
    await user.type(dialog.getByLabelText('Rige desde'), '2027-01-01');
    await user.type(dialog.getByLabelText('Motivo'), 'Modificada por la Ley 3');
    await user.click(dialog.getByRole('button', { name: 'Aprobar versión' }));

    await card('Ley 87 de 1993');
    expect(router.state.location.pathname).toBe('/regulations');
    expect(screen.getByText(/Falta recalibrar la búsqueda: avisa al equipo técnico/)).toBeTruthy();
    expect(sent).toMatchObject([
      {
        path: `/versions/${id(2)}/approval`,
        body: { effectiveFrom: '2027-01-01', note: 'Modificada por la Ley 3' },
      },
    ]);
  });

  it('dismisses with a reason (CA8)', async () => {
    signedInWith();
    compared();
    sourcesRespond([law()]);
    const sent = accept('put', '/versions/:versionId/dismissal', 200, {
      versionId: id(2),
      sourceCode: 'LEY-87-1993',
    });
    const { user } = renderApp(path);

    await user.click(await screen.findByRole('button', { name: 'Descartar' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Descartar Ley 87 de 1993' }));
    await user.type(dialog.getByLabelText('Motivo'), 'Mal leída');
    await user.click(dialog.getByRole('button', { name: 'Descartar versión' }));

    await card('Ley 87 de 1993');
    expect(sent).toMatchObject([
      { path: `/versions/${id(2)}/dismissal`, body: { note: 'Mal leída' } },
    ]);
  });

  it('explains in the dialog why an approval was refused', async () => {
    signedInWith();
    compared();
    server.use(
      http.put(`${base}/versions/:versionId/approval`, () =>
        problem(409, 'effective_from_not_after_current'),
      ),
    );
    const { user } = renderApp(path);

    await user.click(await screen.findByRole('button', { name: 'Aprobar' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Rige desde'), '2020-01-01');
    await user.type(dialog.getByLabelText('Motivo'), 'x');
    await user.click(dialog.getByRole('button', { name: 'Aprobar versión' }));

    expect(
      await dialog.findByText(/posterior a la última aprobación o retiro de esta norma/),
    ).toBeTruthy();
  });

  it.each([
    ['approved', 'Esta versión ya está aprobada.'],
    ['dismissed', 'Esta versión se descartó.'],
  ] as const)('offers no decision on a version already %s', async (status, message) => {
    signedInWith();
    compared({ ...comparison, version: { ...comparison.version, status } });
    renderApp(path);

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Aprobar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Descartar' })).toBeNull();
  });

  it('says that everything is new in a first version', async () => {
    signedInWith();
    const { source, version, units } = comparison;
    const preamble = {
      unit: { kind: 'section' as const, section: 'preamble' as const },
      change: 'added' as const,
      after: 'El Congreso de Colombia',
    };
    compared({ source, version, units: [preamble, ...units] });
    renderApp(path);
    expect(await screen.findByText(/no tiene otra versión aprobada/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Preámbulo' }).textContent).toContain(
      'El Congreso de Colombia',
    );
  });

  it('says which articles it loads and which ones the version in force had (CA8)', async () => {
    signedInWith();
    compared();
    renderApp(path);

    expect(
      await screen.findByText('Artículos cargados: 12, 13. La versión vigente: norma completa.'),
    ).toBeTruthy();
  });

  it('is closed to a head of control, who has the module but not the corpus (CA2)', async () => {
    signedInWith(['regulations:access', 'regulations:request:read'], ['regulations']);
    renderApp(path);

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
  });

  it('says when the version does not exist', async () => {
    signedInWith();
    server.use(http.get(`${base}/versions/:versionId/comparison`, () => problem(404, 'not_found')));
    renderApp(path);

    expect(await screen.findByText('No encontramos esta versión.')).toBeTruthy();
  });
});
