# 005 · F0-04 · Bitácora de solo escritura

**Fase:** 0 · **Fecha de cierre:** 2026-12-02 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`domain/activity-log-entry.ts`,
`application/{ports,record-activity,start-session,end-session,index}.ts`,
`application/testing/{in-memory-platform,activity-log-contract}.ts`,
`infrastructure/{platform.schema,drizzle-activity-log,index}.ts`, `README.md`),
`packages/database/migrations/20261203012009_activity-log` y
`20261203012022_activity-log-append-only`, `packages/database/README.md`, `apps/api`
(`src/composition-root.ts`, `src/plugins/session.ts`, `src/modules/platform/auth-routes.ts`,
`README.md`), `docs/glosario.md`.

## Qué entrega
La bitácora de la plataforma (`ActivityLog`): quién registró qué (`recordedBy`), a quién se atribuye
(`origin`: `user`, `ai` o `auditee`), sobre qué objeto (`subject`), con qué solicitud
(`correlationId`) y cuándo (`occurredAt`, lo fija la base). Nadie la edita ni la borra: la aplicación
no tiene el privilegio y unos triggers rechazan también al dueño de la base. Registra los primeros
eventos reales, el inicio y el cierre de sesión. Se verificó con Keycloak real: login → fila
`platform:session:started` con el `correlationId` de la respuesta; logout → `platform:session:ended`;
`UPDATE`/`DELETE`/`TRUNCATE` → `42501` como `app_runtime` y `2F003` como `app_owner`.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| F0-04 antes que el resto de la ola: ruta crítica hacia F0-07 | Sin dependencias pendientes; F0-07 registra el primer evento de negocio | Usuario, a propuesta de Claude |
| Eventos de esta feature: inicio y cierre de sesión. Los de Auditorías llegan con cada feature (F0-07: `audits:audit:created`); las operaciones del operador, con F0-12 | La bitácora nace con un uso real y sin catálogo especulativo | Usuario |
| `origin`: `user`, `ai`, `auditee` (antes `auditor` en el glosario) | `user` es quien registra, sea cual sea su rol o módulo; `auditor` ataba la plataforma a Auditorías | Usuario |
| Primero la escritura de negocio, luego la bitácora en otra transacción; si la bitácora falla, la solicitud falla. El llamador da el `id` y `record` es idempotente (`ON CONFLICT (id) DO NOTHING`) | Puertos entre módulos sin transacción compartida; el reintento con la clave de idempotencia completa lo que faltó (falla cerrado) | Usuario |
| Inmutable en la base: `REVOKE UPDATE, DELETE` a `app_runtime` y triggers con `reject_mutation()` en `BEFORE UPDATE OR DELETE` (por fila) y `BEFORE TRUNCATE` (por sentencia), que rechazan también al dueño. Sin cadena de *hashes* | Dos barreras; quitar los triggers exige una migración, que se revisa en el historial | Usuario |
| `occurred_at` lo fija `stamp_occurred_at()` (`BEFORE INSERT`, `now()` de la transacción); la aplicación no lo envía | Nadie puede antedatar una entrada | Claude |
| `reject_mutation()` es genérica (mensaje con `TG_TABLE_NAME`, `2F003` `prohibited_sql_statement_attempted`) y `SECURITY INVOKER`, con `search_path` fijo y `REVOKE ALL … FROM PUBLIC` | Reutilizable en otras tablas inmutables; no entra al barrido de funciones *definer* | Claude |
| Una entrada mal formada (acción fuera de `<module>:<resource>:<event>`, `origin` desconocido, ids que no son UUID, `subject.type` o `correlationId` inválidos) lanza `TypeError` que nombra el campo y nunca el valor | Sus datos vienen del código, no del usuario: es un error de programación, no un `Result`; el valor podría llevar datos personales a los logs | Claude |
| `listBySubject(entityId, subject)` en el puerto, ordenado por `occurred_at` y `id` | Lo usan la prueba de contrato, F0-07 y la futura vista del historial | Claude |
| Tabla `activity_log_entries` con `entityScopedTable`, llave foránea compuesta `(recorded_by, entity_id)` → `users`, índice `(entity_id, subject_type, subject_id, occurred_at)` y `check` de que el par sujeto va completo o vacío. Sin columna `details` | Doble barrera; YAGNI: agregar una columna después es barato | Claude |
| Login: se registra después de abrir la sesión; si falla, no hay cookie y la sesión huérfana vence a los 30 min. Logout: se registra después de borrar la sesión; si falla, 500 con la sesión ya cerrada | El cierre es el evento menos valioso; no vale una transacción compartida | Claude |
| `correlationId` entra como dato opcional de `startSession`/`endSession` (la ruta pasa `request.id`); no se guarda la IP | Une la entrada con el log de Pino, que ya tiene la IP; la bitácora no guarda datos personales | Claude |
| `verify-roles` no se amplía: el comportamiento lo cubren las pruebas como `app_runtime` y como dueño; el barrido de RLS ya cubre la tabla | Un chequeo nuevo duplicaría las pruebas | Claude |
| El operador de plataforma (capacidades `platform:*` explícitas, sin comodín) se anota en F0-12 | Una cuenta "que puede todo" choca con `Capability` (prohíbe `manage`/`all`) y con el RLS | Usuario |

