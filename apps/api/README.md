# @app/api

Adaptador HTTP (Fastify 5) del núcleo y raíz de composición. Las reglas de seguridad que aplica:
`docs/diseno/000-D0-6-seguridad-base.md`; el porqué del diseño:
`docs/diseno/004-F0-05-api-identidad-sesion.md`.

## Qué hay

| Ruta | Qué es |
|---|---|
| `src/server.ts` | Arranque: `loadConfig` → `createDatabase` → `buildApp` → `listen`; `SIGTERM` cierra la app y el pool |
| `src/app.ts` | `buildApp(deps)`: crea la instancia sin escuchar (las pruebas usan `inject()`) |
| `src/config.ts` | `loadConfig(env)`: esquema Zod de las variables; falla al arrancar nombrando cada variable inválida. `loadRegulationsConfig(env)`: además, las `OBJECT_STORAGE_*` y las del modelo de vectores. `loadMailConfig(env)`: `PUBLIC_ORIGIN` y las `SMTP_*` y `MAIL_FROM`, para lo que envía correo (`SMTP_SECURITY=none` solo hacia *loopback*). `loadIdentityAdminConfig(env)`: las `IDENTITY_ADMIN_*` y el emisor sin barra final, para lo que crea o cierra cuentas (servidor y comando del operador). `loadPdfConfig(env)`: `GOTENBERG_URL` (obligatoria para el servidor; `https` fuera de esta máquina) y `GOTENBERG_TIMEOUT_MS` |
| `src/composition-root.ts` | Único archivo que importa `infrastructure/` de los módulos: arma los casos de uso (`composePlatform(db, mail)`, `composeFormTemplates`, `composeEntityDocuments`, `composeAudits`, `composeAuditPlan` (aparte: pide almacenamiento y Gotenberg), `composeChecklist` (aparte: llena un formato), `composeAnnualAuditPlans` (aparte: pide almacenamiento), `composeReminders(db, audits, mail)`; `smtpMail(config)` o `noMail`, que falla cerrado, para lo que no envía) y conecta los puertos consumidores: los de `audits` a la fachada de `platform` (`auditActivityLogOf`, `auditFormsOf`, `accessPolicy`) y `ReminderSubjects` de `platform` a `getAudit` (`reminderSubjectsOf`) y `PendingEntityRequests` a `regulations` (`pendingEntityRequestsOf`, en `composeEntityAdministration`). `entityTimeZone` (`America/Bogota`) fija el "hoy" de los recordatorios |
| `src/binary-body.ts` | `binaryBodyParser(app, contentType, maxBytes)`: el cuerpo de una ruta con archivo. Va en su propio plugin, con el permiso en `onRequest`: se niega antes de leer el archivo |
| `src/send-attachment.ts` | `sendAttachment(reply, { name, format, bytes })`: un archivo para descargar, con nombre fijo en ASCII y `no-store` |
| `src/today-in.ts` | `todayIn(timeZone, now?)`: la fecha `YYYY-MM-DD` en una zona horaria |
| `src/plugins/` | Plugins comunes (tabla siguiente) |
| `src/identity/` | Puerto `IdentityProvider` (OIDC), adaptador `openid-client` y su falso en `testing/` |
| `src/modules/<m>/` | Rutas de cada módulo; solo importan su `application` y sus `contracts` |
| `src/testing/` | `inMemoryDeps(platform, now, mailer?, accounts?)`: los falsos cableados como la raíz cablea los adaptadores |
| `scripts/` | `seed.ts` (`pnpm db:seed`), `purge-sessions.ts` (`pnpm sessions:purge`), `purge-idempotency-keys.ts` (`pnpm idempotency:purge`) `operator.ts` (`pnpm operator:invite` y `operator:disable`) `send-reminders.ts` (`pnpm reminders:send`) `regulations.ts` (`pnpm regulations:*`) y `evaluate.ts` (`pnpm evaluation:*`, el ejecutor del conjunto de evaluación de `evaluation/`) |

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
| `POST /api/audits` (`{ title, leadUserId }`, cabecera `Idempotency-Key`) | `audits:audit:create` (solo el Jefe) | 201 `AuditDto`; el reintento con la misma clave y cuerpo devuelve la misma auditoría; 422 `lead_not_assignable` o `idempotency_key_reused`; 400 `validation_failed` (clave ausente o no UUID, título fuera de 3 a 200, sin líder) |
| `PUT /api/audits/:auditId/lead` (`{ userId }`) | `audits:participant:assign_all` | 204 (repetirlo no cambia nada); el anterior queda como acompañante; 403; 404; 422 `lead_not_assignable` |
| `GET /api/audit-lead-candidates` | `audits:audit:read`, y `audits:audit:create` o `audits:participant:assign_all` | 200 `{ candidates: [{ userId, displayName }] }`: usuarios activos que pueden editar auditorías |
| `GET /api/audits` | `audits:audit:read` | 200 `{ audits: AuditDto[] }`: las 200 más recientes en las que el actor participa (con `audits:audit:read_all`, todas las de la entidad) |
| `GET /api/audit-overview` | `audits:audit:read` | 200 `{ audits: [{ id, title, role, leadName \| null, currentStep \| null, canAct, plan: { status, regulationsMissing, missingBoxes, start \| null, pendingSignatures } }], truncated }`: las mismas 200, las más urgentes primero, sin el contenido del plan; `truncated` si hay más |
| `GET /api/audits/:auditId` | `audits:audit:read` | 200 `AuditDto`; 404 `not_found` si no existe, es de otra entidad o el actor no la ve (sin distinguir) |
| `GET /api/audits/:auditId/participants` | `audits:audit:read` | 200 `{ participants, canManage, candidates }` (candidatos solo para quien puede compartir); 404 como arriba |
| `PUT` y `DELETE /api/audits/:auditId/participants/:userId` | `audits:audit:read` y ser el líder, o `audits:participant:assign_all` | 204 (repetirlo no falla); 403; 404 (auditoría o persona); 409 `lead_cannot_be_removed` |
| `GET /api/audits/:auditId/regulations` | `audits:audit:read` | 200 `{ selected: [{ code, title \| null, canRemove, usedInCriteria }], available: [{ code, title }], canEdit, planApproved }`: las normas nacionales elegidas (`title` nulo = ya no vigente) y las vigentes hoy; 404 como arriba |
| `PATCH /api/audits/:auditId/regulations` (`{ add, remove }`, ≤ 50 cada una, sin repetir ni cruzarse) | `audits:audit:update` y participar como líder o acompañante, o `audits:audit:update_all` | 200 como el `GET`; 403 `regulation_not_removable`; 409 `plan_approved`, `regulation_in_use` o `regulations_required`; 400 `unknown_regulation_codes` con la extensión `codes` (los rechazados: no existen o no están vigentes); 400 `validation_failed`; 403; 404 como arriba |
| `GET /api/audits/:auditId/plan` | `audits:audit:read` | 200 `{ planId \| null, version, content, revision, canEdit, canManage, lastChange: { displayName \| null, at } \| null, missing, approval \| null, previousVersions }`; `revision` 0 si nadie lo ha escrito; `missing`, las casillas por llenar antes de aprobar; `approval`, quién, cuándo, `pendingSignatures` y `documents`; 404 como arriba |
| `PUT /api/audits/:auditId/plan` (`{ revision, content, acceptedSuggestionIds? }`, hasta 512 KB) | `audits:audit:update` y ser el líder, o `audits:audit:update_all` | 200 como el `GET`; 409 `plan_changed` (otra persona guardó antes), `plan_approved` o `criterion_regulation_not_chosen`; 400 `plan_dates_out_of_order` con la extensión `fields`; 400 `validation_failed`; 403; 404. Repetirlo no cambia nada |
| `POST /api/audits/:auditId/plan/suggestions` (`Idempotency-Key`; 5/min) | Como el `PUT` del plan | 200 `{ suggestions, uncoveredCodes, discarded }`, hasta 100 s; 409 `suggestions_need_plan_data` (con `missing`), `plan_approved`; 429 `suggestions_daily_limit`; 503 `assistant_backup_available` (el modelo principal agotó su cupo: se repite con `{ useBackup: true }` y la misma clave), `assistant_busy` (se puede reintentar), `service_limit_reached` (cuota agotada). La causa va al log |
| `GET /api/audits/:auditId/plan/suggestions` | Como el `PUT` del plan | 200 las que nadie ha decidido de la última propuesta; 409 `plan_approved` |
| `POST /api/audits/:auditId/plan/suggestions/:suggestionId/rejection` | Como el `PUT` del plan | 204, también si ya estaba rechazada; 404; 409 `suggestion_decided`, `plan_approved` |
| `GET /api/audits/:auditId/plan/form` | `audits:audit:read` | 200 `{ source: 'official' \| 'provisional', formVersion \| null, signers }`: con qué formato saldría el plan y qué firmas tiene; 404 como arriba |
| `POST /api/audits/:auditId/plan/downloads` (`{ output: 'docx' \| 'pdf' }`; 20/min) | `audits:audit:read` | 200 el archivo (`FO-EM-03.docx` o `.pdf`); 409 `regulations_required`, `plan_approved`; 503 `reader_busy`; 503 `pdf_unavailable` (el Word sigue funcionando); 400; 404 como arriba. Es `POST` porque fija la versión del formato y escribe la bitácora |
| `POST /api/audits/:auditId/plan/approval` (`{ revision, signatures: { lead_auditor?, process_owner? } }`, hasta 256 KB; `Idempotency-Key`; 10/min) | Como el `PUT` del plan | 200 como el `GET`. Cada firma son trazos de puntos enteros en 600 × 200 (hasta 100 trazos y 3000 puntos), nunca una imagen. 400 `plan_incomplete` (con `fields`), `signature_empty`; 409 `plan_changed`, `plan_approved`, `regulations_required`, `official_form_required`, `signature_not_in_form`; 503 `pdf_unavailable`, `reader_busy`: no queda aprobado |
| `POST /api/audits/:auditId/plan/versions/:planId/signed-documents` (`application/pdf`, hasta 20 MB; `Idempotency-Key`; 10/min) | Como el `PUT` del plan | 201 como el `GET`; 400 `not_a_pdf`; 409 `plan_not_approved`, `plan_annulled`; 413; 415 |
| `POST /api/audits/:auditId/plan/versions` (`{ reason }`, de 10 a 500 caracteres; `Idempotency-Key`) | Como el `PUT` del plan | 201 como el `GET`, con la versión siguiente en borrador; 409 `plan_not_approved` |
| `POST /api/audits/:auditId/plan/documents/:documentId/downloads` (20/min) | `audits:audit:read` | 200 el PDF guardado, también el de una versión anulada; 404 |
| `GET /api/audits/:auditId/checklist` | `audits:audit:read` | 200 `{ status, canEdit, criteria, items: [{ id, phase, question, criterion \| null, revision, criterionInPlan \| null, lastChange }] }`; `status` `locked` si el plan no está aprobado; 404 como arriba. Los cuatro cambios siguientes responden lo mismo |
| `POST /api/audits/:auditId/checklist/items` (`{ phase, question, criterion \| null }`; `Idempotency-Key`) | `audits:checklist:update` y participar, o `audits:audit:update_all` | 201; 409 `checklist_locked`, `criterion_not_in_plan`, `too_many_checklist_items` (200); 400 `validation_failed` (vacía o de más de 1000 caracteres); 422 `idempotency_key_reused`; 403; 404 |
| `PUT /api/audits/:auditId/checklist/items/:itemId` (`{ revision, phase, question, criterion }`) | Como el `POST` | 200; 409 `checklist_item_changed` (otra persona la guardó antes), `checklist_locked`, `criterion_not_in_plan`; 404 también si la quitaron. Repetirlo no cambia nada |
| `PUT /api/audits/:auditId/checklist/items/:itemId/position` (`{ afterItemId \| null }`) | Como el `POST` | 200; 409 `checklist_item_changed` si la vecina ya no está en la fase, `checklist_locked`. No escribe en la bitácora |
| `DELETE /api/audits/:auditId/checklist/items/:itemId` | Como el `POST` | 200, también si ya estaba quitada; 409 `checklist_locked` |
| `GET /api/audits/:auditId/checklist/form` | `audits:audit:read` | 200 `{ source, formVersion \| null }` |
| `POST /api/audits/:auditId/checklist/downloads` (`{ output }`; 20/min) | `audits:audit:read` | 200 el archivo (`FO-EM-04.docx` o `.pdf`); 409 `checklist_locked`; 503 `reader_busy`, `pdf_unavailable` |
| `GET /api/annual-audit-plans` | `audits:annual_plan:read` (solo el Jefe, como las tres siguientes) | 200 `{ years: [{ year, versions: [{ id, version, status, annullable, displayName \| null, at, annulment \| null }] }] }`, del año y la versión más recientes a los más antiguos |
| `POST /api/annual-audit-plans/:year/versions` (`application/pdf`, hasta 20 MB; `Idempotency-Key`; 10/min) | `audits:annual_plan:register` | 201 como el `GET`; 400 `not_a_pdf` o `validation_failed` (año fuera de 2000 al siguiente, en hora de Colombia); 413; 415; 422 `idempotency_key_reused` |
| `PUT /api/annual-audit-plans/versions/:versionId/annulment` (`{ reason }`, de 10 a 500 caracteres) | `audits:annual_plan:annul` | 200 como el `GET`, también si ya estaba anulada; 404; 409 `not_latest` |
| `GET /api/annual-audit-plans/versions/:versionId/file` (20/min) | `audits:annual_plan:read` | 200 el PDF (`plan-anual-<año>-v<versión>.pdf`), también el de una versión reemplazada o anulada; 404. Es `GET` porque no escribe en la bitácora |

