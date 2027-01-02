# Glosario del dominio (español → código)

**Regla:** todo identificador del código (clases, tipos, tablas, columnas, rutas, capacidades) va en
inglés y sale de este glosario. Si un término no está, se agrega aquí **antes** de usarlo en el
código, en la misma feature. Los documentos (decisiones, planes) siguen en español y sus nombres de
código son conceptuales: `entidad_id` en el documento es `entity_id` en el código.

Los valores de enumeraciones van en `snake_case`; los tipos y clases en `PascalCase`.

## Plataforma

| Español | Código | Nota |
|---|---|---|
| Entidad (alcaldía, inquilino) | `Entity`, `entity_id` | Llave de aislamiento y de RLS |
| Usuario | `User` | La llave no es el correo |
| Identidad externa vinculada | `ExternalIdentity` | Proveedor + sujeto OIDC |
| Módulo | `Module` | Claves: `audits`, `regulations` (corpus normativo; la pantalla «Normas», del operador y del Jefe), `platform` (la pantalla «Equipo») y `operator` (la pantalla «Entidades», solo en la entidad interna). Las de módulos futuros se deciden al crearlos. `contracts` está ocupado: es la carpeta de los esquemas de la API de cada módulo (sugerencia para Contratación: `procurement`) |
| Capacidad | `Capability` | Formato `<module>:<resource>:<action>`; ver un módulo es `<module>:access` |
| Rol | `Role` | Dato por entidad; agrupa capacidades |
| Asignación de un rol a un usuario | `RoleAssignment` (tabla `user_roles`) | Usuario + rol de la misma entidad |
| Capacidades de un rol | `role_capabilities` | Tabla: rol + capacidad como texto validado contra el catálogo |
| Estado del usuario | `UserStatus`: `invited`, `active`, `disabled` | Solo `active` resuelve su identidad. `invited` es la invitación |
| Jefe de Control | `headOfControl` (rol sembrado «Jefe de Control») | En las reglas es quien tiene `platform:role:assign`; nunca se compara el nombre. Mínimo 1 activo, máximo 2 |
| Auxiliar | rol sembrado «Auxiliar» | Lee las auditorías en las que participa y edita su lista de verificación |
| Correo | `EmailAddress` | `trim` y minúsculas, ≤ 254; único en toda la plataforma |
| Equipo | `TeamMember`, `TeamRepository` | Usuarios de la entidad (invitados incluidos) con su rol; el puerto cambia el equipo bajo un bloqueo por entidad |
| Capacidades de la plataforma | `platform:access`, `platform:user:read`, `platform:user:invite`, `platform:user:disable`, `platform:role:assign`, `platform:form_template:read`, `platform:form_template:register`, `platform:form_template:annul` | Catálogo `platformCatalog` |
| Eventos del equipo | `platform:user:invited`, `platform:invitation:revoked`, `platform:user:joined`, `platform:user:role_changed`, `platform:user:disabled`, `platform:user:enabled` | Sujeto `user` |
| Invitar / anular / aceptar | `inviteMember`, `inviteTenant`, `inviteHead`, `revokeInvitation`, `acceptInvitation` | `inviteTenant` e `inviteHead` son del operador |
| Operador de la plataforma | `Operator` (rol «Operador») | Quien da de alta entidades. Entra con su propia cuenta en la entidad interna; no ve datos de las demás, salvo sus Jefes |
| Entidad interna | `operatorEntityId`, `operatorEntityName` («Plataforma») | Donde viven los operadores y su bitácora. Id fijo; nunca sale en la lista de entidades |
| Capacidades del operador | `operator:access`, `operator:entity:read`, `operator:entity:invite`, `operator:head:invite`, `operator:entity:deactivate` (dar de baja y reactivar) | Catálogo `operatorCatalog`. Solo valen en la entidad interna (`isCapabilityAllowedIn`): guardadas en otra, no conceden nada |
| Capacidades reservadas al operador | `operatorOnly` (de `ModuleCatalog`) | Las que un catálogo declara válidas solo en la entidad interna, sea cual sea su módulo |
| Eventos del operador | `operator:entity:invited`, `operator:entity:deactivated`, `operator:entity:reactivated` (sujeto `entity`), `operator:head:invited`, `operator:invitation:resent`, `operator:invitation:revoked` (sujeto `user`) | En la bitácora de la entidad interna |
| Ver entidades y gestionar sus Jefes | `listEntities`, `resendHeadInvitation`, `revokeHeadInvitation` | Con `inviteTenant` e `inviteHead`, los casos de uso del operador |
| Crear / deshabilitar un operador | `inviteOperator`, `disableOperator`, `ensureOperatorEntity` | Solo por comando (`pnpm operator:invite`, `pnpm operator:disable`) |
| Estado de una entidad | `EntityStatus`: `active`, `deactivated` (enum `entity_status`) | Con `deactivated` nadie de ella inicia sesión, acepta una invitación ni recibe avisos; sus datos no se tocan |
| Baja o reactivación de una entidad | `EntityStatusChange` (tabla `entity_status_changes`) | De solo escritura: estado nuevo, nota opcional del operador, autor y fecha (la fija la base). Su id es también el de su entrada en la bitácora y el `closureId` de las solicitudes que anula |
| Dar de baja / reactivar una entidad | `setEntityStatus`; error `entity_deactivated` (409) al invitar o reenviar en una de baja | Corta el acceso primero y sincroniza las cuentas después; repetirla completa lo que faltó |
| Anular las solicitudes de una entidad | `PendingEntityRequests` (`cancelAll`), `cancelEntityRequests` | Puerto de `platform` y caso de uso de `regulations`: las normas pendientes quedan `cancelled` con la respuesta «Desactivación de la entidad» |
| Lista de entidades | `EntityDirectory`, `EntityOverview`, `EntityHead`; función `list_entity_ids` | Puerto que cruza entidades: la función solo devuelve ids (las 200 más recientes) y cada entidad se lee con su RLS |
| Ver el equipo, cambiar rol y estado | `listTeam`, `changeMemberRole`, `setMemberStatus`, `listActiveMembers` | |
| Invitaciones sin contexto de entidad | `InvitationDirectory`: `find_pending_invitation`, `release_expired_invitation`, `email_registered_since` | Puerto y funciones `SECURITY DEFINER`; igualdad exacta: la pendiente, por (emisor, sujeto); las otras dos, por correo |
| Emisor / sujeto de la identidad externa | `issuer`, `subject` | La pareja es única en toda la base |
| Catálogo de capacidades de un módulo | `ModuleCatalog` | Lo publica cada módulo en `contracts` (`auditsCatalog`) |
| Quién actúa en la solicitud | `Actor` | Usuario + entidad + capacidades + módulos visibles |
| Política central de autorización | `AccessPolicy` | Puerto; adaptador con CASL |
| Dar de alta una entidad | `provisionEntity` | Entidad + roles por defecto |
| Resolver quién actúa | `resolveActor` | Emisor + sujeto → `Actor` |
| Bitácora (solo escritura) | `ActivityLog`, `ActivityLogEntry` (tabla `activity_log_entries`) | No `AuditLog`: "audit" ya es el dominio. Puerto; adaptador Drizzle. Nadie la edita ni la borra, tampoco el dueño de la base |
| Registrar una acción en la bitácora | `recordActivity` | Caso de uso y fachada que otros módulos usan por su propio puerto; idempotente por el `id` de la entrada |
| Origen del dato (a quién se atribuye) | `origin`: `user`, `ai`, `auditee` (enum `activity_origin`) | `user` es la persona que registra, sea cual sea su rol o módulo |
| Quién lo registró | `recorded_by` | Distinto de `origin`; usuario de la misma entidad |
| Acción registrada | `action` | Formato `<module>:<resource>:<event>`, evento en participio (`platform:session:started`, `audits:audit:created`) |
| Detalle de la entrada | `details` | Solo identificadores (UUID), por ejemplo `leadUserId`; nunca nombres ni texto libre |
| Objeto de la acción | `subject` (`subject_type`, `subject_id`) | Opcional; tipo en minúsculas (`session`) y UUID |
| Momento de la acción | `occurred_at` | Lo fija la base (hora de la transacción); la aplicación no lo envía |
| Identificador de la solicitud | `correlationId` (`correlation_id`) | El `x-correlation-id` de la API: une la entrada con los logs |
| Plantilla / formato oficial | `FormTemplate`, `FormTemplateVersion` (tabla `form_template_versions`) | Código (`FO-EM-05`), versión oficial, vigencia. Cada versión es inmutable y de su entidad; no hay tabla `form_templates`: el código agrupa |
| Código del formato | `code` | `FO-EM-05`, `FO-DE-01` |
| Versión oficial del formato | `formVersion` (`form_version`) | La que imprime el formato (`02`); distinta del id de la fila |
| Fecha de vigencia | `effectiveFrom` (`effective_from`) | Fecha `YYYY-MM-DD`. **Vigente** en una fecha = la de mayor vigencia ≤ esa fecha |
| Esquema de campos del formato | `FormSchema` | JSONB; árbol de `FormField` |
| Campo del esquema | `FormField` | Nombre (`^[a-z][a-zA-Z0-9]*$`), `kind`, `label` opcional y `fields` solo en `list` |
| Tipo de campo | `FormFieldKind`: `text`, `condition`, `list`, `photos` | `text` ↔ `{x}`; `condition` ↔ `{#x}`/`{^x}`; `list` ↔ ciclo `{#x}…{/x}`; `photos` ↔ `{@x}` (XML crudo). `{x}{^x}____{/x}` es un solo campo: el renglón sale mientras no haya valor |
| Diseño del formato | `design` (`design_object_key`, `design_sha256`, `design_size_bytes`) | El `.docx` con marcadores, en el almacenamiento de objetos; la fila guarda su clave, SHA-256 y tamaño |
| Marcador del diseño | `DesignTag` | Árbol neutro (`value`, `section`, `inverted_section`, `raw_xml`), sin tipos de docxtemplater |
| Derivar el esquema del diseño | `deriveFormSchema` | Los campos salen de los marcadores del `.docx`; o todas las fallas (`DesignIssue`) con su ruta: `no_tags`, `invalid_field_name`, `kind_conflict`, `too_deep`, `too_many_fields` |
| Ruta de un marcador | `path` | La del marcador en el `.docx`: `hallazgos.evidencias`. No cambia al marcar un padre como opcional |
| Sección opcional | `optionalSections`, `choosable` | Sección `{#x}…{/x}` con marcadores adentro que el Jefe declara opcional (`condition`) en vez de repetida (`list`). `choosable`: el `.docx` no dice cuál de las dos es |
| Cambios frente a la versión anterior | `compareFormSchemas` | Campos agregados, quitados y con otro tipo |
| Repositorio de versiones de plantilla | `FormTemplateRepository` | Puerto; adaptador Drizzle |
| Almacén de diseños | `FormDesignStore` | Puerto de `platform`; adaptador sobre `ObjectStorage` |
| Inspector de diseños | `FormDesignInspector` | Puerto de `platform`: guardas del archivo, marcadores, SHA-256 y tamaño; adaptador sobre `packages/documents`, en un proceso aislado |
| Registrar una versión de plantilla | `registerFormTemplateVersion` | Caso de uso del Jefe, desde la pantalla «Formatos» |
| Versión vigente de una plantilla | `getEffectiveFormTemplateVersion` | Caso de uso: entidad + código + fecha → la vigente o nada. Las anuladas no cuentan |
| Inspeccionar un diseño | `inspectFormDesign` | Caso de uso: campos y cambios de un `.docx`, sin guardar nada |
| Listar los formatos | `listFormTemplates` | Por código: vigente, programada e historial |
| Anulación de una versión de formato | `annulFormTemplateVersion`, `FormTemplateAnnulment` (tabla `form_template_annulments`) | Con motivo y solo de la última versión viva (`not_latest`): deja de regir y queda en el historial. No es un retiro: el retiro tiene fecha |
| Eventos de los formatos | `platform:form_template:registered`, `platform:form_template:annulled` | Sujeto `form_template_version` |
| Definición de un formato | `FormDefinition` (`code`, `title`, `fields`) | Catálogo de los campos que la app sabe llenar; lo declara el módulo dueño del documento y llega a `platform` por el puerto `FormDefinitions` |
| Campos conocidos de un diseño | `checkKnownFields`, `knownFields`: `unknown`, `mismatched`, `missing` | Marcador que la app no conoce, de otro tipo o que falta. Los dos primeros se rechazan al subir (`unknown_field`, `wrong_kind`); el tercero solo se avisa |
| Formato base / provisional | `baseDesign`, `baseForms`, `getBaseForm`; `source`: `official`, `provisional` | El `.docx` genérico de la app, sin logo ni datos de una entidad, para cuando no hay versión oficial. Nunca se fija a una auditoría |
| Elegir la versión de un formato | `chooseFormVersion` | La fijada si sigue viva → la vigente en la fecha de creación → la vigente hoy → la base |
| Describir / llenar un formato | `describeForm`, `renderForm` | Casos de uso: qué versión se usaría; y el documento lleno en `docx` o `pdf` (`FormOutput`) |
| Llenar un diseño | `DocumentRenderer.fill`, `fillDocxTemplate`, `FillData` | Puerto de `platform` y motor de `packages/documents`; texto, booleano o lista, nunca XML |
| Convertir a PDF | `PdfConverter.convert` | Puerto de `platform`; adaptador de Gotenberg. Si no responde: `pdf_unavailable` |
| Contenido externo de un diseño | `external_content` | Relación del `.docx` hacia fuera del archivo que no es un hipervínculo; se rechaza al subir |
| Calendario de días hábiles | `BusinessCalendar`, `Holiday` | Reservados: recordatorios por defecto del jefe. Los recordatorios de F0-09 no calculan festivos ni días hábiles |
| Recordatorio | `Reminder` (tabla `reminders`) | Nota personal de un usuario sobre un objeto de un módulo: uno por usuario y objeto; marcarlo como hecho lo borra |
| Objeto del recordatorio | `ReminderSubject` (`subject_type`, `subject_id`; enum `reminder_subject_type`) | Tipo (`audit`) + UUID del objeto en su módulo; sin llave foránea hacia ese módulo |
| Etiqueta del objeto | `subjectLabel` (`subject_label`) | Copia del título del objeto al programar, para el texto del aviso; de 1 a 200 caracteres |
| Fecha de vencimiento | `dueOn` (`due_on`) | Fecha `YYYY-MM-DD` en hora de Colombia (`America/Bogota`), posterior a hoy al programar |
| Días de aviso previo | `earlyNoticeDays` (`early_notice_days`) | 1 o 2; 1 por defecto |
| Aviso de un recordatorio | `ReminderNotice`: `upcoming`, `due_today`, `overdue` | Se calcula al leer (`noticeFor`): próxima a vencer, vence hoy, vencida |
| Repositorio de recordatorios | `ReminderRepository` | Puerto; adaptador Drizzle |
| Objetos que admiten recordatorio | `ReminderSubjects` | Puerto del consumidor: ¿el actor ve el objeto?, y su etiqueta. La raíz lo conecta a cada módulo (`reminderSubjectsOf`) |
| Programar / ver / marcar como hecho un recordatorio | `scheduleReminder`, `getReminder`, `completeReminder` | Casos de uso; programar otra vez reprograma |
| Avisos activos del actor | `listReminderNotices` | Caso de uso: vencidos primero y luego por fecha |
| Almacenamiento de objetos | `ObjectStorage` | Puerto técnico de `packages/storage` (`put`, `get`, `exists`); Garage en local y en pruebas, Cloudflare R2 en el beta |
| Historial de cambios por fila | `RecordChange` (tabla `record_changes`) | Quién creó o actualizó qué fila de qué tabla y cuándo. Lo viejo se archiva en BigQuery. Distinto de `ActivityLog` |
| Archivo del historial de cambios | `RecordChangeArchive` | Puerto; adaptador hacia BigQuery |
| Clave de idempotencia | `IdempotencyKey` (tabla `idempotency_keys`) | Usuario + clave (UUID) + operación, con el *hash* de la solicitud y el id asignado al recurso; no guarda la respuesta ni su *hash*. Se depura a las 24 h |
| Cabecera de la clave de idempotencia | `Idempotency-Key` (`idempotencyKeyHeader`) | UUID que la web genera por intento de creación; obligatoria en `POST /api/audits` |
| Reclamar una clave de idempotencia | `claimIdempotencyKey` | Caso de uso: la primera vez reserva un id nuevo; con la misma solicitud devuelve el mismo id; con otra, `key_reused` |
| Almacén de claves de idempotencia | `IdempotencyKeyStore` | Puerto; adaptador Drizzle |
| Depurar claves de idempotencia | `purgeIdempotencyKeys` | Caso de uso del trabajo programado (`pnpm idempotency:purge`); borra las de más de 24 h |
| Sesión de un usuario en la API | `Session` (tabla `sessions`) | Emisor, sujeto, usuario y tiempos; la base guarda el *hash* del token, nunca el token ni tokens del proveedor |
| Reglas de vencimiento de la sesión | `SessionPolicy` | Inactividad (30 min), absoluto (8 h) y renovación de la última actividad (5 min) |
| Almacén de sesiones | `SessionStore` | Puerto; adaptador Drizzle |
| Iniciar / reanudar / cerrar sesión | `startSession`, `resumeSession`, `endSession` | Casos de uso; reanudar = token de la cookie → `Actor` |
| Depurar sesiones vencidas | `purgeExpiredSessions` | Caso de uso del trabajo programado (`pnpm sessions:purge`) |
| Proveedor de identidad | `IdentityProvider` | Puerto de `apps/api` (OIDC); adaptador con `openid-client` |
| Cuentas en el proveedor de identidad | `IdentityAccounts` (`find`, `create`, `sendActivation`, `setEnabled`, `remove`), `IdentityAccount` | Puerto de `platform`; adaptadores de Keycloak (desarrollo) y ZITADEL (beta). Solo recibe el correo |
| Asegurar / cerrar / reabrir una cuenta | `ensureAccount`, `closeAccount`, `reopenAccount` | Al invitar; al anular o deshabilitar; al reactivar. El resultado de las dos últimas es `AccountSync`: `synced` o `failed` |
| Enlace de activación | `sendActivation`: `sent`, `already_activated` | Correo del proveedor para crear la contraseña; `already_activated` si la persona ya tiene una y su correo verificado |
| Fallas de la cuenta | `identity_unavailable`, `account_conflict` | El proveedor no respondió bien; la cuenta de ese correo es de otra persona. Con las de `Mailer` forman `DeliveryFailure` |
| Transacción de inicio de sesión | `LoginTransaction` | `state`, `nonce`, verificador PKCE y `returnTo`, en una cookie firmada de 10 min |
| Invitación | `Invitation` (un `User` con estado `invited` e `invitationExpiresAt`) | Nombre + correo + rol; vence a los 7 días. Su cuenta se crea y se vincula a (emisor, sujeto) al enviarla; el primer inicio de sesión se reconoce por esa pareja y exige el correo verificado |
| Nombre del producto | `productName` | Constante de `@app/platform/contracts`; la usan la web y los correos |
| Enviar correo | `Mailer` (`send`), errores `mail_unavailable`, `mail_rejected` | Puerto; un adaptador SMTP (`smtp-mailer.ts`): Mailpit en desarrollo, Brevo en la beta |
| Envío de correo | `EmailDelivery` (tabla `email_deliveries`) | Estado de un correo, sin dirección ni texto. Uno por invitación enviada o por aviso de un recordatorio |
| Tipo de envío | `EmailKind`: `invitation`, `reminder` | Enum `email_kind` |
| Estado del envío | `EmailStatus`: `pending`, `sent`, `failed`, `expired` | Enum `email_status`. `expired`: un reenvío lo reemplazó. En la API, `emailStatus` |
| Reclamar / cerrar un envío | `EmailDeliveryRepository` (`claim`, `settle`) | Reclamar evita mandar dos veces el mismo correo; un `failed` o un `pending` de más de 10 min se reclaman otra vez |
| Entregar una invitación | `deliverInvitation` | Reclama, asegura la cuenta en el proveedor, envía y cierra el envío de una invitación; su fallo no deshace la invitación |
| Reenviar una invitación | `resendInvitation`, `resendHeadInvitation`; error `resend_too_soon`; evento `platform:invitation:resent` | Renueva los 7 días y deja `expired` el envío anterior; no antes de 60 s (`resendCooldownSeconds`) de un envío no fallido |
| Renovar una invitación | `TeamChange` `renew` | Nuevo vencimiento de un `User` `invited` |
| Cola de avisos por correo | `ReminderMailQueue` (`listDue`), función `list_due_reminders` | Cruza entidades: solo devuelve (entidad, recordatorio) con aviso de usuarios activos |
| Enviar avisos por correo | `sendReminderEmails` (`pnpm reminders:send`) | Un correo por aviso (`upcoming`, `due_today`, `overdue`) y fecha; devuelve `sent`, `failed`, `skipped` |
| Actor de un usuario | `actorOfUser` | Arma el `Actor` desde el usuario y sus roles (lo comparten `resolveActor` y los avisos por correo) |

