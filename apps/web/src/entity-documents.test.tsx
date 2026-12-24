import type { ActorDto } from '@app/platform/contracts';
import type { DocumentEventDto, EntityDocumentDto } from '@app/regulations/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const base = '/api/regulations/documents';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;
const headCapabilities = [
  'regulations:access',
  'regulations:document:read',
  'regulations:document:register',
  'regulations:document:retire',
  'regulations:document:annul',
];

type VersionEvent = Extract<DocumentEventDto, { type: 'version' }>;
const version = (overrides: Partial<VersionEvent> = {}): VersionEvent => ({
  type: 'version',
  id: id(1),
  date: '2024-09-09',
  officialVersion: '09',
  sourceFile: 'PR-EM-01.pdf',
  pageCount: 16,
  sectionCount: 54,
  effective: true,
  signedBy: 'Marta Jefe',
  note: 'Carga inicial',
  annullable: true,
  annulment: null,
  ...overrides,
});
const retirement: DocumentEventDto = {
  type: 'retirement',
  id: id(2),
  date: '2026-12-01',
  signedBy: 'Marta Jefe',
  note: 'Reemplazado',
  annullable: true,
  annulment: null,
};
const document = (overrides: Partial<EntityDocumentDto> = {}): EntityDocumentDto => ({
  code: 'PR-EM-01',
  title: 'Procedimiento de auditorías internas',
  kind: 'procedure',
  status: 'effective',
  retirable: true,
  events: [version()],
  ...overrides,
});

