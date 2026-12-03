# @app/web

SPA (aplicación de una sola página) de la plataforma: React 19 + Vite 8, TanStack Router (rutas por
archivo) y TanStack Query, Tailwind 4 y shadcn/ui. Inicia sesión por el BFF de la API y arma la
navegación con los módulos del actor. El porqué del diseño: `docs/diseno/006-F0-06-shell-web.md`;
las reglas de seguridad: `docs/diseno/000-D0-6-seguridad-base.md`.

## Reglas

- **Solo importa `contracts`** de los módulos (`@app/platform/contracts`); la regla
  `web-only-contracts` de `pnpm boundaries` lo verifica. Nada de `application`, `infrastructure` ni
  `packages/`.
- **Ningún token en el navegador**: la sesión es la cookie `__Host-session` (`HttpOnly`) que pone la
  API. La web no usa `localStorage` ni `sessionStorage` para datos de sesión.
- **Toda respuesta se valida** con el esquema Zod del contrato; si no cumple, es un error
  (`ApiProblem` con `code: 'invalid_response'`) y la web falla cerrado.
- **Ocultar no es autorizar**: la navegación oculta lo que el actor no ve, pero la barrera es la API.
- Textos de interfaz en español; identificadores y rutas en inglés (`docs/glosario.md` § Web).

## Qué hay

| Ruta | Qué es |
|---|---|
| `src/main.tsx` | Arranque: `createApp` con `navigateExternal = window.location.assign` |
| `src/app.tsx` | `createApp({ navigateExternal, history? })` → `{ router, queryClient }` y `<App />`. Un 401 sobre datos que ya estaban cargados (sesión vencida o revocada) limpia la caché y vuelve a `/` |
| `src/router-context.ts` | Contexto del router: `queryClient` y `navigateExternal` |
| `src/api/client.ts` | `getJson` / `postJson` del mismo origen y `ApiProblem` (`status`, `code`, `correlationId` de la cabecera `x-correlation-id`) |
| `src/api/session.ts` | `meQueryOptions` (`GET /api/me`, sin consultas en bucle ni al enfocar la ventana), `useActor()` y `logout()` |
| `src/routes/` | Rutas por archivo; el plugin genera `src/routeTree.gen.ts` (versionado, fuera de ESLint y Prettier) |
| `src/modules/registry.ts` | `moduleRegistry`: clave del módulo → etiqueta, ícono y ruta |
| `src/components/` | Marco (`AppShell`, `ModuleNav`, `LogoutButton`), `NoAccess`, `SessionError`; `ui/` son los de shadcn |
| `e2e/` | Playwright contra Keycloak, Postgres, API y Vite reales (`pnpm e2e`) |

## Rutas

| Ruta | Qué muestra |
|---|---|
| `/` | Sin sesión: "Iniciar sesión" (enlace a `/api/auth/login?returnTo=…`) y el aviso de `login_error` (`not_registered`, `failed`; otro valor se ignora). Con sesión, redirige a `/home` |
| `_authenticated` | Diseño sin segmento: exige sesión en `beforeLoad` (sin sesión → `/?returnTo=<ruta>`) y pinta el marco |
| `/home` | Módulos visibles o "No tienes módulos asignados." |
| `/audits` | Módulo Auditorías; "Sin acceso" si `audits` no está en `actor.modules` |

## Agregar un módulo a la navegación

1. Una entrada en `moduleRegistry` con la clave que la API publica en `actor.modules`.
2. Sus rutas en `src/routes/_authenticated/<clave>/`; la página comprueba `actor.modules` y pinta
   `NoAccess` si no está.

## Desarrollo

`pnpm dev:web` (desde la raíz) sirve `http://localhost:5173` y reenvía `/api/*` a la API
(`127.0.0.1:3000`) sin `changeOrigin`, para que el `Origin` del navegador llegue intacto a la
verificación CSRF. `PUBLIC_ORIGIN` debe ser `http://localhost:5173`. Componentes nuevos de shadcn:
`pnpm dlx shadcn@4.23.1 add <componente>` dentro de `apps/web`.

## Probar

- `src/app.test.tsx` (proyecto `web` de Vitest, jsdom): monta el router real con
  `createMemoryHistory` y responde la API con MSW (`src/test/setup.ts`, `server.use(...)` en cada
  prueba). Se prueba lo que el usuario ve y la solicitud que salió, no los componentes internos.
- `pnpm e2e`: el recorrido de sesión con Keycloak real. Antes: `pnpm dev:up && pnpm db:setup &&
  pnpm db:seed` y, una vez, `pnpm --filter @app/web exec playwright install chromium`. Levanta la
  API y Vite si no están arriba. Lee `KEYCLOAK_AUDITOR_PASSWORD` del `.env`. No corre en
  `pnpm check` ni en la integración continua (necesita Keycloak).
