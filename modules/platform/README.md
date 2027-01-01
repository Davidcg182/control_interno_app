# Módulo `platform`

Identidad, entidades, usuarios, roles y la política de autorización que usan todos los módulos. El
porqué: `docs/diseno/003-F0-03-plataforma-roles-capacidades.md`.

## Capas

| Carpeta | Qué hay |
|---|---|
| `domain/` | `Capability` (formato y comodines de CASL prohibidos), `Entity`, `User` (`UserStatus`), `EmailAddress`, la invitación (`invitationExpiry`, `isInvitationLive`), el envío de correo (`email-delivery.ts`: `EmailStatus`, `canResend`, `isStaleClaim`), las reglas del equipo (`team.ts`: `canGrant`, `checkAdminLimits`), el operador (`operator.ts`: `operatorEntityId`, `isCapabilityAllowedIn`), `ExternalIdentity`, `Role` (valida contra los catálogos), `RoleAssignment`, `ModuleCatalog`, `Session` (`sessionPolicy`), `ActivityLogEntry`, `IdempotencyKey`, `FormSchema`, `FormDefinition` (`checkKnownFields`), `FormTemplateVersion` (`chooseFormVersion`), `matchDesignToSchema`, `Reminder` (`noticeFor`) y fechas de calendario (`calendar-date.ts`: `isCalendarDate`, `addDays`, `compareDates`) |
| `application/` | Puertos (`ports.ts`, `access-policy.ts`), `Actor` y un caso de uso por archivo. `testing/` (publicado como `@app/platform/application/testing`) tiene el falso en memoria, que respeta la entidad como el RLS, ayudas para sesiones (`fakeClock`, `plantActiveUser`), `plantOperator` (sirve también sobre Postgres) y el correo falso (`createFakeMailer`, `testMailContext`) y las cuentas falsas (`createFakeIdentityAccounts`). `testing/identity-accounts-contract.ts` es la prueba de contrato de `IdentityAccounts`: corre contra el falso y contra los dos adaptadores. `testing/activity-log-contract.ts` es la prueba de contrato del puerto `ActivityLog`, y `testing/reminder-subjects-contract.ts` la de `ReminderSubjects` (con su falso, `createFakeReminderSubjects`) |
| `infrastructure/` | `platform.schema.ts` (catorce tablas), `smtp-mailer.ts` (el único adaptador de `Mailer`), `drizzle-email-delivery-repository.ts`, `postgres-reminder-mail-queue.ts`, `drizzle-team-repository.ts`, `postgres-invitation-directory.ts`, `postgres-entity-directory.ts`, `drizzle-reminder-repository.ts`, repositorios Drizzle, `drizzle-session-store.ts`, `drizzle-activity-log.ts`, `drizzle-idempotency-key-store.ts`, `postgres-identity-directory.ts`, `keycloak-identity-accounts.ts` y `zitadel-identity-accounts.ts` (los adaptadores de `IdentityAccounts`, sobre `identity-admin-client.ts`), `casl-access-policy.ts` y los adaptadores de plantillas sobre `@app/documents` y `@app/storage` |
| `contracts/` | `platformCatalog`, `operatorCatalog`, los esquemas del equipo (`teamSchema`, `inviteMemberRequestSchema`…) y del operador (`entityListSchema`, `inviteEntityRequestSchema`…), `actorSchema` (Zod) y `ActorDto` inferido de él, `logoutResponseSchema`, `idempotencyKeyHeader` (`'idempotency-key'`), los de los formatos (`formTemplateListSchema`, `inspectedFormDesignSchema`…) y los de recordatorios (`reminderSubjectParamsSchema`, `scheduleReminderRequestSchema`, `reminderSchema`, `reminderNoticeListSchema`) |

`application/` no importa paquetes npm (regla `application-no-npm`): CASL y Drizzle solo viven en
`infrastructure/`.

## Cómo se resuelve una solicitud

1. Al iniciar sesión, la API completa el flujo OIDC (F0-05) y llama a `startSession` con emisor y
   sujeto; en cada solicitud, `resumeSession` recibe el token de la cookie y lee la sesión con
   `resolve_session` (sin contexto de entidad, solo el *hash* exacto).
2. `resolveActor` llama a `IdentityDirectory.resolve`, que usa la función
   `resolve_external_identity`: sin contexto de entidad, devuelve usuario y entidad de esa pareja
   exacta si el usuario está activo.
