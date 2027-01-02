# 000 · D0-6 · Seguridad base

**Fase:** 0 · **Fecha de cierre:** 2026-12-02 · **Tipo:** decisión de arquitectura
**Módulos y rutas:** regla dura de `CLAUDE.md`. Su primera aplicación es F0-05: `apps/api/src/plugins/`
(`security.ts`, `session.ts`, `problem-details.ts`, `correlation-id.ts`), `apps/api/src/identity/`,
`modules/platform` (sesiones) y `infra/keycloak/dev/`.

## Qué entrega
Un principio no negociable desde el día 0, MVP incluido: la plataforma atiende alcaldías y guarda
datos públicos sensibles, así que se diseña para resistir abuso. La velocidad del MVP no se compra
con seguridad. Cada feature declara en su plan cómo cumple esta regla; lo que solo puede hacerse al
desplegar queda escrito aquí como pendiente con fecha límite (antes de entregar la Fase 1).

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| **Sesión BFF** (*backend for frontend*): la API hace Authorization Code + PKCE como cliente confidencial y el navegador solo recibe la cookie `__Host-session` (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`). Front y API bajo el mismo sitio (`/api/*` por Cloudflare en producción, proxy de Vite en desarrollo), sin CORS | Ningún token al alcance de un XSS; sin CORS el navegador no deja leer la API desde otros orígenes | Usuario, tras pedir el análisis de seguridad |
| **Sesión guardada en Postgres** (`sessions`, aislada por entidad), con token aleatorio de 256 bits del que la base guarda solo el SHA-256. Vence por 30 min de inactividad u 8 h absolutas; la actividad se renueva como máximo cada 5 min | Se revoca al instante (cierre de sesión, usuario deshabilitado); una copia filtrada de la tabla no abre sesiones; renovar en cada solicitud despertaría Neon de más | Usuario, a propuesta de Claude |
| **La sesión no guarda tokens del proveedor** | Nada que cifrar ni que filtrar mientras ningún caso de uso los necesite. Graph o Drive los guardarán cifrados en su propia tabla | Claude |
| **CSRF con dos barreras:** `SameSite=Strict` en la sesión y `Origin` igual a `PUBLIC_ORIGIN` en todo `POST`, `PUT`, `PATCH` y `DELETE` (sin `Origin`, 403) | Ninguna otra página puede actuar a nombre del usuario aunque un navegador falle en una de las dos | Claude |
| **Límites en tres capas:** borde (Cloudflare delante de la API, con reglas de límite), aplicación (`@fastify/rate-limit` en memoria por instancia: 300/min por IP y 20/min en `/api/auth/*`) y costo (`max-instances` bajo y alerta de presupuesto en GCP) | El límite de la aplicación frena el abuso fino, no un ataque de volumen; el borde sí. Un almacén compartido en Postgres despertaría Neon en cada solicitud | Usuario (incluir el límite), Claude (capas y valores) |
| **Errores RFC 9457** (`application/problem+json`): `type`, `title`, `status`, `code` estable y `correlationId`; `detail` solo en los 4xx | Un 5xx nunca expone mensaje ni traza; la web decide por `code` | Claude |
| **Falla cerrado:** si la base o el proveedor de identidad no responden, la API niega (401/503), nunca concede. *Timeout* en toda llamada saliente (5 s al proveedor) | Una caída no puede abrir acceso; una dependencia lenta no puede retener la API | Claude |
| **Logs sin secretos:** se ocultan `cookie`, `set-cookie`, `authorization` y la *query* del callback; cada línea lleva `correlationId` | Los logs se comparten y se exportan; el código y el `state` del callback abren una sesión | Claude |
| **Cabeceras de seguridad** con helmet; la API (solo JSON) responde CSP `default-src 'none'; frame-ancestors 'none'` y `X-Frame-Options: DENY` | Ninguna respuesta de la API debe poder ejecutarse ni enmarcarse | Claude |
| **Idempotencia en las escrituras de negocio** (`IdempotencyKey`) desde la primera (F0-07) | Un reintento de red no duplica un hallazgo ni un documento | Usuario, a propuesta de Claude |
| **Secretos solo por entorno** (`.env` en local, Secret Manager al desplegar); el realm de desarrollo usa *placeholders* | Nada sensible entra a git, ni siquiera en desarrollo | Claude |

## Alternativas descartadas
- **Bearer token + PKCE en la SPA:** el token queda al alcance de cualquier XSS.
- **Cookie sellada con la sesión dentro:** no se revoca y los tokens de Keycloak pueden pasar de 4 KB.
- **Límite de solicitudes con almacén en Postgres:** despierta Neon en cada solicitud.
- **Solo `SameSite` contra CSRF:** depende de un único comportamiento del navegador.

## Mediciones
— ninguna (las de la primera aplicación están en `004-F0-05-api-identidad-sesion.md`).

## Desvíos del plan
— ninguno.

## Fuentes
- IETF, *OAuth 2.0 for Browser-Based Applications*, § "Backend For Frontend (BFF)":
  <https://datatracker.ietf.org/doc/draft-ietf-oauth-browser-based-apps/>.
- RFC 9457, *Problem Details for HTTP APIs*: <https://www.rfc-editor.org/rfc/rfc9457>.
- RFC 6265bis, prefijo `__Host-` y `SameSite`:
  <https://datatracker.ietf.org/doc/draft-ietf-httpbis-rfc6265bis/>.
- Skill `fastify-best-practices`: `rules/cors-security.md` (cabeceras, límites, `trustProxy`) y
  `rules/logging.md` (redacción).
- `docs/diseno/000-D0-5-infraestructura-cloud.md` (Neon con escala a cero, Cloud Scheduler,
  presupuesto).

## Queda abierto
Con el despliegue, **antes de entregar la Fase 1**:
- Cloudflare delante de la API con reglas de límite de solicitudes, y el valor real de
  `TRUST_PROXY` para que la IP del cliente sea la correcta.
- `max-instances` bajo en Cloud Run y alerta de presupuesto en GCP.
- La instancia de la API, con 1 GiB de memoria o más: cada archivo que sube un usuario se lee en un proceso aparte con
  tope de 512 MB (F0-21), y con menos la plataforma detendría la API antes que al proceso.
- Secretos en Secret Manager; `COOKIE_SECRET` y el secreto del cliente rotables.
- `statement_timeout` del rol de aplicación en Postgres, para que una consulta colgada no retenga
  conexiones.
- Cloud Scheduler → Cloud Run Job para `pnpm sessions:purge` y para `pnpm idempotency:purge` (diario;
  F0-07).
- Limpieza de archivos huérfanos (usuario, 01/01/2027), sin implementar: Cloud Scheduler → Cloud Run Job, cada semana, el
  domingo en la madrugada, sobre **todo** el almacenamiento. Borra lo que ninguna fila nombra. Reglas:
  - Solo archivos de más de un día: uno reciente puede ser de una carga en curso.
  - Cada módulo declara, por un puerto, sus carpetas y los archivos que usa; ninguno lee las tablas de otro.
  - Si la base o un módulo no responde, no se borra nada. Una carpeta que nadie reconoce no se toca y queda un aviso.
  - Las normas y los documentos de la entidad se guardan por su *hash*, y `put` no reescribe uno que ya existe: volver a subir
    un huérfano viejo no le cambia la fecha, y la regla del día no lo protege. Hay que resolverlo antes de borrar esas carpetas.
  - Pide listar y borrar en `ObjectStorage`, que hoy no lo permite.
- Cabeceras de la SPA en Cloudflare (F0-06): `Content-Security-Policy` con `script-src 'self'` y
  `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS y `X-Content-Type-Options: nosniff`. Un
  `<meta>` de CSP no sirve: no admite `frame-ancestors`.
- `/api/*` servido bajo el mismo dominio que la web (como el proxy de Vite en desarrollo), para
  conservar la cookie `SameSite=Strict` y el chequeo de `Origin` sin CORS.
- Segundo factor del operador (F0-16): hoy entra solo con contraseña. Con él, comprobar cómo informa
  ZITADEL el segundo factor en el ID token (`amr`).