## Datos y aislamiento

Identificadores técnicos de `packages/database`. Por qué y cómo se usan: `packages/database/README.md`.

| Español | Código | Nota |
|---|---|---|
| Política de aislamiento por entidad | `entity_isolation` | Nombre de la política de RLS de cada tabla con `entity_id` |
| Entidad de la transacción en curso | `app.entity_id` | Ajuste de Postgres que lee la política; dura solo la transacción |
| Ejecutar dentro del contexto de una entidad | `withEntityContext` | Abre la transacción y fija `app.entity_id` |
| Tabla aislada por entidad | `entityScopedTable` | Agrega `entity_id`, el RLS y la política en la misma migración |
| Rol dueño de la base | `app_owner` | Corre migraciones y semillas; en Neon, el rol dueño del proyecto |
| Rol de la aplicación | `app_runtime` | Sin `BYPASSRLS` y sin ser dueño de nada |
| Tabla de prueba del aislamiento | `isolation_probes` | Solo en pruebas; nunca en las migraciones reales |
| Resolver una identidad sin contexto de entidad | `resolve_external_identity` | Función `SECURITY DEFINER`: emisor + sujeto → usuario y entidad; nada si no existe o está deshabilitado |
| Resolver una sesión sin contexto de entidad | `resolve_session` | Función `SECURITY DEFINER`: *hash* exacto del token → la sesión |
| Borrar las sesiones vencidas de todas las entidades | `purge_expired_sessions` | Función `SECURITY DEFINER`: recibe la inactividad máxima y devuelve cuántas borró |
| Borrar las claves de idempotencia viejas de todas las entidades | `purge_idempotency_keys` | Función `SECURITY DEFINER`: recibe la edad máxima y devuelve cuántas borró |
| Tablas sin entidad | `corpus_sources`, `corpus_versions`, `corpus_version_approvals`, `corpus_version_dismissals`, `corpus_source_retirements`, `corpus_chunks`, `corpus_chunk_embeddings` | Lista cerrada que vigila `verify-roles` (`entity-sweep`) |
| Rechazar cambios a una tabla de solo escritura | `reject_mutation` | Función de trigger genérica (`SECURITY INVOKER`) para `UPDATE`, `DELETE` y `TRUNCATE`; rechaza también al dueño |
| Fijar la hora de una entrada de la bitácora | `stamp_occurred_at` | Función de trigger `BEFORE INSERT`: `occurred_at := now()` |
| Clave de un objeto en el almacenamiento | `objectKey` | Con la entidad como prefijo: `entities/<entityId>/form-templates/<versionId>.docx` |

