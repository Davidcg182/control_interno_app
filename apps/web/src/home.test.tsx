import type { AuditOverviewDto } from '@app/audits/contracts';
import type { ActorDto, FormTemplateListDto, TeamDto } from '@app/platform/contracts';
import type {
  EntityRegulationRequestDto,
  PendingRegulationRequestDto,
} from '@app/regulations/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const assistant = ['audits:access', 'audits:audit:read'];
const auditor = [...assistant, 'audits:audit:update'];
const head = [
  ...auditor,
  'audits:audit:read_all',
  'audits:audit:update_all',
  'platform:access',
  'platform:user:read',
  'platform:user:invite',
  'platform:form_template:read',
  'regulations:access',
  'regulations:request:read',
];
const operator = ['operator:access', 'regulations:access', 'regulations:request:resolve'];

type Audit = AuditOverviewDto['audits'][number];
type Member = TeamDto['members'][number];

let ids = 0;
const nextId = () => `0193a5d0-0000-7000-8000-${String(++ids).padStart(12, '0')}`;

const auditOf = (
  title: string,
  { plan, ...changes }: Partial<Omit<Audit, 'plan'>> & { plan?: Partial<Audit['plan']> } = {},
): Audit => ({
  id: nextId(),
  title,
  role: 'lead_auditor',
  leadName: 'Ana Auditora',
  currentStep: 'plan',
  canAct: true,
  ...changes,
  plan: {
    status: 'pending',
    regulationsMissing: false,
    missingBoxes: 0,
    start: null,
    pendingSignatures: [],
    ...plan,
  },
});
const approvedOf = (title: string, pendingSignatures: Audit['plan']['pendingSignatures'] = []) =>
  auditOf(title, { currentStep: 'checklist', plan: { status: 'approved', pendingSignatures } });

const memberOf = (displayName: string, changes: Partial<Member> = {}): Member => ({
  userId: nextId(),
  displayName,
  email: 'persona@entidad.gov.co',
  status: 'invited',
  invitationExpiresAt: '2026-12-20T15:00:00.000Z',
  expired: false,
  roleId: null,
  manageable: true,
  emailStatus: 'sent',
  ...changes,
});

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const requestOf = (
  norm: string,
  changes: Partial<EntityRegulationRequestDto> = {},
): EntityRegulationRequestDto => ({
  id: nextId(),
  kind: 'include',
  norm,
  articlePrefixes: [],
  reason: 'La necesitamos',
  requestedAt: daysAgo(30),
  status: 'pending',
  ...changes,
});
const pendingOf = (entityName: string, entityId = nextId()): PendingRegulationRequestDto => ({
  id: nextId(),
  kind: 'include',
  norm: 'Ley 909 de 2004',
  articlePrefixes: [],
  reason: 'La necesitamos',
  requestedAt: daysAgo(1),
  entityId,
  entityName,
});

const planForm = { code: 'FO-EM-03', title: 'Plan de auditoría' };
const formsWith = (status?: 'effective' | 'annulled'): FormTemplateListDto => ({
  baseForms: [planForm],
  formTemplates: status
    ? [
        {
          ...planForm,
          versions: [
            {
              versionId: nextId(),
              formVersion: '02',
              title: planForm.title,
              effectiveFrom: '2026-01-01',
              status,
              annullable: false,
              sourceFile: null,
              registeredBy: null,
              annulment: null,
            },
          ],
        },
      ]
    : [],
});

const paths = {
  overview: '/api/audit-overview',
  team: '/api/team',
  forms: '/api/form-templates',
  requests: '/api/regulations/requests',
  pending: '/api/operator/regulations/requests',
};
const responds = (path: string, body: object) => {
  server.use(http.get(path, () => HttpResponse.json(body)));
};
const fails = (path: string, correlationId: string) => {
  server.use(
    http.get(path, () =>
      HttpResponse.json(
        { code: 'internal_error' },
        { status: 500, headers: { 'x-correlation-id': correlationId } },
      ),
    ),
  );
};
const overviewIs = (audits: Audit[], truncated = false) => {
  responds(paths.overview, { audits, truncated });
};

