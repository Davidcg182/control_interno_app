# 006 · F0-06 · Shell web

**Fase:** 0 · **Fecha de cierre:** 2026-12-02 · **Tipo:** feature
**Módulos y rutas:** `apps/web` (`index.html`, `vite.config.ts`, `vitest.config.ts`,
`playwright.config.ts`, `tsconfig.json`, `components.json`, `src/{main,app}.tsx`,
`src/router-context.ts`, `src/api/{client,session}.ts`, `src/routes/`, `src/routeTree.gen.ts`,
`src/modules/registry.ts`, `src/components/`, `src/lib/utils.ts`, `src/test/setup.ts`,
`src/app.test.tsx`, `e2e/session.spec.ts`, `README.md`), `modules/platform/contracts/index.ts`
(`logoutResponseSchema`), `apps/api/src/modules/platform/auth-routes.ts`, `package.json`,
`tsconfig.json`, `vitest.config.ts`, `eslint.config.ts`, `.dependency-cruiser.cjs`,
`tooling/boundaries/`, `.prettierignore`, `.gitignore`, `.env.example`, `docs/glosario.md` § Web.

## Qué entrega
La primera pantalla de la plataforma: una SPA en React que inicia sesión por el BFF de F0-05 y arma
la navegación con los módulos que el actor puede ver (`<module>:access` → `actor.modules`). Es la
base de F0-07 ("un Auditor entra y ve solo Auditorías"). Se verificó con Keycloak, Postgres, API y
Vite reales: el usuario `auditor` abre `/audits` sin sesión, inicia sesión, vuelve a `/audits` y ve
solo "Auditorías"; la cookie es `HttpOnly`, no hay nada en el almacenamiento del navegador y el
cierre de sesión termina en `/` con `/api/me` en 401.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Sin sesión se muestra una página de inicio propia (`/`) con "Iniciar sesión" y el aviso de `login_error` (`not_registered`, `failed`; otro valor se descarta y nunca se refleja), no una redirección automática a Keycloak | Evita bucles si el login falla y explica el motivo | Usuario |
| Se acepta el clic de confirmación de Keycloak al cerrar sesión; no se guarda el ID token para enviarlo como `id_token_hint` | La sesión no guarda tokens del proveedor (D0-6) | Usuario |
| Playwright corre con `pnpm e2e`, fuera de `pnpm check` y de la integración continua | Necesita Keycloak; el gate se mantiene rápido | Usuario |
| Registro de módulos en `apps/web` (`moduleRegistry`: etiqueta, ícono, ruta); el contrato no lleva textos de interfaz; una clave desconocida se ignora | La API dice qué ve el actor; la web decide cómo mostrarlo | Usuario |
| Un solo origen en desarrollo: Vite (`localhost:5173`, `strictPort`) reenvía `/api/*` a la API, **sin `changeOrigin`**; `PUBLIC_ORIGIN=http://localhost:5173` | El `Origin` del navegador llega intacto a la verificación CSRF; la API arma sus URLs con `PUBLIC_ORIGIN`, no con `Host` | Claude |
| `GET /api/me` es la única fuente de "quién soy"; la respuesta se valida con `actorSchema` del contrato, y un 5xx o un cuerpo inválido pinta "No se pudo cargar tu sesión" con el `correlationId` y "Reintentar", nunca el marco | Falla cerrado (D0-6) | Claude |
| `ApiProblem { status, code, correlationId }` lee el `code` del cuerpo RFC 9457 y el `correlationId` de la cabecera `x-correlation-id` | La cabecera llega también cuando el cuerpo no cumple el esquema | Claude |
| Las rutas protegidas cuelgan de `_authenticated`, cuyo `beforeLoad` carga `me` (`queryClient.query` con `staleTime: 'static'`); sin sesión redirige a `/?returnTo=<ruta>`. Los componentes leen el actor con `useActor()` (`useSuspenseQuery`) | El observador activo hace que una invalidación vuelva a pedir `me`. Ocultar rutas no es la barrera: la API autoriza cada llamada | Claude |
| Un 401 sobre una consulta que **ya tenía datos** limpia la caché y navega a `/`; un 401 sin datos lo manejan las rutas | Sesión vencida o revocada sin bucles: actuar sobre el 401 de `/` volvía a navegar a `/` sin fin | Claude |
| "Iniciar sesión" es un enlace a `/api/auth/login?returnTo=…`; el cierre usa `navigateExternal(logoutUrl)`, inyectado por el contexto del router | El login es una navegación GET y funciona sin JavaScript; inyectar la navegación externa deja que las pruebas la observen | Claude |
| `returnTo` se valida también en la web (empieza con `/`, no con `//` ni `/\`) | Defensa en profundidad; la API ya lo valida | Claude |
| `me` sin consultas en bucle: `staleTime` de 5 min, sin `refetchOnWindowFocus`, `retry: false` | Cada consulta despierta Neon; fallar rápido | Claude |
| `apps/web/tsconfig.json` propio (DOM, `jsx: react-jsx`, `moduleResolution: bundler`, alias `@/*`), que extiende el de la raíz; la raíz excluye `apps/web` y `pnpm typecheck` corre ambos | typescript-eslint con `projectService` toma el `tsconfig.json` más cercano | Claude |
| Proyecto `web` de Vitest (jsdom, `*.test.tsx`) con MSW: las pruebas montan el router real con historial en memoria y verifican lo que se ve y la solicitud que salió | Estrategia de pruebas del proyecto: comportamiento, no componentes internos | Claude |
| `routeTree.gen.ts` versionado, fuera de ESLint y Prettier; `pnpm check` corre `build:web` | Tipos y lint lo necesitan sin *build* previo; el *build* lo regenera | Claude |
| Componentes de shadcn en `apps/web/src/components/ui/`, sin `packages/ui` | No hay `shared` y hoy hay una sola app | Claude |
| dependency-cruiser resuelve `.tsx` y el alias `@/` (`tsConfig: apps/web/tsconfig.json`) | Sin eso, cada import de la web sería `no-unresolvable` y la regla `web-only-contracts` no vería sus destinos | Claude |
| `logoutResponseSchema` pasa a `@app/platform/contracts` | La web y la API comparten el esquema del cierre | Claude |

## Alternativas descartadas

- Redirigir sin sesión directo a Keycloak → bucles si el login falla y sin forma de explicar
  `not_registered`.
- Guardar el ID token cifrado para cerrar sin confirmación → la sesión guardaría tokens del proveedor.
- Actor en el contexto del router devuelto por `beforeLoad` → sin observador, una invalidación no
  vuelve a pedir `me` y la sesión revocada no se detectaría.
- `<meta http-equiv="Content-Security-Policy">` → no admite `frame-ancestors`; las cabeceras van en
  Cloudflare.
- `enhancedResolveOptions.alias` en dependency-cruiser → duplica el alias del `tsconfig`.
- Subir Node a 24.15 para usar jsdom 31 → cambia `engines` y el entorno de todo el repo por una
  dependencia de pruebas.

## Mediciones

- `pnpm check` 34,3 s con 262 pruebas (F0-05: 21,8 s con 198); el *build* de la web, 0,6 s.
- `pnpm e2e` 8,4 s de reloj, con el arranque de la API y de Vite (la prueba, 2,9 s).

## Desvíos del plan

- **jsdom 29.1.1** en vez de 31.0.1: jsdom ≥ 30 exige Node `^24.15` y el repo está en 24.12.
- El caso `.tsx` rechazado de límites dio verde sin cambios (dependency-cruiser ya analiza `.tsx`);
  el rojo real fue un `.tsx` importado sin extensión, que se agregó como caso aceptado.
- `createApp` y `App` en `src/app.tsx` (no `router.tsx`), y `RouterContext` en su propio archivo
  para evitar un ciclo de imports.
- "Iniciar sesión" es un enlace, no un botón con `navigateExternal`.
- `retry: false` para todo (el plan reintentaba errores de red; ningún caso lo pedía).
- `queryClient.query({ …, staleTime: 'static' })` en vez de `ensureQueryData`, deprecado en
  TanStack Query 5.108; msw 3 renombró `onUnhandledRequest` a `onUnhandledFrame`.
- Los dos casos de Playwright son una prueba con tres pasos (el cierre necesita la sesión).
- `pnpm boundaries` excluye `apps/web/dist/`: en la segunda corrida del gate analizaba el *build*
  anterior y reportaba ciclos entre sus *chunks*.
- ESLint permite `throw redirect(...)` (regla `only-throw-error` con `allow` del tipo `Redirect`).
- shadcn 4.23.1 trajo `cn` (su reemplazo de `clsx` + `tailwind-merge`), `radix-ui`, `lucide-react` y
  la fuente Geist local (sin CDN).

## Fuentes

- Vite: <https://vite.dev/config/server-options> (`server.proxy`, `strictPort`).
- TanStack Router: guías "Authenticated Routes" e "Installation with Vite"; tipos de
  `@tanstack/router-core` (`redirect`).
- TanStack Query 5.108.4: tipos de `query-core` (`query()` reemplaza `ensureQueryData`).
- shadcn/ui: <https://ui.shadcn.com/docs/installation/vite> y <https://ui.shadcn.com/docs/monorepo>.
- Playwright: <https://playwright.dev/docs/test-webserver> (varios `webServer`, `baseURL`).
- MDN `Set-Cookie` § `Secure` (cookies `__Host-` en `http://localhost`) y evidencia de F0-05.
- typescript-eslint: <https://typescript-eslint.io/packages/parser/#projectservice>.
- dependency-cruiser 18.9: `src/main/resolve-options/normalize.mjs` (`tsConfig.fileName`).
- `npm view <paquete> version engines peerDependencies` (02/12/2026).

## Queda abierto

- Playwright en la integración continua, con Keycloak en Compose: con F0-07 o antes de entregar la
  Fase 1.
- Cabeceras de la SPA en Cloudflare (CSP, `frame-ancestors`, HSTS) y `/api/*` bajo el mismo
  dominio: con el despliegue; anotado en D0-6 § "Queda abierto".
- Nombre del usuario en el encabezado: `ActorDto` no lo trae; se decide con F0-12, sin exponer datos
  personales de más.
- Keycloak caído después de una *discovery* exitosa (heredado de F0-05): la web lo muestra como
  `login_error=failed`.
