# 025 · F0-20 · Baja y reactivación de una entidad

**Fase:** 0 · **Fecha de cierre:** 2026-12-27 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`domain/entity-status.ts`; `application/`: `set-entity-status.ts`,
`sync-accounts.ts`, puerto `PendingEntityRequests`), `modules/regulations` (`application/cancel-entity-requests.ts`),
`packages/database` (`20261227144912_entity-status`, `…939_entity-status-append-only`, `…941_active-entities-only`,
`…942_grant-entity-deactivate`), `apps/api` (`PUT /api/operator/entities/:entityId/status`), `apps/web` ("Entidades")

## Qué entrega

El operador da de baja una entidad y nadie de ella vuelve a entrar, sin borrar nada; al reactivarla, su gente entra como
antes. Verificado con la API, Keycloak y Postgres reales, con el proveedor caído, y con Playwright. En la beta, con ZITADEL, lo probó el usuario el 27/12/2026, sin fallas.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| El corte vive en las tres funciones de Postgres por donde pasa todo ingreso, solicitud y aviso (`resolve_external_identity`, `find_pending_invitation`, `list_due_reminders`) | Es un solo punto y no depende de que el proveedor responda | Claude |
| Las sesiones además se borran | Una reactivación rápida las reviviría | Claude |
| Orden: estado e historial → bitácora → sesiones → solicitudes → cuentas | El acceso se corta antes de lo que puede fallar, y cada paso se puede repetir | Claude |
| El id del cambio es también el de su entrada en la bitácora y el del cierre de las solicitudes | Un reintento, aunque lo haga otro operador, completa lo que faltó y no duplica ni cambia el autor | Claude |
| La fecha del cambio la pone la base con `clock_timestamp()`, con la fila de la entidad bloqueada | Con `now()` (inicio de la transacción), dos cambios simultáneos podían quedar en orden inverso y el "último" sería el equivocado | Claude |
| Las cuentas se cambian de a cinco y se para si un grupo entero falla | Con el proveedor caído, la solicitud no espera por cada persona | Claude |
| La respuesta trae un solo resultado de las cuentas (`synced` o `failed`) | El operador no ve a la gente de la entidad, salvo sus Jefes | Claude |
| Nota opcional, solo para operadores y fuera de la bitácora | La entidad no tiene que dar un motivo; la bitácora no admite contenido | Claude, sobre lo dicho por el usuario |
| Los correos siguen ocupados durante la baja | La entidad puede volver | Usuario |
| Las solicitudes de normas pendientes se anulan y no vuelven | Nadie puede seguirlas; al volver, el Jefe las pide otra vez | Usuario |
| Quien intenta entrar no recibe un mensaje propio de "entidad de baja" | Le diría a un tercero el estado de la entidad | Claude |

## Alternativas descartadas

- **Cortar solo en el proveedor:** si no responde, la gente sigue dentro.
- **Revisar el estado en cada caso de uso:** basta olvidarlo en uno.
- **`UPDATE` condicional sin bloquear la fila**, u ordenar por el UUIDv7: ninguno garantiza cuál fue el último cambio cuando
  dos se esperan.
- **Un candado por entidad en cada solicitud**, para cortar también las que están en curso: cuesta en todas y evita segundos.

## Mediciones

Con 12 personas y Keycloak local, una corrida (27/12/2026):

| Caso | Resultado | Tiempo | Llamadas al proveedor |
|---|---|---|---|
| Baja, conexión rechazada | `failed`; nadie entra a la app | 40 ms | 5 |
| Repetir con el proveedor de vuelta | `synced`, 12 cuentas desactivadas | 87 ms | 29 |
| Reactivar, proveedor que no contesta | `failed` | 5014 ms (el *timeout*) | 5 |
| Repetir con el proveedor de vuelta | `synced`, 12 cuentas activas | 77 ms | 29 |

## Desvíos del plan

- `setStatus` recibe el cambio sin fecha y bloquea la fila (ver "Decisiones").
- El recordatorio de la prueba fue para mañana con aviso de 1 día: la API no acepta fechas pasadas.
- La entidad de prueba no tenía documentos ni formatos: que la baja no los toca se sigue del código, no de esa corrida. Sí se
  comprobó, comparando el contenido, con usuarios, auditorías y bitácora.

## Fuentes

- Postgres: <https://www.postgresql.org/docs/current/sql-createfunction.html> (conserva dueño y permisos) y
  <https://www.postgresql.org/docs/current/transaction-iso.html> (Read Committed).
- Keycloak `26.8.2`: `LoginActionsServiceChecks.java`. Confirmado: el enlace de activación se rechaza durante la baja y
  vuelve a servir al reactivar.
- ZITADEL, rama `main`: `internal/command/user_v2.go`, `internal/command/user_human.go`. Confirmado en la beta el
  27/12/2026: la baja deja inactivas la cuenta de una persona activa y la de una invitada sin contraseña; al reactivar, la
  primera entra con su misma contraseña y la segunda usa el mismo enlace.

## Queda abierto

- El aviso de "cuentas sin desactivar" se pierde al recargar. No da acceso; para completarlo desde la pantalla hay que
  reactivar y repetir la baja.
- Una solicitud en curso, o un envío de avisos ya listado, puede terminar justo después de la baja.
- Reintentar un alta cuyo correo falló, si la entidad se dio de baja en ese intervalo, reenvía la invitación; no se puede
  aceptar.
- Una entidad creada por error con su Jefe ya activo se da de baja, pero su correo queda ocupado.
- La entidad de baja no puede descargar sus datos. Si un contrato lo exige, es otra feature.