// Opens the home and answers which summaries were asked for.
function openHome(capabilities: string[]) {
  const actor: ActorDto = {
    userId: nextId(),
    entityId: nextId(),
    displayName: 'Ana Prueba',
    capabilities,
    modules: capabilities.filter((c) => c.endsWith(':access')).map((c) => c.replace(':access', '')),
  };
  responds('/api/me', actor);
  const asked: string[] = [];
  const onRequest = ({ request }: { request: Request }) => {
    const { pathname } = new URL(request.url);
    if (Object.values(paths).includes(pathname)) asked.push(pathname);
  };
  server.events.removeAllListeners();
  server.events.on('request:start', onRequest);
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: ['/home'] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { asked, router, user: userEvent.setup() };
}

const tasks = () => screen.findByRole('region', { name: 'Por hacer' });
const progress = () => screen.findByRole('region', { name: 'Cómo va' });
const groupIn = (block: HTMLElement, name: string | RegExp) =>
  within(block).findByRole('list', { name });
const textsOf = (list: HTMLElement) =>
  within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent);
const settled = () =>
  vi.waitFor(() => {
    expect(screen.queryByText(/^Cargando/)).toBeNull();
  });

describe('home of the head of control', () => {
  it('separates the plans they lead from the ones of others, with their lead (CA1)', async () => {
    const mine = auditOf('Contratación', { plan: { missingBoxes: 4, regulationsMissing: true } });
    const other = auditOf('Tesorería', { role: null, leadName: 'Luis Pérez' });
    const orphan = auditOf('Almacén', { role: 'auditor', leadName: null });
    overviewIs([mine, other, orphan]);
    openHome(head);

    const own = await groupIn(await tasks(), 'Lideras tú');
    const others = await groupIn(await tasks(), 'A cargo de otro auditor');
    expect(textsOf(own)).toHaveLength(1);
    expect(own.textContent).toContain('Contratación');
    expect(own.textContent).toContain('Faltan las normas');
    expect(own.textContent).toContain('Faltan 4 casillas');
    expect(own.textContent).not.toContain('Líder:');
    expect(textsOf(others)[0]).toContain('Líder: Luis Pérez');
    expect(textsOf(others)[0]).toContain('Completo, sin aprobar');
    expect(textsOf(others)[1]).toContain('Líder sin acceso');
    expect(within(own).getByRole('link', { name: 'Contratación' }).getAttribute('href')).toBe(
      `/audits/${mine.id}/plan`,
    );
  });

  it('tells invitations to fix from the ones that are waiting (CA7)', async () => {
    responds(paths.team, {
      roles: [],
      members: [
        memberOf('Vencida', { expired: true }),
        memberOf('Sin correo', { emailStatus: 'failed' }),
        memberOf('En espera'),
        memberOf('De otro jefe', { expired: true, manageable: false }),
        memberOf('Activa', { status: 'active', emailStatus: null }),
      ],
    });
    openHome(head);

    const toFix = await groupIn(await tasks(), 'Equipo');
    expect(textsOf(toFix)).toEqual([
      expect.stringMatching(/Vencida.*Invitación vencida/),
      expect.stringMatching(/Sin correo.*No se pudo enviar el correo/),
    ]);
    expect(within(toFix).getAllByRole('link')[0]?.getAttribute('href')).toBe('/team');
    const waiting = await groupIn(await progress(), 'Invitaciones sin aceptar');
    expect(textsOf(waiting)).toEqual([
      expect.stringMatching(/En espera.*Invitación pendiente/),
      expect.stringMatching(/De otro jefe.*Invitación vencida/),
    ]);
  });

  it('shows the requests without an answer and the ones of the last 15 days (CA8)', async () => {
    responds(paths.requests, {
      requests: [
        requestOf('Ley 1 de 2001'),
        requestOf('Ley 2 de 2002', {
          status: 'fulfilled',
          closedAt: daysAgo(14),
          response: 'Ya está',
        }),
        requestOf('Ley 3 de 2003', {
          status: 'rejected',
          closedAt: daysAgo(1),
          response: 'Derogada',
        }),
        requestOf('Ley 4 de 2004', { status: 'fulfilled', closedAt: daysAgo(16), response: 'Ya' }),
        requestOf('Ley 5 de 2005', { status: 'cancelled', closedAt: daysAgo(1) }),
      ],
    });
    openHome(head);

    const list = await groupIn(await progress(), 'Solicitudes de normas');
    expect(textsOf(list)).toEqual([
      expect.stringMatching(/Ley 1 de 2001.*Sin respuesta/),
      expect.stringMatching(/Ley 2 de 2002.*Atendida.*Ya está/),
      expect.stringMatching(/Ley 3 de 2003.*Rechazada.*Derogada/),
    ]);
    expect(within(list).getAllByRole('link')[0]?.getAttribute('href')).toBe('/regulations');
  });

  it.each([
    ['no version', undefined],
    ['only an annulled one', 'annulled' as const],
  ])('asks for the official form with %s (CA9)', async (_case, status) => {
    responds(paths.forms, formsWith(status));
    openHome(head);

    const list = await groupIn(await tasks(), 'Formatos');
    expect(list.textContent).toContain('FO-EM-03 · Plan de auditoría');
    expect(within(list).getByRole('link').getAttribute('href')).toBe('/form-templates');
  });

  it('has nothing to do when the form is in force and the plans are signed (CA4, CA11)', async () => {
    responds(paths.forms, formsWith('effective'));
    overviewIs([approvedOf('Contratación')]);
    openHome(head);

    expect(await screen.findByText('Estás al día.')).toBeTruthy();
    expect(within(await tasks()).queryAllByRole('list')).toEqual([]);
    expect((await groupIn(await progress(), /Paso 2 de 6/)).textContent).toContain('Contratación');
  });

  it('shows five of each group until the rest is asked for', async () => {
    overviewIs(Array.from({ length: 8 }, (_, i) => auditOf(`Auditoría ${String(i + 1)}`)));
    const { user } = openHome(head);

    const own = await groupIn(await tasks(), 'Lideras tú');
    expect(textsOf(own)).toHaveLength(5);
    await user.click(
      within(await tasks()).getByRole('button', { name: 'Mostrar los 3 restantes' }),
    );

    expect(textsOf(own)).toHaveLength(8);
    expect(within(await tasks()).queryByRole('button')).toBeNull();
  });

  it('says so when it does not read every audit', async () => {
    overviewIs([auditOf('Contratación')], true);
    openHome(head);

    expect(await screen.findByText(/Solo se cuentan las 1 auditorías más recientes/)).toBeTruthy();
  });
});

