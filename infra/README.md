# Infraestructura

Infraestructura como código y despliegues del beta (Cloud Run, Cloud Scheduler, Cloudflare, Neon). Ver `docs/diseno/000-D0-5-infraestructura-cloud.md`; los pipelines viven en `.github/workflows/`.

Solo para desarrollo: `keycloak/dev/` (realm importado por Compose: registro abierto, verificación de
correo y SMTP hacia Mailpit) y `garage/dev/garage.toml` (servidor S3 local de un nodo, sin secretos; las
claves vienen de `.env`). Mailpit (`compose.yaml`) recibe todo el correo de desarrollo:
<http://localhost:8025>.

## Proveedores de la beta (sin dominio propio)

Configuración a mano, una vez; los valores van solo en `.env.beta` (ignorado por git) y, al desplegar, en
los secretos de la nube. El porqué: `docs/diseno/019-F0-15-identidad-correo.md`.

**Brevo (correo).** Cuenta gratuita (pide verificar un celular; 300 correos al día).
1. *Settings → Senders, domains & dedicated IPs → Senders*: agregar y verificar el remitente. Sin dominio
   propio, Brevo lo envía desde `@brevosend.com` y puede caer en spam.
2. *Settings → SMTP & API → SMTP*: generar una clave SMTP (no la de API). En `.env.beta`:
   `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_SECURITY=starttls`, `SMTP_USER` (el *SMTP
   login*), `SMTP_PASSWORD` (la clave) y `MAIL_FROM` (el remitente verificado).

**ZITADEL Cloud (identidad).** Instancia con nombre neutro.
1. *Default settings → SMTP Provider*: el mismo SMTP de Brevo, activo (si no, ZITADEL usa su correo de
   pruebas).
2. *Default settings → Login behavior and security*: registro permitido, sin inicio de sesión externo
   (solo correo y contraseña).
3. Proyecto → aplicación **Web**, método **Code** (secreto *Basic*; la API agrega PKCE), *Development mode*
   mientras se use `http://localhost`. Redirección `<PUBLIC_ORIGIN>/api/auth/callback`; cierre
   `<PUBLIC_ORIGIN>/`, `<PUBLIC_ORIGIN>/?login_error=not_registered` y
   `<PUBLIC_ORIGIN>/?login_error=email_not_verified`.
4. En `.env.beta`: `OIDC_ISSUER_URL` (la dirección de la instancia), `OIDC_CLIENT_ID` y
   `OIDC_CLIENT_SECRET` (se ve una sola vez).

Arranque local contra la beta: `node --env-file=.env.beta apps/api/src/server.ts` y `pnpm dev:web`; los
comandos de operador, con `node --env-file=.env.beta apps/api/scripts/<comando>.ts`.