La creación queda en la bitácora (`audits:audit:created`, con el líder en `details`) con el `correlationId` de la solicitud; el cambio de líder, como `audits:audit:lead_changed`; la
elección de normas, como `audits:audit:regulations_updated`, solo si cambió (repetir el mismo `PATCH` no
escribe). La búsqueda de una auditoría (`searchAuditSources`) usa solo las normas elegidas y los documentos
de su entidad; aún no tiene ruta (la usa el redactor de hallazgos en la Fase 1).

## Equipo

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /api/team` | `platform:user:read` | 200 `{ members, roles }`; cada invitado trae `emailStatus` (`pending`, `sent`, `failed`; `null` si nunca se envió) |
| `POST /api/team/invitations` (`{ name, email, roleId }`, `Idempotency-Key`; 10/min) | `platform:user:invite` | 201 `{ userId, emailStatus }` (`failed` si el correo no salió: la invitación queda igual); el reintento con la misma clave no manda otro correo; 409 `email_already_registered` con `registeredSince` (no nombra la otra entidad); 409 `admin_limit_reached`; 403 `cannot_grant_role`; 404 (rol ajeno); 422 `idempotency_key_reused` |
| `POST /api/team/invitations/:userId/resend` (`Idempotency-Key`; 10/min) | `platform:user:invite` | 201 `{ userId, emailStatus }`: renueva 7 días y reemplaza el correo anterior; 429 `resend_too_soon` (menos de 60 s desde un envío que no falló); 409 `admin_limit_reached`; 403 `cannot_grant_role`; 404 (no es una invitación de la entidad) |
| `DELETE /api/team/invitations/:userId` | `platform:user:invite` | 204 (también si el proveedor no pudo cerrar la cuenta: queda un aviso en el log con el `userId`); 403; 404 |
| `PUT /api/team/members/:userId/role` (`{ roleId }`) | `platform:role:assign` | 204; 403; 404; 409 `last_admin_required` o `admin_limit_reached` |
| `PUT /api/team/members/:userId/status` (`{ status }`) | `platform:user:disable` | 200 `{ account }`: `failed` si la cuenta del proveedor no siguió el cambio (repetir la solicitud lo completa); errores como la anterior |

## Operador

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /api/operator/entities` | `operator:entity:read` | 200 `{ entities }`: las 200 más recientes con nombre, fecha, Jefes, estado (`status`) y `deactivation` (`{ at, note }` o `null`); sin "Plataforma" |
| `PUT /api/operator/entities/:entityId/status` (`{ status, note? }`; 10/min) | `operator:entity:deactivate` | 200 `{ accounts }`: `failed` si alguna cuenta del proveedor no siguió el cambio (repetir la solicitud lo completa; `warn` con el `entityId`); 404 |
| `POST /api/operator/entities` (`{ entityName, name, email }`, `Idempotency-Key`; 10/min) | `operator:entity:invite` | 201 `{ entityId, userId, emailStatus }`; el reintento con la misma clave no duplica nada; 409 `email_already_registered` con `registeredSince`; 422 `idempotency_key_reused` |
| `POST /api/operator/entities/:entityId/heads` (`{ name, email }`, `Idempotency-Key`; 10/min) | `operator:head:invite` | 201 como la anterior; 404; 409 `entity_deactivated`, `admin_limit_reached` o `email_already_registered`; 422 |
| `POST /api/operator/entities/:entityId/heads/:userId/resend` (`Idempotency-Key`; 10/min) | `operator:head:invite` | 201 `{ userId, emailStatus }`; 404; 409 `entity_deactivated` o `admin_limit_reached`; 429 `resend_too_soon` |
| `DELETE /api/operator/entities/:entityId/heads/:userId` | `operator:head:invite` | 204 (con el mismo aviso en el log); 404 |

