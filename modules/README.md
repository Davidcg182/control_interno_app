# Módulos

Un módulo es un área funcional (`platform`, `audits`, `regulations`…) con cuatro capas:

| Capa              | Contiene                                              | Puede importar                             |
| ----------------- | ----------------------------------------------------- | ------------------------------------------ |
| `domain/`         | Entidades, value objects y reglas                     | Solo `@app/kernel` y su propio `domain`    |
| `application/`    | Casos de uso y puertos                                | Su `domain` y `@app/kernel`                |
| `infrastructure/` | Adaptadores conducidos (repositorios, IA, documentos) | Su `application` y su `domain`             |
| `contracts/`      | DTO y esquemas que ven la API y la web                | Nada interno del módulo salvo tipos planos |

Cada módulo publica los subpaths `./contracts`, `./application` e `./infrastructure`; `domain` no se
exporta. Solo `apps/api/src/composition-root.ts` importa `./infrastructure`. Un módulo nunca importa a
otro ni lo declara como dependencia: los límites los verifica `pnpm boundaries`.

El porqué: `docs/diseno/000-D0-4-estructura-del-repositorio.md`.
