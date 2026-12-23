# @app/api

Adaptador HTTP (Fastify 5) del núcleo y raíz de composición. Las reglas de seguridad que aplica:
`docs/diseno/000-D0-6-seguridad-base.md`; el porqué del diseño:
`docs/diseno/004-F0-05-api-identidad-sesion.md`.

## Qué hay

| Ruta | Qué es |
|---|---|
| `src/server.ts` | Arranque: `loadConfig` → `createDatabase` → `buildApp` → `listen`; `SIGTERM` cierra la app y el pool |
| `src/app.ts` | `buildApp(deps)`: crea la instancia sin escuchar (las pruebas usan `inject()`) |
| `src/config.ts` | `loadConfig(env)`: esquema Zod de las variables; falla al arrancar nombrando cada variable inválida. `loadObjectStorageConfig(env)`: las `OBJECT_STORAGE_*`, solo para lo que guarda objetos. `loadMailConfig(env)`: `PUBLIC_ORIGIN` y las `SMTP_*` y `MAIL_FROM`, para lo que envía correo (`SMTP_SECURITY=none` solo hacia *loopback*) |
| `src/composition-root.ts` | Único archivo que importa `infrastructure/` de los módulos: arma los casos de uso (`composePlatform(db, mail)`, `composeFormTemplates`, `composeAudits`, `composeReminders(db, audits, mail)`; `smtpMail(config)` o `noMail`, que falla cerrado, para lo que no envía) y conecta los puertos consumidores: los de `audits` a la fachada de `platform` (`auditActivityLogOf`, `accessPolicy`) y `ReminderSubjects` de `platform` a `getAudit` (`reminderSubjectsOf`). `entityTimeZone` (`America/Bogota`) fija el "hoy" de los recordatorios |
| `src/today-in.ts` | `todayIn(timeZone, now?)`: la fecha `YYYY-MM-DD` en una zona horaria |
| `src/plugins/` | Plugins comunes (tabla siguiente) |
| `src/identity/` | Puerto `IdentityProvider` (OIDC), adaptador `openid-client` y su falso en `testing/` |
| `src/modules/<m>/` | Rutas de cada módulo; solo importan su `application` y sus `contracts` |
| `src/testing/` | `inMemoryDeps(platform, now)`: los falsos cableados como la raíz cablea los adaptadores |
| `scripts/` | `seed.ts` (`pnpm db:seed`), `purge-sessions.ts` (`pnpm sessions:purge`), `purge-idempotency-keys.ts` (`pnpm idempotency:purge`) `register-form-template.ts` (`pnpm form-template:register`) `operator.ts` (`pnpm operator:invite` y `operator:disable`) `send-reminders.ts` (`pnpm reminders:send`) `regulations.ts` (`pnpm regulations:*`) y `evaluate.ts` (`pnpm evaluation:*`, el ejecutor del conjunto de evaluación de `evaluation/`) |

## Plugins, en orden de registro

El orden importa: el 404 de `problem-details` usa el limitador que registra `security`.

| Plugin | Qué hace |
|---|---|
| `correlation-id` | Usa `x-correlation-id` si cumple `^[A-Za-z0-9-]{8,64}$`, si no genera uno; lo devuelve en la respuesta y es la etiqueta `correlationId` de cada log (`genReqId`) |
| `security` | helmet (CSP `default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`), límite por IP (300/min; las rutas con `config: { rateLimit: authRateLimit }` comparten 20/min) y 403 `forbidden_origin` si un `POST`/`PUT`/`PATCH`/`DELETE` no trae `Origin` igual a `PUBLIC_ORIGIN` |
| `problem-details` | Manejador de errores y 404 en RFC 9457 |
| `session` | `@fastify/cookie` (firmadas con `COOKIE_SECRET`), `request.actor`, el *hook* `app.requireActor` y `app.requireCapability(capability)` (sesión → 401 `unauthenticated`; la política central la niega → 403 `forbidden`) |

## Agregar rutas de un módulo

1. Un plugin `FastifyPluginAsyncZod` en `src/modules/<m>/<algo>-routes.ts`, con los esquemas Zod de
   `@app/<m>/contracts` en `schema` (`body`, `querystring`, `params`, `response`).
2. Si la ruta exige una capacidad: `{ preValidation: app.requireCapability('<module>:<resource>:<action>') }`
   (como `preValidation`, para que sesión y permiso se resuelvan antes de validar lo que llegó) y
   `actorOf(request)` para leer el `Actor`. Si solo exige sesión: `{ preHandler: app.requireActor }`.
   Nunca se consulta el nombre de un rol. El caso de uso vuelve a comprobar la capacidad (segunda
   barrera, también para futuros adaptadores como MCP).