## Alternativas descartadas
- **Misma transacción para la escritura de negocio y la bitácora:** acopla los módulos a una
  transacción compartida, contra la regla de puertos "como si cruzaran la red".
- **Cadena de *hashes*** contra alteraciones del dueño: se puede agregar después desde una entrada
  génesis, sin migrar filas.
- **Solo `REVOKE` o solo triggers:** el `REVOKE` no frena al dueño; los triggers solos dejan a la
  aplicación con un privilegio que no necesita.
- **`occurredAt` opcional en la clase y `ActivityLogEntry.restore`:** un campo que solo existe después
  de guardar debilita el tipo; el puerto devuelve un DTO plano `RecordedActivity`.
- **Registrar los inicios de sesión fallidos:** no tienen usuario ni entidad; quedan en el log de Pino.

## Mediciones
- `pnpm check`: 17,9 s con 243 pruebas en 31 archivos (antes: 16,4 s con 198 en 27), con `time`.
- Supuestos confirmados por las pruebas y por V2: el `REVOKE` sobre la tabla quita lo que dieron los
  privilegios por defecto (`42501` en `UPDATE`, `DELETE` y `TRUNCATE`); los triggers se disparan para
  el dueño (`2F003`); `app_runtime` inserta aunque la función de trigger tenga `REVOKE ALL … FROM
  PUBLIC` (el `EXECUTE` se comprueba al crear el trigger, no al dispararlo).

## Desvíos del plan
- `listBySubject` devuelve `RecordedActivity` (props + `occurredAt`) en lugar de `ActivityLogEntry`;
  la entidad expone `toProps()` para pasar a datos planos sin perder el tipo.
- El enum `activity_origin` reutiliza `activityOrigins` del dominio.
- `api.int.test.ts` lee la bitácora con el rol dueño: las pruebas de `apps/api` no importan
  `infrastructure/`.
- Una línea en `apps/api/README.md` (sesión BFF) sobre los eventos y el 500 si la bitácora falla.

## Fuentes
- PostgreSQL: <https://www.postgresql.org/docs/current/sql-createtrigger.html> (tipos de trigger y
  `TRUNCATE` solo por sentencia; `EXECUTE` exigido al crear), `plpgsql-trigger.html` § 41.10.1,
  `plpgsql-errors-and-messages.html` § 41.9.1, `errcodes-appendix.html` (Tabla A.1: `42501`,
  `2F003`), `sql-insert.html` (`ON CONFLICT DO NOTHING`), `ddl-rowsecurity.html` § 5.10,
  `sql-createpolicy.html` (Notes), `sql-alterdefaultprivileges.html`, `sql-revoke.html`,
  `functions-datetime.html` § 9.9.5 (`now()` es el inicio de la transacción).
- Drizzle: <https://orm.drizzle.team/docs/insert> § "On conflict do nothing".
- `../documentos/decisiones_mvp_copiloto_auditor.md` § 6 y § 7.
- `docs/diseno/002-F0-02-postgres-aislamiento.md`, `003-F0-03-…`, `004-F0-05-…`, `000-D0-5-…`.

## Queda abierto
- **Operador de plataforma y operaciones de administración en la bitácora:** F0-12 (punto 6).
- **Baja de una alcaldía:** borrado lógico por el operador (F0-12); la bitácora no se toca. Un borrado
  físico exigido por ley (Ley 1581, Ley 594) necesitaría una migración que desactive los triggers.
- **Eventos de Auditorías:** cada feature declara los suyos (F0-07 primero, con su puerto del lado de
  `audits` y su prueba de contrato).
- **Campo `details`** cuando un evento necesite más que el sujeto.
- **Lectura por HTTP** con su capacidad: Fase 1 (historial del hallazgo) o F0-12.
- **Inicios de sesión fallidos:** solo en los logs; un tablero de seguridad pediría otra tabla sin
  entidad o la exportación de logs.
- **`ON CONFLICT (id)` con un `id` de otra entidad** se ignoraría en silencio: sin riesgo práctico con
  UUIDv7 generados en el servidor.
