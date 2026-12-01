# 002 · F0-02 · Postgres y aislamiento

**Fase:** 0 · **Fecha de cierre:** 2026-12-01 · **Tipo:** feature
**Módulos y rutas:** `compose.yaml`, `packages/database` (`src/client.ts`, `src/schema.ts`,
`scripts/`, `migrations/`, `docker/init/01-owner.sh`, `test/`), `vitest.config.ts`,
`.dependency-cruiser.cjs`, `.env.example`, `package.json` (scripts `db:*`), `docs/glosario.md`.

## Qué entrega
La segunda barrera de aislamiento sobre la que se apoyan todas las tablas: Postgres 18 con pgvector,
un rol de aplicación (`app_runtime`) que siempre está bajo RLS, el ayudante `entityScopedTable` que
crea la columna `entity_id`, el RLS y la política en la misma migración, y `withEntityContext` para
consultar dentro de una entidad. Se verificó el criterio de salida de la Fase 0: con el rol de
aplicación y una consulta **sin filtro**, otra entidad no se ve, no se inserta, no se mueve ni se
borra; sin contexto no se ve nada, y el rol no puede apagar el RLS. Lo prueba `pnpm check` contra un
Postgres real (Testcontainers).

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Drizzle **1.0.0-rc.6** (`drizzle-orm` y `drizzle-kit`) con versión exacta | La documentación oficial describe solo la 1.0; con la 0.45 habría que convertir las migraciones después. Riesgo aceptado: es una RC | Usuario, a propuesta de Claude |
| Postgres **18**, imagen `pgvector/pgvector:0.8.7-pg18`, la misma en Compose y en las pruebas; el arnés exige la versión mayor preguntándole al servidor | Es la versión por defecto de Neon para proyectos nuevos | Claude |
| Dos roles: `app_owner` (dueño de la base y de las tablas, corre migraciones; en Neon, el dueño del proyecto) y `app_runtime` (`LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT`, sin ser dueño de nada) | El dueño de una tabla y quien tiene `BYPASSRLS` saltan el RLS; la aplicación no puede ser ninguno de los dos | Claude |
| Roles **fuera de las migraciones**: `bootstrap-roles` (idempotente) crea `app_runtime` con la contraseña de `DATABASE_URL`; las migraciones solo dan permisos (privilegios por defecto); `verify-roles` (solo lectura) pregunta a la base por `current_user` y falla si la aplicación es superusuario, tiene `BYPASSRLS`, es dueña de una tabla o es el mismo rol que el dueño, o si hay una tabla con `entity_id` sin RLS o sin política que lea `app.entity_id`. Orden: `bootstrap-roles → migrate → verify-roles` (`pnpm db:setup`) | Una contraseña no entra al historial de migraciones, y lo que el arranque no puede afirmar de sí mismo lo comprueba un paso aparte | Usuario, a propuesta de Claude |
| `ALTER ROLE` de un `app_runtime` existente solo realinea `LOGIN NOCREATEROLE NOINHERIT` y la contraseña | En Postgres 18 un rol con `CREATEROLE` solo cambia atributos que él mismo tiene (`SUPERUSER`, `CREATEDB`, `BYPASSRLS` no); si alguien se los dio, lo detecta `verify-roles` | Claude, durante la ejecución |
| Política `entity_isolation`: `entity_id = nullif(current_setting('app.entity_id', true), '')::uuid` en `USING` y `WITH CHECK`, `for all`, `to public`, permisiva | Falla cerrada: sin contexto la comparación da `NULL` (cero filas, ninguna escritura). Tras la transacción el ajuste vuelve a `''`, no a `NULL`, y `nullif` lo cubre | Claude |
| Contexto **por transacción**: `withEntityContext` valida el UUID, abre la transacción y llama `set_config('app.entity_id', $1, true)` con parámetro enlazado | Es lo que funciona con el pooler de Neon en modo transacción (no hay `SET` de sesión) y no se filtra a la siguiente transacción de la conexión | Claude |
| `entityScopedTable` envuelve `pgTable.withRLS` + `pgPolicy` | drizzle-kit genera la tabla, `ENABLE ROW LEVEL SECURITY` y `CREATE POLICY` en un solo `migration.sql` (comprobado por prueba) | Claude |
| Sin `FORCE ROW LEVEL SECURITY` | drizzle-kit no lo genera; la aplicación nunca corre como dueño (lo impide `verify-roles`), y en Neon el dueño puede tener `BYPASSRLS`, que `FORCE` no anula | Claude |
| pgvector lo crea un superusuario (el script de inicio en local y en las pruebas); la migración deja `CREATE EXTENSION IF NOT EXISTS vector` | `vector.control` no declara `trusted = true`: un dueño sin superusuario no puede crearla | Claude, durante la ejecución |
| Un solo historial en `packages/database/migrations/`, generado de los `modules/*/infrastructure/**/*.schema.ts`; `drizzle.config.ts` sin credenciales | D0-4. Las migraciones corren con `scripts/migrate.ts`, nunca con `drizzle-kit migrate/push` | Claude |
| La tabla de prueba `isolation_probes` vive en `packages/database/test/fixtures/` con su propio historial y su tabla de migraciones `__drizzle_fixture_migrations`; una prueba exige que no aparezca en `migrations/` | Ninguna tabla de prueba llega a un despliegue | Usuario |
| Pruebas de integración dentro de `pnpm check`: proyecto `integration` de Vitest (`*.int.test.ts`) con su `globalSetup`, un contenedor por corrida preparado con los mismos scripts del despliegue, archivos en paralelo y sin limpiar tablas (cada prueba usa UUID de entidad nuevos) | Eficiencia y paralelismo; el aislamiento mismo separa los datos de cada prueba | Usuario (eficiencia), diseño de Claude |
| El arnés falla, no salta pruebas, si no hay Docker o si el servidor no es Postgres 18 | Un gate verde sin pruebas de integración sería engañoso | Claude |
| Regla de límites `packages-no-inward`: `packages/*` no importa `modules/*` ni `apps/*` | Los paquetes técnicos están por debajo de los módulos | Claude |
| Barrido del RLS sobre `pg_catalog` (`pg_attribute`, `pg_policy`), compartido por la prueba y `verify-roles` | Cubre las tablas de mañana sin lista; `information_schema` oculta las tablas sin privilegios del rol que consulta | Claude, durante la ejecución |