## Módulo de Auditorías

| Español | Código | Nota |
|---|---|---|
| Auditoría | `Audit` |  |
| Tipo de auditoría | `AuditType`: `internal_control`, `quality`, `occupational_health_safety` (enum `audit_type`) | MVP: solo `internal_control` (Control Interno de Gestión) |
| Expediente | `Dossier` | Datos, documentos y evidencias de una auditoría |
| Participación en la auditoría | `AuditParticipant` (tabla `audit_participants`) | Usuario + auditoría + papel; una auditoría tiene un solo líder |
| Auditor líder / acompañante / auxiliar | `role`: `lead_auditor`, `auditor`, `assistant` (enum `audit_participant_role`) | Papel dentro de la auditoría, no rol de plataforma. `assistant` lee la auditoría y edita solo su lista de verificación |
| Compartir una auditoría | `listAuditParticipants`, `addAuditParticipant`, `removeAuditParticipant`; eventos `audits:participant:added` y `removed` | Solo el líder, o quien tiene `audits:participant:assign_all` |
| Capacidades de participación | `audits:participant:assign`, `audits:participant:assign_all`, `audits:audit:read_all` | `manage` está prohibido como segmento (comodín de CASL) |
| Equipo visto desde Auditorías | `AuditTeamDirectory` | Puerto consumidor: usuarios activos con nombre y si pueden editar |
| Quién actúa, visto por Auditorías | `AuditActor` | Misma forma que el `Actor` de la plataforma, declarada en `audits` sin importarla |
| Auditoría vista por un participante | `AuditView` | Id, título, tipo, papel del actor, pasos (`steps`) y fecha de creación |
| Crear / ver / listar auditorías | `createAudit`, `getAudit`, `listAudits` | Casos de uso; ver y listar solo las auditorías en las que el actor participa |
| Asignar o cambiar el auditor líder | `assignAuditLead`, `AuditRepository.assignLead` | Solo con `audits:participant:assign_all`; el líder anterior queda como acompañante |
| Personas asignables como líder | `listLeadCandidates`, `GET /api/audit-lead-candidates` | Usuarios activos que pueden editar auditorías |
| Puede cambiar el líder | `canAssignLead` | Campo de `AuditView` |
| Líder cambiado (bitácora) | `audits:audit:lead_changed` | Con `previousLeadUserId` y `leadUserId` en `details` |
| Auditoría creada (bitácora) | `audits:audit:created` | Acción de la bitácora; el sujeto es `audit` + id |
| Editar una auditoría | `audits:audit:update` | Capacidad CRUD; los verbos propios quedan para transiciones o riesgos distintos (`approve`) |
| Editar cualquier auditoría | `audits:audit:update_all` | Sin ser participante; hoy solo el Jefe |
| Normas elegidas de una auditoría | `AuditRegulationSelection` (tabla `audit_regulations`) | Normas nacionales, sin repetidos, ≤ 50; una vez elegidas, siempre queda al menos una. Sin FK hacia `regulations` |
| Norma elegida | `ChosenRegulation` | `code` y `addedBy` (columna `added_by`): quién la sumó; nulo en las anteriores a F1-02 |
| Quién puede quitar una norma | `canRemoveRegulation`, `canRemove` | Quien la sumó, o quien tiene `audits:audit:update_all`; error `regulation_not_removable` |
| Cambiar la elección guardada | `AuditRepository.updateSelection` | Bloquea la auditoría, aplica la decisión del dominio (`changeSelection`) y guarda solo la diferencia |
| Normas elegidas cambiadas (bitácora) | `audits:audit:regulations_updated` | Solo si el conjunto cambió; sujeto `audit` + id |
| Ver / cambiar las normas de una auditoría | `getAuditRegulations`, `changeAuditRegulations` | Casos de uso; participante + `audits:audit:read` / `audits:audit:update`. El cambio lleva lo que se agrega y lo que se quita (`add`, `remove`) |
| Buscar fuentes de una auditoría | `searchAuditSources` | Normas elegidas + documentos de la entidad; lo usa la Fase 1 |
| Normas vistas por Auditorías | `AuditRegulations` | Puerto del módulo (`listAvailable`, `search`); la raíz lo conecta a la fachada de `regulations` |
| Repositorio de auditorías | `AuditRepository` | Puerto; adaptador Drizzle |
| Bitácora vista por Auditorías | `AuditActivityLog` | Puerto del módulo; la raíz de composición lo conecta a `recordActivity` |
| Política vista por Auditorías | `AuditAccessPolicy` | Puerto del módulo; la raíz lo conecta a la `AccessPolicy` central |
| Paso de la auditoría | `AuditStep`, `auditSteps`: `plan`, `checklist`, `preliminary_report`, `auditor_evaluation`, `final_report`, `improvement_plan` | Los pasos 1 a 6, en orden. El paso 0 (creación) no se cuenta |
| Estado de un paso | `AuditStepStatus`: `completed`, `available`, `locked` | «Completado», «Habilitado», «Bloqueado». Se calcula (`stepsOf`), no se guarda |
| Avance de la auditoría | `completedSteps` (columna `completed_steps`) | Cuántos pasos van completados, de 0 a 6; basta porque son secuenciales |
| Completar / reabrir un paso | `completeStep`, `reopenStep` | Errores `step_locked`, `step_already_completed` y `step_not_completed`. Reabrir bloquea los posteriores |
| Cambiar el avance guardado | `AuditRepository.updateProgress` | Bloquea la auditoría, aplica la decisión del dominio y guarda solo si resultó bien |
| Auditado / líder del proceso | `Auditee`, `ProcessOwner` |  |
| Secretario de Evaluación y Control | `HeadOfInternalControl` |  |
| Proceso auditado / dependencia | `AuditedProcess`, `OrganizationalUnit` |  |
| Plan anual de auditorías (FO-EM-02) | `AnnualAuditPlan`, `AnnualPlanVersion` (tabla `annual_audit_plan_versions`) | El PDF que el Jefe sube ya elaborado, una versión por carga (`year`, `version`). Distinto de `AuditPlan`, el plan de una auditoría. De solo escritura |
| Estado de una versión del plan anual | `effective`, `superseded`, `annulled` | «Vigente», «Reemplazada», «Anulada». Se calcula: rige la viva de mayor número (`latestLiveOf`) |
| Anulación del plan anual | `AnnualPlanAnnulment` (tabla `annual_audit_plan_annulments`), `checkAnnualPlanAnnulment` | Con motivo y solo de la última viva del año (`not_latest`); vuelve a regir la anterior. De solo escritura |
| Listar / subir / anular / descargar el plan anual | `listAnnualAuditPlans`, `registerAnnualAuditPlan`, `annulAnnualAuditPlan`, `downloadAnnualAuditPlan` | Casos de uso del Jefe: `audits:annual_plan:read`, `:register` y `:annul` |
| Repositorio y archivos del plan anual | `AnnualAuditPlanRepository`, `AnnualAuditPlanFiles` | Puertos; adaptadores Drizzle y sobre `ObjectStorage` |
| Plan anual en la bitácora | `audits:annual_plan:registered`, `audits:annual_plan:annulled` | Sujeto `annual_audit_plan_version` + id. Sin motivo ni nombre del archivo |
| Plan de auditoría (FO-EM-03) | `AuditPlan` (tabla `audit_plans`) | Una fila por versión (`version`); se escribe solo en la última, mientras no esté aprobada |
| Contenido del plan | `AuditPlanContent` (columna `content`) | Lo que se escribe a mano. Un campo sin llenar es `''` |
| Criterios del plan | `criteria`: `{ regulationCode, text }` | Con una norma elegida o sin norma (`null`). En el documento, una línea cada uno |
| Otros documentos de referencia | `otherReferenceDocuments` | Escritos a mano; en el documento van después de las normas elegidas |
| Revisión del plan | `revision` | Sube con cada cambio guardado; 0 si aún no hay plan. Quien guarda envía la que leyó: si cambió, `plan_changed` |
| Criterios que usan una norma | `usedInCriteria` | Posiciones desde 1. Una norma en uso no se quita: `regulation_in_use` |
| Ver / guardar el plan | `getAuditPlan`, `saveAuditPlan` | Lee quien ve la auditoría; guardan el Jefe y el auditor líder (`canEditPlan`) |
| Plan cambiado (bitácora) | `audits:audit:plan_updated` | Sujeto `audit` + id; `details.planId`. Sin textos |
| Formatos vistos por Auditorías | `AuditForms` (`describe`, `render`) | Puerto consumidor; la raíz lo conecta a `describeForm` y `renderForm` de `platform` |
| Versión del formato que usa una auditoría | `audit_form_versions` (`form_code`, `version_id`, `pinned_at`), `findFormVersion`, `pinFormVersion` | Fijada en la primera descarga con una versión oficial; una fila por auditoría y formato |
| Descargar el plan | `downloadAuditPlan`, `getAuditPlanForm` | Casos de uso; participante + `audits:audit:read` |
| Firma dibujada | `DrawnSignature` | Trazos, cada uno una lista de puntos `[x, y]` en un lienzo de 600 × 200. Solo existe al aprobar: no se guarda aparte ni sale en logs |
| Firmantes del plan | `PlanSigner`, `planSigners`: `lead_auditor`, `process_owner` | Auditor líder y líder del proceso a auditar |
| Aprobación del plan | `AuditPlanApproval` (tabla `audit_plan_approvals`) | Una por versión: quién, cuándo, revisión y versiones del formato y de cada norma. De solo escritura |
| Documento del plan | `AuditPlanDocument` (tabla `audit_plan_documents`), tipos `approved` y `signed` | El PDF que se guardó al aprobar y los firmados que se subieron después. De solo escritura |
| Anulación de un plan aprobado | `AuditPlanAnnulment` (tabla `audit_plan_annulments`) | Motivo, quién y cuándo. El plan anulado queda de solo lectura y descargable |
| Firmas pendientes | `pendingSignatures` | Las que no se dibujaron al aprobar; ninguna desde que se sube un documento firmado |
| Lo que falta para aprobar | `missingForApproval` | Rutas de los campos vacíos, como `agenda.0.place` |
| Lo pendiente de un plan | `PlanAttention`, `planAttentionOf`, `byUrgency` | `status` (`pending`, `to_reapprove`, `approved`), si faltan normas, cuántas casillas, el aviso de inicio (`soon`, `overdue`) y las firmas. Se calcula, no se guarda |
| Resumen de auditorías | `AuditOverview`, `getAuditOverview`, `AuditRepository.listOverview` | Una fila por auditoría visible, con su paso actual, su líder y lo pendiente de su plan. `truncated`: hay más de 200 |
| Aprobar el plan / crear una versión nueva | `approveAuditPlan`, `startPlanVersion` | Los mismos que lo editan (`canEditPlan`) |
| Subir el documento firmado / descargar un documento | `addSignedPlanDocument`, `downloadPlanDocument` | Sube quien edita el plan; descarga quien ve la auditoría |
| Almacén de los documentos del plan | `AuditPlanDocuments` (`put`, `get`) | Puerto; adaptador sobre `ObjectStorage`. Falla si el *hash* no coincide |
| Aprobación en la bitácora | `audits:plan:approved`, `audits:plan:signed_document_added`, `audits:plan:version_started` | Sujeto `audit` + id; `details` con `planId`, `documentId` o `previousPlanId` |
| Plan descargado (bitácora) | `audits:audit:plan_downloaded` | Sujeto `audit` + id; `details.formVersionId` solo si es oficial |
| Campos del FO-EM-03: encabezado | `startDate`, `endDate`, `auditNumber`, `objective`, `auditedArea`, `auditedProcess` | Fechas de inicio y finalización, número, objetivo, área y proceso a auditar |
| Campos del FO-EM-03: personas | `processOwner`, `leadAuditor`, `companionAuditors`, `otherNotified` | Líder del proceso, auditor líder, acompañantes y otros notificados |
| Campos del FO-EM-03: contenido | `scope`, `resources`, `risksAndOpportunities`, `criteria`, `referenceDocuments`, `methodology`, `observations` | Las normas elegidas van en `referenceDocuments` |
| Campos del FO-EM-03: reuniones | `openingDate`, `openingTime`, `openingPlace`, `closingDate`, `closingTime`, `closingPlace` | Apertura y cierre |
| Campos del FO-EM-03: agenda | `agenda` (lista): `activity`, `auditee`, `auditor`, `date`, `startTime`, `endTime`, `place` | Una fila por actividad |
| Campos del FO-EM-03: aprobación | `approvedMark`, `rejectedMark`, `deliveryDay`, `deliveryMonth`, `deliveryYear`, `leadAuditorSignature`, `processOwnerSignature` | Casillas, fecha de entrega y firmas (`photos`) |
| Objetivo / alcance / criterio | `objective`, `scope`, `AuditCriterion` |  |
| Lista de verificación (FO-EM-04) | `Checklist`, `ChecklistItem` (tabla `checklist_items`) | Una fila por pregunta, con su propia `revision`: dos personas editan preguntas distintas sin estorbarse. Quitarla conserva la fila (`removed_at`) |
| Contenido de una pregunta | `ChecklistItemContent`: `phase`, `question`, `criterion` | El criterio es una copia del que trae el plan (`PlanCriterion`), o `null` si no tiene |
| Criterio vigente en el plan | `isInPlan`, `criterionInPlan` | `false`: el plan aprobado ya no lo trae («criterio retirado del plan»). `null`: sin criterio, o lista en pausa |
| Lista en pausa | `checklist_locked` | El plan no está aprobado: se lee, pero no cambia ni se descarga |
| Editar la lista de verificación | `audits:checklist:update`, `canEditChecklist` | Capacidad de Jefe, Auditor y Auxiliar; además hay que participar, con cualquier papel, o tener `audits:audit:update_all` |
| Ver / cambiar la lista | `getChecklist`, `addChecklistItem`, `changeChecklistItem`, `moveChecklistItem`, `removeChecklistItem` | Casos de uso. Mover solo cambia el orden dentro de la fase |
| Repositorio de la lista | `ChecklistRepository` (`list`, `add`, `update`, `move`, `remove`) | Puerto; adaptador Drizzle. Los cambios esperan la misma fila de la auditoría que el plan |
| Descargar la lista | `downloadChecklist`, `getChecklistForm` | Casos de uso; participante + `audits:audit:read` |
| Lista en la bitácora | `audits:checklist_item:added`, `audits:checklist_item:updated`, `audits:checklist_item:removed`, `audits:checklist:downloaded` | Sujeto `audit` + id; `details.itemId`, o `details.formVersionId` si el formato es oficial. Sin textos; mover no se registra |
| Errores de la lista | `checklist_locked`, `checklist_item_changed`, `criterion_not_in_plan`, `too_many_checklist_items` | 409 |
| Campos del FO-EM-04: encabezado | `auditType`, `auditNumber`, `date`, `auditedArea`, `auditedProcess`, `processOwner`, `criteria`, `leadAuditor`, `companionAuditors` | Salen del plan aprobado. `date` queda vacía hasta que la lista se finaliza |
| Campos del FO-EM-04: fases | `planItems`, `doItems`, `checkItems`, `actItems` (listas): `startsPhase`, `question`, `finding`, `observationMark`, `nonconformityMark` | Una fila del formato por elemento. `startsPhase` (condición) solo en la primera fila de la fase |
| Ciclo PHVA | `PdcaPhase`: `plan`, `do`, `check`, `act` |  |
| Evidencia | `Evidence` | Con origen, página o región, quién la cargó y *hash* |
| Fragmento recuperable (RAG) | `Chunk` |  |
| Cita | `Citation` | Apunta a un `Chunk` de evidencia o de norma |
| Hallazgo | `Finding` |  |
| Ciclo de vida del hallazgo | `FindingStatus`: `proposed`, `approved`, `active`, `withdrawn`, `reclassified` |  |
| Condición / criterio / causa / efecto | `condition`, `criterion`, `cause`, `effect` | Causa y efecto opcionales |
| Clasificación del hallazgo | `FindingType` | Catálogo configurable por entidad |
| · No conformidad (real / potencial) | `nonconformity`, `potential_nonconformity` |  |
| · Observación | `observation` | Va a la Matriz de Riesgos (FO-DE-11) |
| · Aspecto por mejorar | `improvement_area` |  |
| · Aspecto relevante (buena práctica) | `good_practice` |  |
| · Oportunidad de mejora | `improvement_opportunity` |  |
| Informe de auditoría (FO-EM-05) | `AuditReport` |  |
| Estado del informe | `ReportStatus`: `draft`, `preliminary`, `in_dispute`, `final` |  |
| Informe ejecutivo | `ExecutiveSummary` | Posterior al MVP |
| Controversia | `Dispute` |  |
| Respuesta del auditado | `AuditeeResponse` |  |
| Respuesta de Evaluación y Control | `AuditorResponse` |  |
| Decisión sobre la controversia | `DisputeDecision`: `upheld`, `withdrawn`, `reclassified` | Mantener, eliminar o reclasificar |
| Plan de mejoramiento (FO-EM-15) | `ImprovementPlan` |  |
| Acción del plan | `ImprovementAction` |  |
| Tipo de acción | `ActionType`: `correction`, `corrective_action`, `improvement_action` |  |
| Importancia | `ActionPriority`: `high`, `medium`, `low` |  |
| Análisis de causas | `RootCauseAnalysis` | Método, número y fecha del acta |
| Concepto del auditor sobre el plan | `ImprovementPlanReview` |  |
| Revisión determinista (regla) | `ComplianceCheck`, `severity`: `error`, `warning` |  |

