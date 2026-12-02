# 003 · F0-03 · Plataforma: entidades, usuarios, módulos, roles y capacidades

**Fase:** 0 · **Fecha de cierre:** 2026-12-01 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`domain/`, `application/`, `infrastructure/`, `contracts/`,
`README.md`), `modules/audits/contracts/index.ts`, `packages/kernel/src/{id,result}.ts`,
`packages/database` (`src/schema.ts`, `scripts/function-sweep.ts`, `scripts/verify-roles.ts`,
`migrations/20261201185423_platform-identity`, `migrations/20261201185436_resolve-external-identity`,
`test/harness.ts`), `apps/api` (`src/composition-root.ts`, `scripts/seed.ts`),
`.dependency-cruiser.cjs`, `tooling/boundaries/`, `package.json` (`db:seed`), `docs/glosario.md`.

## Qué entrega
La autorización de la plataforma: entidades (alcaldías), usuarios con identidades externas
vinculadas (emisor + sujeto; el correo no es llave), el catálogo de capacidades que publica cada
módulo, roles por entidad y una política central con CASL. `resolveActor` responde en cada solicitud
"¿quién es, de qué entidad y qué puede hacer?" para F0-05, F0-06 y F0-07. Se verificó el caso beta:
dos alcaldías, cada auditor resuelve su propia entidad con las capacidades de Auditorías y, desde el
contexto de A, ninguna de las seis tablas devuelve filas de B aunque la consulta omita el filtro.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| La participación en la auditoría (`AuditParticipant`) va en F0-07, dentro de `audits`; la política queda lista para condiciones por sujeto (`ConditionedRule`) | La participación es del dominio de Auditorías y necesita su tabla `audits` | Usuario, a propuesta de Claude |
| CASL como adaptador: `platform/application` declara `AccessPolicy`; `platform/infrastructure` lo implementa con `createMongoAbility` de `@casl/ability` 7.1.4 (versión exacta). Cada módulo consumidor declara su propio puerto mínimo y la raíz de composición le pasa la política | El dominio y los casos de uso no conocen la librería; en la 7.0 `Ability` perdió los comparadores por defecto | Usuario, a propuesta de Claude |
| La capacidad completa es la acción de CASL; el sujeto `all` solo acompaña a los permisos sin condición. `Capability` rechaza `manage` y `all` en cualquier segmento | Ninguna capacidad guardada puede convertirse en un comodín que lo conceda todo | Claude |
| Catálogo en código: cada módulo publica `<module>Catalog` en `contracts`; la raíz de composición los junta (`moduleCatalogs`) y define la plantilla "Auditor". Los roles guardan la capacidad como texto validado contra el catálogo; `resolveActor` ignora la que ya no esté en ningún catálogo | Sin tablas globales de módulos ni de capacidades; quitar una capacidad la apaga sin migrar datos | Usuario, a propuesta de Claude |
| `resolve_external_identity(issuer, subject)`: `SECURITY DEFINER` con dueño `app_owner`, `language sql stable`, `SET search_path = public, pg_temp`, nombres calificados, `REVOKE ALL … FROM PUBLIC` y `GRANT EXECUTE … TO app_runtime` en la misma migración. Devuelve `(user_id, entity_id)` solo para la pareja exacta de un usuario activo | Al iniciar sesión todavía no hay entidad y el RLS no deja ver nada; la función responde una pregunta exacta y no lista | Usuario, a propuesta de Claude |
| Un usuario pertenece a una sola entidad en el MVP; la pareja (emisor, sujeto) es única en toda la base | Dos alcaldías son dos entidades con un usuario cada una | Usuario |
| Las seis tablas (`entities`, `users`, `external_identities`, `roles`, `role_capabilities`, `user_roles`) con `entityScopedTable`, incluida `entities`, cuya llave primaria es su propio `entity_id` | El barrido de RLS de F0-02 las cubre sin lista de excepciones | Claude |
| Llaves foráneas compuestas con `entity_id` (`(user_id, entity_id)` → `users(id, entity_id)`, igual para roles) y `users`/`roles` → `entities` | Las llaves foráneas no pasan por el RLS: sin `entity_id` una fila de A podría apuntar a un usuario o rol de B | Claude |
| `entityScopedTable(name, columns, extraConfig?)`: el tercer argumento recibe también `entityId` y se concatena con la política | Índices, `unique`, `primaryKey` y `foreignKey` que usan `entity_id` | Claude |
| `verify-roles` también falla si una función `SECURITY DEFINER` de `public` no fija `search_path` o la puede ejecutar `PUBLIC` (`has_function_privilege('public', …)`) | La función corre con los derechos del dueño, que salta el RLS | Claude |
| Ids UUIDv7 generados en `@app/kernel/id` (`newId()`, con `crypto.getRandomValues` global); las columnas `id` sin `default` | El caso de uso conoce el id antes de guardar y los falsos no dependen de la base; Node 24 no trae `randomUUIDv7` | Claude |
| `Result<T, E>` en `@app/kernel/result` para los errores de negocio; las excepciones quedan para los errores de programación (por ejemplo, una plantilla de rol inválida) | Errores esperados como valores tipados | Claude |
| Casos de uso como funciones que reciben sus puertos; `composePlatform(db)` los arma. Los de administración (`provisionEntity`, `createRole`, `registerUser`, `linkExternalIdentity`, `disableUser`) son del operador y no consultan la política | No hay pantallas de administración en el MVP; si se exponen, recibirán el `Actor` y capacidades `platform:*` | Claude |
| Regla `application-no-npm` (por ruta: `node_modules/`, salvo `vitest`) | Hace verificable que CASL y Drizzle viven solo en `infrastructure/`; por tipo de dependencia, un paquete no declarado (`npm-no-pkg`) escaparía | Claude (la regla por ruta, durante la ejecución) |
| `apps/api` nace sin Fastify: `src/composition-root.ts` y `scripts/seed.ts` | La semilla necesita el catálogo de Auditorías y los adaptadores de `platform`; solo la raíz de composición puede juntarlos | Claude |
| La semilla (`pnpm db:seed`) usa los casos de uso como `app_runtime`, con id fijo para la entidad de desarrollo (`00000000-0000-7000-8000-000000000001`) | Recorre el mismo camino y el mismo RLS que la aplicación, y es idempotente sin listar entidades | Claude |
| `EntityRepository.provision(entity, defaultRoles)` guarda entidad, roles y capacidades en una sola transacción | Una caída intermedia dejaría una entidad sin rol "Auditor" que la semilla ya no repararía | Claude, durante la ejecución |
| Un rol que no está en la entidad del usuario da `unknown_role` | Con el RLS no se distingue un rol de otra entidad de uno inexistente, igual que el 404 cruzado | Claude, durante la ejecución |

