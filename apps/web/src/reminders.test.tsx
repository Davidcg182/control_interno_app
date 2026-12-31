import type { AuditDto } from '@app/audits/contracts';
import type { ActorDto, ReminderDto, ReminderNoticeDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { newAuditSteps, server } from '@/test/setup';

const auditId = '0193a5d0-0000-7000-8000-000000000010';
const reminderUrl = `/api/reminders/audit/${auditId}`;

const signedIn = () => {
  const actor: ActorDto = {
    userId: '00000000-0000-4000-8000-000000000001',
    entityId: '00000000-0000-4000-8000-000000000002',
    displayName: 'Ana Prueba',
    capabilities: ['audits:access', 'audits:audit:create', 'audits:audit:read'],
    modules: ['audits'],
  };
  server.use(http.get('/api/me', () => HttpResponse.json(actor)));
};

const audit: AuditDto = {
  id: auditId,
  title: 'Auditoría al proceso de contratación',
  type: 'internal_control',
  role: 'lead_auditor',
  createdAt: '2026-12-02T15:00:00.000Z',
  canManageParticipants: false,
  canAssignLead: false,
  steps: newAuditSteps,
};

const reminderOf = (overrides: Partial<ReminderDto> = {}): ReminderDto => ({
  subjectType: 'audit',
  subjectId: auditId,
  subjectLabel: audit.title,
  dueOn: '2026-12-12',
  earlyNoticeDays: 1,
  ...overrides,
});

const noticeOf = (
  notice: ReminderNoticeDto['notice'],
  overrides: Partial<ReminderDto> = {},
): ReminderNoticeDto => ({ ...reminderOf(overrides), notice });

const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, correlationId: 'corr-12345678' },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function renderApp(path: string) {
  const { router, queryClient } = createApp({
    navigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { router, user: userEvent.setup() };
}

const otherAuditId = '0193a5d0-0000-7000-8000-000000000011';
const thirdAuditId = '0193a5d0-0000-7000-8000-000000000012';

describe('reminder bell', () => {
  it('shows how many notices there are and their texts, linking to each audit', async () => {
    signedIn();
    server.use(
      http.get('/api/reminders', () =>
        HttpResponse.json({
          notices: [
            noticeOf('overdue', {
              subjectId: otherAuditId,
              subjectLabel: 'Tesorería',
              dueOn: '2026-12-01',
            }),
            noticeOf('due_today', {
              subjectId: thirdAuditId,
              subjectLabel: 'Almacén',
              dueOn: '2026-12-09',
            }),
            noticeOf('upcoming', { dueOn: '2026-12-12' }),
          ],
        }),
      ),
    );
    const { user } = renderApp('/home');

    await user.click(await screen.findByRole('button', { name: 'Avisos: 3' }));

    const panel = await screen.findByRole('dialog');
    const links = within(panel).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Tu auditoría «Tesorería» venció el 1 de diciembre de 2026',
      'Tu auditoría «Almacén» vence hoy',
      'Tu auditoría «Auditoría al proceso de contratación» está próxima a vencer (vence el 12 de diciembre de 2026)',
    ]);
    expect(links[2]?.getAttribute('href')).toBe(`/audits/${auditId}`);
  });

  it('marks a notice as done with DELETE and empties the list', async () => {
    signedIn();
    let notices = [noticeOf('due_today', { dueOn: '2026-12-09' })];
    const deleted: string[] = [];
    server.use(
      http.get('/api/reminders', () => HttpResponse.json({ notices })),
      http.delete('/api/reminders/:subjectType/:subjectId', ({ request }) => {
        deleted.push(new URL(request.url).pathname);
        notices = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp('/home');

    await user.click(await screen.findByRole('button', { name: 'Avisos: 1' }));
    await user.click(await screen.findByRole('button', { name: 'Marcar como hecho' }));

    expect(await screen.findByText('No tienes avisos.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Avisos: 0' })).toBeTruthy();
    expect(deleted).toEqual([reminderUrl]);
  });
});

describe('reminder dialog', () => {
  const detailResponds = (reminder: () => Response) => {
    server.use(
      http.get('/api/audits/:auditId', () => HttpResponse.json(audit)),
      http.get(reminderUrl, reminder),
    );
  };

  it('sends PUT with the chosen date and early notice, then shows the due date', async () => {
    signedIn();
    let stored: ReminderDto | null = null;
    const sent: unknown[] = [];
    detailResponds(() => (stored ? HttpResponse.json(stored) : problem(404, 'not_found')));
    server.use(
      http.put(reminderUrl, async ({ request }) => {
        const body = (await request.json()) as { dueOn: string; earlyNoticeDays: 1 | 2 };
        sent.push(body);
        stored = reminderOf(body);
        return HttpResponse.json(stored);
      }),
    );
    const { user } = renderApp(`/audits/${auditId}`);

    await user.click(await screen.findByRole('button', { name: 'Programar recordatorio' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Fecha'), '2099-12-15');
    await user.click(within(dialog).getByLabelText('2 días antes'));
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    expect(
      await screen.findByRole('button', { name: 'Recordatorio: vence el 15 de diciembre de 2099' }),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent).toEqual([{ dueOn: '2099-12-15', earlyNoticeDays: 2 }]);
  });

  it('explains the error when the API rejects the date', async () => {
    signedIn();
    detailResponds(() => problem(404, 'not_found'));
    server.use(http.put(reminderUrl, () => problem(400, 'due_date_not_in_future')));
    const { user } = renderApp(`/audits/${auditId}`);

    await user.click(await screen.findByRole('button', { name: 'Programar recordatorio' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Fecha'), '2099-12-15');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    expect(await within(dialog).findByText('La fecha debe ser posterior a hoy.')).toBeTruthy();
  });

  it('shows the existing reminder on its due day, without shifting it by the time zone', async () => {
    signedIn();
    detailResponds(() =>
      HttpResponse.json(reminderOf({ dueOn: '2026-12-12', earlyNoticeDays: 2 })),
    );
    const { user } = renderApp(`/audits/${auditId}`);

    await user.click(
      await screen.findByRole('button', { name: 'Recordatorio: vence el 12 de diciembre de 2026' }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText<HTMLInputElement>('Fecha').value).toBe('2026-12-12');
    expect(within(dialog).getByLabelText<HTMLInputElement>('2 días antes').checked).toBe(true);
  });

  it('marks the reminder as done from the dialog', async () => {
    signedIn();
    let stored: ReminderDto | null = reminderOf();
    detailResponds(() => (stored ? HttpResponse.json(stored) : problem(404, 'not_found')));
    server.use(
      http.delete(reminderUrl, () => {
        stored = null;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp(`/audits/${auditId}`);

    await user.click(await screen.findByRole('button', { name: /^Recordatorio: vence el/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Marcar como hecho' }),
    );

    expect(await screen.findByRole('button', { name: 'Programar recordatorio' })).toBeTruthy();
  });
});
