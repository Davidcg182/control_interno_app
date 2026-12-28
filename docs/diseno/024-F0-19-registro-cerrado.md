# 024 · F0-19 · Registro cerrado en el proveedor

**Fase:** 0 · **Fecha de cierre:** 2026-12-26 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`application/`: `ensure-account.ts`, `account-access.ts`,
`deliver-invitation.ts`, `accept-invitation.ts`, puerto `IdentityAccounts`; `infrastructure/`:
`identity-admin-client.ts`, `keycloak-identity-accounts.ts`, `zitadel-identity-accounts.ts`), `apps/api`
(`loadIdentityAdminConfig`, `PUT /api/team/members/:userId/status`, `scripts/operator.ts`), `apps/web` ("Equipo"),
`packages/database` (`20261226022801_invitation-by-identity`), `infra/keycloak/dev`

## Qué entrega

Nadie crea su propia cuenta. Al invitar, la app la crea en el proveedor y este manda el enlace para poner la
contraseña; anular, deshabilitar y reactivar también actúan sobre esa cuenta. Verificado con la API y Keycloak
reales, con el proveedor caído, y con Playwright. En la beta, con ZITADEL y Brevo reales: invitar, crear la contraseña
con el enlace, entrar, deshabilitar, reactivar, anular, reinvitar enseguida y el ingreso sin opción de registrarse.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Cerrar el registro y crear la cuenta al invitar | Con el registro abierto, un bot agota el cupo diario de ZITADEL y de Brevo, y el límite de la API no lo frena | Usuario |
| El primer ingreso se reconoce por la cuenta vinculada, no por el correo | Un correo igual en otra cuenta no debe abrir la invitación | Claude |
| Una cuenta sin verificar se borra y se crea de nuevo, también si ya estaba vinculada | Pudo crearla otro antes, con una contraseña que conoce. Si un intento anterior la vinculó y falló al borrarla, conservarla le dejaría la puerta abierta | Claude |
| Se vincula antes de tocar la cuenta | La unicidad de (emisor, sujeto) detiene el caso de una cuenta de otra persona (`account_conflict`) sin modificarla | Claude |
| Primero la base y después el proveedor; la falla se informa (`account: 'failed'`) y se repite | El acceso a la app se corta siempre, aunque el proveedor no responda | Claude |
| Dos correos: el nuestro y el enlace del proveedor, de 7 días como la invitación | El enlace secreto nunca pasa por la app | Claude |
| Al proveedor va el correo y un nombre fijo | Sus correos saludan por el nombre: uno escrito por quien invita podría volverlos un engaño | Claude |
| Cliente aparte, solo para gestionar usuarios | Si se filtra el secreto del ingreso, no administra cuentas, y al revés | Claude |
| `fetch` y Zod, sin SDK | Son seis operaciones; un SDK por proveedor pesa más que el adaptador | Claude |
| En ZITADEL, ante "precondición" se relee la cuenta | Ese error es el mismo para "ya activada" y para "no existe"; su texto no es un contrato | Claude |

## Alternativas descartadas

- **Guardar las cuentas pendientes de cerrar y un trabajo programado:** despertaría la base por algo inocuo; la cuenta
  huérfana no entra a la app y se resuelve al invitar otra vez.
- **Reutilizar la cuenta sin verificar:** conserva la contraseña de quien la creó.
- **Buscar la invitación por correo, como en F0-15:** vuelve a depender de que nadie más tenga ese correo.
- **`composePlatform` con las cuentas obligatorias en todas las llamadas:** semillas, purgas y pruebas no las usan; por
  defecto reciben unas que siempre fallan (`noIdentityAccounts`).

## Mediciones

- Invitar con el proveedor caído (conexión rechazada) responde en 96 ms. Si no contesta, el límite es de 5 s por
  llamada.
- En ZITADEL real, crear una cuenta con un correo repetido da 409 (`account_conflict`), y la búsqueda vio las cuentas
  recién creadas y borradas al primer intento: no hizo falta reintentar (una corrida, 26/12/2026).

## Desvíos del plan

- **Keycloak 26.8 rechaza con 401 un token de servicio sin el alcance `kc-admin-api`**, aunque tenga
  `manage-users`. Se asigna al cliente en el realm. Solo se vio contra el servidor real.
- La caída se probó desviando al puerto cerrado las llamadas de un proceso propio, no cambiando `OIDC_ISSUER_URL`: con
  otro emisor, las identidades vinculadas no coinciden y no se probaría deshabilitar.

## Fuentes

- Keycloak `26.8.2`: `AdminRoot.java`, `UserResource.java`, `UsersResource.java`,
  `ExecuteActionsActionTokenHandler.java`, `DefaultExportImportManager.java`.
- ZITADEL, rama `main`: `user_service.proto`, `internal/command/user_v2_invite.go`, `internal/command/user_v2.go`,
  `internal/api/grpc/server/gateway.go` (omite del JSON los campos en `false`), `cmd/defaults.yaml`.
- <https://zitadel.com/docs/guides/integrate/service-accounts/client-credentials>

## Queda abierto

- **Brevo reescribe el enlace de activación para contar clics** (`sendibt2.com`, `sendibt3.com`): el enlace secreto queda
  en su seguimiento y el dominio parece un engaño. No se puede apagar en el plan gratuito: su equipo solo lo ofrece a
  clientes Enterprise (<https://community.brevo.com/t/no-way-to-disable-by-option-tracking-in-transactional-e-mail/201>).
  Se acepta con 1 a 3 testers avisados (27/12/2026); cambiar de proveedor SMTP antes de invitar a la primera entidad real.
- La cuenta que administra ZITADEL no puede ser la de un operador, y no hay comando para reactivar a un operador
  deshabilitado.
- Las invitaciones pendientes anteriores a F0-19 no tienen cuenta vinculada: hay que reenviarlas.
- Una invitación vencida que nadie reenvía deja su cuenta sin usar en el proveedor. Si se acumulan, un comando.
- El aviso de "cuenta no desactivada" se pierde al recargar "Equipo".
- "Olvidé mi contraseña" de ZITADEL también manda correos: revisar sus límites en el despliegue.