const problem = (status: number, code: string, extensions: object = {}) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, ...extensions },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function setup(options: { lists?: EntityDocumentDto[][]; capabilities?: string[] } = {}) {
  const { lists = [[]], capabilities = headCapabilities } = options;
  const actor: ActorDto = {
    userId: id(8),
    entityId: id(9),
    displayName: 'Marta Jefe',
    capabilities,
    modules: ['regulations'],
  };
  const listed = vi.fn();
  const sent: unknown[] = [];
  server.use(
    http.get('/api/me', () => HttpResponse.json(actor)),
    http.get('/api/regulations', () => HttpResponse.json({ regulations: [] })),
    http.get(base, () => {
      const documents = lists[Math.min(listed.mock.calls.length, lists.length - 1)];
      listed();
      return HttpResponse.json({ documents });
    }),
    http.post(base, async ({ request }) => {
      sent.push({
        query: Object.fromEntries(new URL(request.url).searchParams),
        type: request.headers.get('content-type'),
        keyed: uuidPattern.test(request.headers.get('idempotency-key') ?? ''),
        body: await request.text(),
      });
      return HttpResponse.json(
        { status: 'created', versionId: id(1), pageCount: 16, sectionCount: 54 },
        { status: 201 },
      );
    }),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: ['/regulations'] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { user: userEvent.setup({ applyAccept: false }), listed, sent };
}

const newForm = async () =>
  within(await screen.findByRole('form', { name: 'Registrar un documento' }));
const card = async () =>
  within(
    await screen.findByRole('region', { name: 'PR-EM-01 · Procedimiento de auditorías internas' }),
  );
const pdf = (name = 'PR-EM-01.pdf') => new File(['%PDF-1.7'], name, { type: '' });

type User = ReturnType<typeof setup>['user'];
// Pasted, not typed: letter by letter, a whole form nears the time limit of a test.
async function write(user: User, input: HTMLElement, text: string) {
  await user.click(input);
  await user.paste(text);
}
async function fillNew(user: User, file = pdf()) {
  const form = await newForm();
  await write(user, form.getByLabelText('Código'), 'PR-EM-01');
  await write(user, form.getByLabelText('Título'), 'Procedimiento de auditorías internas');
  await user.selectOptions(form.getByLabelText('Tipo'), 'Procedimiento');
  await write(user, form.getByLabelText('Versión'), '09');
  await user.type(form.getByLabelText('Rige desde'), '2024-09-09');
  await write(user, form.getByLabelText('Motivo'), 'Carga inicial');
  await user.upload(form.getByLabelText('Archivo PDF'), file);
  return form;
}
const submit = { name: 'Registrar documento' };

describe('documents of the entity, for its head of control', () => {
  it('registers a PDF and tells the pages and sections read (CA8)', async () => {
    const { user, sent, listed } = setup({ lists: [[], [document()]] });
    const form = await fillNew(user);

    await user.click(form.getByRole('button', submit));

    expect(await form.findByText(/Se leyeron 16 páginas y 54 secciones/)).toBeTruthy();
    expect((await card()).getByText(/Versión 09/)).toBeTruthy();
    expect(listed).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([
      {
        query: {
          code: 'PR-EM-01',
          title: 'Procedimiento de auditorías internas',
          kind: 'procedure',
          officialVersion: '09',
          effectiveFrom: '2024-09-09',
          note: 'Carga inicial',
          fileName: 'PR-EM-01.pdf',
        },
        type: 'application/pdf',
        keyed: true,
        body: '%PDF-1.7',
      },
    ]);
    expect(form.getByLabelText<HTMLInputElement>('Código').value).toBe('');
  });

  it('warns that reading may take a minute, and says when the text did not change', async () => {
    const { user } = setup();
    let answer = () => {};
    server.use(
      http.post(base, async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return HttpResponse.json(
          { status: 'unchanged', versionId: id(1), pageCount: 16, sectionCount: 54 },
          { status: 201 },
        );
      }),
    );
    const form = await fillNew(user);
    await user.click(form.getByRole('button', submit));

    expect(await form.findByText(/puede tardar un minuto/)).toBeTruthy();
    expect(form.getByRole<HTMLButtonElement>('button', submit).disabled).toBe(true);
    await vi.waitFor(() => {
      answer();
      expect(form.queryByText(/puede tardar un minuto/)).toBeNull();
    });
    expect(form.getByText(/El texto es el mismo que ya rige/)).toBeTruthy();
  });

  it('prepares a new version of a document', async () => {
    const { user, sent } = setup({ lists: [[document()]] });
    const region = await card();

    await user.click(region.getByRole('button', { name: 'Nueva versión' }));
    const form = within(region.getByRole('form', { name: 'Nueva versión de PR-EM-01' }));
    expect(form.queryByLabelText('Título')).toBeNull();
    await user.type(form.getByLabelText('Versión'), '10');
    await user.type(form.getByLabelText('Rige desde'), '2027-01-01');
    await user.type(form.getByLabelText('Motivo'), 'Actualización');
    await user.upload(form.getByLabelText('Archivo PDF'), pdf());
    await user.click(form.getByRole('button', submit));

    await vi.waitFor(() => {
      expect(sent).toMatchObject([
        {
          query: {
            code: 'PR-EM-01',
            title: 'Procedimiento de auditorías internas',
            kind: 'procedure',
            officialVersion: '10',
          },
        },
      ]);
    });
  });

  it.each(['foto.png', 'informe.docx', 'informe.pdf.exe'])(
    'refuses %s before sending anything (CA13)',
    async (name) => {
      const { user, sent } = setup();
      const form = await fillNew(user, pdf(name));

      expect(form.getByText('Elige un archivo .pdf.')).toBeTruthy();
      expect(form.getByRole<HTMLButtonElement>('button', submit).disabled).toBe(true);
      expect(sent).toEqual([]);
    },
  );

  it.each([
    [400, 'document_unreadable', { reason: 'no_text' }, /parece escaneado/],
    [400, 'document_unreadable', { reason: 'encrypted' }, /tiene contraseña/],
    [400, 'document_unreadable', { reason: 'not_a_pdf' }, /no es un PDF/],
    [400, 'document_unreadable', { reason: 'too_many_pages' }, /demasiadas páginas/],
    [400, 'document_unreadable', {}, /no se pudo leer/],
    [400, 'no_sections', {}, /títulos/],
    [400, 'validation_failed', {}, /Revisa los datos/],
    [409, 'document_conflict', {}, /otro título o tipo/],
    [409, 'effective_from_not_after_current', {}, /posterior a la última versión o retiro/],
    [413, 'payload_too_large', {}, /20 MB/],
    [503, 'embedding_unavailable', {}, /no respondió/],
    [503, 'service_limit_reached', {}, /No se guardó nada\. Comunícate con soporte/],
    [503, 'time_limit_exceeded', {}, /tardó demasiado/],
    [503, 'reader_busy', {}, /leyendo otro archivo/],
    [429, 'rate_limited', {}, /Demasiadas solicitudes/],
  ])('explains %i %s %o', async (status, code, extensions, message) => {
    const { user } = setup();
    server.use(http.post(base, () => problem(status, code, extensions)));
    const form = await fillNew(user);

    await user.click(form.getByRole('button', submit));

    expect(await form.findByText(message)).toBeTruthy();
    expect(form.getByLabelText<HTMLInputElement>('Versión').value).toBe('09');
  });

  it('drops the message of the last attempt once a field or the file changes', async () => {
    const { user } = setup({ lists: [[], [document()]] });
    server.use(
      http.post(base, () => problem(409, 'effective_from_not_after_current'), { once: true }),
    );
    const form = await fillNew(user);
    await user.click(form.getByRole('button', submit));
    await form.findByRole('alert');

    fireEvent.change(form.getByLabelText('Rige desde'), { target: { value: '2025-09-09' } });
    await vi.waitFor(() => {
      expect(form.queryByRole('alert')).toBeNull();
    });

    await user.click(form.getByRole('button', submit));
    await form.findByText(/Se leyeron/);
    await user.upload(form.getByLabelText('Archivo PDF'), pdf('otro.pdf'));
    await vi.waitFor(() => {
      expect(form.queryByText(/Se leyeron/)).toBeNull();
    });
  });

  it('retires from a date, with a reason', async () => {
    const { user, listed } = setup({
      lists: [
        [document()],
        [document({ status: 'retired', retirable: false, events: [retirement, version()] })],
      ],
    });
    const received: unknown[] = [];
    server.use(
      http.post(`${base}/:code/retirements`, async ({ request, params }) => {
        received.push([
          params['code'],
          await request.json(),
          uuidPattern.test(request.headers.get('idempotency-key') ?? ''),
        ]);
        return HttpResponse.json(
          { retirementId: id(2), code: 'PR-EM-01', retiredFrom: '2026-12-01' },
          { status: 201 },
        );
      }),
    );

    await user.click((await card()).getByRole('button', { name: 'Retirar' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Retirado desde'), '2026-12-01');
    await user.type(dialog.getByLabelText('Motivo'), 'Reemplazado');
    await user.click(dialog.getByRole('button', { name: 'Retirar documento' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(received).toEqual([
      ['PR-EM-01', { retiredFrom: '2026-12-01', note: 'Reemplazado' }, true],
    ]);
    const region = await card();
    expect(await region.findByText(/Retirado desde el 1 de diciembre de 2026/)).toBeTruthy();
    expect(region.queryByRole('button', { name: 'Retirar' })).toBeNull();
  });

  it('annuls the last version or retirement, saying how the document stays (CA9)', async () => {
    const { user } = setup({
      lists: [
        [document({ status: 'retired', retirable: false, events: [retirement, version()] })],
        [document()],
      ],
    });
    const received: unknown[] = [];
    server.use(
      http.put(`${base}/:type/:eventId/annulment`, async ({ request, params }) => {
        received.push([params['type'], params['eventId'], await request.json()]);
        return HttpResponse.json({ code: 'PR-EM-01' });
      }),
    );
    const annul = async (button: string, warning: RegExp) => {
      await user.click(await (await card()).findByRole('button', { name: button }));
      const dialog = within(await screen.findByRole('dialog'));
      expect(dialog.getByText(warning)).toBeTruthy();
      await user.type(dialog.getByLabelText('Motivo'), 'Error');
      await user.click(dialog.getByRole('button', { name: 'Anular' }));
      await vi.waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    };

    await annul('Anular el retiro', /quedará con la versión 09/);
    await annul('Anular la versión 09', /quedará sin versión vigente/);

    expect(received).toEqual([
      ['retirements', id(2), { note: 'Error' }],
      ['versions', id(1), { note: 'Error' }],
    ]);
  });

  it('shows the whole history, with what was annulled and why, as plain text', async () => {
    setup({
      lists: [
        [
          document({
            status: 'scheduled',
            events: [
              version({
                id: id(3),
                date: '2027-01-01',
                officialVersion: '10',
                effective: false,
                annullable: false,
                annulment: { annulledBy: 'Otro Jefe', note: '<i>equivocado</i>' },
              }),
              version(),
            ],
          }),
        ],
      ],
    });

    const events = (await card()).getAllByRole('listitem').map((l) => l.textContent);
    expect(events[0]).toMatch(/Versión 10.*Anulada por Otro Jefe: <i>equivocado<\/i>/);
    expect(events[1]).toMatch(/Versión 09.*16 páginas, 54 secciones.*Marta Jefe/);
  });

  it('shows the documents although the norms do not load, and the other way round', async () => {
    setup({ lists: [[document()]] });
    server.use(http.get('/api/regulations', () => problem(500, 'internal')));

    expect(await screen.findByText('No se pudieron cargar las normas.')).toBeTruthy();
    expect(await card()).toBeTruthy();
  });

  it('only shows the actions the person may take (CA1)', async () => {
    const { listed } = setup({ capabilities: ['regulations:access'] });

    expect(await screen.findByText('Aún no hay normas vigentes.')).toBeTruthy();
    expect(screen.queryByText('Documentos de tu entidad')).toBeNull();
    expect(listed).not.toHaveBeenCalled();
  });
});