## IA y conocimiento

| Español | Código | Nota |
|---|---|---|
| Propuesta de la IA | `AiProposal` | Se aplica, edita o rechaza |
| Decisión del auditor sobre la propuesta | `ProposalDecision`: `applied`, `edited`, `rejected` |  |
| Instrucciones versionadas de la IA | `PromptVersion` |  |
| Resultado de la propuesta de hallazgo | `FindingProposalOutcome`: `finding`, `no_finding`, `no_source` | `no_source`: falta un dato o una norma que no está en los fragmentos (S0-04) |
| Redactor de hallazgos (modelo) | `FindingDrafter` | Puerto; un adaptador por proveedor según el plan de la entidad (S0-04) |
| Cita de una propuesta | `ProposalCitation`: `chunkId`, `quote` | `quote` es texto literal del fragmento |
| Plan de IA de la entidad | `AiPlan`: `free`, `paid` | Elige el modelo que redacta (S0-04) |
| Corpus normativo | `RegulatoryCorpus` | Normas nacionales del módulo `regulations`; sin `entity_id` (excepción de `CLAUDE.md`) |
| Versión candidata / curador | `candidate` (estado), `Curator` | Candidata = versión sin aprobación; el curador es el operador, desde la pantalla «Normas» |
| Extractor de contenido | `ContentExtractor` | Puerto hacia el servicio de Python |
| Recuperador de fragmentos | `ChunkRetriever.searchSimilar(vector, filters)` | Puerto de `regulations`: vigentes en `asOf`, `documentCodes` y `k`; adaptador pgvector |
| Conjunto de evaluación | `EvalSet`, `EvalCase` | Paquete `@app/evaluation` (`evaluation/`); herramienta del equipo, no del auditor |
| Suite del conjunto de evaluación | `EvalSuite`: `retrieval`, `findings` | Búsqueda del corpus y propuestas de hallazgo |
| Reporte de una corrida de evaluación | `EvalReport` | Consola y, con `--out`, JSON |
| Hecho clave de un caso | `KeyFact` | Hecho + patrones (`anyOf`) que lo reconocen sin tildes ni mayúsculas |
| Sujeto de la suite de búsqueda | `RetrievalSubject` | Puerto del ejecutor; lo adapta la búsqueda del corpus |
| Solicitud de redacción de hallazgo | `FindingDraftRequest` | Auditoría (con criterios), fecha, notas y fragmentos con id opaco |
| Falla del redactor | `FindingDraftFailure`: `unavailable`, `invalid_output` |  |
| Propuesta de hallazgo | `FindingProposal` | Unión por `outcome`; lo que el redactor devuelve, antes de que el auditor decida |
| Sección citada de una propuesta | `ProposalSection`: `text`, `citations` | Condición y criterio |
| Tipo de fragmento de la solicitud | `FindingDraftChunkKind`: `evidence`, `regulation`, `procedure` |  |
| Redactor de reproducción | `ReplayFindingDrafter` | Implementa `FindingDrafter` con salidas guardadas (JSON) |
| Asesor del plan (modelo) | `PlanAdvisor` | Puerto de `audits`; adaptador de Claude o Gemini. El de respaldo (`backupAdvisor`) solo responde cuando el principal agotó su cupo. Devuelve un `PlanDraft` o `quota_exhausted`, `unavailable`, `invalid_output` |
| Borrador del asesor | `PlanDraft` | Lo que redacta el modelo, antes del validador (`reviewDraft`) |
| Propuesta para el plan | `PlanProposal` (tabla `audit_plan_proposals`) | Una por solicitud, con la revisión del plan que leyó, el modelo y la versión de las instrucciones. De solo escritura |
| Sugerencia para el plan | `PlanSuggestion` | De `resources`, `risksAndOpportunities` o `criteria`; las de criterios llevan `citation` |
| Decisión sobre una sugerencia | `SuggestionDecision` (tabla `audit_plan_suggestion_decisions`) | Un `ProposalDecision` por sugerencia, una sola vez: `applied` y `edited` las calcula el servidor al guardar el plan; `rejected`, al rechazar. De solo escritura |
| Fragmento de una norma elegida | `RegulationPassage`, `findPassages` | Los más cercanos de cada norma, sin corte de similitud. El modelo lo ve con un id opaco (`ref`: `F-01`) |
| Normas sin artículo aplicable | `uncoveredCodes` (columna `uncovered_codes`) | Normas elegidas sin ningún criterio sugerido |
| Sugerencias descartadas | `discarded` | Cuántas no pasaron el validador |
| Pedir / ver / rechazar sugerencias | `suggestAuditPlan`, `getPlanSuggestions`, `rejectPlanSuggestion` | Solo quien edita el plan (`canEditPlan`) |
| Sugerencias en la bitácora | `audits:plan_proposal:created` (origen `ai`), `audits:plan_suggestion:applied`, `audits:plan_suggestion:edited`, `audits:plan_suggestion:rejected` | Sujeto `audit` + id; `details.proposalId` y `details.suggestionId` |

