# 016 · F0-13 · Documentos de la entidad, normas por auditoría y retiro con fecha

**Fase:** 0 · **Fecha de cierre:** 2026-12-12 · **Tipo:** feature
**Módulos y rutas:** `modules/regulations` (documentos de la entidad, retiro, búsqueda unificada, lector de PDF),
`modules/audits` (normas por auditoría), `packages/documents/src/pdf-layout-reader.ts`,
`apps/api/src/modules/audits/audit-regulation-routes.ts`, `apps/api/scripts/regulations.ts`
(`source:retire`, `document:register`, `document:retire`, `search --entity`), `apps/api/scripts/evaluate.ts`
(`--entity`), `evaluation/retrieval/corpus-queries.json`, migraciones `20261212220354_entity-documents`,
`20261212220404_entity-documents-append-only`, `20261212221804_audit-regulations` y
`20261212221810_grant-audit-update`

## Qué entrega

La búsqueda que usará la IA de la Fase 1 cita, además de las normas nacionales, **los procedimientos (PR-EM) y el
Estatuto de Auditoría Interna de la propia alcaldía**, leídos de sus PDF. La búsqueda de una auditoría se limita a
**las normas nacionales que el auditor elige** para ella (`GET`/`PUT /api/audits/:auditId/regulations`). El operador
**retira con fecha** una norma o un documento sin reescribir lo que citaron los informes emitidos. Verificado con
CA1 a CA10 (evidencia en `tmp/mvp/fase-0/016-F0-13-documentos-entidad-normas/validation/`).

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Recorte: sin solicitudes al operador ni pantalla del Jefe (F0-12); sin la Guía del DAFP (nuevo **F0-14**); sin pantalla de elección (Fase 1) | Dependen del rol "Jefe" y de la cuenta del operador; la Guía es otra maqueta (InDesign) y la primera fuente nacional por archivo | Usuario |
| PDF con pdf.js (`pdfjs-dist@6.5.438`) en TypeScript, en `packages/documents`, no con el extractor de Python | Una sola pila; el lector es síncrono con el registro y no necesita la cola | Usuario |
| Documentos de la entidad en `regulations`, tablas `entity_document*` con `entity_id` + RLS, registro por comando del operador sin candidata | El documento lo trae la entidad, no un publicador que vigilar; mismo control de versiones que las plantillas (F0-08) | Usuario |
| Estatuto: la **Versión 2** (Acta 01 de 2022), vigencia 2022-03-01 ("MARZO de 2022", sin día → el primero) | La Resolución 37916 de 2018 es la versión 1 | Usuario / Claude |
| Se eligen solo normas **nacionales**; los documentos de la entidad entran siempre; sin elección → `none_selected`; referencia a una norma no elegida → `outside_selection`; se guardan códigos, no versiones | La vigencia la decide la búsqueda en `asOf`; elegir versión congelaría normas derogadas | Usuario |
| Capacidad `audits:audit:update` + participación; el rol "Auditor" existente la recibe por una migración acotada (roles "Auditor" con `audits:audit:create`) | CRUD con verbo genérico; verbos propios solo para transiciones de riesgo distinto (`approve`) | Usuario / Claude |
| `PUT` reemplaza el conjunto, sin `Idempotency-Key`; bitácora `audits:audit:regulations_updated` solo si cambió | Idempotente por semántica; repetirlo no escribe | Claude |
| Retiro con fecha para fuentes nacionales y documentos: lo vigente en `asOf` es el **último evento ≤ `asOf`**; un retiro cuenta solo si es posterior a la última aprobación o versión ≤ `asOf`; retirar con la misma fecha es idempotente | El pasado no se reescribe; una aprobación o registro posterior reactiva sin borrar el retiro | Usuario / Claude |
| Columnas Responsable / Registro por la **posición del encabezado de la tabla** de cada página (borde izquierdo de "RESPONSABLE" y menor `x0` de "REGISTRO / INFORMACIÓN DOCUMENTADA", 3 pt de tolerancia); la tabla termina en la primera línea que cruza el borde de Responsable | pdf.js no detecta tablas; el encabezado se repite en cada página (spike T3, `spike/conclusion.md`) | Claude |
| Encabezado y pie: línea repetida con los dígitos normalizados, a la misma altura ±2 pt, en la mitad de las páginas **y en dos al menos**; el encabezado de la tabla se busca **antes** de quitarlos | Con dos páginas "la mitad" quitaba cualquier línea; el encabezado de la tabla también se repite (bug hallado por CA1) | Claude |
| Negrita por la fuente: `FontInfo.bold` o "Bold" en el nombre real (`fontExtraProperties`, tras `getOperatorList()`) | 78/78 negritas del PR-EM-01 iguales a pdfplumber | Claude |
| El lector corre en un `worker_threads.Worker` con 512 MB y 60 s; ≤ 20 MB, ≤ 300 páginas; `/Encrypt` se rechaza antes de abrir; del *worker* solo sale el motivo | Archivo potencialmente hostil; los mensajes de pdf.js pueden citarlo | Claude |
| Código de un documento: `^[A-Z]{2,5}(-[A-Z0-9]{1,6}){1,3}$`; el Estatuto es `EST-AUD-INT` | Cabe en el lector de referencias junto a los códigos nacionales | Claude |
| Una sección de procedimiento por numeral, definición y actividad (por nombre: la numeración del PR-EM-01 se repite); del Estatuto, por numeral hasta el tercer nivel (`6.3.2.`); lo previo al primer numeral (portada, firmas) sin vector | Citas que el auditor reconoce; no indexar nombres de personas | Claude |
| La búsqueda de una entidad corre la consulta nacional y la de la entidad en **una** transacción (`withEntityContext`) y une por similitud; la nacional nunca toca `entity_document*` | Doble barrera sin mezclar el corpus común con RLS | Claude |
| Perfil `regulations-gemini2-768-f0-13`, umbral **0,762** (`keep-answered`, F0-10: 0,748); se calibra siempre con `--entity` | El conjunto ampliado sube la similitud más baja de calibración | Claude |
| S38 conserva el texto del S0-03 aunque copie el título de su actividad | Reescrita deja CA5 en 87,5 %; el plan manda adaptar las consultas del S0-03 | Usuario |
| El servidor HTTP compone la búsqueda con un modelo que siempre responde `unavailable` | Hoy solo usa el catálogo; la búsqueda de la auditoría llega con su ruta en la Fase 1 sin llave de Gemini antes de tiempo | Claude |
| `registeredBy` y `retiredBy` en texto libre (1-100) con nota (1-500) | Como `approvedBy` de F0-10, hasta la cuenta del operador (F0-12) | Claude |

