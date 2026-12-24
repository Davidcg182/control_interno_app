import type { ActorDto } from '@app/platform/contracts';
import type { EntityRegulationRequestDto, RegulationInForceDto } from '@app/regulations/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const base = '/api/regulations';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;
const headCapabilities = [
  'regulations:access',
  'regulations:request:create',
  'regulations:request:read',
];

const law: RegulationInForceDto = {
  code: 'LEY-87-1993',
  title: 'Ley 87 de 1993',
  kind: 'law',
  url: 'https://cancilleria.gov.co/ley_0087_1993.htm',
  articlePrefixes: ['5', '12'],
  effectiveFrom: '2026-12-09',
};
const guide: RegulationInForceDto = {
  code: 'GUIA-AUD-DAFP',
  title: 'Guía del DAFP',
  kind: 'guide',
  url: 'https://www.funcionpublica.gov.co/guias',
  articlePrefixes: [],
  effectiveFrom: '2026-12-01',
  officialVersion: '5',
};
const request = (
  overrides: Partial<EntityRegulationRequestDto> = {},
): EntityRegulationRequestDto => ({
  id: id(1),
  kind: 'include',
  norm: 'Ley 909 de 2004',
  articlePrefixes: [],
  reason: 'Auditoría de Talento Humano',
  requestedAt: '2026-12-23T15:00:00.000Z',
  status: 'pending',
  ...overrides,
});

const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function setup(
  options: {
    requests?: EntityRegulationRequestDto[][];
    capabilities?: string[];
  } = {},
) {
  const { requests = [[]], capabilities = headCapabilities } = options;
  const actor: ActorDto = {
    userId: id(8),
    entityId: id(9),
    displayName: 'Marta Jefe',
    capabilities,
    modules: ['audits', 'platform', 'regulations'],
  };
  const listed = vi.fn();
  const sent: { key: string | null; body: unknown }[] = [];
  server.use(
    http.get('/api/me', () => HttpResponse.json(actor)),
    http.get(base, () => HttpResponse.json({ regulations: [guide, law] })),
    http.get(`${base}/requests`, () => {
      const answer = requests[Math.min(listed.mock.calls.length, requests.length - 1)];
      listed();
      return HttpResponse.json({ requests: answer });
    }),
    http.post(`${base}/requests`, async ({ request: received }) => {
      sent.push({
        key: received.headers.get('idempotency-key'),
        body: await received.json(),
      });
      return HttpResponse.json({ requestId: id(2) }, { status: 201 });
    }),
  );
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: ['/regulations'] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { user: userEvent.setup(), listed, sent };
}

// The first page of the file also loads its modules, which can take over a second.
const firstLoad = { timeout: 5_000 };
const form = async () =>
  within(await screen.findByRole('form', { name: 'Solicitar un cambio' }, firstLoad));
const item = async (name: string) =>
  within(await screen.findByRole('listitem', { name }, firstLoad));