## Corpus normativo (módulo `regulations`)

Por qué y cómo se usan: `modules/regulations/README.md`.

| Español | Código | Nota |
|---|---|---|
| Fuente oficial de una norma | `CorpusSource` (tabla `corpus_sources`) | Código (`LEY-87-1993`, `DEC-1083-2015`), título, tipo, URL oficial (https), alcance y decreto en el que se compila |
| Tipo de norma | `CorpusSourceKind`: `law`, `decree`, `guide` | `guide`: una guía nacional que entra por archivo PDF, no por URL (código `GUIA-…`) |
| Guía del DAFP | `GUIA-AUD-DAFP` | Guía para la gestión estratégica de la auditoría interna (v5, julio de 2026); se elige por auditoría como una norma |
| Alcance por prefijo de artículo | `articlePrefixes` (`article_prefixes`) | Título, capítulo o artículo, sin punto final: `2.2.5` cubre `2.2.5` y lo que empiece por `2.2.5.`; vacío = la norma completa. Es de cada versión (`corpus_versions`, nulo = el de la fuente); el de la fuente es el inicial |
| Decreto en el que se compila | `compilesInto` (`compiles_into`) | Código de otra fuente: los segmentos que la modifican se guardan como redirección, sin vector |
| Versión del texto de una fuente | `CorpusVersion` (tabla `corpus_versions`) | Inmutable; el mismo texto con el mismo alcance que la última aprobada o que una candidata viva es «sin cambios». Sin aprobación ni descarte es candidata |
| *Hash* del texto normalizado / del original | `contentSha256`, `rawSha256` | El primero detecta el cambio; el segundo identifica la copia del original |
| Copia del original | `rawObjectKey` | `regulations/<code>/<rawSha256>.html` (`.pdf` para una guía) en el almacenamiento de objetos |
| Versión oficial, archivo y páginas de una guía | `officialVersion`, `sourceFile`, `pageCount` (`corpus_versions`) | Solo de las fuentes que entran por archivo |
| Fecha de consulta / de actualización del publicador | `retrievedAt`, `publisherUpdatedOn` |  |
| Aprobación de una versión | `CorpusVersionApproval` (tabla `corpus_version_approvals`) | `effectiveFrom`, `approvedBy` (nombre), `approvedByUserId` (quien firma; las anteriores a F0-18 no lo tienen) y `note`; inmutable. Una por versión, más una por cada reactivación |
| Reactivación de una norma retirada | `reactivateCorpusSource`, `checkReactivation` | Otra aprobación de la última versión aprobada, con fecha posterior al retiro; errores `not_retired`, `effective_from_not_after_current` |
| Descarte de una versión candidata | `CorpusVersionDismissal` (tabla `corpus_version_dismissals`), `dismissCorpusVersion` | `dismissedBy`, `dismissedByUserId` y `note`; inmutable. El mismo texto se puede volver a cargar |
| Carga de una versión | `RegulationIngestion` (tabla `regulation_ingestions`), `requestIngestion`, `runIngestion` | Corre en segundo plano. Es de la entidad del operador («Plataforma»), con RLS; no es corpus |
| Estado de una carga | `IngestionStatus`: `running`, `created`, `unchanged`, `failed` | Una `running` por fuente |
| Motivo de falla de una carga | `IngestionFailure` | `time_limit_exceeded` a los 10 min (`ingestionTimeLimitMs`); `interrupted` si se cortó (a los 15 min, `ingestionStaleAfterMs`, deja de bloquear la fuente); `no_articles_in_scope` trae `missingArticles` (`missing_articles`), los que la norma no tiene |
| Lanzar una carga | `IngestionLauncher` | Puerto; hoy en el proceso de la API (`createInProcessLauncher`), en el despliegue un Cloud Run Job |
| Comparación de versiones | `compareVersions`, `compareCorpusVersion`; `added`, `changed`, `removed`, `same` | Por artículo, sección, preámbulo o cierre, frente a la última versión aprobada |
| Estado del corpus por fuente | `getCorpusOverview`; `effective`, `scheduled`, `retired`, `none` | Lo que muestra la pantalla «Normas» |
| Capacidades de las normas | Del Jefe: `regulations:access`, `regulations:request:create`, `regulations:request:read`, `regulations:document:read`, `regulations:document:register`, `regulations:document:retire`, `regulations:document:annul`. Del operador: `regulations:access`, `regulations:source:read`, `regulations:source:create`, `regulations:source:retire`, `regulations:source:reactivate`, `regulations:version:ingest`, `regulations:version:approve`, `regulations:version:dismiss`, `regulations:request:resolve` | Catálogo `regulationsCatalog`; las del operador, menos `regulations:access`, en `operatorOnly` |
| Eventos de las normas | `regulations:source:added`, `regulations:source:retired`, `regulations:source:reactivated` (sujeto `corpus_source`), `regulations:ingestion:requested` (`regulation_ingestion`), `regulations:version:approved`, `regulations:version:dismissed` (`corpus_version`), `regulations:request:fulfilled`, `regulations:request:rejected` (`regulation_request`) | En la bitácora de la entidad interna |
| Eventos de las solicitudes en la entidad | `regulations:request:created`, `regulations:request:cancelled` (`regulation_request`) | En la bitácora de la entidad del Jefe |
| Solicitud de una norma | `RegulationRequest` (tabla `regulation_requests`), `createRegulationRequest`, `cancelRegulationRequest`, `listRegulationRequests`, `listPendingRegulationRequests`, `resolveRegulationRequest` | Lo que el Jefe pide al operador; de su entidad, con RLS |
| Tipo de solicitud | `RegulationRequestKind`: `include`, `change`, `remove` | Incluir una norma nueva, cambiar sus artículos cargados o eliminarla |
| Estado de una solicitud | `RegulationRequestStatus`: `pending`, `fulfilled`, `rejected`, `cancelled` | Se cierra una sola vez: el operador la atiende o la rechaza con respuesta, o el Jefe la anula |
| Cierre de una solicitud | `closureId`, `closedBy`, `closedAt`, `response`; error `request_closed` | `closureId` es el id de su entrada en la bitácora |
| Normas vigentes del Jefe | `listRegulationsInForce` | Título, alcance, enlace y desde cuándo rigen; sin nombres ni notas del operador |
| Vectores que faltan | `embedMissing`, `CorpusRepository.findEmbeddings` | Reutiliza los de la misma norma con igual encabezado, cuerpo y modelo |
| Nombres de entidades vistos por Normas | `RegulationsEntityNames` | Puerto del módulo; la raíz lo conecta a la fachada de `platform` (`entityNames`) |
| Quién actúa, bitácora y política vistas por Normas | `RegulationsActor`, `RegulationsActivityLog`, `RegulationsAccessPolicy` | Puertos del módulo; la raíz los conecta a `platform` |
| Fecha de la consulta | `asOf` | `YYYY-MM-DD`; por defecto, hoy en Colombia |
| Texto analizado de una norma | `RegulationText` | Preámbulo, artículos con segmentos y párrafos (`literal`, `numeral`), cierre |
| Introducción de la lista | `leadIn` | Texto que abre la lista a la que pertenece un numeral o literal; ahí suele estar la obligación. Sale de la norma, nunca del modelo |
| Fragmento del corpus | `CorpusChunk` (tabla `corpus_chunks`) | Por literal y por numeral; `indexable` = tiene vector y sale en la búsqueda vectorial |
| Vector de un fragmento | tabla `corpus_chunk_embeddings` | `model` y `vector(768)` |
| Ubicación citable | `Locator` | `article` con `article`, `literal`, `numeral`, `compiledArticle` y `compiledIn`; `section` para el preámbulo y el cierre; `document_section` para los documentos de la entidad |
| Cita del corpus | `CorpusCitation` | Norma, versión, ubicación, URL y texto citado; `formatCitation` la escribe |
| Catálogo de referencias | `ReferenceCatalog` | Artículos, literales, numerales y redirecciones de las versiones vigentes |
| Referencia explícita / su resolución | `parseReferences`, `resolveReference` |  |
| Motivo de "sin fuente" | `NoSourceReason`: `missing_document`, `missing_article`, `missing_literal`, `missing_numeral`, `missing_section`, `retired`, `outside_selection`, `none_selected`, `below_threshold`, `empty` |  |
| Perfil de búsqueda | `CorpusRetrievalProfile` | Id, modelo, dimensiones, umbral, `k` y fecha de calibración; cada respuesta lleva su id |
| Modelo de *embeddings* | `EmbeddingModel` | Puerto (`embedDocuments`, `embedQuery`); error `embedding_unavailable` |
| Descargar una fuente | `SourceFetcher` | Puerto: https, hosts permitidos, *timeout*, tope de 10 MB y `text/html` |
| Analizador del texto publicado | `RegulationParser` | Puerto; adaptador del marcado del normograma (`avance-juridico-parser`) |
| Almacén de originales | `RawSourceStore` | Puerto; adaptador sobre `ObjectStorage` |
| Repositorio del corpus | `CorpusRepository` | Puerto; adaptador Drizzle |
| Ingerir una guía desde su PDF | `ingestCorpusFile` | Crea una candidata como `ingestCorpusSource`; una ley o un decreto → `source_needs_url`, y `ingestCorpusSource` sobre una guía → `source_needs_file` |
| Fragmentar una guía | `chunkGuide` | Por título (tamaño de letra y forma del bloque) y una tabla por fragmento (`… › Tabla N`) |
| Aviso de revisión manual | `manual_review` | Lo que `watch` informa de una guía: no se descarga, el operador revisa la URL y compara con la versión cargada |
| Lector etiquetado | `createPdfjsTaggedLayoutReader`, `readPdfLayout(…, { tables: true })` | Lee las filas de las tablas por las etiquetas `TR`/`TD` del PDF; `LayoutLine.table` y `fontSize` |
| Casos de uso del corpus | `addCorpusSource`, `ingestCorpusSource`, `ingestCorpusFile`, `watchCorpusSources`, `approveCorpusVersion`, `retireCorpusSource`, `reactivateCorpusSource`, `searchCorpus` | Del operador, por la pantalla «Normas»; `watch` y `search`, por comando |
| Retiro con fecha | `Retirement` (tablas `corpus_source_retirements`, `entity_document_retirements`) | `retiredFrom`, `retiredBy`, `retiredByUserId` (normas desde F0-18, documentos desde F0-21) y `note`; desde esa fecha la fuente no sale en la búsqueda. Una aprobación, una reactivación o un registro posterior la devuelve |
| Lo vigente en una fecha | `effectiveAt` | Último evento (aprobación, registro o retiro) ≤ `asOf`; si es un retiro, nada. Reemplaza a `effectiveVersionAt` |
| Normas disponibles | `listAvailableRegulations` | Códigos y títulos de las fuentes nacionales vigentes en `asOf` |
| Documento de la entidad | `EntityDocument` (tabla `entity_documents`) | Procedimiento o Estatuto de una alcaldía: código (`PR-EM-01`, `EST-AUD-INT`), título y tipo; con `entity_id` y RLS |
| Tipo de documento de la entidad | `EntityDocumentKind`: `procedure`, `statute` |  |
| Versión de un documento de la entidad | `EntityDocumentVersion` (tabla `entity_document_versions`) | Versión oficial, `effectiveFrom`, *hashes*, copia del PDF y páginas; inmutable, sin candidata |
| Fragmento / vector de un documento de la entidad | tablas `entity_document_chunks`, `entity_document_chunk_embeddings` | Por sección nombrada con sus páginas |
| Registrar / retirar un documento de la entidad | `registerEntityDocument`, `retireEntityDocument` | Del Jefe, desde la pantalla «Normas» |
| Anular el último hecho de un documento | `annulEntityDocumentEvent`, `EntityDocumentAnnulment` (tabla `entity_document_annulments`) | De la última versión o el último retiro vivos, con motivo; el documento vuelve al estado anterior |
| Hechos vivos de un documento | `liveHistory` | Versiones y retiros sin anular |
| Listar los documentos de la entidad | `listEntityDocuments` | Estado de hoy (`effective`, `scheduled`, `retired`, `none`) e historial |
| Eventos de los documentos | `regulations:document:registered`, `regulations:document:retired`, `regulations:document:annulled` | Sujetos `entity_document_version` y `entity_document_retirement`; en la bitácora de la entidad del Jefe |
| Lectura aislada | `readIsolated` (`packages/documents`), falla `busy` | Abre un archivo ajeno en un proceso aparte, con tope de memoria y tiempo y de a uno; la API responde 503 `reader_busy` |
| Lector de la maqueta de un documento | `DocumentLayoutReader` | Puerto: PDF → `LayoutLine` (página, `top`, `x0`, texto, negrita, columna); adaptador sobre pdf.js |
| Línea de la maqueta | `LayoutLine` | Columna `main`, `responsible` o `record` |
| Ubicación por sección nombrada | `Locator` `document_section` | `path` (`5. CONTENIDO › Actividad 8 «…»`) y `pages` |
| Motivos de "sin fuente" de F0-13 | `retired`, `outside_selection`, `none_selected`, `missing_section` | Retirada en `asOf`; fuera de las normas elegidas; ninguna elegida; sección que el documento no tiene |

