# 000 · D0-4 · Estructura del repositorio y límites entre módulos

**Fase:** 0 · **Fecha de cierre:** 2026-11-25 · **Tipo:** decisión de arquitectura
**Módulos y rutas:** todavía no hay código. Rige `apps/`, `modules/`, `packages/`, `services/`,
`evaluation/` e `infra/` desde F0-01.

## Qué entrega
La organización del repositorio y las reglas de dependencia que siguen todas las features, antes
de crear el monorepo (F0-01). Criterio: un módulo nuevo es una carpeta nueva en `modules/`, más sus
rutas en `apps/api/src/modules/`, sin tocar los módulos existentes. Además, cualquier módulo se
puede extraer como servicio cambiando solo su adaptador y su despliegue.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Un solo repositorio con pnpm workspaces (front, API, módulos y extractor Python) | Equipo pequeño y TypeScript de punta a punta: un cambio de contrato toca API, web y pruebas en un solo PR y un solo `pnpm check`. Desde un monorepo se puede desplegar cada parte por separado | Usuario, a propuesta de Claude |
| Monolito modular: un despliegue de la API con módulos aislados | El documento de decisiones elige una sola base Postgres con RLS y un solo servicio externo. Los microservicios agregarían red y consistencia eventual sin que la carga lo justifique | Usuario |
| Primer nivel organizado por dominio (`modules/platform`, `modules/audits`), no por tecnología | Un cambio de negocio queda dentro de un módulo; con carpetas por tecnología (`database/`, `api-common/`) toca todas y diluye los límites | Usuario, tras discutir su propuesta de carpetas por tecnología |
| Capas dentro del módulo: `domain/`, `application/`, `infrastructure/`, `contracts/` | Nombres estándar de la arquitectura hexagonal. "Services" es ambiguo (de dominio o de aplicación) y "repository" es solo uno de varios adaptadores | Usuario |
| Adaptadores conductores (HTTP y luego MCP) en `apps/`; adaptadores conducidos (repositorios, IA, documentos) en el `infrastructure/` del módulo | El módulo no depende de Fastify y sus casos de uso se reutilizan desde otra app. La propuesta inicial ponía `http/` en el módulo; el usuario la corrigió | Usuario |
| Sin módulo `shared`; `packages/kernel` pequeño y sin dependencias externas | Una carpeta `shared` crece con todo lo que dos módulos necesitan y se vuelve difícil de probar (experiencia previa del usuario). Lo que toca datos tiene un módulo dueño | Usuario |
| Puertos entre módulos definidos por el consumidor e implementados en la raíz de composición sobre la fachada pública del proveedor | El consumidor no queda atado al modelo ni a las tablas del otro módulo. Si el proveedor cambia, se rompe el adaptador de la frontera, no las pruebas del consumidor | Usuario |
| Prueba de contrato por cada puerto entre módulos: la misma batería contra el falso en memoria y contra el adaptador real | Impide que el falso se desvíe de la realidad y hace visible el cambio de frontera en el mismo PR | Claude, aceptado |
| Puertos entre módulos diseñados como si cruzaran la red: asíncronos, DTO planos, sin transacciones compartidas, pocas llamadas que devuelven bastante | Permite extraer un módulo como servicio cambiando solo el adaptador (de llamada en proceso a cliente HTTP). Escenario planteado por el usuario | Usuario, a propuesta de Claude |
| El front importa solo `modules/*/contracts`, nunca el dominio | Cada cambio interno del dominio obligaría a desplegar el front | Usuario |
| Subpaths explícitos por módulo, sin `index.ts` raíz que reexporte todo | Los índices de ese tipo cargan todo en el servidor de desarrollo, en las pruebas y en el arranque de la API, y debilitan los límites | Usuario |
| Plugins HTTP comunes en `apps/api/src/plugins`; reintentos, *timeouts* y *circuit breaker* en `kernel` o en el adaptador saliente | Hay una sola API, así que un paquete `api-common` no tiene a quién más servir. La resiliencia protege llamadas salientes, no endpoints | Usuario |
| `packages/database`: cliente, RLS por solicitud y un solo historial de migraciones; cada módulo define sus tablas y repositorios | Una sola base Postgres; las tablas son del módulo dueño para que ningún otro las lea. NoSQL ya estaba descartado | Usuario |
| `packages/ai`, `documents` y `storage` como motores técnicos sin datos de negocio, creados cuando una feature los necesita | Varios módulos los usan, pero no tienen tablas ni reglas. Las instrucciones, herramientas y esquemas de salida de cada módulo viven en su módulo | Claude, aceptado |
| `infra/` para infraestructura como código y despliegues; pipelines en `.github/workflows` | "Infrastructure" ya significa "adaptadores" dentro del módulo; hacía falta otro nombre. Lambdas o funciones no se dan por hechas mientras la infraestructura siga pendiente (resuelta en D0-5: un contenedor en Cloud Run) | Usuario |
| Fastify confirmado | Maduro, validación por esquema, aislamiento de plugins e `inject()`, y el equipo lo conoce. HTTP es un adaptador: cambiarlo reescribe rutas, no casos de uso | Usuario |
| Límites verificados por lint en `pnpm check` | Sin verificación automática, la arquitectura hexagonal depende de la disciplina de cada quien | Usuario |
| Excepción de la raíz de composición: cada módulo publica `./infrastructure` y solo `apps/api/src/composition-root.ts` lo importa; entre módulos conecta con la fachada (`application`), nunca con los repositorios | La tabla original no dejaba a nadie construir los adaptadores conducidos. Corrección hecha en F0-01 (decisión 12), donde la verifica dependency-cruiser | Usuario, a propuesta de Claude |
| La carpeta de esquemas de la API se llama `contracts/` | El glosario usaba `contracts` como clave del futuro módulo de Contratación, que aún no es un hecho. La clave de ese módulo se decidirá al crearlo (sugerencia: `procurement`) | Usuario |

