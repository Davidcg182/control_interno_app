import type {
  ActorDto,
  FormTemplateListDto,
  FormVersionDto,
  InspectedFormDesignDto,
} from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { savedFiles, server } from '@/test/setup';

const base = '/api/form-templates';
const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;
const headCapabilities = [
  'platform:access',
  'platform:form_template:read',
  'platform:form_template:register',
  'platform:form_template:annul',
];

const version = (overrides: Partial<FormVersionDto> = {}): FormVersionDto => ({
  versionId: id(1),
  formVersion: '02',
  title: 'Informe de auditoría',
  effectiveFrom: '2024-09-09',
  status: 'effective',
  annullable: true,
  sourceFile: 'FO-EM-05.docx',
  registeredBy: 'Marta Jefe',
  annulment: null,
  ...overrides,
});
const templates = (...versions: FormVersionDto[]): FormTemplateListDto['formTemplates'] => [
  { code: 'FO-EM-05', title: 'Informe de auditoría', versions },
];
const inspected: InspectedFormDesignDto = {
  fields: [
    { name: 'auditTitle', kind: 'text', path: 'auditTitle', choosable: false },
    {
      name: 'findings',
      kind: 'list',
      path: 'findings',
      choosable: true,
      fields: [
        { name: 'title', kind: 'text', path: 'findings.title', choosable: false },
        { name: 'photos', kind: 'photos', path: 'findings.photos', choosable: false },
      ],
    },
    { name: 'notes', kind: 'condition', path: 'notes', choosable: true },
  ],
  comparison: null,
  knownFields: null,
};