3. Si la ruta crea algo de negocio: cabecera `Idempotency-Key` obligatoria
   (`headers: z.looseObject({ [idempotencyKeyHeader]: z.uuid() })`), `claimIdempotencyKey` con el
   SHA-256 del cuerpo validado y el caso de uso con `resourceId` como id; `key_reused` → 422
   `idempotency_key_reused` (ver `modules/platform/README.md` § Idempotencia).
4. Registrarlo en `buildApp`, después de los plugins comunes; sus casos de uso llegan por las
   opciones del plugin, armados en la raíz de composición.

## Auditorías

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `POST /api/audits` (`{ title }`, cabecera `Idempotency-Key`) | `audits:audit:create` | 201 `AuditDto`; el reintento con la misma clave y cuerpo devuelve la misma auditoría; 422 `idempotency_key_reused`; 400 `validation_failed` (clave ausente o no UUID, título fuera de 3 a 200) |
| `GET /api/audits` | `audits:audit:read` | 200 `{ audits: AuditDto[] }`: las 200 más recientes en las que el actor participa (con `audits:audit:read_all`, todas las de la entidad) |
| `GET /api/audits/:auditId` | `audits:audit:read` | 200 `AuditDto`; 404 `not_found` si no existe, es de otra entidad o el actor no la ve (sin distinguir) |
| `GET /api/audits/:auditId/participants` | `audits:audit:read` | 200 `{ participants, canManage, candidates }` (candidatos solo para quien puede compartir); 404 como arriba |
| `PUT` y `DELETE /api/audits/:auditId/participants/:userId` | `audits:audit:read` y ser el líder, o `audits:participant:assign_all` | 204 (repetirlo no falla); 403; 404 (auditoría o persona); 409 `lead_cannot_be_removed` |
| `GET /api/audits/:auditId/regulations` | `audits:audit:read` | 200 `{ selected: string[], available: [{ code, title }] }`: las normas nacionales elegidas y las vigentes hoy; 404 como arriba |
| `PUT /api/audits/:auditId/regulations` (`{ codes }`, ≤ 50, sin repetir) | `audits:audit:update` y participar como líder o acompañante | 200 como el `GET`; 400 `unknown_regulation_codes` con la extensión `codes` (los rechazados: no existen o no están vigentes); 400 `validation_failed`; 403; 404 como arriba |

La creación queda en la bitácora (`audits:audit:created`) con el `correlationId` de la solicitud; la
elección de normas, como `audits:audit:regulations_updated`, solo si cambió (repetir el mismo `PUT` no
escribe). La búsqueda de una auditoría (`searchAuditSources`) usa solo las normas elegidas y los documentos
de su entidad; aún no tiene ruta (la usa el redactor de hallazgos en la Fase 1).

## Equipo

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /api/team` | `platform:user:read` | 200 `{ members, roles }`; cada invitado trae `emailStatus` (`pending`, `sent`, `failed`; `null` si nunca se envió) |
| `POST /api/team/invitations` (`{ name, email, roleId }`, `Idempotency-Key`; 10/min) | `platform:user:invite` | 201 `{ userId, emailStatus }` (`failed` si el correo no salió: la invitación queda igual); el reintento con la misma clave no manda otro correo; 409 `email_already_registered` con `registeredSince` (no nombra la otra entidad); 409 `admin_limit_reached`; 403 `cannot_grant_role`; 404 (rol ajeno); 422 `idempotency_key_reused` |
| `POST /api/team/invitations/:userId/resend` (`Idempotency-Key`; 10/min) | `platform:user:invite` | 201 `{ userId, emailStatus }`: renueva 7 días y reemplaza el correo anterior; 429 `resend_too_soon` (menos de 60 s desde un envío que no falló); 409 `admin_limit_reached`; 403 `cannot_grant_role`; 404 (no es una invitación de la entidad) |
| `DELETE /api/team/invitations/:userId` | `platform:user:invite` | 204; 403; 404 |
| `PUT /api/team/members/:userId/role` (`{ roleId }`) | `platform:role:assign` | 204; 403; 404; 409 `last_admin_required` o `admin_limit_reached` |
| `PUT /api/team/members/:userId/status` (`{ status }`) | `platform:user:disable` | como la anterior |

## Operador

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /api/operator/entities` | `operator:entity:read` | 200 `{ entities }`: las 200 más recientes con nombre, fecha y Jefes; sin "Plataforma" |
| `POST /api/operator/entities` (`{ entityName, name, email }`, `Idempotency-Key`; 10/min) | `operator:entity:invite` | 201 `{ entityId, userId, emailStatus }`; el reintento con la misma clave no duplica nada; 409 `email_already_registered` con `registeredSince`; 422 `idempotency_key_reused` |
| `POST /api/operator/entities/:entityId/heads` (`{ name, email }`, `Idempotency-Key`; 10/min) | `operator:head:invite` | 201 como la anterior; 404; 409 `admin_limit_reached` o `email_already_registered`; 422 |
| `POST /api/operator/entities/:entityId/heads/:userId/resend` (`Idempotency-Key`; 10/min) | `operator:head:invite` | 201 `{ userId, emailStatus }`; 404; 409 `admin_limit_reached`; 429 `resend_too_soon` |
| `DELETE /api/operator/entities/:entityId/heads/:userId` | `operator:head:invite` | 204; 404 |