| Seudonimizar | `pseudonymize` |  |

## API

Identificadores técnicos de `apps/api`. Cómo se usan: `apps/api/README.md`.

| Español | Código | Nota |
|---|---|---|
| Identificador de correlación | `correlationId` (cabecera `x-correlation-id`) | Une la respuesta con sus logs |
| Error en formato estándar | `ProblemDetails` (`application/problem+json`) | RFC 9457, con `code` estable y `correlationId` |
| Exigir una capacidad en una ruta | `requireCapability(capability)` | Decorador de Fastify: `preHandler` que exige sesión (401) y la capacidad (403 `forbidden`) |
| Avisos de recordatorios | `GET /api/reminders` | Avisos activos del actor (`notices`) |
| Recordatorio de un objeto | `GET`, `PUT`, `DELETE` `/api/reminders/:subjectType/:subjectId` | Ver, programar (o reprogramar) y marcar como hecho |
| Reenviar una invitación | `POST /api/team/invitations/:userId/resend` | Con `Idempotency-Key`; 429 `resend_too_soon` |
| Configuración del correo | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY` (`tls`, `starttls`, `none`), `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `SMTP_TIMEOUT_MS` | `loadMailConfig`; `none` solo hacia *loopback* |
| Sin correo | `noMailer` | `Mailer` que siempre responde `mail_unavailable`, para lo que no envía (falla cerrado) |