## Alternativas descartadas

- **Extractor de Python** para los PDF de la entidad: segunda pila y cola para algo síncrono.
- **Bordes de tabla desde el `operatorList`** de pdf.js: más código y transformaciones; el encabezado repetido basta.
- **Guardar el documento antes de leer el PDF**: dejaba documentos sin versiones si el PDF se rechazaba; se guarda
  todo en `saveVersion`, en una transacción.
- **`UNION ALL` de las búsquedas nacional y de entidad** en una sola consulta: perdía la consulta nacional que
  prueba el `EXPLAIN` con el índice; dos consultas en la misma transacción.
- **Diferencia fila a fila** al guardar la elección: más código para ≤ 50 códigos; se borra y reinserta.
- **Bajar el umbral a la franja 0,730-0,742** ("justo sobre lo visto"): descartada en S0-03 porque se cuela una
  consulta sin respuesta.
- **Validar el retiro en la base de desarrollo**: el retiro quedaría para siempre; se usó una base temporal.

## Mediciones

- **CA1, secciones frente a pdfplumber** (spike S0-03): 110/110 secciones de los tres PR-EM con el mismo nombre y
  las mismas páginas; columnas Responsable/Registro iguales en 40/48. Las 8 diferencias son celdas laterales en el
  borde entre dos actividades (se atribuyen a la actividad en curso) y la tabla "Control de registros" del PR-EM-09.
- **Carga real** (entidad de validación): PR-EM-01 v09 16 p., 54 secciones (53 indexables); PR-EM-09 v05 7 p.,
  29/28; PR-EM-10 v06 14 p., 30/30; `EST-AUD-INT` v2 26 p., 32/31.
- **CA5** (`pnpm evaluation:retrieval --entity`, 87 consultas, 45 de validación): exactas 11/11, *recall@5* 22/24
  (S16 0,756 y S41 0,742, ambas primeras pero bajo el umbral), sin respuesta 10/10; margen 0,729 / 0,766.
- **CA4**: con el índice HNSW forzado y 300 filas de otra entidad más cercanas, el recuperador devuelve solo las
  propias; en Postgres, como `app_runtime` con `app.entity_id` de B, 0 filas de A sin filtro explícito.

## Desvíos del plan

- `isEvalSupported` ya no existe en pdf.js 6 (quitaron `eval`): no se pasa.
- `PdfLine` lleva sus tramos (`runs`) para que el adaptador asigne columnas; el Estatuto corta hasta el tercer nivel.
- `listEvents` se partió en `listVersions` + `listRetirements`, y `saveDocument` se fundió en `saveVersion`.
- `CorpusLocator` separado de `Locator`: un fragmento del corpus no admite `document_section` por tipo.
- `searchCorpus` suma `invalid_entity`; `unknown_codes` viaja con su lista (`{ ok: false, error, codes }`).
- `ProblemError` admite miembros de extensión RFC 9457 (`codes`).
- Arreglo del interbloqueo de pruebas previo a la feature: `ownerQueryWithoutLockWaits`
  (`packages/database/test/harness.ts`, `lock_timeout` 200 ms y reintento ante 55P03) en los `TRUNCATE` del dueño.