3. Con la entidad ya conocida, lee las capacidades de sus roles bajo el RLS de esa entidad, descarta
   las que ningún catálogo publica y las reservadas (`operatorOnly` de cada catálogo) fuera de la entidad interna, y deriva los módulos visibles de `<module>:access`.
4. Quien autoriza pregunta a `AccessPolicy.can(actor, capability, subject?)`; nadie consulta el
   nombre de un rol.

## Equipo e invitaciones

Tres roles sembrados por entidad y jerárquicos (Jefe de Control ⊃ Auditor ⊃ Auxiliar), uno por
persona. El porqué: `docs/diseno/017-F0-12-invitaciones-roles-equipo.md`.

- **Jefe** es quien tiene `platform:role:assign`; el nombre del rol nunca se consulta.
- **Invitación**: un `User` en estado `invited` con vencimiento (7 días) y su cuenta ya vinculada (ver
  "Cuentas en el proveedor"). `acceptInvitation` lo activa en el primer inicio de sesión **de esa cuenta**
  si el proveedor da su correo como verificado; el correo, solo, no abre nada.
- **Correo único en la plataforma** (cuentas en cualquier estado e invitaciones vivas); una invitación
  anulada o vencida lo libera. Fuera del contexto de entidad solo se accede por las funciones
  `find_pending_invitation`, `release_expired_invitation` y `email_registered_since`.
- **Límites**: entre 1 y 2 Jefes (activos más invitaciones vivas para el máximo). `TeamRepository.change`
  decide bajo un candado por entidad, así dos cambios simultáneos no los rompen.
- **Rango**: nadie invita, asigna ni modifica un rol con capacidades que no tiene.

## Cuentas en el proveedor

El registro está cerrado: la app crea la cuenta de cada invitado y el proveedor le manda el enlace para
poner su contraseña. Puerto `IdentityAccounts` (Keycloak o ZITADEL). El porqué:
`docs/diseno/024-F0-19-registro-cerrado.md`.

- **Al invitar o reenviar** (`ensureAccount`, dentro de `deliverInvitation`): una cuenta que nadie
  verificó se borra y se crea de nuevo, porque su contraseña pudo ponerla otro; una verificada se adopta y
  se habilita. Primero se vincula, así la cuenta de otra persona da `account_conflict` sin tocarse.
- **Al anular**, la cuenta sin verificar se borra y la verificada se deshabilita; **al deshabilitar**, se
  deshabilita; **al reactivar**, se habilita (`account-access.ts`).
- **Primero la base, después el proveedor.** Si este falla, el acceso a la app ya cambió y la respuesta
  trae `account: 'failed'`; repetir la misma acción lo completa. Al invitar, la falla es `emailStatus: 'failed'`
  y se reenvía.
- Al proveedor solo va el correo y un nombre fijo ("Usuario invitado").

## Operador

Quien da de alta entidades. El porqué: `docs/diseno/020-F0-16-cuenta-operador.md`.

- Vive en la entidad interna **"Plataforma"** (`operatorEntityId`, id fijo) con el rol "Operador". Las
  capacidades que un catálogo reserva en `operatorOnly` (`operator:*` y `regulations:*`) solo cuentan ahí: `actorOfUser` las descarta en cualquier otra entidad.
- **Es el único actor que nombra la entidad sobre la que actúa.** Lo acotan la capacidad y sus casos de
  uso: `listEntities` devuelve de cada entidad solo nombre, fecha y Jefes; `inviteTenant`, `inviteHead`,
  `resendHeadInvitation` y `revokeHeadInvitation` solo tocan invitaciones de Jefe. "Plataforma" responde
  `unknown_entity`. Cada lectura y escritura corre con el RLS de una entidad.
- **Alta** (`inviteTenant`): el primer Jefe comparte el id de la entidad, reservado por la
  `Idempotency-Key`; un reintento encuentra las dos cosas y completa lo que faltó.
- **Bitácora**: en "Plataforma" (`operator:entity:invited`, `operator:head:invited`,
  `operator:invitation:resent`, `operator:invitation:revoked`, `operator:entity:deactivated`,
  `operator:entity:reactivated`). La entidad afectada no las ve.
- **Baja y reactivación** (`setEntityStatus`; el porqué: `docs/diseno/025-F0-20-baja-entidad.md`): cambia el estado y
  guarda el cambio en `entity_status_changes`, y luego bitácora → sesiones → solicitudes (puerto
  `PendingEntityRequests`) → cuentas del proveedor. El acceso lo cortan las funciones de Postgres
  (`resolve_external_identity`, `find_pending_invitation`, `list_due_reminders`), no el proveedor. Repetirla completa lo
  que faltó. A quien el Jefe había deshabilitado no se le toca la cuenta en ningún sentido.
