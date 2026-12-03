# @app/api

Adaptador HTTP (Fastify 5) del núcleo y raíz de composición. Las reglas de seguridad que aplica:
`docs/diseno/000-D0-6-seguridad-base.md`; el porqué del diseño:
`docs/diseno/004-F0-05-api-identidad-sesion.md`.

## Qué hay

| Ruta | Qué es |
|---|---|
| `src/server.ts` | Arranque: `loadConfig` → `createDatabase` → `buildApp` → `listen`; `SIGTERM` cierra la app y el pool |
| `src/app.ts` | `buildApp(deps)`: crea la instancia sin escuchar (las pruebas usan `inject()`) |
| `src/config.ts` | `loadConfig(env)`: esquema Zod de las variables; falla al arrancar nombrando cada variable inválida |
| `src/composition-root.ts` | Único archivo que importa `infrastructure/` de los módulos: arma los casos de uso (`composePlatform`) |
| `src/plugins/` | Plugins comunes (tabla siguiente) |
| `src/identity/` | Puerto `IdentityProvider` (OIDC), adaptador `openid-client` y su falso en `testing/` |
| `src/modules/<m>/` | Rutas de cada módulo; solo importan su `application` y sus `contracts` |
| `scripts/` | `seed.ts` (`pnpm db:seed`) y `purge-sessions.ts` (`pnpm sessions:purge`) |

## Plugins, en orden de registro

El orden importa: el 404 de `problem-details` usa el limitador que registra `security`.

| Plugin | Qué hace |
|---|---|
| `correlation-id` | Usa `x-correlation-id` si cumple `^[A-Za-z0-9-]{8,64}$`, si no genera uno; lo devuelve en la respuesta y es la etiqueta `correlationId` de cada log (`genReqId`) |
| `security` | helmet (CSP `default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`), límite por IP (300/min; las rutas con `config: { rateLimit: authRateLimit }` comparten 20/min) y 403 `forbidden_origin` si un `POST`/`PUT`/`PATCH`/`DELETE` no trae `Origin` igual a `PUBLIC_ORIGIN` |
| `problem-details` | Manejador de errores y 404 en RFC 9457 |
| `session` | `@fastify/cookie` (firmadas con `COOKIE_SECRET`), `request.actor` y el `preHandler` `app.requireActor` |

## Agregar rutas de un módulo

1. Un plugin `FastifyPluginAsyncZod` en `src/modules/<m>/<algo>-routes.ts`, con los esquemas Zod de
   `@app/<m>/contracts` en `schema` (`body`, `querystring`, `params`, `response`).
2. Si la ruta exige sesión: `{ preHandler: app.requireActor }` y `actorOf(request)` para leer el
   `Actor`. Las capacidades se consultan con la política (`requireCapability` llega con F0-07), nunca
   con el nombre de un rol.
3. Registrarlo en `buildApp`, después de los plugins comunes; sus casos de uso llegan por las
   opciones del plugin, armados en la raíz de composición.

## Errores

Una falla esperada se lanza como `new ProblemError(status, code, detail?)`; `code` es estable y en
`snake_case` (la web decide por él). El cuerpo es `application/problem+json`:

```json
{ "type": "about:blank", "title": "Unauthorized", "status": 401, "code": "unauthenticated",
  "detail": "Sign in to continue", "correlationId": "…" }
```

Un cuerpo que no valida responde 400 `validation_failed` con `errors: [{ field: "body.name", message }]`.
Cualquier otro error responde 500 `internal_error` **sin** `detail`, y el error completo queda en el
log con su `correlationId`.

## Sesión (BFF)

`GET /api/auth/login?returnTo=/ruta` → Keycloak → `GET /api/auth/callback` → cookie
`__Host-session` y redirección a `PUBLIC_ORIGIN` + `returnTo` (o `/?login_error=failed|not_registered`).
`GET /api/me` devuelve el `ActorDto`. `POST /api/auth/logout` (con `Origin`) borra la sesión y devuelve
`{ logoutUrl }`, la URL de cierre del proveedor a la que la web debe navegar.
El inicio y el cierre exitosos quedan en la bitácora (`platform:session:started` y
`platform:session:ended`) con el `correlationId` de la solicitud; si la bitácora falla, el callback
responde 500 y no entrega la cookie.

## Probar

- Rutas: `src/app.test.ts` con `buildApp`, `inject()`, `createInMemoryPlatform()`
  (`@app/platform/application/testing`) y `createFakeIdentityProvider()`. Una ruta de prueba se
  registra en la propia prueba antes del primer `inject()`.
- Con la base real: `src/api.int.test.ts` con `composePlatform` y el mismo proveedor falso.
- A mano: `pnpm dev:up && pnpm db:setup && pnpm db:seed`, `pnpm dev:api` y `pnpm dev:web`, y abrir
  <http://localhost:5173> (usuario `auditor`, contraseña `KEYCLOAK_AUDITOR_PASSWORD`). El navegador
  llega a la API por el proxy de Vite, así que `PUBLIC_ORIGIN` es `http://localhost:5173` y los
  `POST` llevan ese `Origin`. Con curl, también por `http://localhost:5173/api/...`.