describe('the texts of a plan', () => {
  const todayInColombia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format();

  it.each<[string, Partial<Audit['plan']>, RegExp]>([
    ['again', { status: 'to_reapprove' }, /Plan por aprobar de nuevo.*Completo, sin aprobar/],
    ['one box', { missingBoxes: 1 }, /Plan sin aprobar.*Falta 1 casilla/],
    [
      'overdue',
      { start: { date: '2026-12-10', alert: 'overdue' } },
      /Debía empezar el 10 de diciembre de 2026/,
    ],
    ['today', { start: { date: todayInColombia, alert: 'soon' } }, /Empieza hoy/],
    [
      'soon',
      { start: { date: '2099-12-10', alert: 'soon' } },
      /Empieza el 10 de diciembre de 2099/,
    ],
    [
      'one signature',
      { status: 'approved', pendingSignatures: ['process_owner'] },
      /Falta la firma del líder del proceso/,
    ],
    [
      'both signatures',
      { status: 'approved', pendingSignatures: ['lead_auditor', 'process_owner'] },
      /Faltan la firma del auditor líder y la firma del líder del proceso/,
    ],
  ])('say what is pending: %s (CA3, CA4, CA5)', async (_case, plan, text) => {
    overviewIs([auditOf('Contratación', { plan })]);
    openHome(auditor);

    expect((await groupIn(await tasks(), 'Lideras tú')).textContent).toMatch(text);
  });
});

