# 017 · F0-12 · Invitaciones, roles y equipo

**Fase:** 0 · **Fecha de cierre:** 2026-12-12 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (equipo, invitaciones, roles sembrados), `modules/audits`
(participantes y visibilidad), `apps/api` (`modules/platform/team-routes.ts`,
`modules/audits/participant-routes.ts`, `scripts/invite-tenant.ts`), `apps/web` (`/team`,
participantes), `infra/keycloak/dev`, migraciones `20261213024904_team-invitations`, `20261213024905_invitation-functions`, `20261213024906_seed-team-roles`, `20261213025538_audit-assistant-role`

## Qué entrega

El Jefe de Control arma su equipo (invita, asigna un rol, deshabilita), los auditores comparten sus
auditorías y una entidad nueva entra solo por invitación del operador. Verificado con pruebas,
`pnpm e2e`, una matriz HTTP con sesiones reales (401, 403, 400, 404 cruzado, 409) y en Postgres con el
rol de la aplicación.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Tres roles jerárquicos sembrados por entidad ("Jefe de Control", "Auditor", "Auxiliar"), uno por persona, sin crear roles | Genéricos para sector público o privado; menos superficie de error | Usuario |
| El Jefe lee todas las auditorías y cambia participantes en cualquiera; edita solo donde participa | Supervisa sin firmar trabajo ajeno | Usuario |
| Solo el líder comparte su auditoría; auditor agregado lee y edita, auxiliar solo lee | El trabajo es del líder | Usuario |
| Entre 1 y 2 Jefes; el error explica la regla | Nadie queda sin administrador ni se reparte sin control | Usuario |
| Invitación con nombre, correo y un rol, vence a los 7 días; se acepta en el primer ingreso con el correo verificado | No hay envío de correo hasta F0-15, así que no hay enlace | Usuario / Claude |
| Un correo existe una sola vez en la plataforma; el 409 da la fecha y no nombra la otra entidad | Excepción declarada a D0-6: solo quien invita, 10 por minuto | Usuario |
| La invitación es un `User` en estado `invited` | Un solo índice único cubre cuentas e invitaciones | Claude |
| "Jefe" es quien tiene `platform:role:assign`; nunca se compara el nombre del rol | Regla de capacidades | Claude |
| Los límites se deciden con los miembros cargados bajo `pg_advisory_xact_lock` por entidad (`TeamRepository.change`) | Dos solicitudes simultáneas no pueden pasar ambas | Claude |
| Antes de conocer la entidad solo se accede por tres funciones `SECURITY DEFINER` con igualdad exacta por correo | El correo es único entre entidades y RLS no lo dejaría comprobar | Claude |
| Solo se rechaza un cambio que **empeora** los límites | Una entidad que ya está fuera de ellos todavía se puede reparar | Claude |
| El papel en la auditoría sale de las capacidades al agregar (`auditor` o `assistant`); editar exige capacidad **y** papel | Un cambio de rol posterior no convierte en editor a quien se agregó para leer | Claude |
| Capacidades `audits:participant:assign` y `assign_all`, no `manage` | `Capability` prohíbe `manage` y `all`, comodines de CASL | Claude |
| Sin índice único en el nombre de la entidad | Hay municipios homónimos; la repetición accidental la frena el correo | Claude |
| `audits` pide las personas por el puerto `AuditTeamDirectory`, solo activas; un participante deshabilitado se muestra sin nombre | `audits` no lee tablas de `platform` ni guarda copias de nombres | Claude |
| Al rechazar un ingreso, la API cierra la sesión del proveedor de servidor a servidor (POST con el *refresh token*) | Sin esto el navegador reutiliza la cuenta rechazada y no deja probar otra (hallazgo de la verificación manual) | Usuario / Claude |

## Alternativas descartadas

- **`prompt=login` al reintentar:** Keycloak deja el usuario fijo y solo pide la contraseña.
- **Cierre por redirección (`id_token_hint`):** pone un token en una URL del navegador (D0-6); sin él,
  Keycloak pide confirmar el cierre.
- **Tabla de invitaciones aparte:** dos índices únicos y una carrera entre ambos.
- **Responder éxito sin crear ante un correo repetido:** el usuario pidió el error.
- **Ordenar los roles por id:** el UUIDv7 no ordena dentro del mismo milisegundo; se ordenan por
  cuántas capacidades otorgan.
- **Copiar el nombre del participante en `audits`:** envejece.
- **`CHECK` o índice parcial sobre `invited`:** un valor agregado con `ADD VALUE` no se usa en la misma
  transacción; por eso las funciones son `plpgsql`.

## Mediciones

— ninguna

## Desvíos del plan

- Capacidades renombradas (`manage` → `assign`).
- La semilla y los usuarios del realm se hicieron con la composición raíz: el correo único rompía la
  semilla anterior.
- `ApiProblem` de la web conserva los miembros de extensión, para mostrar `registeredSince`.
- Un rol de otra entidad responde 404 `not_found`.
- En V2 las cuentas de Keycloak se crearon con su CLI de administración, no desde la consola.

## Fuentes

- <https://www.postgresql.org/docs/current/sql-altertype.html> (`ADD VALUE` en transacciones)
- <https://www.postgresql.org/docs/current/explicit-locking.html> (bloqueos `xact`)
- <https://openid.net/specs/openid-connect-core-1_0.html> § 5.7 (solo `iss` + `sub` identifican)
- `docs/diseno/003-F0-03-plataforma-roles-capacidades.md`, `000-D0-6-seguridad-base.md`

## Queda abierto

- Envío de correo y registro propio en el proveedor: **F0-15**, necesario antes de invitar a una entidad
  real.
- Cuenta y panel del operador, con sus acciones (`tenant:invite`) en la bitácora: **F0-16**. Gestión de
  normas por el Jefe: resuelto en **F0-17** (`022-F0-17-solicitudes-alcance-normas.md`), por solicitud al operador.
- El cierre de la sesión del proveedor tras un rechazo no es parte del estándar OIDC (probado en
  Keycloak): **F0-15** debe comprobarlo en el proveedor definitivo.
- La bitácora no guarda a quién se agregó a una auditoría, solo la auditoría.
- A quien se quita de una auditoría le queda su recordatorio, con un enlace que responde 404.
- `disableUser` (caso de uso del operador) no aplica el mínimo de Jefes.
- `tenant:invite --entity-name` repetido **después** de vencer la invitación crea otra entidad y deja la
  anterior sin usuarios: para reinvitar se usa `--entity`.