## Alternativas descartadas
- **Drizzle 0.45 (estable):** obligaba a convertir las migraciones al pasar a la 1.0.
- **`SET app.entity_id` de sesión:** no funciona con el pooler de Neon y se filtraría entre usuarios de la conexión.
- **Roles en una migración:** la contraseña quedaría en el historial y la migración no puede verificar con qué rol se conecta la aplicación.
- **`FORCE ROW LEVEL SECURITY` a mano en cada migración:** depende de la memoria de quien escribe y no protege a un dueño con `BYPASSRLS`.
- **Limpiar tablas entre pruebas / un contenedor por archivo:** más lento y obliga a correr en serie.
- **Un `*.schema.ts` vacío versionado** para que `drizzle-kit generate` encuentre algo antes de F0-03: un archivo sin propósito; la migración inicial se generó con una configuración temporal.
- **Crear y borrar una tabla real en `public` para probar que `verify-roles` falla:** rompería en paralelo la prueba de que pasa; se usa una base aparte del mismo contenedor.

## Mediciones
- `pnpm check`: 16,9 s y 17,5 s (F0-01: 10,0 s), 58 pruebas en 9 archivos.
- Proyecto `integration` (arranque del contenedor, preparación y 19 pruebas): ~4 s; `unit`: 39 pruebas sin contenedores.
- Con la aplicación conectada como dueño (mutación), los 8 casos de aislamiento fallan; con `app_runtime`, pasan.

## Desvíos del plan
- pgvector no es extensión confiable: la crea el script de inicio (el plan lo dejaba como supuesto con esa salida).
- `ALTER ROLE` reducido (ver Decisiones).
- `drizzle.config.ts` sin `dbCredentials`; `drizzle-kit generate` responde `No schema files found` hasta que un módulo tenga su primer `*.schema.ts`.
- `verify-roles` rechaza que `app_runtime` sea dueño de **cualquier** tabla de `public`, no solo de las que tienen `entity_id`.
- El barrido también reporta una política que no lee `app.entity_id`.
- `createDatabase` acepta el tamaño del pool (lo usan las pruebas de conexión reutilizada y de concurrencia).
- La validación "sin Docker" se hizo dentro de un contenedor sin el socket: con un `DOCKER_HOST` inválido Testcontainers encuentra igual `/var/run/docker.sock`.

## Fuentes
- Drizzle: <https://orm.drizzle.team/docs/rls>, <https://orm.drizzle.team/docs/v0-v1-changes>, <https://orm.drizzle.team/docs/drizzle-config-file>, <https://orm.drizzle.team/docs/upgrade-v1>, <https://orm.drizzle.team/docs/kit-custom-migrations>, <https://orm.drizzle.team/docs/migrations>, <https://orm.drizzle.team/docs/transactions>, y los tipos de `drizzle-orm@1.0.0-rc.6` (`getTableConfig`, `pgPolicy`, `MigrationConfig`).
- PostgreSQL: <https://www.postgresql.org/docs/current/ddl-rowsecurity.html>, <https://www.postgresql.org/docs/current/sql-createpolicy.html>, <https://www.postgresql.org/docs/current/sql-createrole.html>, <https://www.postgresql.org/docs/current/functions-admin.html> § 9.29.1.
- Neon: <https://neon.com/docs/connect/connection-pooling>, <https://neon.com/docs/manage/roles>, <https://neon.com/docs/postgresql/postgres-version-policy>, <https://neon.com/docs/extensions/pg-extensions>.
- Testcontainers: <https://node.testcontainers.org/modules/postgresql/> y los tipos de `@testcontainers/postgresql@12.2.2`. Vitest: <https://vitest.dev/config/globalsetup>, <https://vitest.dev/guide/projects>.
- `vector.control` de la imagen `pgvector/pgvector:0.8.7-pg18`.

## Queda abierto
- **Rol de sistema que cruza entidades** (resolver el usuario antes de conocer su entidad, trabajos de depuración): F0-03 o F0-05.
- **Neon:** confirmar en una rama que el rol dueño corre los tres scripts y `CREATE EXTENSION vector`, y si tiene `BYPASSRLS`: feature de despliegue.
- **Tablas de negocio sin `entity_id`:** el barrido parte de la columna; alternativa para F0-03, una lista explícita de tablas globales y exigir `entity_id` en las demás.
- **Drizzle 1.0 estable:** actualizar la versión exacta cuando salga.
- **`uuidv7()` de Postgres 18** para las llaves: F0-03.
- **Docker en el runner `ubuntu-24.04`:** se confirma con la primera corrida en GitHub.
