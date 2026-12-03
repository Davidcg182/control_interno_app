# 004 · F0-05 · API base, identidad y sesión segura (BFF)

**Fase:** 0 · **Fecha de cierre:** 2026-12-02 · **Tipo:** feature
**Módulos y rutas:** `apps/api` (`src/{server,app,config,health-routes,composition-root}.ts`,
`src/plugins/{correlation-id,problem-details,security,session}.ts`, `src/identity/`,
`src/modules/platform/{auth,me}-routes.ts`, `scripts/{seed,purge-sessions}.ts`, `README.md`),
`modules/platform` (`domain/session.ts`, `application/{start,resume,end}-session.ts`,
`application/purge-expired-sessions.ts`, `application/ports.ts`, `application/testing/`,
`infrastructure/{platform.schema,drizzle-session-store,drizzle-role-repository}.ts`,
`contracts/index.ts`), `packages/database/migrations/20261202230300_platform-sessions` y
`20261202230304_session-functions`, `compose.yaml`, `infra/keycloak/dev/control-interno-realm.json`,
`.env.example`, `package.json`, `CLAUDE.md` (regla D0-6), `docs/glosario.md`.

## Qué entrega
La API en Fastify como adaptador HTTP del núcleo, con inicio de sesión contra Keycloak por el patrón
BFF: la API hace el flujo OIDC y el navegador solo recibe una cookie `__Host-session` que JavaScript
no puede leer. Cada solicitud con sesión resuelve el `Actor` (usuario, entidad, capacidades y
módulos) desde la tabla `sessions` de Postgres. Es la primera aplicación de D0-6. Se verificó con
Keycloak real: login del usuario ficticio `auditor` → `/api/me` con la entidad de desarrollo y las
capacidades de Auditorías → logout → 401, además del aislamiento de `sessions` como `app_runtime`.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Sesión BFF con Authorization Code + PKCE como cliente confidencial; cookie `__Host-session` (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, `Max-Age` de 8 h); front y API en el mismo sitio, sin CORS | Ningún token al alcance de un XSS (D0-6) | Usuario, tras pedir el análisis de seguridad |
| Sesión en Postgres (`sessions`, `entityScopedTable`, llave foránea compuesta a `users`), token de 256 bits en base64url y solo su SHA-256 en la base; cada login crea una sesión nueva | Revocación inmediata; una copia de la tabla no abre sesiones; sin fijación de sesión | Usuario, a propuesta de Claude |
| La sesión no guarda tokens del proveedor | Ningún caso de uso los necesita; nada que cifrar | Claude |
| `sessionPolicy` del dominio: 30 min de inactividad, 8 h absolutas, renovación de `last_seen_at` como máximo cada 5 min | Una jornada; no escribir en cada solicitud ni despertar Neon | Claude |
| `resumeSession` rechaza sin consultar un token mal formado, borra la sesión vencida o la de un usuario que ya no resuelve y vuelve a llamar a `resolveActor` en cada solicitud (sin caché) | Capacidades frescas y usuario deshabilitado fuera al instante (CA6) | Claude |
| `resolve_session(token_hash)` (`STABLE`) y `purge_expired_sessions(idle)` (`VOLATILE`, borra por inactividad **o** vencimiento absoluto y devuelve cuántas): `SECURITY DEFINER` acotadas con dueño `app_owner`, `search_path` fijo, `REVOKE … FROM PUBLIC`; crear, renovar y borrar van con contexto **y** filtro | Leer antes de conocer la entidad y depurar cruzando entidades sin abrir la tabla a `app_runtime` (CA13) | Claude |
| `IdentityProvider` es un puerto de `apps/api` (`beginLogin`, `completeLogin`, `logoutUrl`), con adaptador `openid-client` 6.9.1 y un falso para las pruebas HTTP | Validar credenciales es del proveedor OIDC, no de un módulo (D0-4) | Claude |
| *Discovery* perezosa con *timeout* de 5 s (aplica también al canje del código) y reintento tras un fallo; `allowInsecureRequests` solo si el emisor es `http` en *loopback* | Una caída de Keycloak bloquea el login (503), no el arranque en Cloud Run | Claude |
| La transacción de login (`state`, `nonce`, verificador PKCE, `returnTo`) va en la cookie firmada `__Host-login` (`SameSite=Lax`, 10 min) | Sin otra tabla con depuración; `Lax` porque el callback llega como navegación desde el proveedor | Claude |
| La URL del callback se arma con `PUBLIC_ORIGIN`; `returnTo` solo acepta rutas de ese origen (no `//x` ni `/\x`) | Sin redirección abierta ni dependencia de la cabecera `Host` | Claude |
| CSRF: `SameSite=Strict` y `Origin` = `PUBLIC_ORIGIN` en `POST`/`PUT`/`PATCH`/`DELETE` (403 `forbidden_origin`) | Dos barreras (D0-6) | Claude |
| `@fastify/rate-limit` en memoria: 300/min por IP y 20/min compartidos por `/api/auth/*` (`groupId: 'auth'`); el 404 también pasa por el limitador | Un almacén en Postgres despertaría Neon; el borde se agrega al desplegar | Usuario (incluir el límite), Claude (valores) |
| Errores RFC 9457 con `ProblemError(status, code, detail?)`; 400 `validation_failed` con `errors[{ field, message }]`; los 5xx sin `detail` | La web decide por `code`; nada interno sale en un 5xx | Claude |
| `x-correlation-id` aceptado si cumple `^[A-Za-z0-9-]{8,64}$` (`genReqId`), devuelto siempre y etiqueta `correlationId` de los logs (`LogController`) | Seguro de reflejar en cabeceras y logs | Claude |
| Logs con serializador de `req` propio (método, URL sin la *query* del callback, IP) y redacción de `cookie`, `authorization` y `set-cookie` | El código y el `state` del callback no deben quedar en logs | Claude |
| La sesión se resuelve solo en las rutas con `app.requireActor`, no en un *hook* global | `/health`, el login y los 404 no consultan la base | Claude, durante la ejecución |
| `buildApp(deps)` recibe configuración, `IdentityProvider`, los casos de uso de sesión y un `logStream` opcional; `server.ts` cablea los reales y cierra app y pool en `SIGTERM` | Pruebas HTTP con `inject()` sobre falsos y la integración con la raíz real | Claude |
| Configuración con Zod (`loadConfig`): nombra variable y motivo, nunca el valor; `OIDC_ISSUER_URL` `http` solo en *loopback*; `PUBLIC_ORIGIN` sin ruta | Falla al arrancar, sin filtrar secretos | Claude |
| Keycloak 26.8.2 solo en desarrollo (`pnpm dev:up`); el secreto del cliente y la contraseña del usuario `auditor` entran por `.env` (*placeholders* en el realm) | Nada sensible en git; `pnpm db:up` sigue levantando solo Postgres | Claude |
| `pnpm db:seed` registra al usuario `auditor` (emisor `OIDC_ISSUER_URL`, sujeto fijo del realm) con el rol "Auditor"; `RoleRepository.findIdByName` (`roleIdByName`) le da el id del rol | `app_runtime` no puede listar roles; la repetición se detecta con `identity_already_linked` | Claude, durante la ejecución |
| `fastify-type-provider-zod` 7.0.0 con sus *peers* `@fastify/swagger` y `openapi-types` declarados; esquemas con `import { z } from 'zod'` | Zod ya es el validador del proyecto | Usuario, a propuesta de Claude |