El 404 es el mismo para una entidad que no existe, para "Plataforma" y para quien no sea un Jefe con
invitación pendiente en esa entidad. Las rutas que invitan comparten `invitation-requests.ts` con las del
equipo, y todas las que llevan `Idempotency-Key`, `src/idempotent-requests.ts`. Los operadores se gestionan por comando (el primero no lo puede invitar nadie):

```bash
pnpm operator:invite --email operador@… --name "<nombre>"   # repetirlo renueva y reenvía (tras 60 s)
pnpm operator:disable --email operador@…                    # su sesión muere en la siguiente solicitud
```

Salida 0 hecho; 1 `Rejected: <error>`, `Email: failed` (la invitación se conserva) o `Account: still enabled`
(ya no entra a la app, pero su cuenta del proveedor sigue viva): repetir el comando; 2 argumentos inválidos. El correo de un operador no puede ser también el de una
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

## Formatos

El Jefe de Control administra los formatos de su entidad. Rutas bajo `/api/form-templates`
(`src/modules/platform/form-template-routes.ts`):

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /` | `platform:form_template:read` | 200 `{ formTemplates, baseForms }`: por código, sus versiones de la más nueva a la más vieja, con estado de hoy, firma y anulación; y los formatos que la app llena |
| `GET /base/:code` | `platform:form_template:read` | 200 el `.docx` base con sus marcadores; 404 si la app no llena ese formato |
| `POST /inspections?code=&fileName=&optionalSections=` (.docx, hasta 10 MB; 30/min) | `platform:form_template:register` | 200 `{ fields, comparison, knownFields }` sin guardar nada (`knownFields`: marcadores desconocidos, de otro tipo y faltantes, o `null`); 400 `unsupported_file_extension`, `not_a_docx`, `macro_enabled`, `external_content`, `invalid_template` con `issues` (hasta 50); 413; 415; 503 `reader_busy` |
| `POST /?code=&formVersion=&title=&effectiveFrom=&fileName=&optionalSections=` (.docx; `Idempotency-Key`; 10/min) | `platform:form_template:register` | 201 `{ versionId, code, formVersion, effectiveFrom }`; los 400 anteriores y `validation_failed`; 409 `duplicate_version`, `duplicate_effective_date`; 413; 415; 422; 503 |
| `PUT /versions/:versionId/annulment` (`{ note }`) | `platform:form_template:annul` | 200 `{ versionId, code }`; 404; 409 `not_latest` |

`optionalSections` son rutas separadas por comas: vacío es "ninguna"; ausente, que nadie ha elegido, y se
proponen las de la versión anterior.

## Corpus normativo (operador)

El operador administra el corpus desde la pantalla "Normas": registrar, cargar, cambiar los
artículos, revisar, aprobar, descartar, retirar, reactivar y responder las solicitudes. Sus rutas, todas bajo `/api/operator/regulations`:

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /` | `regulations:source:read` | 200 `{ sources }`: estado de hoy, historial, candidatas y última carga de cada norma |
| `POST /sources` (`Idempotency-Key`) | `regulations:source:create` | 201 `{ code }`; 400 `validation_failed`, `source_host_not_allowed`, `unknown_compiles_into`; 409 `source_already_registered`; 422 |
| `POST /sources/:code/ingestions` (cuerpo opcional `{ articlePrefixes }`: sin él, conserva los artículos; `[]`, la norma completa; `Idempotency-Key`; 10/min) | `regulations:version:ingest` | 202 `{ ingestionId }`; 400 si un artículo no es un número o es una guía; 404; 409 `ingestion_in_progress`, `source_needs_file`; 422 |
| `POST /sources/:code/files?officialVersion=&fileName=` (`application/pdf`, hasta 20 MB; `Idempotency-Key`; 10/min) | `regulations:version:ingest` | 202 como la anterior; 400 `not_a_pdf`, `unsupported_file_extension`; 404; 409 `ingestion_in_progress`, `source_needs_url`; 413 `payload_too_large`; 415 `unsupported_media_type`; 422 |
| `POST /sources/:code/retirements` (`{ retiredFrom, note }`, `Idempotency-Key`) | `regulations:source:retire` | 201 `{ code, retiredFrom }`; 404; 409 `nothing_to_retire`, `already_retired`, `retired_from_not_after_current`; 422 |
| `POST /sources/:code/reactivations` (`{ effectiveFrom, note }`, `Idempotency-Key`) | `regulations:source:reactivate` | 201 `{ code, effectiveFrom }`; 404; 409 `not_retired`, `effective_from_not_after_current`; 422 |
| `GET /requests` | `regulations:request:resolve` | 200 `{ requests }`: las 200 pendientes más antiguas de todas las entidades, con el nombre de la entidad |
| `PUT /requests/:entityId/:requestId/resolution` (`{ outcome: fulfilled \| rejected, response }`) | `regulations:request:resolve` | 200 `{ requestId, status }`; 404; 409 `request_closed` |
| `GET /versions/:versionId/comparison` | `regulations:source:read` | 200: cada artículo o sección con su cambio frente a la última versión aprobada; 404 |
| `PUT /versions/:versionId/approval` (`{ effectiveFrom, note }`) | `regulations:version:approve` | 200; 404; 409 `already_approved`, `version_dismissed`, `effective_from_not_after_current` |
| `PUT /versions/:versionId/dismissal` (`{ note }`) | `regulations:version:dismiss` | 200; 404; 409 `already_approved` |

