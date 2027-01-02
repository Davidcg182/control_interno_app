# @app/database

Cliente de Postgres, patrón de tabla aislada por entidad y el único historial de migraciones.
Es la **segunda barrera** de aislamiento (RLS); la primera es el filtro por `entity_id` de cada
repositorio. El porqué: `docs/diseno/002-F0-02-postgres-aislamiento.md`.

## Qué publica

| Entrada | Qué es |
|---|---|
| `@app/database/client` | `createDatabase(url, { maxConnections })` → `{ db, close }` (pool de `pg` + Drizzle) y `withEntityContext(db, entityId, fn)` |
| `@app/database/schema` | `entityScopedTable(name, columns, extraConfig?)` |
| `@app/database/testing` | Arnés de las pruebas de integración (`runtimeDatabase`, `ownerPool`, `newEntityId`, `withDatabase`) |

Solo lo importa el `infrastructure/` de los módulos (y la raíz de composición). El paquete no
importa módulos ni apps (regla `packages-no-inward`).

## Roles

| Rol | Para qué | Dónde se crea |
|---|---|---|
| `app_owner` (`DATABASE_OWNER_URL`) | Dueño de la base y de las tablas; corre migraciones y semillas. Salta el RLS por ser dueño | Local: `docker/init/01-owner.sh`. Neon: el rol dueño del proyecto |
| `app_runtime` (`DATABASE_URL`) | La aplicación. `NOSUPERUSER NOBYPASSRLS NOINHERIT`, sin ser dueño de nada: siempre bajo RLS | `scripts/bootstrap-roles.ts` |

Los roles no están en las migraciones: las migraciones solo dan permisos (privilegios por defecto
sobre lo que cree el dueño).

## Orden de arranque

```bash
pnpm db:up      # Postgres 18 + pgvector en Docker (compose.yaml)
pnpm db:setup   # bootstrap-roles → migrate → verify-roles
```

- `bootstrap-roles` crea o actualiza `app_runtime` con la contraseña de `DATABASE_URL`. Falla si ese
  URL no usa `app_runtime`.
- `migrate` aplica `migrations/` con el rol dueño.
- `verify-roles` (solo lectura) pregunta a la base quién es cada URL y falla si la aplicación sería
  superusuario, tendría `BYPASSRLS`, sería dueña de una tabla o el mismo rol que el dueño, o si
  alguna tabla con `entity_id` no tiene RLS o una política que lea `app.entity_id`, si alguna tabla
  sin `entity_id` está fuera de la lista cerrada (ver "Tablas sin entidad"), o si alguna
  función `SECURITY DEFINER` de `public` no fija `search_path` o la puede ejecutar `PUBLIC`.

Las tres son idempotentes: se pueden repetir en cada despliegue.

## Crear una tabla

Toda tabla de negocio se declara en `modules/<m>/infrastructure/**/<nombre>.schema.ts` con
`entityScopedTable`:

```ts
import { text, uuid } from 'drizzle-orm/pg-core';
import { entityScopedTable } from '@app/database/schema';

export const findings = entityScopedTable('findings', {
  id: uuid('id').primaryKey(),
  title: text('title').notNull(),
});
```

`pnpm db:generate` produce en una sola migración la columna `entity_id`, `ENABLE ROW LEVEL SECURITY`
y la política `entity_isolation`. La política falla cerrada: sin `app.entity_id` no se ve ni se
escribe nada.

El tercer argumento agrega índices y restricciones, y recibe también `entityId`:

```ts
export const roles = entityScopedTable(
  'roles',
  { id: uuid('id').primaryKey(), name: text('name').notNull() },
  (t) => [
    unique('roles_entity_name_unique').on(t.entityId, t.name),
    unique('roles_id_entity_unique').on(t.id, t.entityId),
  ],
);
```

**Llaves foráneas compuestas.** Las llaves foráneas no pasan por el RLS: una fila de A que solo
guarde `role_id` podría apuntar a un rol de B. Toda referencia entre tablas aisladas lleva
`entity_id` (`foreignKey({ columns: [t.roleId, t.entityId], foreignColumns: [roles.id,
roles.entityId] })`), y la tabla destino declara `unique(id, entity_id)`.

Los ids los genera la aplicación (`newId()` de `@app/kernel/id`, UUIDv7): las columnas `id` no
llevan `default`.

Una migración a mano: `pnpm --filter @app/database exec drizzle-kit generate --custom --name=<nombre>`.

## Funciones `SECURITY DEFINER`

Solo cuando la aplicación necesita leer algo antes de conocer la entidad o cruzar entidades (hoy,
`resolve_external_identity` para el inicio de sesión, `resolve_session` para cada solicitud,
`purge_expired_sessions` y `purge_idempotency_keys` para los trabajos de depuración,
`list_due_reminders` para los avisos por correo, `list_entity_ids` para la lista del operador y
`list_pending_regulation_requests` para las solicitudes de normas que responde). Corren como su dueño (`app_owner`), que salta el
RLS, así que se escriben acotadas y en una migración a mano:

- Responden a una pregunta exacta y no listan (una pareja emisor + sujeto → una fila o ninguna),
  solo tocan lo que ya está vencido, o solo devuelven ids (`list_due_reminders`: entidad y
  recordatorio de lo que avisa hoy; `list_entity_ids`: las 200 entidades más recientes; `list_pending_regulation_requests`: entidad y
  solicitud de las 200 pendientes más antiguas; el resto se lee
  dentro de cada entidad, con RLS).