## Alternativas descartadas
- **Bearer + PKCE en la SPA:** token expuesto a XSS. **Cookie sellada:** no se revoca y excede 4 KB.
- **Tabla de transacciones de login:** otra tabla con depuración para 10 min de vida.
- **Tabla de sesiones global legible por la aplicación o un tercer rol de Postgres:** abren más que
  dos funciones acotadas.
- **Resolver la sesión en un *hook* global:** una consulta por cada `/health` y cada 404.
- **`env-schema` para la configuración:** duplica Zod.
- **Validar V3 escribiendo la contraseña en Playwright:** la contraseña pasaría por un parámetro de
  herramienta; se usó un script que la lee del `.env` y Playwright solo para las cookies.

## Mediciones
- `pnpm check`: 21,8 s con 198 pruebas en 27 archivos (F0-03: 18,8 s con 134), medido con `time`;
  domina el arranque del contenedor de Testcontainers.
- `pnpm dev:up` con imágenes descargadas: 50,8 s hasta que Keycloak queda `Healthy`.

## Desvíos del plan
- `sessionPolicy` es una constante del dominio, no un parámetro; `isWellFormedSessionToken` vive en el
  dominio para rechazar sin consultar.
- Sin `unique(id, entity_id)` en `sessions`: ninguna tabla la referencia.
- `requestIdLogLabel` está deprecado en Fastify 5.12: se usa `LogController`.
- `x-frame-options: DENY` en lugar del `SAMEORIGIN` de helmet, alineado con `frame-ancestors 'none'`.
- La contraseña del usuario `auditor` sale del realm versionado (`KEYCLOAK_AUDITOR_PASSWORD`). Como
  Compose interpola todo el archivo, `pnpm db:up` también exige las claves de Keycloak en `.env`.
