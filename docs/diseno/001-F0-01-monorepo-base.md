# 001 · F0-01 · Monorepo base

**Fase:** 0 · **Fecha de cierre:** 2026-11-29 · **Tipo:** feature
**Módulos y rutas:** `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `eslint.config.ts`,
`.dependency-cruiser.cjs`, `vitest.config.ts`, `commitlint.config.ts`, `.gitleaks.toml`,
`.github/workflows/ci.yml`, `packages/kernel`, `modules/platform`, `modules/audits`,
`services/extractor`, `tooling/` (pruebas de la configuración), `apps/`, `evaluation/` e `infra/` (solo README).

## Qué entrega
El esqueleto del repositorio y su gate: `pnpm check` corre, en orden, tipos, lint, formato, límites
entre capas y módulos, pruebas de TypeScript y el extractor de Python, y se detiene en el primer
fallo. Lo mismo corre en la integración continua, junto con commitlint y gitleaks. Se verificó que un
error a propósito en cada uno de los seis pasos hace fallar el gate.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Límites con dependency-cruiser: una regla genérica con `$1` para "un módulo no importa a otro", reglas por capa, ciclos y un paso propio del gate | Expresa la tabla de D0-4 con pocas reglas basadas en rutas y nombra la regla violada | Usuario, a propuesta de Claude |
| Regla `no-unresolvable` además de las de rutas | Un módulo que importa a otro por su nombre (`@app/platform/application`) sin declararlo no resuelve, y las reglas de rutas no lo ven. Sin ella, la barrera de lint dependía solo de `tsc` (hallazgo de la validación) | Claude, durante la ejecución |
| Scripts de pnpm, sin Turborepo | El gate tarda ~10 s. Turborepo entra cuando pase de ~2 min; migrar cuesta un `turbo.json` | Usuario, a propuesta de Claude |
| Prefijo `@app/` | Neutro y nunca se publica; cambiarlo es un buscar y reemplazar | Usuario, a propuesta de Claude |
| Sin paso de compilación: Node 24 quita los tipos y `tsc --noEmit` verifica (`erasableSyntaxOnly`, `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`) | Sin `dist/` ni *watchers*. Cuesta no usar `enum` ni parámetros de constructor con modificador | Usuario, a propuesta de Claude |
| TypeScript 6.0.3 fijo | typescript-eslint 8.74 soporta `<6.1.0`; se conserva el lint con tipos (`strictTypeChecked`) | Usuario, a propuesta de Claude |
| Cada módulo exporta `./contracts`, `./application` e `./infrastructure`; `domain` no se exporta y ningún módulo declara a otro como dependencia | Doble barrera entre módulos: el lint lo rechaza y, además, la importación no resuelve | Usuario, a propuesta de Claude |
| Excepción de la raíz de composición: solo `apps/api/src/composition-root.ts` importa `infrastructure` | Alguien tiene que construir los repositorios; ni las rutas ni los plugins. Corrige la tabla de D0-4 y la del documento de decisiones | Usuario, a propuesta de Claude |
| El extractor entra al mismo gate (ruff, formato, mypy estricto y pytest) | Un solo comando dice si el repositorio está sano | Usuario, a propuesta de Claude |
| Contrato del trabajo del extractor pospuesto a la feature de la cola; el mecanismo (Zod → JSON Schema → pydantic) queda en `services/extractor/README.md` | Hoy no existe la forma del trabajo | Usuario, a propuesta de Claude |
| commitlint con `config-conventional` y ámbitos cerrados (`scope-enum`) en el hook `commit-msg` y en la integración continua sobre el rango de la PR | Los agentes harán commits; un formato fijo permite filtrar el historial | Usuario (ámbitos: Claude, revisables en la PR) |
| gitleaks como binario fijado por versión y checksum, no `gitleaks-action` | La acción pide licencia a las organizaciones. El allowlist cubre solo `tooling/**/fixtures/` | Usuario, a propuesta de Claude |
| Versiones exactas (`save-exact`), lockfile versionado, acciones fijadas por SHA y `permissions: contents: read` | Seguridad por defecto en la cadena de suministro | Claude |
| Un solo `tsconfig.json` y un solo `vitest.config.ts` | KISS; se pasa a `test.projects` cuando `apps/web` necesite otro entorno (F0-06) | Claude |
| La configuración se prueba con Vitest (`tooling/`): límites contra un árbol de fixtures, la ejecución sin compilar y las reglas de commitlint | Cada regla se demuestra con un caso aceptado y uno rechazado, y la prueba exige el nombre de la regla | Claude |
| Prettier no formatea Markdown | Alinea las tablas (CLAUDE.md pasaba de 11,7 KB a 19,2 KB) y cambia el énfasis `*x*` por `_x_`; la prosa del proyecto se escribe a mano con tablas compactas | Claude, durante la ejecución |

## Alternativas descartadas
- **eslint-plugin-boundaries:** se comparó en la planeación; dependency-cruiser cubre la tabla de D0-4 con rutas y grupos `$1`, detecta ciclos y corre como paso propio del gate.
- **Turborepo desde el inicio:** no hay caché que ganar con un gate de 10 s.
- **TypeScript 7:** typescript-eslint todavía no lo soporta.
- **Compilar con `tsc` o un *bundler*:** agrega `dist/`, mapas de fuentes y un paso más, sin ganancia mientras Node quite los tipos.
- **`gitleaks-action`:** pide `GITLEAKS_LICENSE` a las organizaciones.
- **Probar la importación por nombre con un paquete de ejemplo dentro del workspace:** se descartó porque agregaba un paquete falso; la prueba crea en un directorio temporal el mismo enlace simbólico que crea pnpm.

## Mediciones
- `pnpm check` completo: **10,0 s** en local (`/usr/bin/time`), con 30 pruebas de Vitest y 1 de pytest.
- Validación del gate: un error a propósito en cada paso (tipos, lint, formato, límites, prueba de TypeScript y mypy) lo hizo fallar en ese paso, con código distinto de 0.

## Desvíos del plan
- **Regla `no-unresolvable`** (ver Decisiones): la validación V2 mostró que la importación no declarada solo la detenía `tsc`.
- **`apps/README.md`:** se creó `apps/` con un README para que `pnpm boundaries` lo cubra desde ya; dependency-cruiser falla si una ruta no existe, y así F0-05 no tiene que acordarse de ampliar el script.
- **Prettier sin Markdown:** reformateó los `.md` existentes; se restauraron (tablas compactas, énfasis con `*` y líneas en blanco) y `*.md` quedó en `.prettierignore`.
- **`@commitlint/types` 21.3.0** en vez de 21.2.4, que no existe; es la misma que ya traía commitlint.
- **`application → contracts` prohibido** también tiene su caso de prueba, que el plan no listaba.
- **pnpm 9 sí ejecuta los scripts de instalación de las dependencias** (el plan decía que los bloquea; eso es desde pnpm 10). El hook se instala igual con `prepare`.

## Fuentes
- typescript-eslint: <https://typescript-eslint.io/users/dependency-versions/> y <https://typescript-eslint.io/getting-started/typed-linting/>.
- Node.js, quitado de tipos: <https://nodejs.org/api/typescript.html>.
- TypeScript, opciones: <https://www.typescriptlang.org/tsconfig/>.
- dependency-cruiser: `doc/rules-reference.md` y `doc/options-reference.md` del repositorio; tipos de `dependency-cruiser@18.9.0`.
- commitlint: <https://commitlint.js.org/guides/getting-started.html> y <https://commitlint.js.org/guides/ci-setup.html>.
- simple-git-hooks: <https://github.com/toplenboren/simple-git-hooks>.
- gitleaks: README de la v8.30.1 (configuración, `[extend]`, `[[allowlists]]`) y `gitleaks_8.30.1_checksums.txt` de la release.
- uv: <https://docs.astral.sh/uv/concepts/projects/init/>; ruff y mypy: su documentación de configuración.
- ESLint 10 exige `jiti` para leer `eslint.config.ts` (mensaje del propio ESLint al ejecutarlo).
- `docs/diseno/000-D0-4-estructura-del-repositorio.md` y el documento de decisiones, sección 6.

## Queda abierto
- **Primera ejecución real en GitHub** y **protección de `main`**: con el primer push. La visibilidad del repositorio decide los minutos de Actions.
- **pnpm 9 está varias versiones mayores atrás** (la 12 es la actual): actualizarlo es un ítem aparte; algunas opciones pasan de `.npmrc` a `pnpm-workspace.yaml`.
- **TypeScript 7:** cuando typescript-eslint lo soporte.
- **gitleaks está "feature complete":** revisar su reemplazo (Betterleaks) en unos meses.
- **Contrato del trabajo del extractor:** en la feature de la cola.
- **D0-5 para F0-02 y F0-04:** nada de `pg_cron` ni `LISTEN/NOTIFY`; `RecordChange` e `IdempotencyKey` nacen con su depuración.