- Bug del lector hallado por CA1 (encabezado de la tabla repetido, quitado como encabezado de página); la entidad de
  desarrollo `…0001` conserva la lectura anterior a la corrección y la calibración usa la entidad `…0002`.
- CA8 se validó con el caso de uso real, porque la búsqueda de la auditoría aún no tiene ruta.

## Reemplazar y retirar

- **Versión nueva de un documento** (la entidad actualiza un PR-EM): "Nueva versión" en
  "Normas › Documentos de tu entidad", del Jefe (F0-21; antes era un comando), con la versión oficial nueva y su vigencia (la "Fecha actualización" del encabezado). Debe ser
  posterior a la vigencia de la versión actual y a su último retiro (`effective_from_not_after_current`). La versión
  anterior sigue vigente hasta el día previo: lo citado antes conserva su fuente. El texto que ya rige es
  `unchanged`; el de una versión retirada o reemplazada se puede registrar otra vez (F0-21).
- **Deshacer un error** (archivo o fecha equivocados): "Anular" la última versión o el último retiro (F0-21).
- **Corregir una lectura** (cambia el lector o el fragmentador, mismo PDF): no hay edición, las tablas son de solo
  escritura. Se registra la misma versión oficial con una vigencia posterior (el día siguiente al registro), con la
  nota que explique la relectura; el texto normalizado cambia y entra como versión nueva. El *hash* del PDF repite la
  copia en el almacén (escritura única, misma clave).
- **Retirar** (el documento o la norma deja de aplicar): "Retirar" en la pantalla
  "Normas": el documento, el Jefe (F0-21); la norma, el operador (F0-18). Desde esa fecha no sale en la búsqueda ni en el catálogo de
  normas a elegir, y una referencia explícita responde "sin fuente" `retired` con la fecha. Antes de ella, sí. Las
  auditorías que la habían elegido la conservan en su elección, pero no la encuentran.
- **Reactivar**: registrar (o aprobar) una versión con vigencia posterior al retiro; el retiro queda en la historia.

## Fuentes

- `pdfjs-dist/types/src/display/api.d.ts` (6.5.438: `TextItem`, `fontExtraProperties`) y el código instalado de
  `FontInfo` (`bold`, `name`).
- <https://github.com/pgvector/pgvector#iterative-index-scans> (`relaxed_order` con filtros).
- <https://www.postgresql.org/docs/current/runtime-config-client.html#GUC-LOCK-TIMEOUT>.
- <https://www.rfc-editor.org/rfc/rfc9457#name-extension-members>.
- `docs/diseno/011-S0-03-rag-citas.md` (regla `keep-answered`, consultas de PR-EM) y
  `docs/diseno/014-F0-10-corpus-normativo.md` (corpus, aprobación, perfil).
- `../documentos/`: PR-EM-01 v09, PR-EM-09 v05, PR-EM-10 v06 y el Estatuto de Auditoría Interna v2 (SHA-256 en el
  journal de la feature); spike `tmp/mvp/fase-0/016-F0-13-documentos-entidad-normas/spike/conclusion.md`.

## Queda abierto

- **Margen corto del umbral** (0,729 / 0,766): consultas bien formuladas que no repiten el vocabulario del documento
  caen en esa franja (S16, S41, la S38 reescrita). **Decidido en S1-01**
  (`026-S1-01-regla-sin-fuente.md`): `gemini-decision-2` reemplaza el umbral; se implementa en la Fase 1.
- Celdas laterales de la tabla atribuidas a la actividad en curso y no a la que las contiene verticalmente (CA1, 7
  casos) → cuando una cita de Responsable/Registro lo pida.
- Pantalla del Jefe para sus documentos, solicitudes al operador, retiro desde la pantalla y `registeredBy` /
  `retiredBy` como usuario → F0-12. Aislar el lector en un proceso aparte cuando el Jefe suba PDF → F0-12.
  **Resuelto** en F0-18, F0-17 y F0-21 (`023-F0-21-formatos-documentos-entidad.md`).
- Guía del DAFP v5 como fuente nacional por archivo → F0-14.
- Ruta de búsqueda de la auditoría, `asOf` = fecha de la auditoría y pantalla de elección → Fase 1.
- PDF escaneados (`no_text`): sin OCR en el MVP.