describe('home of an auditor and of an assistant', () => {
  it('has tasks only where they lead, and shows the rest in the progress (CA2)', async () => {
    overviewIs([
      auditOf('Contratación'),
      auditOf('Tesorería', { role: 'auditor', canAct: false }),
      {
        ...approvedOf('Almacén', ['process_owner']),
        role: 'auditor',
        canAct: false,
      },
    ]);
    const { asked } = openHome(auditor);

    expect(textsOf(await groupIn(await tasks(), 'Lideras tú'))).toHaveLength(1);
    expect((await tasks()).textContent).not.toMatch(/Tesorería|Almacén/);
    const planning = await groupIn(await progress(), 'Paso 1 de 6 · Plan de auditoría: 2');
    expect(textsOf(planning)[0]).not.toContain('El plan lo termina el líder');
    expect(textsOf(planning)[1]).toMatch(
      /Tesorería.*Auditor acompañante.*El plan lo termina el líder/,
    );
    const checking = await groupIn(await progress(), 'Paso 2 de 6 · Lista de verificación: 1');
    expect(checking.textContent).not.toContain('El plan lo termina el líder');
    expect(asked).toEqual([paths.overview]);
  });

  it('tells an assistant they are up to date, with their audits (CA2)', async () => {
    const shared = auditOf('Contratación', { role: 'assistant', canAct: false });
    overviewIs([shared]);
    const { asked } = openHome(assistant);

    expect(await screen.findByText('Estás al día.')).toBeTruthy();
    const link = within(await progress()).getByRole('link', { name: 'Contratación' });
    expect(link.getAttribute('href')).toBe(`/audits/${shared.id}`);
    expect(asked).toEqual([paths.overview]);
  });

  it('counts the completed ones only when there is one (CA15)', async () => {
    overviewIs([auditOf('Contratación')]);
    const { router } = openHome(auditor);
    await groupIn(await progress(), /Paso 1 de 6/);
    expect(screen.queryByText(/Completadas/)).toBeNull();

    overviewIs([{ ...approvedOf('Contratación'), currentStep: null }]);
    await router.navigate({ to: '/audits/new' });
    await router.navigate({ to: '/home' });

    expect((await groupIn(await progress(), 'Completadas: 1')).textContent).toContain(
      'Contratación',
    );
  });
});

describe('home of an operator', () => {
  it('says how many requests wait and from which entities (CA10)', async () => {
    const entityId = nextId();
    responds(paths.pending, {
      requests: [
        pendingOf('Alcaldía de Prueba', entityId),
        pendingOf('Otra'),
        pendingOf('Alcaldía de Prueba', entityId),
      ],
    });
    const { asked } = openHome(operator);

    const list = await groupIn(await tasks(), 'Normas');
    expect(list.textContent).toContain('3 solicitudes de normas por responder');
    expect(list.textContent).toContain('Alcaldía de Prueba (2) y Otra (1)');
    expect(within(list).getByRole('link').getAttribute('href')).toBe('/regulations');
    expect(screen.queryByRole('region', { name: 'Cómo va' })).toBeNull();
    expect(asked).toEqual([paths.pending]);
  });
});

describe('what the home asks for', () => {
  it('asks only with the capability, once and not on focus (CA13, CA17)', async () => {
    const { asked } = openHome(head);
    await screen.findByText('Estás al día.');
    const first = [paths.overview, paths.team, paths.forms, paths.requests].sort();
    expect([...asked].sort()).toEqual(first);

    window.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    await delay(50);

    expect([...asked].sort()).toEqual(first);
  });

  it('asks nothing and shows no block without any capability', async () => {
    const { asked } = openHome(['audits:access']);

    expect(await screen.findByRole('heading', { name: 'Inicio' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Por hacer' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Cómo va' })).toBeNull();
    expect(asked).toEqual([]);
  });

  it('is never up to date while something loads (CA11)', async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.get(paths.team, async () => {
        await held;
        return HttpResponse.json({ members: [], roles: [] });
      }),
    );
    openHome(head);

    expect(await within(await tasks()).findByText('Cargando…')).toBeTruthy();
    await delay(50);
    expect(screen.queryByText('Estás al día.')).toBeNull();
    answer();
    expect(await screen.findByText('Estás al día.')).toBeTruthy();
  });

  it.each([
    [paths.overview, 'No se pudieron cargar las auditorías.'],
    [paths.team, 'No se pudo cargar el equipo.'],
    [paths.forms, 'No se pudieron cargar los formatos.'],
    [paths.requests, 'No se pudieron cargar las solicitudes de normas.'],
  ])('shows the rest when %s fails, and is not up to date (CA11, CA12)', async (path, title) => {
    fails(path, 'corr-12345678');
    openHome(head);

    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByText('Código para soporte: corr-12345678')).toBeTruthy();
    await settled();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByText('Estás al día.')).toBeNull();
  });

  it('still shows the tasks of the others when one fails (CA12)', async () => {
    fails(paths.team, 'corr-12345678');
    overviewIs([auditOf('Contratación')]);
    openHome(head);

    expect(await screen.findByText('No se pudo cargar el equipo.')).toBeTruthy();
    expect(await groupIn(await tasks(), 'Lideras tú')).toBeTruthy();
  });
});
