# Plataforma de gestión de control interno

Monorepo de la plataforma para las oficinas de Control Interno. Qué es, reglas y estructura:
`CLAUDE.md`. El porqué de la estructura: `docs/diseno/000-D0-4-estructura-del-repositorio.md`.

## Requisitos

Node 24.12 o superior, pnpm 9 (corepack lo toma de `packageManager`), Python 3.12 con uv y Docker.

## Primeros pasos

```bash
pnpm install                                # dependencias e instalación del hook commit-msg
uv sync --directory services/extractor      # entorno de Python del extractor
pnpm check                                  # el gate: debe terminar en 0
```

## Scripts

| Script | Qué hace |
|---|---|
| `pnpm check` | El gate, en orden: `typecheck`, `lint`, `format:check`, `boundaries`, `test` y `check:extractor`. Se detiene en el primer fallo |
| `pnpm typecheck` | `tsc --noEmit`: no hay compilación, Node 24 ejecuta los `.ts` quitándoles los tipos |
| `pnpm lint` / `pnpm format` | ESLint con tipos y Prettier (el Markdown se formatea a mano) |
| `pnpm boundaries` | Límites entre capas y módulos con dependency-cruiser (`.dependency-cruiser.cjs`) |
| `pnpm test` | Vitest |
| `pnpm check:extractor` | ruff, `ruff format --check`, mypy estricto y pytest en `services/extractor` |

## Commits

Conventional Commits (`tipo(ámbito): descripción`), verificados por commitlint en el hook
`commit-msg` y en la integración continua. Los ámbitos permitidos están en `commitlint.config.ts`;
un módulo nuevo agrega el suyo. Los secretos los busca gitleaks en la integración continua; en local:
`docker run --rm -v "$PWD":/repo zricethezav/gitleaks:v8.30.1 dir /repo --config /repo/.gitleaks.toml`.
