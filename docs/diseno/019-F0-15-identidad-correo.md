# 019 · F0-15 · Proveedor de identidad y envío de correo

**Fase:** 0 · **Fecha de cierre:** 2026-12-13 · **Tipo:** feature
**Módulos y rutas:** `modules/platform` (`domain/email-delivery.ts`, `application/email-messages.ts`,
`deliver-invitation.ts`, `resend-invitation.ts`, `send-reminder-emails.ts`, `infrastructure/smtp-mailer.ts`,
`drizzle-email-delivery-repository.ts`, `postgres-reminder-mail-queue.ts`), `apps/api`
(`POST /api/team/invitations/:userId/resend`, `loadMailConfig`, `scripts/invite-tenant.ts --resend`,
`scripts/send-reminders.ts`), `apps/web` (pantalla Equipo), `packages/database` (`email_deliveries`,
`list_due_reminders`), `compose.yaml` (Mailpit), `infra/keycloak/dev`

## Qué entrega

La persona invitada recibe un correo con la entidad, el rol, el vencimiento y la dirección de la app; se
registra sola con ese mismo correo, lo verifica y entra. El Jefe ve si el correo salió y puede reenviarlo;
el operador también (`pnpm tenant:invite --resend`). Los avisos de recordatorios llegan por correo con
`pnpm reminders:send`. Verificado con Mailpit, con Playwright (alta del invitado y rechazo del no
invitado) y con la API real; en la beta, ZITADEL Cloud y Brevo (ver "Queda abierto").

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| ZITADEL Cloud en la beta; Keycloak sigue en desarrollo y pruebas | Administrado, OIDC estándar, capa gratuita; Keycloak encaja mal en Cloud Run (JVM, base propia) | Usuario |
| Registro abierto en el proveedor; la app rechaza al no invitado | La llave sigue siendo el correo verificado: sin enlace secreto que filtrar | Usuario |
| Solo correo y contraseña | Google y Microsoft quedan para después | Usuario |
| Puerto `Mailer` con un solo adaptador SMTP (Mailpit en desarrollo, Brevo en la beta) | Cambiar de proveedor es configuración (otro SMTP, p. ej. Amazon SES) | Claude |
| Sin dominio en la beta: Brevo con un remitente verificado (sale como `@brevosend.com`) | No hay dominio todavía; puede caer en spam | Usuario |
| Envío síncrono después de guardar, con *timeout* de 10 s; sin cola | Volumen mínimo; una cola exigiría un proceso que despierte Neon | Claude |
| El fallo del correo nunca deshace la invitación: queda `failed`, la pantalla lo dice y ofrece "Reenviar" | La invitación es el hecho de negocio; el correo, su aviso | Usuario |
| Estados `pending`, `sent`, `failed`, `expired` (un reenvío deja `expired` los anteriores) | Una sola invitación vigente por persona | Usuario |
| Reenviar renueva los 7 días bajo el candado del equipo (respeta el máximo de dos Jefes) y no antes de 60 s de un envío que no falló | Evita llenar un buzón ajeno; un fallo se puede reintentar ya | Usuario, a propuesta de Claude |
| Texto plano y fijo, sin el nombre del invitado ni nada que escriba quien invita | Un Jefe no puede convertir la invitación en *phishing* ni inyectar HTML | Claude |
| `email_deliveries` guarda estado, no dirección ni texto; se va en cascada con su invitación o su recordatorio; sin depuración | Datos personales mínimos; crece a lo sumo uno por invitación o por aviso | Claude |
| `claim` = insertar o nada y luego reclamar con `UPDATE` condicional (`failed` o `pending` de más de 10 min) | Dos llaves distintas (id en invitaciones; recordatorio + aviso + fecha en avisos): un reintento o dos procesos a la vez no mandan dos correos | Claude |
| El id del envío de invitación es el id del usuario; el del reenvío sale de la `Idempotency-Key` | Repetir la misma solicitud responde el mismo estado sin otro correo | Claude |
| `list_due_reminders` (`SECURITY DEFINER`) solo devuelve ids de entidad y recordatorio de usuarios activos; el resto se lee en cada entidad con RLS | El comando cruza entidades sin abrir la doble barrera | Claude |
| Un aviso por (recordatorio, aviso, fecha); `overdue` una sola vez; antes de enviar, el módulo dueño decide otra vez si la persona aún ve el objeto | Repetir no duplica; reprogramar da avisos nuevos; quien perdió acceso no recibe nada | Usuario (una vez), Claude (resto) |
| `pnpm reminders:send` lo ejecuta una persona hasta el despliegue; después, Cloud Scheduler → Cloud Run Job | Nada mantiene Neon encendido | Usuario |
| Al rechazar un ingreso, si el proveedor no cierra sesión servidor a servidor, el navegador pasa por su cierre (`logoutUrl`) y vuelve a `/?login_error=…` | ZITADEL no da *refresh token* sin `offline_access`; así el siguiente intento vuelve a pedir credenciales con cualquiera de los dos | Claude |
| Cada ingreso pide la contraseña (`prompt=login`) y el callback exige `auth_time` de menos de 5 min (`max_age`, validado por `openid-client`) | Hallazgo de la verificación manual: si se cerraba sin elegir cuenta la página de cierre de ZITADEL, su sesión seguía viva y el siguiente ingreso entraba sin contraseña (también tras vencer la sesión de la app en un equipo compartido). La validación de `auth_time` cubre a un proveedor que ignorara `prompt` | Usuario, a propuesta de Claude |
| `productName` es una constante en `@app/platform/contracts`; los correos lo reciben como `MailContext` desde la raíz y la web lo pone también en `<title>` con un *plugin* de Vite | Un solo lugar para el nombre; `application` no importa `contracts` | Claude |
| `SMTP_SECURITY=none` solo hacia *loopback*; con TLS, usuario y clave son obligatorios y van juntos | Las credenciales nunca viajan en claro | Claude |
| Lo que no envía correo (semillas, depuraciones, pruebas ajenas) recibe `noMail`, que falla cerrado | Un servidor sin correo configurado no pasa en silencio | Claude |

