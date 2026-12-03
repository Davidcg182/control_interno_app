# 007 · F0-07 · Auditoría vacía de punta a punta

**Fase:** 0 · **Fecha de cierre:** 2026-12-02 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/{audit,audit-participant}.ts`,
`application/{actor,ports,create-audit,get-audit,list-audits,index}.ts`,
`application/testing/{in-memory-audits,audit-activity-log-contract,index}.ts`,
`infrastructure/{audits.schema,drizzle-audit-repository,index}.ts`, `contracts/index.ts`,
`package.json`, `README.md`), `modules/platform` (`domain/idempotency-key.ts`,
`application/{ports,claim-idempotency-key,purge-idempotency-keys,index}.ts`,
`application/testing/in-memory-platform.ts`,
`infrastructure/{platform.schema,drizzle-idempotency-key-store,index}.ts`, `contracts/index.ts`,
`README.md`), `packages/database/migrations/20261203033935_idempotency-keys`,
`20261203033936_purge-idempotency-keys` y `20261203034257_audits-base`, `apps/api`
(`src/{app,server,composition-root}.ts`, `src/plugins/session.ts`,
`src/modules/audits/audit-routes.ts`, `src/testing/in-memory-deps.ts`,
`scripts/purge-idempotency-keys.ts`, `README.md`), `apps/web` (`src/api/{client,audits}.ts`,
`src/routes/_authenticated/audits/{index,new,$auditId}.tsx`, `src/components/ui/{input,label}.tsx`,
`e2e/audits.spec.ts`, `README.md`), `package.json` (`idempotency:purge`), `docs/glosario.md`.

## Qué entrega
El primer recorrido de negocio y el criterio de salida de la Fase 0: un usuario con el rol
"Auditor" entra, ve solo "Auditorías", crea desde la web una auditoría de Control Interno de Gestión
con solo el título, queda como auditor líder, llega a su detalle y la ve en su lista; la creación
queda en la bitácora (`audits:audit:created`). Estrena las piezas de toda escritura de negocio:
`requireCapability`, la clave de idempotencia y el puerto de bitácora del lado del módulo
consumidor. Se verificó con Playwright, curl, Keycloak real, dos entidades y `psql` como
`app_runtime` (404 cruzado, una sola fila y una sola entrada tras repetir el `POST`).

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| La auditoría vacía pide solo `title` (3 a 200 caracteres tras `trim`); el tipo lo fija el dominio en `internal_control`; sin estado de la auditoría | El proceso auditado, objetivos, alcance y fechas llegan con la importación del plan (Fase 1); un estado sin consumidor es especulativo | Usuario |
| Lista y detalle muestran solo las auditorías en las que el actor participa; la ajena, la de otra entidad y la inexistente responden el mismo 404 | No revelar qué existe; ver todas las de la entidad es otra capacidad (F0-12) | Usuario |
| `IdempotencyKey` en `platform`: `(entity_id, user_id, key)` con la operación, el SHA-256 de la solicitud validada y el id reservado para el recurso. No guarda la respuesta ni su *hash*: el reintento repite el caso de uso con ese id. Se corrigió § 6 del documento de decisiones y el glosario | Cada paso es idempotente por id, así que repetir completa lo que faltó (por ejemplo, la bitácora) sin duplicar; guardar el *hash* de la respuesta no permite reconstruirla | Usuario, a propuesta de Claude |
| Cabecera `Idempotency-Key` (UUID) obligatoria en `POST /api/audits`; misma clave con otro cuerpo → 422 `idempotency_key_reused`; sin clave → 400 | Borrador IETF `httpapi-idempotency-key-header` | Usuario, a propuesta de Claude |
| Dos solicitudes simultáneas con la misma clave reciben ambas 201 con la misma auditoría (no el 409 del borrador) | No hay trabajo "en curso" que proteger: el caso de uso es idempotente por id; un estado "en curso" podría quedar trabado si el proceso se cae | Claude |
| Sin llaves foráneas entre módulos: `audits` y `audit_participants` no referencian `users` ni `entities`; dentro del módulo, FK compuesta `(audit_id, entity_id)` | Un módulo no lee las tablas de otro; Postgres no indexa la columna que referencia, así que no se pierde rendimiento (índices propios por consulta) | Usuario, a propuesta de Claude |
| Un solo líder por auditoría con índice único parcial `(entity_id, audit_id) where role = 'lead_auditor'`; índice `(entity_id, user_id)` para "mis auditorías" | La regla vive en la base; los índices siguen a las consultas | Claude |
| La participación se aplica en la consulta del repositorio (`…ForParticipant`, *join* como filtro); la capacidad la decide la política central. Sin `ConditionedRule` todavía | Con el adaptador CASL actual, `can(actor, cap)` sin sujeto niega una regla condicionada y la lista necesitaría `rulesToQuery`; se adopta cuando una capacidad dependa de atributos del sujeto | Claude |
| La entrada de bitácora de la creación usa el id de la auditoría | Hay un solo evento de creación por auditoría; el reintento no duplica sin guardar un segundo id en la clave | Claude |
| `requireCapability` en la ruta **y** `policy.can` en el caso de uso | Dos barreras; la del caso de uso la cubren las pruebas unitarias y protege a futuros adaptadores (MCP) | Claude |
| `requireCapability` se registra como `preValidation`, no `preHandler` | Sesión y permiso antes de validar lo que llegó: sin sesión y sin clave responde 401, no 400 | Claude |
| `audits` declara `AuditActivityLog` (DTO `AuditActivity`) y `AuditAccessPolicy`; la raíz los conecta a `recordActivity` (`auditActivityLogOf`) y a la `AccessPolicy` central. Prueba de contrato contra el falso y contra el adaptador de la raíz sobre Postgres | Plataforma por módulos: el consumidor define el puerto como si cruzara la red | Claude |
| La web genera la clave por intento: el mismo título reintentado conserva la clave, otro título usa otra. Tras crear, siembra el detalle en la caché con la respuesta (con `staleTime` de 5 min, porque nada edita una auditoría todavía) y descarta la lista de la caché (no solo la invalida) | Una respuesta perdida no duplica la auditoría; el detalle no despierta la base otra vez (Neon escala a cero); una lista vieja sin la auditoría nueva, visible mientras recarga (segundos con un arranque en frío), parecería un fallo | Claude |
| La lista se limita a las 200 más recientes, sin paginar | Un auditor beta tiene decenas de auditorías | Usuario |
| Playwright sigue fuera de CI y de `pnpm check` | Decisión vigente de F0-06 | Usuario |

## Alternativas descartadas
- **Guardar la respuesta (o su *hash*) en la clave:** con el *hash* no se puede responder el
  reintento; la respuesta completa duplica datos de negocio en una tabla de 24 h. Repetir el caso de
  uso idempotente da el mismo resultado sin guardarla.
- **Estado "en curso" con vencimiento para la solicitud simultánea (409):** puede trabar la clave si
  el proceso se cae a mitad; el caso de uso ya es idempotente.
- **FK de `audit_participants.user_id` hacia `users`:** acopla el esquema de `audits` al de
  `platform` y le da a un módulo dependencia física de las tablas de otro.
- **`ConditionedRule` de CASL para la participación:** la lista necesitaría traducir reglas a consulta
  (`rulesToQuery`); el *join* en el repositorio es más simple y es la consulta que igual se hace.
- **`insert … on conflict do update … returning` para reclamar la clave en una sentencia:** escribe
  la fila existente en cada reintento; se usa `on conflict do nothing` + `select` en la misma
  transacción.
- **`Audit.create` con `type` y error `unsupported_audit_type`:** ninguna entrada trae el tipo; el MVP
  lo fija por construcción.
- **`preHandler` para la capacidad:** validaría el cuerpo antes de autenticar.
- **Validar la longitud del título en el navegador:** duplica la regla del contrato; la barrera es la
  API y la web muestra su 400.

## Mediciones
- `pnpm check`: 35,4 s con 329 pruebas en 43 archivos (antes: 34,3 s con 262 en 32), con `time`.
- `pnpm e2e`: 4,96 s de reloj; 2 pruebas en 3,5 s (`audits.spec.ts` 2,2 s).
- Supuestos confirmados: el error de una cabecera inválida sale como `headers.idempotency-key`
  (`fastify-type-provider-zod`); `uniqueIndex().on().where()` de Drizzle genera el índice parcial;
  jsdom 29 tiene `crypto.randomUUID`; el log de la API no registra el título, la clave ni la cookie
  (0 apariciones en el log de la validación).

## Desvíos del plan
- `Audit.create` no recibe el tipo (ver Alternativas).
- La prueba "valores del contrato = valores del dominio" vive en `modules/audits/contracts/` y no en
  `create-audit.test.ts`: la regla `application-inward` prohíbe que `application/` importe
  `contracts/`.
- El falso de `audits` no rechaza un segundo líder (ningún caso de uso lo intenta); lo cubre la
  prueba de integración del repositorio contra el índice.
- Nuevo `apps/api/src/testing/in-memory-deps.ts`: los falsos cableados como la raíz cablea los
  adaptadores, para `app.test.ts` y `audit-routes.test.ts`.
- La web crea la clave al enviar un título distinto del último intento, no al abrir el formulario
  (mismo efecto, sin claves que nunca salen).
- Al revalidar la guía manual, la lista mostraba un instante la copia vieja (sin la auditoría
  recién creada) antes de recargar: `invalidateQueries` sobre una consulta inactiva no la recarga
  hasta montarla. Se cambió por `removeQueries`, con su prueba en `audits.test.tsx`.
- `app.test.tsx` y `e2e/session.spec.ts` esperaban el texto provisional "Aquí llegarán tus
  auditorías."; ahora esperan el encabezado "Auditorías".

## Fuentes
- Borrador IETF `draft-ietf-httpapi-idempotency-key-header-09` §§ 2.1, 2.2, 2.6, 2.7.
- PostgreSQL, <https://www.postgresql.org/docs/current/ddl-constraints.html> § 5.5.5 (las FK no
  indexan las columnas que referencian).
- Drizzle, <https://orm.drizzle.team/docs/indexes-constraints> (`uniqueIndex().where()`) y
  <https://orm.drizzle.team/docs/insert> (`onConflictDoNothing`).
- Skill `fastify-best-practices`: `rules/schemas.md` (`headers` en el esquema), `rules/authentication.md`
  (decorador que devuelve un *hook* de permisos) y `rules/hooks.md` (orden del ciclo de la solicitud).
- `../documentos/decisiones_mvp_copiloto_auditor.md` § 1 (tipo de auditoría como dato), § 6 (claves
  de idempotencia, corregido) y § 7 (rol + participación).
- `../documentos/FO-EM-10 Asignacion de Auditoria.doc` (lo que llega en la Fase 1).

## Queda abierto
- Capacidad para ver todas las auditorías de la entidad (Jefe de Control Interno) y asignar
  acompañantes (`auditor`): F0-12.
- `ConditionedRule` y `rulesToQuery` de CASL cuando una capacidad dependa del papel en la auditoría
  ("solo el líder edita"): Fase 1.
- Paginación de `GET /api/audits` (hoy, las 200 más recientes).
- `RecordChange` cuando la primera fila de negocio se actualice: Fase 1.
- Cloud Scheduler → Cloud Run Job para `pnpm idempotency:purge`: con el despliegue (anotado en D0-6).
- Playwright en CI: abierto desde F0-06.
- Mientras una clave no se depura, la misma clave con otro cuerpo responde 422 aunque tenga más de
  24 h: aceptable, el borrador no exige vencimiento exacto.