El Jefe de Control usa las suyas (`src/modules/regulations/regulation-routes.ts`), bajo `/api/regulations`:

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /` | `regulations:access` | 200 `{ regulations }`: las vigentes hoy, con sus artículos; sin nombres ni notas del operador |
| `GET /requests` | `regulations:request:read` | 200 `{ requests }`: las 100 más recientes de su entidad |
| `POST /requests` (`{ kind: include, norm }`, `{ kind: change, code }` o `{ kind: remove, code }`, más `reason` y, salvo en `remove`, `articlePrefixes?`; `Idempotency-Key`; 10/min) | `regulations:request:create` | 201 `{ requestId }`; 400; 409 `regulation_not_in_force`; 422 |
| `PUT /requests/:requestId/cancellation` | `regulations:request:create` | 200 `{ requestId, status }`; 404; 409 `request_closed` |

Y administra los documentos de su entidad (`entity-document-routes.ts`), bajo `/api/regulations/documents`:

| Ruta | Capacidad | Respuestas |
|---|---|---|
| `GET /` | `regulations:document:read` | 200 `{ documents }`: estado de hoy, si se puede retirar e historial (versiones, retiros y anulaciones) |
| `POST /?code=&title=&kind=&officialVersion=&effectiveFrom=&note=&fileName=` (`application/pdf`, hasta 20 MB; `Idempotency-Key`; 10/min) | `regulations:document:register` | 201 `{ status: created \| unchanged, versionId, pageCount, sectionCount }`; 400 `validation_failed`, `unsupported_file_extension`, `no_sections`, `document_unreadable` con `reason`; 409 `document_conflict`, `effective_from_not_after_current`; 413; 415; 422; 503 `embedding_unavailable`, `time_limit_exceeded` (100 s), `reader_busy` |
| `POST /:code/retirements` (`{ retiredFrom, note }`, `Idempotency-Key`) | `regulations:document:retire` | 201 `{ retirementId, code, retiredFrom }`; 404; 409 `nothing_to_retire`, `already_retired`, `retired_from_not_after_current`; 422 |
| `PUT /versions/:id/annulment` y `PUT /retirements/:id/annulment` (`{ note }`) | `regulations:document:annul` | 200 `{ code }`; 404; 409 `not_latest` |

Un registro espera la respuesta: lee el PDF en un proceso aparte (`packages/documents`) y pide los vectores.
La vigencia es la "Fecha actualización" del encabezado del PR-EM (si no trae día, el primero del mes) y la
versión, la oficial ("Versión: 09").

Una carga corre dentro del proceso de la API y la pantalla consulta su estado: tope de 10 minutos, y a los 15
sin terminar cuenta como interrumpida. Al detener la API, las que estaban en curso quedan `interrupted`. Por
eso el servidor exige las `OBJECT_STORAGE_*` y `GEMINI_API_KEY` al arrancar. Las sugerencias del plan las
redacta `DRAFTING_MODEL`: `gemini-4-hydrogen` (por defecto, misma clave) o `claude-sonnet-5-6` (de pago, exige
`CLAUDE_API_KEY`); con el segundo, Gemini queda de respaldo para cuando se agoten los
créditos; `DRAFTING_TIMEOUT_MS` (90 s) es cuánto esperan.

Por comando (`apps/api/scripts/regulations.ts`) queda lo que no tiene pantalla. Necesita las mismas variables
(opcionales `GEMINI_TIMEOUT_MS`, 20 s, y `CORPUS_SOURCE_HOSTS`). Nunca imprime la clave.

| Comando | Qué hace |
|---|---|
| `pnpm regulations:watch` | Busca cambios en todas las normas; un texto nuevo queda por revisar en la pantalla, y una que falla no detiene las demás. Una guía no se descarga: `manual_review, check <url> (loaded <versión>, v5)` para que el operador compare la página con lo cargado |
| `pnpm regulations:search --query "<texto>" [--as-of AAAA-MM-DD] [--codes A,B] [--entity <uuid>] [--k 5]` | Busca en lo vigente (hoy en Bogotá por defecto), con los documentos de la entidad si se da `--entity`, y muestra citas o el motivo de "sin fuente" |

Códigos de salida: 0 hecho o `unchanged`; 1 rechazado por una regla (`Rejected: <error>`), una fuente que
falló en `watch`; 2 argumentos inválidos. La calibración del umbral la hace `pnpm evaluation:retrieval
--entity <uuid>` (`evaluation/retrieval/README.md`).

Alta del corpus base, desde "Registrar norma" (enlaces de la Cancillería,
`https://cancilleria.gov.co/sites/default/files/Normograma/docs/…`, sin `www`, que responde 403), en este orden:

| Código | Enlace | Artículos que se cargan | Decreto que lo compila |
|---|---|---|---|
| `LEY-87-1993` | `ley_0087_1993.htm` | — | — |
| `DEC-1083-2015` | `decreto_1083_2015.htm` | Ver abajo | — |
| `DEC-648-2017` | `decreto_0648_2017.htm` | — | `DEC-1083-2015` |
| `DEC-1499-2017` | `decreto_1499_2017.htm` | — | `DEC-1083-2015` |
| `DEC-338-2019` | `decreto_0338_2019.htm` | — | `DEC-1083-2015` |
| `GUIA-AUD-DAFP` | `https://www.funcionpublica.gov.co/eva_/publicaciones` | — | — |

Alcance vigente del 1083 (control interno, MIPG y Talento Humano): `2.2.2.6, 2.2.3, 2.2.4, 2.2.5, 2.2.6, 2.2.7, 2.2.8,
2.2.9, 2.2.10, 2.2.11, 2.2.12, 2.2.13, 2.2.14, 2.2.16, 2.2.17, 2.2.21, 2.2.22, 2.2.23`. En una base vacía pide 989 vectores,
casi toda la cuota diaria gratuita de Gemini (1000), y se acerca al tope de 10 min: se carga en dos tandas, en días
distintos si hace falta. La segunda reutiliza los vectores de la primera; se aprueba solo la última.

