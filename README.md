# Plataforma de gestión de control interno

Monorepo de la plataforma para las oficinas de Control Interno. Qué es, reglas y estructura:
`CLAUDE.md`. El porqué de la estructura: `docs/diseno/000-D0-4-estructura-del-repositorio.md`.

## Requisitos

Node 24.12 o superior, pnpm 9 (corepack lo toma de `packageManager`), Python 3.12 con uv y Docker.

## Primeros pasos

```bash
pnpm install                                # dependencias e instalación del hook commit-msg
uv sync --directory services/extractor      # entorno de Python del extractor
pnpm check                                  # el gate: debe terminar en 0 (necesita Docker)
```

## Entorno local

```bash
cp .env.example .env    # y cambia las contraseñas y secretos de ejemplo
pnpm dev:up             # Postgres 18 + pgvector (127.0.0.1:5432) y Keycloak (127.0.0.1:8080)
pnpm db:setup           # rol de aplicación, migraciones y verificación de roles
pnpm db:seed            # entidad de desarrollo con el rol "Auditor" y el usuario ficticio auditor
pnpm dev:api            # API en http://localhost:3000, se reinicia al guardar
pnpm dev:web            # web en http://localhost:5173; reenvía /api/* a la API
```

Para entrar: <http://localhost:5173>, "Iniciar sesión", usuario `auditor` y la contraseña de
`KEYCLOAK_AUDITOR_PASSWORD` (`PUBLIC_ORIGIN` debe ser `http://localhost:5173`). El recorrido completo
con Playwright: `pnpm e2e` (la primera vez, `pnpm --filter @app/web exec playwright install
chromium`). La consola de Keycloak está en
<http://localhost:8080/admin> (usuario `admin`, `KEYCLOAK_ADMIN_PASSWORD`). Keycloak importa el realm
`infra/keycloak/dev/control-interno-realm.json` solo si no existe: para reimportarlo tras cambiarlo,
`docker compose up -d --force-recreate keycloak`.

`pnpm db:up` levanta solo Postgres. `pnpm db:down` detiene todo sin borrar el volumen
(`docker compose down -v` sí lo borra). Roles, patrón de tabla y pruebas de integración:
`packages/database/README.md`; la API: `apps/api/README.md`; la web: `apps/web/README.md`.

## Scripts

| Script | Qué hace |
|---|---|
| `pnpm check` | El gate, en orden: `typecheck`, `lint`, `format:check`, `boundaries`, `test`, `build:web` y `check:extractor`. Se detiene en el primer fallo |
| `pnpm typecheck` | `tsc --noEmit` en la raíz y en `apps/web` (su propio `tsconfig.json`): el back no se compila, Node 24 ejecuta los `.ts` quitándoles los tipos |
| `pnpm lint` / `pnpm format` | ESLint con tipos y Prettier (el Markdown se formatea a mano) |
| `pnpm boundaries` | Límites entre capas y módulos con dependency-cruiser (`.dependency-cruiser.cjs`) |
| `pnpm test` | Vitest: proyectos `unit`, `integration` (Postgres real con Testcontainers) y `web` (jsdom + MSW) |
| `pnpm dev:up` | Levanta Postgres y Keycloak de desarrollo en Docker Compose |
| `pnpm dev:api` | La API (`apps/api/src/server.ts`) con `--watch` y el `.env` |
| `pnpm dev:web` / `pnpm build:web` | Servidor de desarrollo de la web (puerto 5173, proxy de `/api`) / su *build* de producción en `apps/web/dist` |
| `pnpm e2e` | Playwright en `apps/web/e2e` contra Keycloak, Postgres, API y web reales; fuera del gate |
| `pnpm db:up` / `pnpm db:down` | Levanta solo Postgres / detiene todo Compose |
| `pnpm db:setup` | `bootstrap-roles`, `migrate` y `verify-roles`; idempotente |
| `pnpm db:seed` | Crea la entidad de desarrollo (`00000000-0000-7000-8000-000000000001`) con el rol "Auditor" y registra al usuario ficticio `auditor` del realm (emisor `OIDC_ISSUER_URL`), como `app_runtime` y por los casos de uso; idempotente |
| `pnpm sessions:purge` | Borra las sesiones vencidas de todas las entidades e imprime cuántas (trabajo programado al desplegar) |
| `pnpm db:generate` / `pnpm db:migrate` | Genera una migración de los `*.schema.ts` de los módulos / la aplica |
| `pnpm check:extractor` | ruff, `ruff format --check`, mypy estricto y pytest en `services/extractor` |

## Commits

Conventional Commits (`tipo(ámbito): descripción`), verificados por commitlint en el hook
`commit-msg` y en la integración continua. Los ámbitos permitidos están en `commitlint.config.ts`;
un módulo nuevo agrega el suyo. Los secretos los busca gitleaks en la integración continua; en local:
`docker run --rm -v "$PWD":/repo zricethezav/gitleaks:v8.30.1 dir /repo --config /repo/.gitleaks.toml`.