const problem = (status: number, code: string, extensions: object = {}) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, ...extensions },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function setup(
  options: {
    lists?: FormTemplateListDto['formTemplates'][];
    capabilities?: string[];
    inspection?: InspectedFormDesignDto;
    baseForms?: FormTemplateListDto['baseForms'];
  } = {},
) {
  const { lists = [[]], capabilities = headCapabilities, inspection = inspected } = options;
  const { baseForms = [] } = options;
  const actor: ActorDto = {
    userId: id(8),
    entityId: id(9),
    displayName: 'Marta Jefe',
    capabilities,
    modules: ['audits', 'platform', 'regulations'],
  };
  const listed = vi.fn();
  const inspections: { query: object; type: string | null }[] = [];
  const registrations: { query: object; type: string | null; key: string | null; body: string }[] =
    [];
  server.use(
    http.get('/api/me', () => HttpResponse.json(actor)),
    http.get(base, () => {
      const formTemplates = lists[Math.min(listed.mock.calls.length, lists.length - 1)];
      listed();
      return HttpResponse.json({ formTemplates, baseForms });
    }),
    http.post(`${base}/inspections`, ({ request }) => {
      inspections.push({
        query: Object.fromEntries(new URL(request.url).searchParams),
        type: request.headers.get('content-type'),
      });
      return HttpResponse.json(inspection);
    }),
    http.post(base, async ({ request }) => {
      registrations.push({
        query: Object.fromEntries(new URL(request.url).searchParams),
        type: request.headers.get('content-type'),
        key: request.headers.get('idempotency-key'),
        body: await request.text(),
      });
      return HttpResponse.json(
        { versionId: id(2), code: 'FO-EM-05', formVersion: '03', effectiveFrom: '2027-01-01' },
        { status: 201 },
      );
    }),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: ['/form-templates'] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  // Without accept, as when the person picks "All files" in the dialog of the system.
  return {
    user: userEvent.setup({ applyAccept: false }),
    listed,
    inspections,
    registrations,
  };
}

const newForm = async () => within(await screen.findByRole('form', { name: 'Subir un formato' }));
const template = async (name = 'FO-EM-05 · Informe de auditoría') =>
  within(await screen.findByRole('region', { name }));
// A computer without Word leaves the type of the file empty.
const design = (name = 'FO-EM-05.docx') => new File(['docx'], name, { type: '' });

type User = ReturnType<typeof setup>['user'];
// Pasted, not typed: letter by letter, a whole form nears the time limit of a test.
async function write(user: User, input: HTMLElement, text: string) {
  await user.click(input);
  await user.paste(text);
}
async function fillNew(user: User, file = design(), code = 'FO-EM-05') {
  const form = await newForm();
  await write(user, form.getByLabelText('Código'), code);
  await write(user, form.getByLabelText('Título'), 'Informe de auditoría');
  await write(user, form.getByLabelText('Versión'), '03');
  await user.type(form.getByLabelText('Rige desde'), '2027-01-01');
  await user.upload(form.getByLabelText('Archivo de Word (.docx)'), file);
  return form;
}

describe('forms page of the head of control', () => {
  it('is in the menu only of who may read the forms (CA1)', async () => {
    setup();
    const nav = within(await screen.findByRole('navigation', { name: 'Módulos' }));
    expect(nav.getAllByRole('link').map((l) => l.textContent)).toEqual([
      'Auditorías',
      'Equipo',
      'Formatos',
      'Normas',
    ]);
  });

  it('is closed to who may not read the forms', async () => {
    const { listed } = setup({ capabilities: ['platform:access'] });

    expect(await screen.findByText('Sin acceso')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Formatos' })).toBeNull();
    expect(listed).not.toHaveBeenCalled();
  });

  it('shows what is effective, scheduled and annulled of each form (CA6)', async () => {
    setup({
      lists: [
        templates(
          version({
            versionId: id(3),
            formVersion: '04',
            effectiveFrom: '2027-01-01',
            status: 'scheduled',
          }),
          version({
            versionId: id(2),
            formVersion: '03',
            effectiveFrom: '2026-01-01',
            status: 'annulled',
            annullable: false,
            annulment: { annulledBy: 'Otro Jefe', note: '<b>Archivo equivocado</b>' },
          }),
          version({ annullable: false }),
        ),
      ],
    });

    const form = await template();
    const [scheduled, annulled, effective] = form.getAllByRole('listitem');
    expect(scheduled?.textContent).toMatch(/Versión 04.*Programada.*1 de enero de 2027/);
    expect(annulled?.textContent).toMatch(
      /Versión 03.*Anulada.*Otro Jefe.*<b>Archivo equivocado<\/b>/,
    );
    expect(effective?.textContent).toMatch(/Versión 02.*Vigente.*9 de septiembre de 2024/);
    expect(form.getAllByRole('button', { name: /^Anular/ })).toHaveLength(1);
  });

  it('shows the fields of the chosen file and lets a section be optional (CA4)', async () => {
    const { user, inspections, registrations, listed } = setup({
      lists: [[], templates(version())],
    });
    const form = await fillNew(user);

    const fields = within(await form.findByRole('list', { name: 'Campos del formato' }));
    expect(fields.getByText('auditTitle').closest('li')?.textContent).toMatch(/Texto/);
    expect(fields.getByText('photos').closest('li')?.textContent).toMatch(/Fotos/);
    const findings = fields.getByRole<HTMLInputElement>('checkbox', {
      name: 'findings es opcional',
    });
    expect(findings.checked).toBe(false);
    await user.click(findings);
    // At once: waiting for the answer would look like a lost click.
    expect(findings.checked).toBe(true);

    await vi.waitFor(() => {
      expect(inspections).toEqual([
        { query: { code: 'FO-EM-05', fileName: 'FO-EM-05.docx' }, type: docxType },
        {
          query: {
            code: 'FO-EM-05',
            fileName: 'FO-EM-05.docx',
            optionalSections: 'findings,notes',
          },
          type: docxType,
        },
      ]);
    });
    expect(registrations).toEqual([]);

    await user.click(await form.findByRole('button', { name: 'Registrar versión' }));

    expect(await template()).toBeTruthy();
    expect(listed).toHaveBeenCalledTimes(2);
    expect(registrations).toEqual([
      {
        query: {
          code: 'FO-EM-05',
          formVersion: '03',
          title: 'Informe de auditoría',
          effectiveFrom: '2027-01-01',
          fileName: 'FO-EM-05.docx',
          // What the screen was showing.
          optionalSections: 'findings,notes',
        },
        type: docxType,
        key: expect.stringMatching(uuidPattern) as string,
        body: 'docx',
      },
    ]);
  });

  it('prepares a new version and tells what changes from the last one (CA4)', async () => {
    const { user } = setup({
      lists: [templates(version())],
      inspection: {
        ...inspected,
        comparison: {
          formVersion: '02',
          added: ['notes'],
          removed: ['oldField'],
          changed: [{ path: 'findings', from: 'condition', to: 'list' }],
        },
      },
    });
    const card = await template();

    await user.click(card.getByRole('button', { name: 'Nueva versión' }));
    const form = within(card.getByRole('form', { name: 'Nueva versión de FO-EM-05' }));
    expect(form.queryByLabelText('Código')).toBeNull();
    expect(form.getByLabelText<HTMLInputElement>('Título').value).toBe('Informe de auditoría');
    await user.upload(form.getByLabelText('Archivo de Word (.docx)'), design());

    const changes = await form.findByRole('list', { name: 'Cambios frente a la versión 02' });
    expect(
      within(changes)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual([
      'Nuevo: notes',
      'Ya no está: oldField',
      'Cambia: findings, de sección opcional a lista que se repite',
    ]);
  });

  it.each(['foto.png', 'informe.doc', 'informe.docx.exe', 'datos.xlsx'])(
    'refuses %s before sending anything (CA13)',
    async (name) => {
      const { user, inspections } = setup();
      const form = await fillNew(user, design(name));

      expect(await form.findByText('Elige un archivo .docx.')).toBeTruthy();
      expect(
        form.getByRole<HTMLButtonElement>('button', { name: 'Registrar versión' }).disabled,
      ).toBe(true);
      expect(inspections).toEqual([]);
    },
  );

  it('drops the refusal of the last attempt once a field, a section or the file changes', async () => {
    const { user } = setup();
    server.use(http.post(base, () => problem(409, 'duplicate_effective_date')));
    const form = await fillNew(user);
    const refused = async () => {
      await form.findByRole('list', { name: 'Campos del formato' });
      await user.click(form.getByRole('button', { name: 'Registrar versión' }));
      await form.findByText(/Otra versión ya rige/);
    };

    await refused();
    fireEvent.change(form.getByLabelText('Rige desde'), { target: { value: '2027-02-01' } });
    await vi.waitFor(() => {
      expect(form.queryByRole('alert')).toBeNull();
    });
    await refused();
    await user.click(form.getByRole('checkbox', { name: 'findings es opcional' }));
    await vi.waitFor(() => {
      expect(form.queryByRole('alert')).toBeNull();
    });
    await refused();
    await user.upload(form.getByLabelText('Archivo de Word (.docx)'), design('otro.docx'));
    await vi.waitFor(() => {
      expect(form.queryByText(/Otra versión ya rige/)).toBeNull();
    });
  });

  it('says what to correct in the tags of the file (CA5)', async () => {
    const { user } = setup();
    server.use(
      http.post(`${base}/inspections`, () =>
        problem(400, 'invalid_template', {
          issues: [
            { type: 'invalid_field_name', path: 'Título' },
            { type: 'kind_conflict', path: 'findings' },
            { type: 'syntax', id: 'unclosed_loop', path: 'notes' },
            { type: 'no_tags' },
          ],
        }),
      ),
    );
    const form = await fillNew(user);

    const alert = within(await form.findByRole('alert'));
    expect(alert.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'El nombre «Título» no es válido: empieza con minúscula y usa solo letras sin tildes y números.',
      '«findings» se usa como dos tipos de campo distintos. Usa un nombre para cada uno.',
      'Hay un marcador mal escrito cerca de «notes»: revisa las llaves y que cada sección se cierre.',
      'El archivo no tiene marcadores, por ejemplo {titulo}.',
    ]);
  });

  it.each([
    [400, 'not_a_docx', /no se pudo leer como .docx/],
    [400, 'macro_enabled', /tiene macros/],
    [400, 'external_content', /plantilla adjunta/],
    [400, 'unsupported_file_extension', /Elige un archivo .docx/],
    [413, 'payload_too_large', /demasiado grande/],
    [503, 'reader_busy', /leyendo otro archivo/],
    [429, 'rate_limited', /Demasiadas solicitudes/],
  ])('explains %i %s when reading the file', async (status, code, message) => {
    const { user } = setup();
    server.use(http.post(`${base}/inspections`, () => problem(status, code)));

    expect(await (await fillNew(user)).findByText(message)).toBeTruthy();
  });

  it.each([
    [409, 'duplicate_version', /ya está registrada/],
    [409, 'duplicate_effective_date', /Otra versión ya rige desde esa fecha/],
    [400, 'validation_failed', /Revisa los datos/],
  ])('explains %i %s when registering, keeping what was typed', async (status, code, message) => {
    const { user } = setup();
    server.use(http.post(base, () => problem(status, code)));
    const form = await fillNew(user);
    await form.findByRole('list', { name: 'Campos del formato' });

    await user.click(form.getByRole('button', { name: 'Registrar versión' }));

    expect(await form.findByText(message)).toBeTruthy();
    expect(form.getByLabelText<HTMLInputElement>('Versión').value).toBe('03');
  });

  it('annuls with a reason, saying which version stays (CA7)', async () => {
    const last = version({ versionId: id(2), formVersion: '03', effectiveFrom: '2026-01-01' });
    const previous = version({ status: 'superseded', annullable: false });
    const { user, listed } = setup({ lists: [templates(last, previous), templates(version())] });
    const received: unknown[] = [];
    server.use(
      http.put(`${base}/versions/:versionId/annulment`, async ({ request, params }) => {
        received.push([params['versionId'], await request.json()]);
        return HttpResponse.json({ versionId: id(2), code: 'FO-EM-05' });
      }),
    );

    await user.click((await template()).getByRole('button', { name: 'Anular la versión 03' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Quedará rigiendo la versión 02/)).toBeTruthy();
    await user.type(dialog.getByLabelText('Motivo'), 'Archivo equivocado');
    await user.click(dialog.getByRole('button', { name: 'Anular versión' }));

    await vi.waitFor(() => {
      expect(listed).toHaveBeenCalledTimes(2);
    });
    expect(received).toEqual([[id(2), { note: 'Archivo equivocado' }]]);
  });

  it('warns that no version stays, and explains a refused annulment', async () => {
    const { user } = setup({ lists: [templates(version())] });
    server.use(http.put(`${base}/versions/:versionId/annulment`, () => problem(409, 'not_latest')));

    await user.click((await template()).getByRole('button', { name: 'Anular la versión 02' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/El formato quedará sin versión vigente/)).toBeTruthy();
    await user.type(dialog.getByLabelText('Motivo'), 'x');
    await user.click(dialog.getByRole('button', { name: 'Anular versión' }));

    expect(await dialog.findByText(/Solo se puede anular la última/)).toBeTruthy();
  });

  it('gives the support code when the forms do not load', async () => {
    setup();
    server.use(
      http.get(base, () =>
        HttpResponse.json(
          { code: 'internal' },
          { status: 500, headers: { 'x-correlation-id': 'req-123' } },
        ),
      ),
    );

    expect(await screen.findByText(/req-123/)).toBeTruthy();
  });
});

describe('a form the app fills', () => {
  const baseForms = [{ code: 'FO-EM-03', title: 'Plan de auditoría' }];

  it('downloads its base design to start from', async () => {
    const saved = savedFiles();
    const { user } = setup({ baseForms });
    server.use(
      http.get(`${base}/base/FO-EM-03`, () =>
        HttpResponse.arrayBuffer(new TextEncoder().encode('base').buffer),
      ),
    );
    const section = within(await screen.findByRole('region', { name: 'Formatos base' }));

    await user.click(
      section.getByRole('button', {
        name: 'Descargar formato base de FO-EM-03 · Plan de auditoría',
      }),
    );

    await vi.waitFor(() => {
      expect(saved.map((file) => file.name)).toEqual(['FO-EM-03 - formato base.docx']);
    });
  });

  it('says so when the base design does not download', async () => {
    const { user } = setup({ baseForms });
    server.use(http.get(`${base}/base/FO-EM-03`, () => problem(500, 'internal_error')));

    await user.click(await screen.findByRole('button', { name: /^Descargar formato base/ }));

    expect(await screen.findByText(/No se pudo completar la acción/)).toBeTruthy();
  });

  it('names what the file lacks and lets it be registered (CA6)', async () => {
    const { user } = setup({
      inspection: {
        ...inspected,
        knownFields: { unknown: [], mismatched: [], missing: ['scope', 'agenda.place', 'other'] },
      },
    });
    const form = await fillNew(user, design(), 'FO-EM-03');

    expect(
      await form.findByText('Este formato no incluye: Alcance, Agenda: lugar, other.'),
    ).toBeTruthy();
    expect(
      form.getByRole<HTMLButtonElement>('button', { name: 'Registrar versión' }).disabled,
    ).toBe(false);
  });

  it('names them as the form they belong to does (F2-01)', async () => {
    const missing = ['criteria', 'planItems', 'actItems.finding'];
    const { user } = setup({
      inspection: { ...inspected, knownFields: { unknown: [], mismatched: [], missing } },
    });
    const form = await fillNew(user, design(), 'FO-EM-04');

    expect(
      await form.findByText('Este formato no incluye: Criterios, Planear, Actuar: hallazgo.'),
    ).toBeTruthy();
  });

  it('refuses the tags it does not know or that are of another kind (CA6)', async () => {
    const { user } = setup({
      inspection: {
        ...inspected,
        knownFields: {
          unknown: ['alcance'],
          mismatched: [{ path: 'agenda', expected: 'list', found: 'text' }],
          missing: [],
        },
      },
    });
    const form = await fillNew(user);

    const alert = within(await form.findByRole('alert'));
    expect(alert.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      '«alcance» no es un campo de este formato. Mira los nombres en el formato base.',
      '«agenda» debe ser lista que se repite y está como texto.',
    ]);
    expect(
      form.getByRole<HTMLButtonElement>('button', { name: 'Registrar versión' }).disabled,
    ).toBe(true);
  });

  it('explains the same refusals when they come from registering', async () => {
    const { user } = setup();
    server.use(
      http.post(base, () =>
        problem(400, 'invalid_template', {
          issues: [
            { type: 'unknown_field', path: 'alcance' },
            { type: 'wrong_kind', path: 'agenda' },
          ],
        }),
      ),
    );
    const form = await fillNew(user);
    await form.findByRole('list', { name: 'Campos del formato' });

    await user.click(form.getByRole('button', { name: 'Registrar versión' }));

    expect(
      within(await form.findByRole('alert'))
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual([
      '«alcance» no es un campo de este formato. Mira los nombres en el formato base.',
      '«agenda» no es del tipo que este formato espera. Mira cómo está en el formato base.',
    ]);
  });
});