## Alternativas descartadas
- **Repositorios separados para core, front y back:** obligan a publicar versiones y coordinar PR en cada cambio de contrato, y no desacoplan más que los límites entre paquetes.
- **Publicar paquetes en GitHub Packages:** es un registro de librerías versionadas, útil entre repositorios separados; dentro de un monorepo los workspaces hacen lo mismo sin publicar nada.
- **Un `core` compartido con front y back que incluya entidades y value objects:** acopla el front al dominio.
- **Carpeta `database/` con subcarpetas por motor (Postgres, Dynamo, Firestore, Mongo):** contradice la decisión de una sola base (YAGNI) y concentra los repositorios de todos los módulos en un paquete que conoce todas las tablas.
- **Paquete `api-common`:** tiene sentido con varios servicios HTTP (como en la prueba técnica de referencia, que tenía tres), no con una sola API.
- **Módulo `shared` con `findUser` o `credentialValidation`:** `findUser` es de `platform`; validar credenciales es del proveedor OIDC.
- **Rutas HTTP dentro del módulo:** atan el módulo a Fastify.
- **Índice central de contratos en `apps/`:** nadie importa de `apps`, y un índice central hace que cada pantalla dependa de todos los módulos.
- **Microservicios desde el inicio, Hono, Express y NestJS:** ver la tabla "Opciones descartadas" de la sección 6 del documento de decisiones.

## Mediciones
— ninguna

## Desvíos del plan
La arquitectura de partida del plan general (sección 4) tenía nombres en español (`plataforma`,
`auditorias`, `contratos`, `ia`, `infra-*`, `evaluacion`) y los adaptadores agrupados por
tecnología. Se reemplazó por la estructura de este registro.

En F0-01 se corrigió la regla de importación de `apps/api`: sin la excepción de la raíz de
composición, ningún archivo podía construir los repositorios. Ver `001-F0-01-monorepo-base.md`.

## Fuentes
- Robert C. Martin, "Screaming Architecture" (2011) y *Clean Architecture* (2017), incluido el capítulo "package by component" de Simon Brown.
- Eric Evans, *Domain-Driven Design* (2003): *Shared Kernel*, contexto delimitado y capa anticorrupción.
- Alistair Cockburn, "Hexagonal Architecture" (2005): adaptadores conductores y conducidos.
- Monolito modular: Shopify, "Deconstructing the Monolith" (2019) y Packwerk; la serie de Kamil Grzybek sobre monolitos modulares.
- Convenciones de monorepo: Turborepo (`apps/` + `packages/`) y Nx (`enforce-module-boundaries` con etiquetas de *scope* y tipo).
- La prueba técnica de referencia del equipo (bitsolutions, repositorio local). Se tomó el corte vertical por módulo, la raíz de composición manual, `Result<T,E>`, la configuración validada con Zod y la pirámide de pruebas. Se descartó su paquete `shared`, que mezcla bloques de dominio con Fastify, JWT, Pino y Prisma, y su despliegue en microservicios con una base por servicio.
- `documentos/decisiones_mvp_copiloto_auditor.md`, secciones 6 y 7.

## Queda abierto
Resueltos en F0-01 (`001-F0-01-monorepo-base.md`): la herramienta de límites (dependency-cruiser), el
orquestador (scripts de pnpm, sin Turborepo) y el prefijo de los paquetes (`@app/`). Resuelto en F0-10
(`014-F0-10-corpus-normativo.md`): el corpus vive en su propio módulo, `regulations`, y su ingesta y
vigilancia son comandos del operador en `apps/api/scripts/` (luego un Cloud Run Job), sin `apps/worker`.

- **Formato del trabajo del extractor:** fuente única en Zod exportada a JSON Schema, que Python valida con pydantic. Se concreta en la feature que crea la cola (F0-01 lo pospuso: aún no existe la forma del trabajo).
- **Clave del módulo de Contratación:** se decide cuando ese módulo exista.
