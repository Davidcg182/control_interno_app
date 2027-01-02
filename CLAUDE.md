# Plataforma de gestión de control interno

Aplicación web para las oficinas de Control Interno de entidades públicas colombianas, organizada
por **módulos** (Auditorías, Contratación, Riesgos…). Cada módulo es un área funcional con sus
propios roles y capacidades sobre una plataforma común: identidad, entidades, usuarios, roles,
bitácora, plantillas y calendario hábil.

Este archivo describe el proyecto, no una iniciativa: los planes y su estado viven en sus propios
archivos (ver "Índice de contexto").

## Tecnologías

| Capa | Tecnología |
|---|---|
| Lenguaje | TypeScript de punta a punta; Python solo en el servicio de extracción |
| Repositorio | Un solo monorepo con pnpm workspaces y un monolito modular (ver "Estructura y límites") |
| Web | React + Vite (SPA), TanStack Router y TanStack Query, shadcn/ui |
| API | Fastify (confirmado) en `apps/api` como adaptador HTTP de un núcleo hexagonal; Zod para validar entradas, salidas y salidas del modelo |
| Datos | PostgreSQL como plataforma: pgvector, búsqueda de texto completo en español, JSONB y RLS. Drizzle ORM |
| Autorización | CASL (capacidades) |
| IA | LangChain.js / LangGraph.js: herramientas, memoria persistente de sesión y pausas para aprobación humana. Sin entrenamiento: instrucciones + contexto + RAG |
| Documentos | docxtemplater (.docx desde plantillas oficiales, núcleo libre; fotos como XML crudo), el FO-EM-15 (.xlsx) por edición directa de su XML, PDF con Gotenberg por conversión del .docx |
| Extracción de evidencia | Servicio Python (`services/extractor`, uv) que toma trabajos de una cola en Postgres |
| Pruebas | Vitest, Testcontainers (Postgres real), Playwright, pytest |
| Identidad | Puerto OIDC: Keycloak en Docker Compose para desarrollo y pruebas; ZITADEL Cloud en la beta (solo correo y contraseña, registro cerrado: la app crea la cuenta de cada invitado). Ver `docs/diseno/019-F0-15-identidad-correo.md` y `024-F0-19-registro-cerrado.md` |
| Correo | Puerto `Mailer` con un adaptador SMTP: Mailpit en desarrollo, Brevo en la beta (sin dominio propio) |
| Infraestructura (beta) | API, extractor y Gotenberg en Google Cloud Run (Jobs para el extractor y los trabajos programados con Cloud Scheduler); front en Cloudflare; Postgres en Neon; evidencias en Cloudflare R2; archivo del historial de cambios en BigQuery. Ver `docs/diseno/000-D0-5-infraestructura-cloud.md` |

## Skills y documentación a consultar

El comportamiento de una librería se consulta, no se recuerda.

| Cuando trabajes en | Consulta |
|---|---|
| Fastify (plugins, hooks, validación, errores, `inject()`) | skill `fastify-best-practices` |
| Drizzle, RLS o migraciones | <https://orm.drizzle.team/docs/overview> y <https://www.postgresql.org/docs/current/ddl-rowsecurity.html> |
| pgvector | <https://github.com/pgvector/pgvector> |
| LangGraph.js | <https://langchain-ai.github.io/langgraphjs/> |
| CASL | <https://casl.js.org/v6/en/> |
| docxtemplater | <https://docxtemplater.com/docs/> (los módulos de imágenes y de Excel son de pago) |
| La API de Claude, si el proveedor elegido es Anthropic | skill `claude-api` |
| Gráficos o tableros | skill `dataviz` |
| Cloud Run, Cloud Scheduler o BigQuery | skills `cloud-run-basics` y `gcloud`; <https://cloud.google.com/run/docs> |
| Neon (límites, ramas, escala a cero) | <https://neon.com/docs> |
| Cloudflare (front, R2) | <https://developers.cloudflare.com/> |

## Reglas duras

- **La IA propone y el usuario aprueba.** Nada generado por la IA llega a un documento final sin
  aprobación explícita, y cada propuesta y cada decisión quedan en la bitácora de solo escritura.
- **Arquitectura hexagonal.** El dominio no importa Fastify, Drizzle, Postgres, LangChain,
  docxtemplater ni el servicio de Python: todo eso vive en adaptadores detrás de puertos.
- **Plataforma por módulos.** Las capacidades llevan el módulo como prefijo
  (`audits:finding:draft`), los roles son datos por entidad, ver un módulo es la capacidad
  `<module>:access` y un módulo nunca lee las tablas de otro ni importa sus carpetas: declara el
  puerto que necesita y la raíz de composición lo conecta a la fachada pública del otro módulo.