- **`inviteOperator` y `disableOperator`** solo por comando y sin bitácora: no hay usuario que los firme.

## Correo

Puerto `Mailer` con un solo adaptador SMTP (`nodemailer`, *timeouts* explícitos): Mailpit en desarrollo,
Brevo en la beta; cambiar de proveedor es configuración. El porqué:
`docs/diseno/019-F0-15-identidad-correo.md`.

- **Texto plano y fijo** (`email-messages.ts`): ni el nombre del invitado ni nada que escriba quien
  invita llega al mensaje. `productName`, la dirección de la app y la zona horaria entran como
  `MailContext` desde la raíz de composición (`application` no importa `contracts`).
- **Envío** (`email_deliveries`): estado de cada correo, sin dirección ni texto. `claim` inserta
  `pending` o reclama uno `failed` o `pending` de más de 10 min; si no, responde el estado que hay, así
  que un reintento o dos procesos a la vez no mandan dos correos. Las filas se van en cascada con su
  invitación o su recordatorio.
- **Invitación**: `inviteMember`, `inviteTenant` e `inviteHead` guardan la invitación y luego la
  entregan (`deliverInvitation`, id del envío = id del usuario). El fallo del correo nunca la deshace:
  la respuesta trae `emailStatus` (`sent` o `failed`) y `listTeam` lo muestra por invitado (`null` en
  invitaciones anteriores a F0-15).
- **Reenvío** (`resendInvitation`, `resendHeadInvitation` del operador): renueva los 7 días bajo el
  candado del equipo (respeta el máximo de Jefes), deja `expired` los envíos anteriores y manda uno
  nuevo. No antes de 60 s de un envío que no falló (`resend_too_soon`). Bitácora
  `platform:invitation:resent`.
- **Avisos de recordatorios** (`sendReminderEmails`, `pnpm reminders:send`): `list_due_reminders`
  (`SECURITY DEFINER`, solo ids de usuarios activos) cruza entidades; lo demás se lee en cada entidad.
  Un correo por (recordatorio, aviso, fecha): repetirlo no duplica y reintenta los fallidos;
  reprogramar da avisos nuevos. No recibe correo quien está deshabilitado, no tiene correo o ya no ve
  el objeto (`ReminderSubjects` decide otra vez, con el `Actor` de `actorOfUser`).

## Sesiones

`startSession` resuelve el `Actor` y abre una `Session`; el adaptador emite un token de 256 bits y
guarda solo su SHA-256. `resumeSession` rechaza sin consultar un token mal formado, borra la sesión
vencida (30 min de inactividad u 8 h absolutas) o la de un usuario que ya no resuelve (deshabilitado, o su entidad de baja),
vuelve a resolver el `Actor` en cada solicitud (capacidades frescas) y renueva la última actividad
como máximo cada 5 min. `endSession` es idempotente. `purgeExpiredSessions` borra las vencidas de
todas las entidades con `purge_expired_sessions`; lo corre `pnpm sessions:purge` (Cloud Run Job al
desplegar). La sesión no guarda tokens del proveedor.

## Bitácora

`ActivityLog` guarda quién hizo qué, sin que nadie pueda editarlo ni borrarlo (la tabla
`activity_log_entries` lo impide también al dueño de la base; ver `packages/database/README.md`). El
porqué: `docs/diseno/005-F0-04-bitacora-solo-escritura.md`.

- **Acción**: `<module>:<resource>:<event>`, con el módulo como prefijo y el evento en participio
  (`platform:session:started`, `audits:audit:created`). Cada feature declara los suyos.
- **`recordedBy` y `origin`**: `recordedBy` es el usuario (de la misma entidad) que registra;
  `origin` es a quién se atribuye el contenido: `user`, `ai` o `auditee`.
- **`subject`** (opcional): `{ type, id }` del objeto de la acción; `correlationId` (opcional) une la
  entrada con los logs de la solicitud. Nunca nombres, correos, IP ni contenido.
- **`details`** (opcional): pares clave → valor donde cada valor es un UUID (quién quedó como líder,
  quién estaba antes). La regla del UUID impide que entren nombres o texto libre.
- **`occurredAt`** lo fija la base; la aplicación no lo envía.
- **Idempotente por `id`**: el llamador genera el `id` (`newId()`); registrar el mismo `id` dos veces
  deja una entrada. Una entrada mal formada lanza `TypeError` (es un error de programación).
