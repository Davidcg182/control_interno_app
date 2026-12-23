# 020 · F0-16 · Cuenta del operador y alta de entidades

**Fase:** 0 · **Fecha de cierre:** 2026-12-22 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`domain/operator.ts`; `application/`: `operator-support.ts`,
`list-entities.ts`, `invite-tenant.ts`, `invite-head.ts`, `resend-invitation.ts`, `revoke-head-invitation.ts`,
`ensure-operator-entity.ts`, `invite-operator.ts`, `disable-operator.ts`;
`infrastructure/postgres-entity-directory.ts`), `apps/api` (`/api/operator/entities`,
`modules/platform/operator-routes.ts`, `invitation-requests.ts`, `scripts/operator.ts`), `apps/web` (pantalla
"Entidades"), `packages/database` (`list_entity_ids`), `infra/keycloak/dev`

## Qué entrega

El operador de la plataforma entra con su propia cuenta, ve las entidades con sus Jefes de Control e invita a
cada una con su primer Jefe desde la pantalla; también invita a un segundo Jefe, reenvía y anula. Cada acción
queda firmada en la bitácora. Reemplaza al comando `tenant:invite`, que no dejaba rastro. Verificado con API
real y cuatro sesiones, Playwright y Postgres con el rol de aplicación; el usuario verificó a mano el
recorrido completo, incluida la beta (ZITADEL y Brevo).

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| El operador vive en una entidad interna, "Plataforma" | Reutiliza usuarios, roles, sesión, bitácora y RLS sin un segundo sistema de cuentas | Usuario (nombre), a propuesta de Claude |
| Id fijo de "Plataforma": `00000000-0000-7000-8000-0000000000ff` | Se conoce sin buscarla fuera de un contexto de entidad. Lejos de los ids bajos, que se usaron a mano en desarrollo | Claude |
| Las capacidades `operator:*` solo cuentan en "Plataforma" (`isCapabilityAllowedIn`, al resolver el actor) | Un rol mal guardado en otra entidad no concede nada | Claude |
| Prefijo `operator`, no `platform` | `platform:access` ya significa ver "Equipo", y el prefijo decide el módulo | Claude |
| **Excepción declarada al aislamiento:** el operador nombra la entidad sobre la que actúa | Es su trabajo. Lo acotan la capacidad y casos de uso que solo tocan invitaciones de Jefe; cada consulta corre con el RLS de una entidad | Claude |
| `list_entity_ids` (`SECURITY DEFINER`) devuelve solo ids, las 200 más recientes | Lo único que cruza entidades no lleva datos | Claude |
| La lista muestra nombre, fecha y Jefes, y nada más | Es lo mínimo para gestionar el alta | Claude |
| Entidad inexistente, "Plataforma" y persona que no es Jefe invitado responden el mismo 404 | No revela qué existe | Claude |
| El primer Jefe comparte el id de la entidad, reservado por la `Idempotency-Key` | Un reintento encuentra las dos cosas y no duplica entidad ni correo | Claude |
| El operador puede anular la invitación de un Jefe | Un correo mal escrito podría aceptar el cargo durante 7 días | Claude |
| La bitácora queda en "Plataforma"; la entidad afectada no la ve | Una entrada la firma un usuario de su misma entidad | Claude |
| Los operadores se crean y deshabilitan solo por comando, sin bitácora | Al primero no lo puede invitar nadie y ningún usuario firma el comando; su llegada sí queda (`platform:user:joined`) | Claude |
| Entra solo con contraseña hasta el despliegue | El segundo factor se deja para después | Usuario |
| Partir el ítem: corpus en pantalla (F0-18) y registro cerrado (F0-19); la baja de entidades es F0-20 | Cada parte se entrega y se prueba sola | Usuario, a propuesta de Claude |

**Consecuencia:** un correo existe una sola vez en la plataforma, así que el del operador no puede ser también
el de una persona de otra entidad.

## Alternativas descartadas

- Un rol de Postgres con `BYPASSRLS` para el operador → rompe la doble barrera para toda la aplicación.
- Que `list_entity_ids` devuelva nombres y Jefes → abriría datos de todas las entidades en una sola función.
- Leer las entidades en paralelo → una lista larga tomaría todas las conexiones.
- Comprobar si "Plataforma" existe antes de crearla → dos comandos a la vez chocaban; ahora se crea siempre y
  `already_provisioned` cuenta como éxito.

## Mediciones

- `EntityDirectory.list` con 205 entidades creadas (devuelve 200): 247, 192 y 237 ms en tres corridas, contra
  Postgres local en contenedor. Lee una entidad tras otra: con la base en otra red, cada una suma su ida y vuelta.

## Desvíos del plan

- El id de "Plataforma" iba a terminar en `…0002`; en la base de desarrollo ya lo usaba una entidad de
  validación de F0-13 y la semilla falló. Se cambió la constante, no esos datos.
- `ensureOperatorEntity` es un caso de uso aparte: lo comparten el comando y la semilla.
- El ayudante de rutas (`invitation-requests.ts`) reúne también el límite de solicitudes y el problema del
  correo ya registrado, no solo la idempotencia.
- "Equipo" y "Entidades" comparten `useAttemptKey`, `InvitationEmailStatus` y el mensaje "Revisa los datos del
  formulario.", que ya no nombra el rol.
- La prueba de extremo a extremo se escribió después de la pantalla: no se vio fallar.
- Fuera del alcance: dos pruebas de recordatorios usaban una fecha ya pasada; ahora usan 2099.

## Fuentes

- `packages/database/README.md` (funciones `SECURITY DEFINER`) y la migración de `list_due_reminders`.
- `docs/diseno/000-D0-6-seguridad-base.md`, `017-F0-12-invitaciones-roles-equipo.md` y `019-F0-15-identidad-correo.md`.

## Queda abierto

- Segundo factor del operador: con el despliegue; anotado en `000-D0-6-seguridad-base.md`.
- Un operador deshabilitado no se reactiva por comando y su correo queda ocupado.
- Si vence la invitación del primer Jefe hay que reenviarla desde la lista: invitar otra vez la entidad
  crearía una segunda.
- La lista se corta en 200 entidades: paginar, y volver a medir contra Neon, cuando haga falta.
- Una entidad creada por error no se puede borrar: la baja es F0-20.
