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

## Base de datos local

```bash
cp .env.example .env    # y cambia las contraseñas de ejemplo
pnpm db:up              # Postgres 18 + pgvector en 127.0.0.1:5432
pnpm db:setup           # rol de aplicación, migraciones y verificación de roles
pnpm db:seed            # entidad de desarrollo con el rol "Auditor"
```

`pnpm db:down` la detiene sin borrar el volumen (`docker compose down -v` sí lo borra). Roles, patrón
de tabla y pruebas de integración: `packages/database/README.md`.

## Scripts

| Script | Qué hace |
|---|---|
| `pnpm check` | El gate, en orden: `typecheck`, `lint`, `format:check`, `boundaries`, `test` y `check:extractor`. Se detiene en el primer fallo |
| `pnpm typecheck` | `tsc --noEmit`: no hay compilación, Node 24 ejecuta los `.ts` quitándoles los tipos |
| `pnpm lint` / `pnpm format` | ESLint con tipos y Prettier (el Markdown se formatea a mano) |
| `pnpm boundaries` | Límites entre capas y módulos con dependency-cruiser (`.dependency-cruiser.cjs`) |
| `pnpm test` | Vitest: proyectos `unit` e `integration` (Postgres real con Testcontainers) |
| `pnpm db:up` / `pnpm db:down` | Levanta o detiene Postgres en Docker Compose |
| `pnpm db:setup` | `bootstrap-roles`, `migrate` y `verify-roles`; idempotente |
| `pnpm db:seed` | Crea la entidad de desarrollo (`00000000-0000-7000-8000-000000000001`) con el rol "Auditor", como `app_runtime` y por los casos de uso; idempotente |
| `pnpm db:generate` / `pnpm db:migrate` | Genera una migración de los `*.schema.ts` de los módulos / la aplica |
| `pnpm check:extractor` | ruff, `ruff format --check`, mypy estricto y pytest en `services/extractor` |

## Commits

Conventional Commits (`tipo(ámbito): descripción`), verificados por commitlint en el hook
`commit-msg` y en la integración continua. Los ámbitos permitidos están en `commitlint.config.ts`;
un módulo nuevo agrega el suyo. Los secretos los busca gitleaks en la integración continua; en local:
`docker run --rm -v "$PWD":/repo zricethezav/gitleaks:v8.30.1 dir /repo --config /repo/.gitleaks.toml`.