La Guía ("Guía del DAFP para la gestión estratégica de la auditoría interna") se carga con su PDF,
`Guia_Gestion_Estrategica_Auditoria_Interna_V5.pdf`, versión `5`, y rige desde el 2026-07-01; en la revisión se
miran sus títulos y tablas (`docs/diseno/018-F0-14-guia-dafp-corpus.md`). Aprobar una norma nueva puede mover
el umbral de "sin fuente": después se corre `pnpm evaluation:retrieval --entity <uuid>`.

## Errores

Una falla esperada se lanza como `new ProblemError(status, code, detail?)`; `code` es estable y en
`snake_case` (la web decide por él). El cuerpo es `application/problem+json`:

```json
{ "type": "about:blank", "title": "Unauthorized", "status": 401, "code": "unauthenticated",
  "detail": "Sign in to continue", "correlationId": "…" }
```

Un cuerpo que no valida responde 400 `validation_failed` con `errors: [{ field: "body.name", message }]`.
Un cuerpo demasiado grande responde 413 `payload_too_large` y uno de otro tipo, 415 `unsupported_media_type`.
Cualquier otro error responde 500 `internal_error` **sin** `detail`, y el error completo queda en el
log con su `correlationId`.

## Sesión (BFF)

`GET /api/auth/login?returnTo=/ruta` → proveedor (Keycloak en desarrollo, ZITADEL en la beta) → `GET /api/auth/callback` → cookie
`__Host-session` y redirección a `PUBLIC_ORIGIN` + `returnTo` (o `/?login_error=failed|not_registered|email_not_verified`). La cuenta que la
invitación creó, con su correo verificado, activa la invitación antes de abrir la sesión.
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