El 404 es el mismo para una entidad que no existe, para "Plataforma" y para quien no sea un Jefe con
invitación pendiente en esa entidad. Las rutas que invitan comparten `invitation-requests.ts` con las del
equipo. Los operadores se gestionan por comando (el primero no lo puede invitar nadie):

```bash
pnpm operator:invite --email operador@… --name "<nombre>"   # repetirlo renueva y reenvía (tras 60 s)
pnpm operator:disable --email operador@…                    # su sesión muere en la siguiente solicitud
```

Salida 0 hecho y correo enviado; 1 `Rejected: <error>` o `Email: failed` (la invitación se conserva:
repetir el comando); 2 argumentos inválidos. El correo de un operador no puede ser también el de una
persona de otra entidad, y uno deshabilitado no se reactiva por comando.

## Avisos por correo (operador)

`pnpm reminders:send` manda un correo por cada aviso de recordatorio (`upcoming`, `due_today`, `overdue`)
de todas las entidades, una sola vez por fecha; repetirlo el mismo día no duplica y reintenta los que
fallaron. Imprime `Reminder emails: sent N, failed N, skipped N`; código 1 si alguno falló. Hasta el
despliegue lo ejecuta una persona; después, Cloud Scheduler → Cloud Run Job (D0-5).

## Recordatorios

Personales: todas exigen solo sesión (`app.requireActor`); programar lo autoriza el módulo dueño del
objeto (para `audit`, `audits:audit:read` y participación, a través de `ReminderSubjects`).
`:subjectType` es `audit`; `:subjectId`, un UUID. Sin `Idempotency-Key`: `PUT` y `DELETE` por objeto
ya son idempotentes.

| Ruta | Respuestas |
|---|---|
| `GET /api/reminders` | 200 `{ notices: ReminderNoticeDto[] }`: avisos activos del actor según la fecha de hoy en Colombia (`upcoming`, `due_today`, `overdue`), vencidos primero y luego por fecha |
| `GET /api/reminders/:subjectType/:subjectId` | 200 `ReminderDto`; 404 `not_found` si el actor no tiene recordatorio sobre ese objeto |
| `PUT /api/reminders/:subjectType/:subjectId` (`{ dueOn, earlyNoticeDays? }`) | 200 `ReminderDto` (programa o reprograma; uno por usuario y objeto); 400 `validation_failed` (fecha mal formada o inexistente, aviso distinto de 1 o 2, tipo o id inválidos); 400 `due_date_not_in_future`; 404 `not_found` si el objeto no existe, es de otra entidad o el actor no lo ve (sin distinguir) |
| `DELETE /api/reminders/:subjectType/:subjectId` | 204 siempre (marcar como hecho borra; repetirlo no falla) |

El título del objeto y las fechas no van a los logs: la URL solo lleva tipo e id.

## Registrar una plantilla (operador)

```bash
pnpm form-template:register --entity <uuid> --code FO-EM-05 --form-version 02 \
  --title "Informe de auditoría" --effective-from 2024-09-09 \
  --design ruta/fo-em-05.docx --schema ruta/fo-em-05.schema.json
```

El esquema es un JSON `{ "fields": [{ "name": "auditTitle", "kind": "text" }, …] }` (ver
`modules/platform/README.md` § Plantillas). Necesita `DATABASE_URL` y las `OBJECT_STORAGE_*` (con
`pnpm dev:up`, el Garage local). Salida y código:

| Código | Cuándo | Qué imprime |
|---|---|---|
| 0 | Registrada | Id de la versión, SHA-256 y tamaño del diseño |
| 1 | Rechazada por una regla | `Rejected: <error>` y, si aplica, una línea por diferencia (`kind_mismatch auditTitle (schema: text, design: raw_xml)`, `unknown_tag`, `unused_field`) o por error de sintaxis (`unclosed_loop findings`). Errores: `design_mismatch`, `invalid_template_syntax`, `not_a_docx`, `macro_enabled`, `too_large`, los del esquema (`invalid_field_name`…), los de los datos (`invalid_code`…), `duplicate_version`, `duplicate_effective_date` |
| 2 | El archivo de esquema no tiene la forma | `Invalid schema file:` y una línea por campo |

Repetirlo con los mismos datos responde `duplicate_version` y no duplica nada. Si el almacenamiento no
responde (`OBJECT_STORAGE_TIMEOUT_MS`, 10 s por defecto), el comando falla sin dejar fila.

## Corpus normativo (operador)

Un comando con subcomandos, `apps/api/scripts/regulations.ts`. Necesita `DATABASE_URL`, las
`OBJECT_STORAGE_*` y `GEMINI_API_KEY` (opcionales `GEMINI_TIMEOUT_MS`, 20 s, y `CORPUS_SOURCE_HOSTS`). Nunca
imprime la clave.

| Comando | Qué hace |
|---|---|
| `pnpm regulations:source:add --code DEC-1083-2015 --title "Decreto 1083 de 2015" --kind law\|decree\|guide --url <https> [--prefixes 2.2.21.,2.2.22.] [--compiles-into DEC-1083-2015]` | Registra una norma o una guía (idempotente; una guía, sin `--prefixes` ni `--compiles-into`) |
| `pnpm regulations:ingest --code <código>` | Descarga, analiza y guarda una versión candidata con sus vectores, o responde `unchanged`; sobre una guía, `Rejected: source_needs_file` |
| `pnpm regulations:ingest --code GUIA-AUD-DAFP --file <guía.pdf> --version 5` | Lee el PDF de una guía y guarda una versión candidata con su versión oficial, el archivo y sus secciones, o responde `unchanged`; sobre una ley o decreto, `Rejected: source_needs_url` |
| `pnpm regulations:watch` | `ingest` de todas las normas; una que falla no detiene las demás. Una guía no se descarga: `manual_review, check <url> (loaded <versión>, v5)` para que el operador compare la página con lo cargado |
| `pnpm regulations:candidates` | Versiones sin aprobar, con conteos y *hash* (de una guía, versión oficial, archivo y páginas) |
| `pnpm regulations:approve --version <uuid> --effective-from AAAA-MM-DD --by "<nombre>" --note "<motivo>"` | Vuelve vigente una versión desde esa fecha |
| `pnpm regulations:source:retire --code <código> --retired-from AAAA-MM-DD --by "<nombre>" --note "<motivo>"` | Retira una norma desde esa fecha (repetirlo con la misma fecha: `already retired`) |
| `pnpm regulations:document:register --entity <uuid> --code PR-EM-01 --title "<título>" --kind procedure\|statute --version 09 --effective-from AAAA-MM-DD --by "<nombre>" --note "<motivo>" --file <documento.pdf>` | Lee el PDF, guarda la copia y registra la versión con sus secciones y vectores, o responde `unchanged`; un PDF inválido es `Rejected: read_failed: <motivo>` |
| `pnpm regulations:document:retire --entity <uuid> --code <código> --retired-from AAAA-MM-DD --by "<nombre>" --note "<motivo>"` | Retira un documento de la entidad desde esa fecha |
| `pnpm regulations:search --query "<texto>" [--as-of AAAA-MM-DD] [--codes A,B] [--entity <uuid>] [--k 5]` | Busca en lo vigente (hoy en Bogotá por defecto), con los documentos de la entidad si se da `--entity`, y muestra citas o el motivo de "sin fuente" |

Códigos de salida: 0 hecho o `unchanged`; 1 rechazado por una regla (`Rejected: <error>`), una fuente que
falló en `watch`; 2 argumentos inválidos. La calibración del umbral la hace `pnpm evaluation:retrieval
--entity <uuid>` (`evaluation/retrieval/README.md`).

Documentos de la entidad: la vigencia es la "Fecha actualización" del encabezado del PR-EM (si el documento
no trae día, el primero del mes que trae) y la versión, la oficial ("Versión: 09"). Reemplazar y retirar:
`docs/diseno/016-F0-13-documentos-entidad-normas.md` § Reemplazar y retirar.