**Cambiar de proveedor**

| Servicio | Qué cuesta | Por suscripción |
|---|---|---|
| Correo | Configuración (otro SMTP) o un adaptador nuevo de `Mailer` | Elegir adaptador por entidad en la raíz y guardar el proveedor en `email_deliveries` |
| Identidad | Configuración, revincular `external_identities` y quizá restablecer contraseñas | No recomendado: antes de autenticar no se conoce el plan |

## Alternativas descartadas

- Pedir `offline_access` a ZITADEL para cerrar sesión servidor a servidor → guardaría un token de larga
  vida solo para eso.
- Guardar el ID token para cerrar la sesión de ZITADEL sin preguntar (`id_token_hint`) → la sesión
  guardaría tokens del proveedor y el token iría en una URL del navegador (D0-6, F0-06, F0-12). Se acepta
  la pantalla de ZITADEL que pregunta qué cuenta cerrar, como el clic de Keycloak en F0-06: si se cierra sin
  elegir, la sesión que queda no sirve para entrar (`prompt=login` y `auth_time`). Decisión del usuario,
  14/12/2026.
- Un solo `ON CONFLICT … DO UPDATE` en `claim` → hay dos llaves de unicidad según el tipo de envío.
- Reclamar el envío antes de renovar la invitación → si la renovación choca con el límite de Jefes queda
  un `pending` huérfano.
- `composePlatform` con `noMail` por defecto → escondería un servidor sin correo; se pasa explícito.
- `document.title` en tiempo de ejecución → dejaba otro texto fijo en `index.html`.
- Enlace secreto en la invitación → la llave sigue siendo el correo verificado.
- Plantillas HTML y dominio propio → después de la beta.

## Mediciones

- Con un servidor SMTP mudo y `timeoutMs` 300, el adaptador corta en menos de 2 s
  (`smtp-mailer.int.test.ts`); por defecto `nodemailer` esperaría 2 min para conectar y 10 min inactivo.
- `openid-identity-provider.test.ts`: proveedor falso en proceso; un ID token con `auth_time` de hace 1 h
  o sin `auth_time` se rechaza. E2E: con la sesión de Keycloak viva y la de la app borrada, el ingreso
  vuelve a pedir la contraseña (rojo sin `prompt=login`).
- Alta completa del invitado en Keycloak (registro, verificación por Mailpit, contraseña, ingreso): 5.3 s
  en Playwright.
- Brevo gratuito: 300 correos al día (panel); pide verificar un celular.
- Respuestas de la API con correo a Mailpit: 14–87 ms.

## Desvíos del plan

- `application` no importa `contracts`: el nombre del producto, la dirección de la app y la zona
  horaria entran como `MailContext`.
- `reminder_id` lleva FK compuesta a `reminders` con `ON DELETE CASCADE` (nueva
  `reminders_id_entity_unique`).
- `deliverInvitation` arma el mensaje con la invitación guardada, para que un reintento repita el mismo.
- El aviso usa la etiqueta vigente que devuelve `ReminderSubjects`, no la copia guardada.
- El realm de desarrollo usa `registrationEmailAsUsername`; Keycloak 26.8 pide la contraseña después de
  verificar el correo ("Update password").
- `loadMailConfig` lee también `PUBLIC_ORIGIN`; la clave de idempotencia se reclama con un ayudante común
  a invitar y reenviar.
- El reenvío del operador no deja entrada en la bitácora (el operador no es usuario de la entidad), igual
  que el alta de entidad de F0-12.

## Fuentes

- ZITADEL: <https://zitadel.com/pricing>, <https://zitadel.com/docs/guides/manage/console/default-settings>,
  <https://zitadel.com/docs/apis/openidoauth/endpoints>,
  <https://zitadel.com/docs/guides/integrate/login/oidc/logout>; *discovery* de la instancia.
- Brevo: <https://developers.brevo.com/docs/smtp-integration>.
- Mailpit: <https://mailpit.axllent.org/docs/install/docker/> (API `/api/v1/search`, `/api/v1/message/{ID}`).
- `nodemailer@10.6.7` (*timeouts* por defecto, en su código).
- Cloud Run y puertos SMTP: <https://cloud.google.com/compute/docs/tutorials/sending-mail>.
- `packages/database/README.md` (funciones `SECURITY DEFINER`); skill `fastify-best-practices`.

## Queda abierto

- V5 de punta a punta en la beta (invitación por Brevo → registro en ZITADEL → ingreso → cierre → rechazo
  del no invitado): verificado hasta la redirección a ZITADEL con PKCE y la conexión autenticada a Brevo;
  el recorrido con el buzón real queda en `verificacion-manual.md`. Confirmar ahí que `email_verified`
  llega por *userinfo* y si el correo cae en spam.
- Despliegue: Cloud Scheduler → `reminders:send`, secretos en la nube y redirecciones reales de ZITADEL.
- F0-16: cómo informa ZITADEL el segundo factor (`amr`).
- Registro abierto: un tercero puede gastar cupo de ZITADEL (100 usuarios activos al día) y de Brevo
  (300 correos al día); el límite de solicitudes de la API no lo frena (ese registro no pasa por ella).
  Pasa a F0-16: la app crea la cuenta en el proveedor al invitar y se cierra el registro público.
- Qué exporta ZITADEL si hay que cambiar de proveedor; elegir correo por entidad cuando existan
  suscripciones.