describe('norms page of the head of control', () => {
  it('shows the norms in force, their articles and since when, and nothing of the operator (CA1)', async () => {
    setup();

    const inForce = await item('Ley 87 de 1993');
    expect(inForce.getByText(/Artículos cargados: 5, 12/)).toBeTruthy();
    expect(inForce.getByText(/Vigente desde el 9 de diciembre de 2026/)).toBeTruthy();
    expect(inForce.getByRole('link', { name: 'Página oficial' }).getAttribute('href')).toBe(
      law.url,
    );
    expect((await item('Guía del DAFP')).getByText(/Versión 5/)).toBeTruthy();
    expect(screen.queryByText('Por revisar')).toBeNull();
    expect(screen.queryByRole('form', { name: 'Registrar norma' })).toBeNull();
  });

  it('asks to include a norm by its name (CA3)', async () => {
    const { user, sent, listed } = setup({ requests: [[], [request()]] });
    const fields = await form();

    await user.selectOptions(fields.getByLabelText('Qué necesitas'), 'Incluir una norma');
    await user.type(fields.getByLabelText('Nombre de la norma'), 'Ley 909 de 2004');
    await user.type(fields.getByLabelText('Motivo'), 'Auditoría de Talento Humano');
    await user.click(fields.getByRole('button', { name: 'Enviar solicitud' }));

    expect((await item('Ley 909 de 2004')).getByText(/Pendiente/)).toBeTruthy();
    expect(listed).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([
      {
        key: expect.stringMatching(uuidPattern) as string,
        body: { kind: 'include', norm: 'Ley 909 de 2004', reason: 'Auditoría de Talento Humano' },
      },
    ]);
    expect(fields.getByLabelText<HTMLInputElement>('Motivo').value).toBe('');
  });

  it('asks to change the articles of a norm in force, or to remove it', async () => {
    const { user, sent } = setup();
    const fields = await form();

    await user.selectOptions(fields.getByLabelText('Qué necesitas'), 'Cambiar los artículos');
    await user.selectOptions(fields.getByLabelText('Norma'), 'Guía del DAFP');
    expect(fields.queryByLabelText('Artículos (opcional)')).toBeNull();
    await user.selectOptions(fields.getByLabelText('Norma'), 'Ley 87 de 1993');
    await user.type(fields.getByLabelText('Artículos (opcional)'), '5, 12, 13');
    await user.type(fields.getByLabelText('Motivo'), 'Falta el 13');
    await user.click(fields.getByRole('button', { name: 'Enviar solicitud' }));
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });

    await user.selectOptions(fields.getByLabelText('Qué necesitas'), 'Quitar una norma');
    await user.selectOptions(fields.getByLabelText('Norma'), 'Guía del DAFP');
    await user.type(fields.getByLabelText('Motivo'), 'Ya no aplica');
    await user.click(fields.getByRole('button', { name: 'Enviar solicitud' }));
    await vi.waitFor(() => {
      expect(sent).toHaveLength(2);
    });

    expect(sent.map((s) => s.body)).toEqual([
      {
        kind: 'change',
        code: 'LEY-87-1993',
        articlePrefixes: ['5', '12', '13'],
        reason: 'Falta el 13',
      },
      { kind: 'remove', code: 'GUIA-AUD-DAFP', reason: 'Ya no aplica' },
    ]);
  });

  it.each([
    [409, 'regulation_not_in_force', /ya no está vigente/],
    [400, 'validation_failed', /Escribe solo los números/],
    [429, 'rate_limited', /Demasiadas solicitudes/],
  ])('explains %i %s when asking', async (status, code, message) => {
    const { user } = setup();
    server.use(http.post(`${base}/requests`, () => problem(status, code)));
    const fields = await form();

    await user.type(fields.getByLabelText('Nombre de la norma'), 'Ley 909 de 2004');
    await user.type(fields.getByLabelText('Motivo'), 'x');
    await user.click(fields.getByRole('button', { name: 'Enviar solicitud' }));

    expect(await fields.findByText(message)).toBeTruthy();
  });

  it('shows what was answered, and cancels only a pending one (CA5)', async () => {
    const rejected = request({
      id: id(3),
      kind: 'remove',
      norm: 'Ley 87 de 1993, quitar',
      sourceCode: law.code,
      status: 'rejected',
      closedAt: '2026-12-24T15:00:00.000Z',
      response: 'La usan otras entidades',
    });
    const { user } = setup({
      requests: [
        [request(), rejected],
        [request({ status: 'cancelled', closedAt: '2026-12-24T15:00:00.000Z' }), rejected],
      ],
    });
    const cancelled = vi.fn();
    server.use(
      http.put(`${base}/requests/:requestId/cancellation`, ({ params }) => {
        cancelled(params['requestId']);
        return HttpResponse.json({ requestId: id(1), status: 'cancelled' });
      }),
    );

    const answered = await item('Ley 87 de 1993, quitar');
    expect(answered.getByText(/Rechazada/)).toBeTruthy();
    expect(answered.getByText(/La usan otras entidades/)).toBeTruthy();
    expect(answered.queryByRole('button')).toBeNull();
    await user.click((await item('Ley 909 de 2004')).getByRole('button', { name: 'Anular' }));

    expect(await screen.findByText(/Anulada/)).toBeTruthy();
    expect(cancelled).toHaveBeenCalledWith(id(1));
  });

  it('explains and refreshes when the operator answered first (CA6)', async () => {
    const { user } = setup({
      requests: [[request()], [request({ status: 'fulfilled', response: 'Lista' })]],
    });
    server.use(
      http.put(`${base}/requests/:requestId/cancellation`, () => problem(409, 'request_closed')),
    );

    await user.click(await screen.findByRole('button', { name: 'Anular' }));

    expect(await screen.findByText('Esta solicitud ya se cerró.')).toBeTruthy();
    expect(await screen.findByText(/Atendida/)).toBeTruthy();
  });

  it('offers no form to who can only see the norms', async () => {
    setup({ capabilities: ['regulations:access'] });

    await item('Ley 87 de 1993');
    expect(screen.queryByRole('form', { name: 'Solicitar un cambio' })).toBeNull();
    expect(screen.queryByText('Mis solicitudes')).toBeNull();
  });
});