- **Autorización por capacidades** con una sola política central (CASL). Nunca
  `if (rol === 'auditor')`.
- **Doble barrera de aislamiento.** `entity_id` en todas las tablas y filtro por entidad en cada
  repositorio, **y además** RLS en Postgres con un rol de aplicación sin `BYPASSRLS`. Única excepción:
  las tablas del corpus normativo nacional (`corpus_*`), comunes a todas las entidades y de solo
  escritura; `verify-roles` falla con cualquier otra tabla sin `entity_id`
  (`docs/diseno/014-F0-10-corpus-normativo.md`).
- **Todo lo normativo está versionado:** plantillas, esquemas, instrucciones de la IA,
  procedimientos y corpus. Cada documento generado guarda las versiones que usó.
- **Sin fuente, no hay afirmación:** cada norma cita su fragmento vigente, y lo que la IA afirme a partir
  de evidencias cita su fragmento; si no hay fuente, la IA responde "sin fuente". El hallazgo lo escribe
  la persona y puede llevar imágenes adjuntas, que la IA no interpreta.
- **Datos personales:** nunca se versionan datos personales ni credenciales. En el MVP los documentos
  reales pueden usarse sin seudonimizar (decisión del 08/12/2026); lo que se versione a partir de ellos
  lleva los nombres de personas reemplazados por etiquetas.
- **Seguridad por defecto (D0-6).** App de gobierno expuesta a abuso: cada feature nace segura,
  también en el MVP. Ningún token llega al navegador (sesión BFF con cookie `__Host-` `HttpOnly`,
  `Secure`, `SameSite=Strict` y sesión revocable en Postgres); todo método que cambia datos exige
  `Origin` propio; hay límite de solicitudes; los errores van en RFC 9457 sin detalles internos en
  los 5xx; los logs no llevan secretos; toda llamada saliente tiene *timeout*; si algo no responde,
  se niega (falla cerrado), y las escrituras de negocio son idempotentes. El detalle y lo pendiente
  del despliegue: `docs/diseno/000-D0-6-seguridad-base.md`.
- **Nada mantiene la base encendida sin necesidad.** Neon escala a cero: ningún proceso consulta en
  bucle ni usa `LISTEN/NOTIFY`, y los trabajos programados van en Cloud Scheduler → Cloud Run Job,
  nunca en `pg_cron`. Las tablas que crecen rápido nacen con su trabajo de depuración.

## Estructura y límites

El porqué y lo descartado: `docs/diseno/000-D0-4-estructura-del-repositorio.md`.

```
apps/web               SPA; importa solo modules/*/contracts
apps/api               Fastify: plugins comunes, rutas por módulo (src/modules/<m>/), composition-root.ts
services/extractor     Python (uv); contrato = tabla de la cola en Postgres
modules/<m>/           platform, audits…: domain/ · application/ · infrastructure/ · contracts/
packages/kernel        bloques DDD, Result, errores, resiliencia; sin dependencias externas
packages/database      cliente Postgres con RLS y migraciones (un solo historial)
packages/ai|documents|storage  motores técnicos sin datos de negocio
evaluation/            conjunto de evaluación · infra/  infraestructura como código y despliegues
```

- **Dependencias hacia adentro, verificadas por lint en `pnpm check`:** `domain` solo importa
  `kernel`; `application` importa su `domain`; `infrastructure` implementa sus puertos; `apps/api`
  importa `application` y `contracts`, y solo su raíz de composición
  (`apps/api/src/composition-root.ts`) importa además `infrastructure`; `apps/web` importa solo
  `contracts`. Un módulo no importa a otro módulo.
- **Adaptadores conductores (HTTP y luego MCP) en `apps/`; conducidos (repositorios, IA, documentos)
  en el `infrastructure/` del módulo.** Cada módulo define sus tablas y sus repositorios.
- **No hay `shared`.** Lo que toca datos tiene un módulo dueño. `kernel` solo recibe lo que no tiene
  dueño y se mantiene pequeño.
- **Los puertos entre módulos se diseñan como si cruzaran la red:** asíncronos, con DTO planos, sin
  transacciones compartidas y con pocas llamadas que devuelven bastante. Cada uno tiene una prueba de
  contrato que corre contra el falso en memoria y contra el adaptador real.
- **Puntos de entrada explícitos** (`@app/audits/contracts`, `@app/audits/application`), sin
  `index.ts` raíz que lo reexporte todo.

## Estrategia de pruebas

Se prueba el comportamiento que el negocio ve, no la estructura interna: la suite no se llena de
pruebas unitarias acopladas al dominio.

- **La unidad de prueba es el caso de uso (servicio de aplicación).** Se prueba por su entrada
  pública, con los puertos reemplazados por falsos en memoria. Así el dominio se cubre de forma
  indirecta, a través del comportamiento que el negocio ve.
