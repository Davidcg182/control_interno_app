# Infraestructura

Infraestructura como código y despliegues del beta (Cloud Run, Cloud Scheduler, Cloudflare, Neon). Ver `docs/diseno/000-D0-5-infraestructura-cloud.md`; los pipelines viven en `.github/workflows/`.

Solo para desarrollo: `keycloak/dev/` (realm importado por Compose) y `garage/dev/garage.toml` (servidor
S3 local de un nodo, sin secretos; las claves vienen de `.env`).
