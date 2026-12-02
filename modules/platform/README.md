# Módulo `platform`

Identidad, entidades, usuarios, roles y la política de autorización que usan todos los módulos. El
porqué: `docs/diseno/003-F0-03-plataforma-roles-capacidades.md`.

## Capas

| Carpeta | Qué hay |
|---|---|
| `domain/` | `Capability` (formato y comodines de CASL prohibidos), `Entity`, `User` (`UserStatus`), `ExternalIdentity`, `Role` (valida contra los catálogos), `RoleAssignment`, `ModuleCatalog` |
| `application/` | Puertos (`ports.ts`, `access-policy.ts`), `Actor` y un caso de uso por archivo. `testing/` tiene el falso en memoria, que respeta la entidad como el RLS |
| `infrastructure/` | `platform.schema.ts` (seis tablas), repositorios Drizzle, `postgres-identity-directory.ts` y `casl-access-policy.ts` |
| `contracts/` | `ActorDto` |

`application/` no importa paquetes npm (regla `application-no-npm`): CASL y Drizzle solo viven en
`infrastructure/`.

## Cómo se resuelve una solicitud

1. La API valida el token (F0-05) y obtiene emisor y sujeto.
2. `resolveActor` llama a `IdentityDirectory.resolve`, que usa la función
   `resolve_external_identity`: sin contexto de entidad, devuelve usuario y entidad de esa pareja
   exacta si el usuario está activo.
3. Con la entidad ya conocida, lee las capacidades de sus roles bajo el RLS de esa entidad, descarta
   las que ningún catálogo publica y deriva los módulos visibles de `<module>:access`.
4. Quien autoriza pregunta a `AccessPolicy.can(actor, capability, subject?)`; nadie consulta el
   nombre de un rol.

## Operaciones de administración

`provisionEntity`, `createRole`, `registerUser`, `linkExternalIdentity` y `disableUser` son del
operador: las invocan scripts a través de `composePlatform` (`apps/api/src/composition-root.ts`), no
usuarios por HTTP, y por eso no consultan la política. Reciben siempre la entidad.

## Cómo publica un módulo sus capacidades

1. En su `contracts/index.ts`, un catálogo `as const`:
   `export const procurementCatalog = { module: 'procurement', capabilities: ['procurement:access', …] }`.
   Cada capacidad es `<module>:<resource>:<action>` o `<module>:access`, en minúsculas.
2. En `apps/api/src/composition-root.ts`, se agrega a `moduleCatalogs` y, si hace falta, a un rol de
   `defaultRoles`.
3. Para una regla condicionada (por ejemplo, solo las auditorías en las que participa el actor), se
   pasa un `ConditionedRule` a `createCaslAccessPolicy`, y el módulo consulta la política a través
   de su propio puerto.

Quitar una capacidad del catálogo la apaga en todos los roles guardados sin migrar datos:
`resolveActor` la ignora.

## Pruebas

- Casos de uso: `application/*.test.ts` con `createInMemoryPlatform()`.
- Adaptadores: `infrastructure/*.int.test.ts` contra Postgres real (arnés `@app/database/testing`),
  incluida la prueba de dos alcaldías.