- **Prueba unitaria directa del dominio solo cuando se la gana:** una regla con muchas combinaciones
  (por ejemplo, el cálculo de días hábiles o las reglas del FO-EM-15), donde probarla a través del
  caso de uso sería lento de escribir.
- **Los adaptadores** (repositorios Drizzle) se prueban contra un Postgres real con Testcontainers,
  más la prueba de contrato de cada puerto entre módulos (ver "Estructura y límites").
- **Extremo a extremo** solo para los recorridos clave, como el criterio de salida de cada fase.
- Una prueba que se acopla a la estructura interna del dominio es un desvío y se señala en la
  revisión.

## Idioma

- Documentación, planes y mensajes al usuario: español.
- Comentarios del código: inglés, de máximo 4 líneas (los hace cumplir un hook global).
- Identificadores (clases, tipos, tablas, columnas, rutas, capacidades): **inglés**, tomados de
  `docs/glosario.md`. Un término nuevo se agrega al glosario antes de usarlo.

## Índice de contexto

Lee solo lo que la tarea necesita.

| Cuando | Lee |
|---|---|
| Vas a nombrar algo del dominio | `docs/glosario.md` |
| Necesitas el porqué de un diseño ya implementado | `docs/diseno/` (un registro por feature terminada o decisión de arquitectura) |
| Vas a crear un paquete, una carpeta de primer nivel o una dependencia entre módulos | "Estructura y límites" (arriba) y `docs/diseno/000-D0-4-estructura-del-repositorio.md` |
| Trabajas en una carpeta del código | su `README.md` (guía local), si existe |
| Trabajas en el módulo de Auditorías o en la plataforma | `../documentos/decisiones_mvp_copiloto_auditor.md` (decisiones de producto y tecnología) |
| Necesitas una regla del procedimiento de la entidad | `../documentos/` (PR-EM-01, PR-EM-09, PR-EM-10 y formatos FO). Las actividades del PR-EM-01 se citan **por nombre**: su numeración está duplicada |
| Trabajas en una iniciativa planeada | el plan que te indiquen; la del módulo de Auditorías es `tmp/mvp/01-plan-general.md`, con su validación en `tmp/mvp/00-validacion-decisiones.md` |

Si el código o un plan contradice el documento de decisiones, gana el documento: se detiene el
trabajo y se propone la corrección del documento o del plan.

## Flujo de features

Lo leen `/feature-plan`, `/feature-execute` y `/pr-comment-review`.

| Convención | Valor en este proyecto |
|---|---|
| Fuente de tareas | La que reciba el comando: tarea de ClickUp, archivo (por ejemplo, el plan general de una iniciativa) o petición en texto. Si la fuente es un plan, sus propias convenciones (carpeta, identificadores, estado) mandan sobre los valores por defecto de esta tabla |
| Carpeta de planes | La que declare el plan fuente; si no declara ninguna, `tmp/specs/` |
| Nombre de carpeta | `<NNN>-<id>-<slug>` |
| Reglas a leer | Este archivo, las filas del índice de contexto que apliquen y la guía local de cada carpeta que se toca |
| Gate | `pnpm check` (tipos, lint, formato y pruebas) |
| Pruebas | Según "Estrategia de pruebas": Vitest (casos de uso con falsos en memoria; dominio directo solo cuando se lo gana), Testcontainers con Postgres real (integración), Playwright (extremo a extremo) y pytest en `services/extractor` |
| Validación | API: HTTP real contra el servidor de desarrollo, incluido el 404 cruzado entre entidades. Web: Playwright. Datos: verificación en Postgres con el rol de aplicación, no con el superusuario |
| Pruebas de concepto | **El código no se versiona:** vive en `spike/` dentro de la carpeta de su plan, junto a `conclusion.md` (pregunta, opciones probadas, cómo reproducirlas, mediciones, decisión y qué pasa al código definitivo). Ningún paquete importa código de un spike: lo que se conserva se reescribe en su paquete con sus pruebas |
| Archivo del registro de diseño | `docs/diseno/<NNN>-<id>-<slug>.md`, versionado, con el formato de `docs/diseno/README.md`. Se escribe al terminar la feature y **antes del commit**, destilando su `plan.md`, `journal.md` y `conclusion.md`. Va en el mismo commit que el código. De una prueba de concepto se versiona solo la decisión |
| Git | `tmp/` está fuera de git. Claude no hace commit ni push salvo pedido explícito; los commits se agrupan por cambio con sentido (Conventional Commits), no uno por archivo. Los comandos que destruyen trabajo local están bloqueados por `.claude/hooks/block-destructive-git.sh` |

## Entorno local

Node 24, pnpm 9, Docker con Compose, Python 3.12 con uv y psql 16. Tesseract y `gh` no están
instalados.