- **Falla cerrado**: primero la escritura de negocio, luego la bitácora en su propia transacción; si
  la bitácora falla, la solicitud falla, y el reintento con el mismo `id` completa lo que faltó.

Hoy registran `startSession` (`platform:session:started`), `endSession` (`platform:session:ended`) y,
desde `audits`, `createAudit` (`audits:audit:created`) y `assignAuditLead` (`audits:audit:lead_changed`). Otro módulo no importa `platform`: declara su
propio puerto (`AuditActivityLog`) y la raíz de composición lo conecta a `recordActivity` de
`composePlatform` (`auditActivityLogOf`), con su prueba de contrato del lado del consumidor.

## Idempotencia

Toda escritura de negocio que llega por HTTP lleva la cabecera `Idempotency-Key` (UUID que genera la
web por intento). `claimIdempotencyKey` recibe entidad, usuario, clave, operación (con forma de
capacidad, por ejemplo `audits:audit:create`) y el SHA-256 de la solicitud validada:

- La primera vez reserva un id nuevo (`resourceId`) y lo guarda con la huella.
- Con la misma clave, operación y huella devuelve **el mismo** id: el adaptador HTTP repite el caso de
  uso con ese id, y como cada paso es idempotente por id, el reintento completa lo que faltó (por
  ejemplo, la bitácora) sin duplicar nada.
- Con otra huella u otra operación responde `key_reused` (la API lo traduce a 422).

No se guarda la respuesta ni su *hash*. La clave es única por `(entity_id, user_id, key)`: la misma
clave de otro usuario o de otra entidad es independiente. `purgeIdempotencyKeys` borra las de más de
24 h de todas las entidades con `purge_idempotency_keys`; lo corre `pnpm idempotency:purge` (Cloud
Run Job al desplegar). El porqué: `docs/diseno/007-F0-07-auditoria-vacia.md`.

## Plantillas

Cada formato oficial (FO-EM-05…) es un dato versionado **de la entidad**: el diseño (`.docx` con
marcadores) en el almacenamiento de objetos y su esquema de campos, versión oficial y vigencia en
`form_template_versions`. Los administra el Jefe de Control. El porqué:
`docs/diseno/010-F0-08-plantillas-versionadas.md` y `docs/diseno/023-F0-21-formatos-documentos-entidad.md`.

- **Esquema** (`FormSchema`): árbol de `FormField` con nombres `^[a-z][a-zA-Z0-9]*$` únicos por nivel,
  `kind` `text` (`{x}`), `condition` (`{#x}`/`{^x}`), `list` (ciclo `{#x}…{/x}`, con `fields`) o
  `photos` (`{@x}`, XML crudo); hasta 3 niveles y 300 campos.
- **El esquema sale del diseño** (`deriveFormSchema`): nadie lo escribe. Lo único que el archivo no dice es si
  una sección `{#x}` se repite o es opcional: la elige el Jefe (`optionalSections`), y por defecto queda como en
  la versión anterior.
- **Revisar** (`inspectFormDesign`): los campos y qué cambia frente a la última versión, sin guardar nada.
- **Registrar** (`registerFormTemplateVersion`): permiso → datos y extensión → lectura en un proceso aparte
  (`FormDesignInspector`) → esquema → objeto (`FormDesignStore`, clave
  `entities/<entityId>/form-templates/<versionId>.docx`) → fila → bitácora. Primero el objeto: si la fila
  falla queda un objeto huérfano que nada referencia; al revés quedaría una fila que apunta a nada.
- **Anular** (`annulFormTemplateVersion`): solo la última versión viva, con motivo. Es otra fila
  (`form_template_annulments`); vuelve a regir la anterior y el mismo número y fecha se pueden registrar otra vez.
- **Una condición no abre alcance**: sus marcadores internos son campos del nivel que la contiene
  (docxtemplater no cambia el alcance con un booleano).
- **Inmutable**: corregir es registrar otra versión. Entre las vivas no se repiten el número ni la vigencia; lo
  comprueba el repositorio bajo un candado por entidad y código. La tabla rechaza `UPDATE`, `DELETE` y
  `TRUNCATE` también al dueño.
- **Formatos que la app llena** (`FormDefinitions`): cada módulo declara sus campos y su diseño base, y la raíz de
  composición los une; hoy, el FO-EM-03 de `audits`. Al subir uno, un marcador desconocido o de otro tipo se
  rechaza (`unknown_field`, `wrong_kind`) y uno que falta solo se informa (`knownFields.missing`).