## Alternativas descartadas
- **Una tabla global de identidades legible por la aplicación, o un tercer rol de Postgres para el
  inicio de sesión:** abren más de lo necesario; la función acotada solo responde una pareja exacta.
- **Unicidad de (emisor, sujeto) por entidad:** rompe la resolución sin entidad.
- **Tablas globales de módulos y capacidades:** duplican lo que ya declara el código de cada módulo.
- **`if (rol === 'auditor')` o consultar el nombre del rol:** prohibido por las reglas del proyecto;
  los roles solo agrupan capacidades.
- **La semilla con SQL como dueño:** saltaría el RLS y los casos de uso.
- **Excluir los `*.test.ts` de las reglas de límites:** dejaría a una prueba de dominio importar
  infraestructura u otro módulo; se permite solo `vitest`.

## Mediciones
- `pnpm check`: 15,6 s y 18,8 s en dos corridas, con 134 pruebas en 20 archivos (F0-02: 17,2 s con
  58). Medido con `/usr/bin/time` sobre `pnpm check` completo; domina el arranque del contenedor de
  Testcontainers.

## Desvíos del plan
- `@app/platform` depende también de `drizzle-orm` (esquemas y repositorios), y `@app/database`
  publica `./testing` (el arnés) para las pruebas de integración de los módulos.
- Las reglas `domain-only-kernel`, `kernel-no-external` y `application-no-npm` permiten
  `node_modules/vitest/`: las pruebas viven junto al código.
- `composePlatform` expone `entityExists` para la semilla; `withDatabase` pasó al arnés.

## Fuentes
- CASL v7: <https://casl.js.org/v7/en/guide/intro/>, <https://casl.js.org/v7/en/api/casl-ability/>,
  <https://casl.js.org/v7/en/cookbook/claim-authorization/> y el CHANGELOG § 7.0.0; tipos de
  `@casl/ability@7.1.4` (`createMongoAbility(rules?)`, `subject` = `setSubjectType`).
- Postgres: <https://www.postgresql.org/docs/current/sql-createfunction.html> § Writing SECURITY
  DEFINER Functions Safely; <https://www.postgresql.org/docs/current/ddl-rowsecurity.html> (dueño y
  RLS, canal encubierto de las restricciones).
- Drizzle: <https://orm.drizzle.team/docs/indexes-constraints>,
  <https://orm.drizzle.team/docs/kit-custom-migrations>; tipos de `drizzle-orm@1.0.0-rc.6`
  (`pgTable.withRLS(name, columns, extraConfig)`, `execute(query, 'objects')`).
- RFC 9562 § 5.7 (UUIDv7).
- `../documentos/decisiones_mvp_copiloto_auditor.md` § 7 ("Plataforma por módulos", "Permisos y
  alcances") y § 8 (usuario desacoplado del proveedor).

## Queda abierto
- **Separación entre módulos en la base** (un esquema y un rol de Postgres por módulo): hoy la
  garantizan el lint y la revisión. Posible decisión de arquitectura.
- **Activación de módulos por entidad (licenciamiento):** el MVP no la necesita.
- **Bitácora de las operaciones de administración:** con F0-04.
- **Rol de sistema que cruza entidades** para los trabajos de depuración: con la feature de
  depuración.
- **Caché de `resolveActor` por solicitud:** F0-05, si la medición lo justifica.
- **Canal encubierto de `unique(issuer, subject)`:** registrar en B una identidad de A revela que
  existe; aceptado porque solo lo hace el operador. Revisar si un usuario no operador llega a vincular
  identidades.
- **Alta de usuarios beta con su sujeto real de Keycloak:** F0-05.
