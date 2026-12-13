import type { ActorDto } from '@app/platform/contracts';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createApp } from '@/app';
import { server } from '@/test/setup';

const actorWith = (modules: string[]): ActorDto => ({
  userId: '00000000-0000-4000-8000-000000000001',
  entityId: '00000000-0000-4000-8000-000000000002',
  displayName: 'Ana Prueba',
  capabilities: modules.map((module) => `${module}:access`),
  modules,
});

const problem = (status: number, code: string, correlationId = 'corr-12345678') =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Error', status, code, correlationId },
    {
      status,
      headers: { 'content-type': 'application/problem+json', 'x-correlation-id': correlationId },
    },
  );

const meResponds = (respond: () => Response) => {
  server.use(http.get('/api/me', respond));
};
const signedOut = () => {
  meResponds(() => problem(401, 'unauthenticated'));
};
const signedInWith = (modules: string[]) => {
  meResponds(() => HttpResponse.json(actorWith(modules)));
};

function renderApp(path: string) {
  const navigateExternal = vi.fn<(url: string) => void>();
  const { router, queryClient } = createApp({
    navigateExternal,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App router={router} queryClient={queryClient} />);
  return { router, queryClient, navigateExternal, user: userEvent.setup() };
}

const loginLink = () => screen.findByRole('link', { name: 'Iniciar sesión' });
const moduleNav = () => screen.findByRole('navigation', { name: 'Módulos' });

describe('sign-in page', () => {
  it('sends the user to the API login and back home', async () => {
    signedOut();
    renderApp('/');
    expect((await loginLink()).getAttribute('href')).toBe('/api/auth/login?returnTo=%2Fhome');
  });

  it('brings a signed-out user back to the protected route after login', async () => {
    signedOut();
    const { router } = renderApp('/audits');
    expect((await loginLink()).getAttribute('href')).toBe('/api/auth/login?returnTo=%2Faudits');
    expect(router.state.location.pathname).toBe('/');
  });

  it('ignores a returnTo that points to another host', async () => {
    signedOut();
    renderApp('/?returnTo=//evil.example');
    expect((await loginLink()).getAttribute('href')).toBe('/api/auth/login?returnTo=%2Fhome');
  });

  it.each([
    ['not_registered', 'Tu cuenta no está registrada en ninguna entidad.'],
    ['failed', 'No se pudo iniciar sesión. Intenta de nuevo.'],
    [
      'email_not_verified',
      'Tu correo no está verificado. Verifícalo con tu proveedor de identidad e intenta de nuevo.',
    ],
  ])('explains the login error %s', async (loginError, message) => {
    signedOut();
    renderApp(`/?login_error=${loginError}`);
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('neither explains nor reflects an unknown login error', async () => {
    signedOut();
    renderApp('/?login_error=%3Cscript%3E');
    await loginLink();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toContain('<script>');
  });

  it('sends a signed-in user home', async () => {
    signedInWith(['audits']);
    const { router } = renderApp('/');
    await moduleNav();
    expect(router.state.location.pathname).toBe('/home');
  });
});

describe('module navigation', () => {
  it('lists the modules the user can access', async () => {
    signedInWith(['audits']);
    renderApp('/home');
    const links = within(await moduleNav()).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Auditorías', '/audits'],
    ]);
  });

  it('shows the name of the user in the header', async () => {
    signedInWith(['audits']);
    renderApp('/home');
    await moduleNav();
    expect(within(screen.getByRole('banner')).getByText('Ana Prueba')).toBeTruthy();
  });

  it('offers Equipo only to who can access the platform module', async () => {
    signedInWith(['audits', 'platform']);
    renderApp('/home');
    const links = within(await moduleNav()).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Auditorías', '/audits'],
      ['Equipo', '/team'],
    ]);
  });

  it('tells a user without modules that none are assigned', async () => {
    signedInWith([]);
    renderApp('/home');
    expect(within(await moduleNav()).queryAllByRole('link')).toEqual([]);
    expect(screen.getByText('No tienes módulos asignados.')).toBeTruthy();
  });

  it('ignores modules the web does not know', async () => {
    signedInWith(['audits', 'unknown']);
    renderApp('/home');
    const links = within(await moduleNav()).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(['Auditorías']);
  });

  it('shows no audits content to a user without the module', async () => {
    signedInWith([]);
    renderApp('/audits');
    expect(await screen.findByText('Sin acceso')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Auditorías' })).toBeNull();
  });

  it('shows the audits page to a user with the module', async () => {
    signedInWith(['audits']);
    server.use(http.get('/api/audits', () => HttpResponse.json({ audits: [] })));
    renderApp('/audits');
    expect(await screen.findByRole('heading', { name: 'Auditorías' })).toBeTruthy();
  });
});

describe('session', () => {
  it('returns to the sign-in page and forgets the user when the session ends', async () => {
    signedInWith(['audits']);
    const { router, queryClient } = renderApp('/home');
    await moduleNav();

    signedOut();
    await act(() => queryClient.invalidateQueries({ queryKey: ['me'] }));

    await loginLink();
    expect(router.state.location.pathname).toBe('/');
    expect(queryClient.getQueryData(['me'])).toBeUndefined();
  });

  it('signs out at the API and then at the identity provider', async () => {
    signedInWith(['audits']);
    const logoutUrl = 'http://localhost:8080/realms/control-interno/logout';
    const logoutRequests = vi.fn();
    server.use(
      http.post('/api/auth/logout', () => {
        logoutRequests();
        return HttpResponse.json({ logoutUrl });
      }),
    );
    const { navigateExternal, user } = renderApp('/home');

    await user.click(await screen.findByRole('button', { name: 'Cerrar sesión' }));

    await vi.waitFor(() => {
      expect(navigateExternal).toHaveBeenCalledWith(logoutUrl);
    });
    expect(logoutRequests).toHaveBeenCalledOnce();
  });

  it('stays put and says so when signing out fails', async () => {
    signedInWith(['audits']);
    server.use(http.post('/api/auth/logout', () => problem(500, 'internal_error')));
    const { navigateExternal, user } = renderApp('/home');

    await user.click(await screen.findByRole('button', { name: 'Cerrar sesión' }));

    expect(await screen.findByText('No se pudo cerrar la sesión. Intenta de nuevo.')).toBeTruthy();
    expect(navigateExternal).not.toHaveBeenCalled();
  });

  it.each([
    ['a server error', () => problem(500, 'internal_error')],
    [
      'an actor that breaks the contract',
      () =>
        HttpResponse.json(
          { userId: 'not-a-uuid', modules: 'audits' },
          { headers: { 'x-correlation-id': 'corr-12345678' } },
        ),
    ],
  ])('fails closed on %s and lets the user retry', async (_case, respond) => {
    meResponds(respond);
    const { user } = renderApp('/home');

    expect(await screen.findByText('No se pudo cargar tu sesión.')).toBeTruthy();
    expect(screen.getByText(/corr-12345678/)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Módulos' })).toBeNull();

    signedInWith(['audits']);
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await moduleNav()).toBeTruthy();
  });
});