## Web

Identificadores técnicos de `apps/web`. Cómo se usan: `apps/web/README.md`.

| Español | Código | Nota |
|---|---|---|
| Página de inicio (sin sesión) | ruta `/` | Botón "Iniciar sesión" y mensaje de `login_error` |
| Inicio con sesión | ruta `/home` | Lo pendiente, cómo va todo y los módulos visibles |
| Por hacer / Cómo va | `HomeTasks`, `HomeProgress` | Bloques de Inicio: pendientes con enlace a donde se resuelven; avance de auditorías, invitaciones y solicitudes |
| Consultas de Inicio | `useHomeSummary` | Una por bloque, en paralelo y solo con su capacidad |
| Página del módulo Auditorías | ruta `/audits` | La ruta de cada módulo es su clave; lista las auditorías del actor |
| Plan anual | `AnnualAuditPlans`, `AnnualAuditPlanForm` | Pantalla `/audits/annual-plans`, solo del Jefe: el vigente de cada año, su historial, subir y anular |
| Nueva auditoría | ruta `/audits/new` | Formulario con el título y el auditor líder |
| Detalle de una auditoría | ruta `/audits/$auditId` | Título, tipo y papel del actor |
| Línea de tiempo de una auditoría | `AuditTimeline` | Los seis pasos con su estado, en el detalle |
| Plan de una auditoría | ruta `/audits/$auditId/plan` | Escribir o leer el plan; se abre desde el paso 1 |
| Aprobación del plan | `AuditPlanApproval` | En la pantalla del plan: aprobar, firmas pendientes, documento firmado y versiones |
| Recuadro para firmar | `SignaturePad` | Se dibuja con mouse o con el dedo; entrega puntos, no una imagen |
| Descarga del plan | `AuditPlanDownload` | En la pantalla del plan: Word o PDF, con aviso si el formato es provisional |
| Lista de verificación de una auditoría | ruta `/audits/$auditId/checklist`, `AuditChecklist`, `ChecklistItemForm` | Las preguntas por fase; se abre desde el paso 2. Pensada primero para celular |
| Descarga de un formato | `FormDownload` | Word o PDF, con aviso si el formato es provisional; la usan el plan y la lista |
| Normas de una auditoría | ruta `/audits/$auditId/regulations` | Elegir, sumar y quitar normas completas entre las vigentes |
| Normas | ruta `/regulations` | Operador: fuentes del corpus, cargas, versiones por revisar y solicitudes. Jefe: normas vigentes, sus solicitudes y los documentos de su entidad |
| Formatos | ruta `/form-templates` | Del Jefe: formatos vigentes, programados e historial; subir y anular versiones |
| Revisión de una versión | ruta `/regulations/versions/$versionId` | Comparación con la última aprobada; aprobar o descartar |
| Registro de módulos de la web | `moduleRegistry`, `ModuleEntry` | Clave del módulo → etiqueta, ícono y ruta; una clave que la web no conoce se ignora |
| Error de la API leído por la web | `ApiProblem` | `status`, `code` y `correlationId` del cuerpo RFC 9457 |
| Navegar fuera de la SPA | `navigateExternal` | Navegación completa del documento (login y cierre de sesión); se inyecta por el contexto del router |
| Campana de avisos | `ReminderBell` | Encabezado: número de avisos, su lista, enlace al objeto y "Marcar como hecho" |
| Diálogo del recordatorio | `ReminderDialog` | Fecha, aviso previo (1 o 2 días), Guardar, Marcar como hecho y Cancelar |
