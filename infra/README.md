# Infraestructura

Infraestructura como código y despliegues del beta (Cloud Run, Cloud Scheduler, Cloudflare, Neon). Ver `docs/diseno/000-D0-5-infraestructura-cloud.md`; los pipelines viven en `.github/workflows/`.

Solo para desarrollo: `keycloak/dev/` (realm importado por Compose: registro cerrado, verificación de
correo, SMTP hacia Mailpit y el cliente `control-interno-accounts`, que solo puede gestionar usuarios) y `garage/dev/garage.toml` (servidor S3 local de un nodo, sin secretos; las
claves vienen de `.env`). Mailpit (`compose.yaml`) recibe todo el correo de desarrollo:
<http://localhost:8025>. Gotenberg (`compose.yaml`, `127.0.0.1:3001`) convierte a PDF, con Chromium, webhooks y
descargas apagados; en la beta va la variante `gotenberg/gotenberg:9.12.0-cloudrun`, solo accesible para la API.

## Proveedores de la beta (sin dominio propio)

Configuración a mano, una vez; los valores van solo en `.env.beta` (ignorado por git) y, al desplegar, en
los secretos de la nube. El porqué: `docs/diseno/019-F0-15-identidad-correo.md`
y `docs/diseno/024-F0-19-registro-cerrado.md`.

**Brevo (correo).** Cuenta gratuita (pide verificar un celular; 300 correos al día).
1. *Settings → Senders, domains & dedicated IPs → Senders*: agregar y verificar el remitente. Sin dominio
   propio, Brevo lo envía desde `@brevosend.com` y puede caer en spam.
2. *Settings → SMTP & API → SMTP*: generar una clave SMTP (no la de API). En `.env.beta`:
   `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_SECURITY=starttls`, `SMTP_USER` (el *SMTP
   login*), `SMTP_PASSWORD` (la clave) y `MAIL_FROM` (el remitente verificado).

**ZITADEL Cloud (identidad).** Instancia con nombre neutro.
1. *Default settings → SMTP Provider*: el mismo SMTP de Brevo, activo (si no, ZITADEL usa su correo de
   pruebas).
2. *Default settings → Login behavior and security*: *Register allowed* **apagado** y sin inicio de sesión
   externo (solo correo y contraseña). Apagarlo al final, después de probar una invitación.
3. Proyecto → aplicación **Web**, método **Code** (secreto *Basic*; la API agrega PKCE), *Development mode*
   mientras se use `http://localhost`. Redirección `<PUBLIC_ORIGIN>/api/auth/callback`; cierre
   `<PUBLIC_ORIGIN>/`, `<PUBLIC_ORIGIN>/?login_error=not_registered` y
   `<PUBLIC_ORIGIN>/?login_error=email_not_verified`.
4. *Default settings → Secret generator → Invite code*: vencimiento de 7 días, lo que dura la invitación (por
   defecto son 3). La consola lo pide en minutos: **10080**. En *Login behavior and security*, campo *Default
   Redirect URI*: `<PUBLIC_ORIGIN>`, adonde va quien termina de crear su contraseña.
5. Cuenta de servicio de la app, distinta de la aplicación del paso 3 y con su propio *ClientID*:
   - *Users → Service Accounts → New*: `control-interno-accounts`. Dentro de ella, *Actions → Generate Client
     Secret* (se ve una sola vez).
   - El rol se da en la **organización**, no en la cuenta: *Administrators → +*, **solo** *Org User Manager*
     (`ORG_USER_MANAGER`).
   - En `.env.beta`: `IDENTITY_ADMIN_PROVIDER=zitadel`, `IDENTITY_ADMIN_CLIENT_ID`,
     `IDENTITY_ADMIN_CLIENT_SECRET` e `IDENTITY_ADMIN_ORGANIZATION_ID` (el *Organization ID* de esa
     organización; la consola también lo llama *Resource Id*).
6. **La cuenta que administra ZITADEL no puede ser la de una persona de la app:** deshabilitar a esa
   persona dejaría la instancia sin administrador. Antes del despliegue, además, debe vivir en **otra
   organización**: `ORG_USER_MANAGER` puede cambiar la contraseña de cualquier usuario de la suya, incluido
   un administrador de la instancia
   (<https://zitadel.com/docs/guides/manage/console/administrators>).
7. En `.env.beta`: `OIDC_ISSUER_URL` (la dirección de la instancia), `OIDC_CLIENT_ID` y
   `OIDC_CLIENT_SECRET` (se ve una sola vez).

Las invitaciones pendientes de antes de F0-19 no tienen cuenta vinculada: hay que reenviarlas.

Arranque local contra la beta: `node --env-file=.env.beta apps/api/src/server.ts` y `pnpm dev:web`; los
comandos de operador, con `node --env-file=.env.beta apps/api/scripts/<comando>.ts`.