- `resolve_external_identity`, `find_pending_invitation` y `list_due_reminders` exigen que la entidad esté activa: así se
  corta una entidad de baja (`docs/diseno/025-F0-20-baja-entidad.md`). Una función nueva que abra un acceso también debe
  hacerlo.
- `SET search_path = public, pg_temp` y nombres calificados (`public.users`).
- `REVOKE ALL ON FUNCTION … FROM PUBLIC` y `GRANT EXECUTE … TO app_runtime` en la misma migración.

`verify-roles` falla si una función de `public` incumple los dos últimos puntos.

## Tablas de solo escritura

Una tabla que nadie debe editar ni borrar (hoy, `activity_log_entries`,
`entity_status_changes`, `form_template_versions` y sus anulaciones, `annual_audit_plan_versions` y sus anulaciones, las siete `corpus_*` del corpus normativo, retiros incluidos, y
las seis `entity_document*` de los documentos de la entidad) se crea con
`entityScopedTable` (o `pgTable` si es una tabla sin entidad) y, en una migración a mano aparte, se
cierra así:

- `REVOKE UPDATE, DELETE ON public.<tabla> FROM app_runtime` (los privilegios por defecto los dieron;
  `TRUNCATE` nunca se otorgó). La aplicación recibe `42501`.
- Triggers `BEFORE UPDATE OR DELETE … FOR EACH ROW` y `BEFORE TRUNCATE … FOR EACH STATEMENT` con
  `public.reject_mutation()`, genérica: rechaza con `2F003` (`prohibited_sql_statement_attempted`)
  también al dueño. Solo una migración que quite los triggers puede cambiar una fila, y eso se ve en
  la revisión del historial de migraciones.
- Si la tabla lleva la hora del hecho, un trigger `BEFORE INSERT` la fija con `now()` (hora de la
  transacción) para que nadie pueda antedatar (`public.stamp_occurred_at()` en la bitácora). Si además importa el orden
  entre filas que se esperan por un bloqueo, la columna usa `clock_timestamp()` (`entity_status_changes`).

Las funciones de trigger son `SECURITY INVOKER` con `search_path` fijo y `REVOKE ALL … FROM PUBLIC`:
Postgres no comprueba `EXECUTE` al disparar un trigger, solo al crearlo.

## Tablas sin entidad

Toda tabla de `public` lleva `entity_id` y RLS. La única excepción es el corpus normativo nacional
(`corpus_sources`, `corpus_versions`, `corpus_version_approvals`, `corpus_version_dismissals`, `corpus_source_retirements`,
`corpus_chunks` y `corpus_chunk_embeddings`): es común a todas las entidades, no tiene datos de ninguna y es de solo
escritura. Esas tablas se crean con `pgTable`, sin política, y se consultan sin
`withEntityContext`. Los documentos propios de una entidad (sus PR-EM, su estatuto) **no** son corpus:
van en `entity_document*`, con `entity_id` y RLS.

La lista es cerrada y vive en `scripts/entity-sweep.ts`: `verify-roles` recorre el catálogo y falla
con cualquier otra tabla sin `entity_id`. Agregar una tabla a la lista es una decisión de
arquitectura con su registro en `docs/diseno/`, no un arreglo para que pase el chequeo. El porqué:
`docs/diseno/014-F0-10-corpus-normativo.md`.

## Consultar

Toda consulta de la aplicación va dentro de `withEntityContext`, que abre una transacción y fija
`app.entity_id` solo para ella (`set_config(..., true)`, compatible con el pooler de Neon):

```ts
const rows = await withEntityContext(db, entityId, (tx) =>
  tx.select().from(findings).where(eq(findings.entityId, entityId)),
);
```

El filtro explícito sigue siendo obligatorio (primera barrera); el RLS cubre el día que se olvide.

## Pruebas de integración

Archivos `*.int.test.ts` en cualquier `modules/`, `packages/` o `apps/`: los corre el proyecto
`integration` de Vitest dentro de `pnpm check` y necesitan Docker. `test/global-setup.ts` levanta
**un** contenedor por corrida con la misma imagen de Compose y lo prepara con los mismos scripts del
despliegue; los archivos corren en paralelo.

- Usa `newEntityId()` para cada entidad de la prueba: no se limpian tablas entre pruebas, el propio
  aislamiento separa los datos.
- `runtimeDatabase()` da el cliente de la aplicación; `ownerPool()` siembra y recuenta sin RLS.
- La tabla `isolation_probes` y su historial viven en `test/fixtures/` (tabla de migraciones
  `__drizzle_fixture_migrations`) y nunca entran a `migrations/`. Para regenerarla:
  `pnpm --filter @app/database exec drizzle-kit generate --config=test/fixtures/drizzle.fixtures.config.ts`.

`pnpm vitest --project unit` corre solo las pruebas sin base de datos.

## Neon

Pendiente de la feature de despliegue: confirmar en una rama de Neon que el rol dueño corre los tres
scripts y `CREATE EXTENSION vector`, y si tiene `BYPASSRLS` (no afecta a la aplicación, que corre con
`app_runtime`).