- V1 se repitió desde un volumen vacío después de que el usuario corriera `docker compose down -v`
  (al agente se le denegó el comando): `dev:up`, `db:setup` y `db:seed` dos veces, sin filas duplicadas.

## Fuentes
- Skill `fastify-best-practices` (`rules/testing.md`, `logging.md`, `cors-security.md`,
  `error-handling.md`); <https://fastify.dev/docs/latest/Reference/Server/> (§ `genReqId`,
  `requestIdHeader`, `logController`, `bodyLimit`, `trustProxy`).
- `fastify-type-provider-zod@7.0.0`: README y `dist/esm/errors.js` (`instancePath`,
  `validationContext`, `hasZodFastifySchemaValidationErrors`).
- Tipos de `openid-client@6.9.1` (`discovery`, `authorizationCodeGrant` con `idTokenExpected`,
  `buildEndSessionUrl`; el *timeout* de `discovery` se asigna a la `Configuration`).
- Tipos y README de `@fastify/rate-limit@11.3.0` (`errorResponseBuilder`, `groupId`),
  `@fastify/cookie@11.1.5` y `@fastify/helmet@13.2.0`.
- Keycloak 26.8.2: <https://www.keycloak.org/server/containers> (importar realm),
  <https://www.keycloak.org/server/importExport>, <https://www.keycloak.org/observability/health>.
- RFC 9457; IETF *OAuth 2.0 for Browser-Based Applications* § "Backend For Frontend (BFF)".
- `docs/diseno/000-D0-6-seguridad-base.md` y `003-F0-03-plataforma-roles-capacidades.md`.

## Queda abierto
- **Bitácora del inicio y cierre de sesión:** con F0-04.
- **Capas de borde y costo, `TRUST_PROXY` real, Secret Manager y `statement_timeout`:** con el
  despliegue, antes de entregar la Fase 1 (ver D0-6).
- **`pnpm sessions:purge` como Cloud Run Job con Cloud Scheduler:** con el despliegue.
- **Proveedor de identidad administrado e invitaciones por correo:** F0-12.
- **Keycloak caído después de una *discovery* exitosa:** el login redirige igual (la URL se arma en
  local) y el fallo aparece en el callback como `login_error=failed`, no como 503. Revisar si se
  quiere un chequeo de salud del proveedor antes de redirigir.
- **Cierre en Keycloak sin `id_token_hint`:** verificado a mano: con la sesión de Keycloak viva, pide
  confirmación (un clic). F0-06 decide entre aceptarlo (recomendado: no guarda datos sensibles) o
  guardar el ID token cifrado para enviarlo como `id_token_hint`.
- **Caché de `resolveActor` por solicitud** (2 consultas por solicitud) y **cierre en todos los
  dispositivos:** abiertos hasta que se necesiten.
- **Recorrido de login por la web con Playwright:** extremo a extremo de F0-06.