- **Llenar** (`describeForm`, `renderForm`): usa la versión fijada si sigue viva; si no, la vigente el día en que
  empezó el trabajo; si no, la de hoy; si no hay, el diseño base (`provisional`). Quién puede ver el documento lo
  decide antes el módulo dueño. El porqué: `docs/diseno/030-F1-05-llenado-descarga-formatos.md`. `signatures` lleva
  los trazos por campo, solo a los `photos` de primer nivel que tenga el diseño; `signatureFields` dice cuáles son
  (`docs/diseno/033-F1-08-aprobacion-firma.md`).
- **Leer un diseño** (`FormDesignStore.get`) compara el SHA-256 registrado y falla si no coincide.
- **Vigente** (`getEffectiveFormTemplateVersion`): la de mayor vigencia ≤ la fecha pedida, sin las
  anuladas, o nada.

## Recordatorios

Nota personal de un usuario sobre un objeto de un módulo (`subject`: tipo + id; hoy solo `audit`). El
porqué: `docs/diseno/013-F0-09-recordatorios.md`.

- **Uno por usuario y objeto** (`reminders_user_subject_unique`): `scheduleReminder` inserta o
  actualiza y conserva el `id` de la primera vez. `completeReminder` lo borra (idempotente).
  `getReminder` solo devuelve el propio.
- **Programar** exige que el actor vea el objeto: `platform` no importa al módulo dueño, pregunta por
  el puerto `ReminderSubjects` (`resolve(actor, subject) → { label } | null`), que la raíz conecta a
  `getAudit` (`reminderSubjectsOf`). Guarda una copia de la etiqueta (`subjectLabel`, hasta 200) para el
  texto del aviso. Sin llave foránea hacia el objeto.
- **Fecha** (`dueOn`, `YYYY-MM-DD`): posterior a hoy. "Hoy" lo da la raíz (`today: () => string`, en
  `America/Bogota`); el dominio no conoce zonas horarias. Sin festivos ni días hábiles.
- **Avisos** (`noticeFor`, la regla única para cualquier canal): `upcoming` desde `dueOn −
  earlyNoticeDays` (1 o 2) hasta el día anterior, `due_today` el día y `overdue` después, hasta
  completarlo. Se calculan al leer (`listReminderNotices`, hasta 200, por fecha); ningún proceso los
  empuja.
- Sin bitácora ni historial: es un dato personal, no una decisión sobre un documento.

## Operaciones de administración

`provisionEntity`, `ensureOperatorEntity`, `inviteOperator`, `disableOperator`, `createRole`, `registerUser`, `linkExternalIdentity` y `disableUser` (no aplica el mínimo de Jefes) son
del operador: las invocan scripts a través de `composePlatform` (`apps/api/src/composition-root.ts`), no
usuarios por HTTP, y por eso no consultan la política. Reciben siempre la entidad.

## Cómo publica un módulo sus capacidades

1. En su `contracts/index.ts`, un catálogo `as const`:
   `export const procurementCatalog = { module: 'procurement', capabilities: ['procurement:access', …] }`.
   Cada capacidad es `<module>:<resource>:<action>` o `<module>:access`, en minúsculas.
2. En `apps/api/src/composition-root.ts`, se agrega a `moduleCatalogs` y, si hace falta, a un rol de
   `defaultRoles`.
3. El módulo consulta la política a través de su propio puerto (`AuditAccessPolicy`). Para una regla
   que dependa de atributos del sujeto (por ejemplo, "solo el líder edita"), se pasa un
   `ConditionedRule` a `createCaslAccessPolicy`; la participación en la auditoría, en cambio, la
   aplica la consulta del repositorio de `audits` (F0-07).

Quitar una capacidad del catálogo la apaga en todos los roles guardados sin migrar datos:
`resolveActor` la ignora.

## Pruebas

- Casos de uso: `application/*.test.ts` con `createInMemoryPlatform()` (los de recordatorios, además,
  con `createFakeReminderSubjects()` y `testing/reminder-fixture.ts`).
- Adaptadores: `infrastructure/*.int.test.ts` contra Postgres real (arnés `@app/database/testing`),
  incluida la prueba de dos alcaldías.
- Contrato de un puerto: una suite en `application/testing/` que corre contra el falso
  (`application/*.contract.test.ts`) y contra el adaptador (`infrastructure/*.contract.int.test.ts`).