- Rutas: `src/app.test.ts`, `src/audit-routes.test.ts`, `src/audit-checklist-routes.test.ts`, `src/operator-routes.test.ts`, `src/operator-regulation-routes.test.ts`, `src/form-template-routes.test.ts`, `src/entity-document-routes.test.ts` y `src/reminder-routes.test.ts` con `buildApp`, `inject()`,
  `createInMemoryPlatform()` (`@app/platform/application/testing`), `inMemoryDeps()` y
  `createFakeIdentityProvider()`. Una ruta de prueba se
  registra en la propia prueba antes del primer `inject()`.
- Con la base real: `src/api.int.test.ts` con `composePlatform`, `composeAudits` y el mismo proveedor
  falso; `src/audit-activity-log.contract.int.test.ts` corre el contrato de `AuditActivityLog` contra
  el adaptador de la raíz (`src/regulations-activity-log.contract.int.test.ts`, el de `RegulationsActivityLog`; `src/regulations-entity-names.contract.int.test.ts`, el de `RegulationsEntityNames`), y `src/reminder-subjects.contract.int.test.ts` el de `ReminderSubjects`
  contra `reminderSubjectsOf(composeAudits(…))`.
- Una prueba que necesita normas las carga como el operador, con `corpusPlanter`
  (`src/testing/plant-corpus.ts`); los documentos de una entidad, como su Jefe, con `documentPlanter`
  (`src/testing/plant-documents.ts`).
- Correo: los que envían la API y Keycloak llegan a Mailpit (<http://localhost:8025>, también su API
  `/api/v1`); `src/team-routes.test.ts` usa el correo falso (`createFakeMailer`) por `inMemoryDeps`.
- Con la beta local (ZITADEL y Brevo): `node --env-file=.env.beta apps/api/src/server.ts` y `pnpm dev:web`
  (ver `infra/README.md`).
- A mano: `pnpm dev:up && pnpm db:setup && pnpm db:seed`, `pnpm dev:api` y `pnpm dev:web`, y abrir
  <http://localhost:5173> (usuarios `jefe`, `auditor`, `auxiliar`, `operador` y `nuevo` —sin cuenta—, contraseña
  `KEYCLOAK_AUDITOR_PASSWORD`). El navegador
  llega a la API por el proxy de Vite, así que `PUBLIC_ORIGIN` es `http://localhost:5173` y los
  `POST`, `PUT` y `DELETE` llevan ese `Origin`. Con curl, también por `http://localhost:5173/api/...`.