Alta del corpus base (Cancillería, `https://cancilleria.gov.co/sites/default/files/Normograma/docs/`, sin
`www`, que responde 403): Ley 87 de 1993 (`ley_0087_1993.htm`); Decreto 1083 de 2015
(`decreto_1083_2015.htm`, `--prefixes 2.2.21.,2.2.22.,2.2.23.`) antes que los que lo modifican; Decretos 648
de 2017, 1499 de 2017 y 338 de 2019 (`decreto_0648_2017.htm`, `decreto_1499_2017.htm`,
`decreto_0338_2019.htm`, con `--compiles-into DEC-1083-2015`). Después `ingest` de cada uno, revisar
`candidates`, `approve` y `pnpm evaluation:retrieval`.

Guía del DAFP (F0-14, `docs/diseno/018-F0-14-guia-dafp-corpus.md`): `source:add --code GUIA-AUD-DAFP --title
"Guía del DAFP para la gestión estratégica de la auditoría interna" --kind guide --url
https://www.funcionpublica.gov.co/eva_/publicaciones`; `ingest --file
Guia_Gestion_Estrategica_Auditoria_Interna_V5.pdf --version 5`; revisar la candidata (títulos, tablas, sin
vector en portada y anexos) antes de `approve --effective-from 2026-07-01`; recalibrar con
`pnpm evaluation:retrieval --entity`.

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

`GET /api/auth/login?returnTo=/ruta` → proveedor (Keycloak en desarrollo, ZITADEL en la beta) → `GET /api/auth/callback` → cookie
`__Host-session` y redirección a `PUBLIC_ORIGIN` + `returnTo` (o `/?login_error=failed|not_registered|email_not_verified`). Una identidad sin cuenta con el
correo verificado e invitado activa la invitación antes de abrir la sesión.
Si el ingreso se rechaza (`not_registered`, `email_not_verified`), la API cierra además la sesión del
proveedor (`endProviderSession`), para que el siguiente intento vuelva a pedir credenciales. Si el
proveedor no permite cerrarla servidor a servidor (ZITADEL no entrega *refresh token* sin
`offline_access`), redirige el navegador a su cierre (`logoutUrl(refusedLogin)`), que vuelve a
`/?login_error=…`.
Cada ingreso pide la contraseña otra vez (`prompt=login`), aunque el proveedor conserve su sesión, y
el callback rechaza un ID token cuyo `auth_time` tenga más de 5 min (`max_age`): un proveedor que
ignorara `prompt=login` no deja entrar (falla cerrado).
`GET /api/me` devuelve el `ActorDto`. `POST /api/auth/logout` (con `Origin`) borra la sesión y devuelve
`{ logoutUrl }`, la URL de cierre del proveedor a la que la web debe navegar.
El inicio y el cierre exitosos quedan en la bitácora (`platform:session:started` y
`platform:session:ended`) con el `correlationId` de la solicitud; si la bitácora falla, el callback
responde 500 y no entrega la cookie.

## Probar

- Rutas: `src/app.test.ts`, `src/audit-routes.test.ts`, `src/operator-routes.test.ts` y `src/reminder-routes.test.ts` con `buildApp`, `inject()`,
  `createInMemoryPlatform()` (`@app/platform/application/testing`), `inMemoryDeps()` y
  `createFakeIdentityProvider()`. Una ruta de prueba se
  registra en la propia prueba antes del primer `inject()`.
- Con la base real: `src/api.int.test.ts` con `composePlatform`, `composeAudits` y el mismo proveedor
  falso; `src/audit-activity-log.contract.int.test.ts` corre el contrato de `AuditActivityLog` contra
  el adaptador de la raíz, y `src/reminder-subjects.contract.int.test.ts` el de `ReminderSubjects`
  contra `reminderSubjectsOf(composeAudits(…))`.
- Correo: los que envían la API y Keycloak llegan a Mailpit (<http://localhost:8025>, también su API
  `/api/v1`); `src/team-routes.test.ts` usa el correo falso (`createFakeMailer`) por `inMemoryDeps`.
- Con la beta local (ZITADEL y Brevo): `node --env-file=.env.beta apps/api/src/server.ts` y `pnpm dev:web`
  (ver `infra/README.md`).
- A mano: `pnpm dev:up && pnpm db:setup && pnpm db:seed`, `pnpm dev:api` y `pnpm dev:web`, y abrir
  <http://localhost:5173> (usuarios `jefe`, `auditor`, `auxiliar`, `operador` y `nuevo` —sin cuenta—, contraseña
  `KEYCLOAK_AUDITOR_PASSWORD`). El navegador
  llega a la API por el proxy de Vite, así que `PUBLIC_ORIGIN` es `http://localhost:5173` y los
  `POST`, `PUT` y `DELETE` llevan ese `Origin`. Con curl, también por `http://localhost:5173/api/...`.
