# 014 · F0-10 · Corpus normativo nacional

**Fase:** 0 · **Fecha de cierre:** 2026-12-09 · **Tipo:** feature
**Módulos y rutas:** `modules/regulations` (`domain/{regulation-text,citation,chunking,references,no-source,corpus-source,corpus-version,calendar-date}.ts`,
`application/{ports,retrieval-profile,add-corpus-source,ingest-corpus-source,approve-corpus-version,list-corpus-candidates,watch-corpus-sources,search-corpus,index}.ts`,
`application/testing/`, `infrastructure/{regulations.schema,drizzle-corpus-repository,effective-versions,pgvector-chunk-retriever,avance-juridico-parser,https-source-fetcher,object-storage-raw-source-store,gemini-embedding-model,index}.ts`,
`contracts/index.ts`, `README.md`), `packages/ai` (`src/gemini-embedder.ts`, `README.md`),
`packages/database` (`migrations/20261210003606_regulations-corpus`, `migrations/20261210003614_corpus-append-only`,
`scripts/{entity-sweep,verify-roles}.ts`, `README.md`), `apps/api` (`src/{config,composition-root}.ts`,
`scripts/{regulations,corpus-calibration}.ts`, `README.md`), `evaluation/retrieval/` (`corpus-queries.json`,
`README.md`), `CLAUDE.md`, `docs/glosario.md`, `package.json`, `.env.example`.

## Qué entrega

El corpus normativo nacional con el que la IA citará normas: el operador registra una fuente, la ingiere
(descarga, *hash*, copia, fragmentos y vectores), aprueba cada versión con su fecha de vigencia y busca con
citas sobre lo vigente en una fecha, con "sin fuente" explícito y motivado. Se cargó el corpus base real (Ley
87 de 1993; Decreto 1083 de 2015, Títulos 2.2.21 a 2.2.23; Decretos 648 de 2017, 1499 de 2017 y 338 de 2019)
y se cumplió CA10 con el umbral recalibrado. No hay ruta HTTP ni pantalla: son comandos del operador
(`pnpm regulations:*`) sobre casos de uso que reutilizará F0-12. Desde F0-18, registrar, cargar, aprobar
y retirar se hace en la pantalla "Normas" (`021-F0-18-corpus-operador.md`); aquí queda el comando de `watch`.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Módulo propio `regulations`, sin `regulations:access` ni entrada en la web | El corpus no es de Auditorías: otros módulos lo consultarán por un puerto (F0-13) | Usuario |
| Corte: F0-10 = corpus nacional y búsqueda; documentos de la entidad, Guía del DAFP, normas por auditoría y solicitudes de las entidades pasan a F0-13 | Alcance de una sola feature | Usuario |
| Corpus base de 5 normas; del 1083 solo los Títulos 2.2.21 a 2.2.23 (`articlePrefixes`); de los modificatorios, solo sus artículos propios | Lo pertinente al control interno y al MIPG; lo demás del 1083 (empleo público) metería ruido | Usuario |
| **Tablas del corpus sin `entity_id` ni RLS**, y de solo escritura (`REVOKE UPDATE, DELETE` + triggers `reject_mutation`). Excepción declarada en `CLAUDE.md` y vigilada por `verify-roles` con una lista cerrada (`entity-sweep.ts`) | El corpus no es dato de ninguna entidad; con entidad "nacional" o `entity_id` nulo y política `actual OR NULL`, el índice HNSW mezclaría filas de todas las entidades (S0-03) | Claude (excepción aprobada por el usuario el 06/12/2026) |
| Fuente: normograma de la Cancillería (`cancilleria.gov.co`, sin `www`) para las 5 normas, con un solo analizador del marcado del publicador | Https, texto compilado con notas de vigencia y un marcado que S0-03 ya probó. Senado (solo http) y Función Pública (otro marcado) se descartaron | Claude |
| Hosts permitidos en configuración (`CORPUS_SOURCE_HOSTS`, tres por defecto); solo https, redirecciones al mismo host (≤ 3), 30 s para toda la descarga, 10 MB leídos por partes y `text/html` | D0-6: la ruta de F0-12 recibirá URLs del operador | Claude |
| El cambio se detecta por el SHA-256 del **texto normalizado**; también se guardan el SHA-256 del original y su copia (`regulations/<code>/<rawSha256>.html`, escritura única) | Un cambio de marcado o de anuncios no crea candidatas; la copia permite auditar qué se ingirió | Claude |
| Nada se busca sin aprobación. Vigente en `asOf` = la aprobación de mayor `effectiveFrom` ≤ `asOf`; una aprobación nueva debe ser posterior a todas las de su fuente | No se reescribe el pasado de los informes ya emitidos | Claude (decisiones § 5) |
| `approvedBy` (1-100) y nota (1-500) en texto libre; la fila de aprobación inmutable es el registro | Aún no hay cuenta del operador; la bitácora es por entidad. F0-12 lo reemplaza | Claude |
| Fragmentos por literal y por numeral, con introducción y parágrafos aparte; artículos decimales (`2.2.21.4.9`). El primer tipo de marca de un bloque es su lista y el otro se anida (`num. 6, lit. a)`); las viñetas "--" y lo que sigue a un literal terminado en ":" quedan con él | El 1083 enumera por numerales y anida literales en ellos (2.2.21.2.4: tres "literal a)" distintos); el lector entiende "numeral 5" | Claude |
| Una introducción terminada en ":" (numeral o parágrafo) pasa al encabezado de cada literal y queda sin vector; también quedan sin vector, guardados y citables, el texto derogado, las fuentes de compilación "(Decreto 2145 de 1999, …)" y la frase con que un modificatorio introduce el texto compilado | Sin la introducción, "a) Medir y evaluar…" no dice que es función de la Oficina de Control Interno; lo derogado ocupaba puestos del top 5 sin poder citarse | Claude (revisión de calidad del 09/12/2026) |
| Las notas del publicador (`<Artículo modificado por…>`, `<sic>`) quedan en la cita, no en el texto que lee el modelo (`embeddingTextOf`); el analizador descarta el párrafo que el publicador repite en un artículo | Acercaban el fragmento a las normas modificatorias; la copia (art. 11 de la Ley 87) duplicaba el texto | Claude (revisión de calidad) |
| El texto que un decreto modificatorio escribe en el 1083 se guarda **sin vector** y con el artículo compilado: "Decreto 648, art. 4" redirige a los artículos vigentes del 1083. Si el compilado no está cargado, "sin fuente" | Se cita la norma vigente (el 1083 compilado), no el texto de 2017; sin duplicados en la búsqueda | Claude |
| Preámbulo (considerandos) y cierre se guardan como secciones sin vector | No son texto citable de la norma | Claude |
| Búsqueda S0-03: lector de referencias + vectorial (`gemini-embedding-2`, 768, prefijos del modelo 2), HNSW `m = 24`, `ef_construction = 200`, `vector_ip_ops`, `SET LOCAL hnsw.iterative_scan = relaxed_order` y versiones vigentes en una CTE compartida con el catálogo | Medido en S0-03; los filtros se aplican después del índice, por eso el escaneo es iterativo | S0-03 |
| Una referencia a algo que el corpus vigente no tiene se decide **antes** de llamar al modelo; si el modelo no responde, `embedding_unavailable`, nunca "sin fuente" ni resultados parciales | Costo y falla cerrada (D0-6) | Claude |
| Perfil de búsqueda versionado en código (`CorpusRetrievalProfile`) y su id en cada respuesta: hoy `corpus-gemini2-768-f0-10`, umbral 0,748, calibrado el 2026-12-09 sobre los fragmentos revisados | "Todo lo normativo está versionado": la Fase 1 guardará con qué se buscó | Claude |
| `packages/ai` con `createGeminiEmbedder` (prefijos, un `Content` por texto, lotes de 20, recorte a 768 renormalizado, reintento ante 429, *timeout* y error sin clave ni texto); el módulo lo adapta a su puerto `EmbeddingModel` | D0-4: motores técnicos en `packages/`, sin datos de negocio | Claude |
| Comandos en `apps/api/scripts/regulations.ts` (uno con subcomandos; 0/1/2), sin `apps/worker`; los adaptadores salientes se construyen en la raíz de composición (`composeCorpusOutbound`) | Misma imagen que correrá como Cloud Run Job; cierra el pendiente de D0-4 | Claude |
| Conjunto de consultas versionado en `evaluation/retrieval/corpus-queries.json`, con las respuestas identificadas por cita, mitad calibración y mitad validación, revisado por un agente independiente | Sobrevive a una nueva ingesta; F0-11 lo absorbe | Claude |

## Alternativas descartadas

- **Entidad "nacional" o `entity_id` nulo** para el corpus → mezcla el índice HNSW con filas de entidades y
  complica la política.
- **Comparar el *hash* de los bytes** → cualquier cambio de marcado del publicador crearía una candidata.
- **Indexar el texto compilado de los modificatorios** → duplica el 1083 con su redacción de 2017 (en el 648
  salían 228 fragmentos indexables en lugar de 19).
- **Lista fija de años de las normas** para completar "Decreto 1083" → se desactualiza; el año se completa con
  el catálogo cargado.
- **Un archivo por comando** (como `form-template:register`) → siete arranques iguales.
- **Validar CA5 en la base de desarrollo** → una versión de prueba quedaría para siempre en el corpus inmutable;
  se usó una base temporal.

## Mediciones

- **Corpus base** (HTML del 09/12/2026, "última actualización" 30/09/2024), tras la revisión de calidad: Ley 87 →
  16 artículos, 65 fragmentos (62 con vector); 1083 → 80 artículos en alcance (2.2.21: 55, 2.2.22: 21, 2.2.23: 4),
  344 (301); 648 → 19 artículos, 161 (5); 1499 → 5, 32 (1); 338 → 3, 10 (1). Antes: 63, 327, 19, 5 y 3 con vector.
  El reporte (`tmp/…/014-F0-10-corpus-normativo/calidad-fragmentos/`) da 0 restos de HTML, entidades, invisibles,
  codificación rota, espacios sobrantes, textos idénticos, saltos de secuencia y fragmentos solo derogados. Ingesta del 1083: 208 s en la capa gratuita, por las
  esperas ante 429; las demás, 2-5 s.
- **Calibración** (`pnpm regulations:calibrate`, 60 consultas: 20 exactas, 24 por significado, 16 sin respuesta):
  umbral `keep-answered` **0,748** (S0-03: 0,750). Validación: exactas en primer lugar 10/10, *recall@5* 12/12,
  sin respuesta rechazadas 8/8 → **CA10 cumplido**. Margen: la sin respuesta más parecida 0,704; la respondida
  más débil 0,756. Tarda 25 s. Con los fragmentos anteriores (417 con vector) daba 0,745 y un margen de 0,700 a
  0,757: la revisión de calidad no movió los aciertos y alejó un poco las preguntas sin respuesta.
- **`relaxed_order`**: con el índice forzado y 600 vectores no vigentes más cercanos, devuelve el top 5 exacto;
  con `iterative_scan = off`, nada. Con vectores dispersos (ejes) el grafo HNSW dejó 8 de 615 filas inalcanzables:
  las pruebas usan vectores densos, como los reales.

## Desvíos del plan

- La copia del original se guarda tras comprobar `unchanged` y justo antes de la fila: un texto sin cambios no
  guarda copia y un fallo deja a lo sumo un objeto huérfano de escritura única.
- El modo "texto compilado" del analizador también se abre con una línea "Artículo 2.2.x" (en el 648 el título
  citado va centrado y se saltaba). La fecha de actualización del publicador está en el pie.
- `search` y `calibrate` aceptan `--codes`; `calibrate` sale con 1 si no se cumple CA10.
- `approveCorpusVersion` responde `version_not_found` ante un id que no es UUID (llegaba a Postgres como 22P02).
- De S0-03 salieron las consultas que solo esperaban PR-EM (vuelven con F0-13); la de vacaciones pasó a "sin
  respuesta" (el Título 2.2.5 no está cargado). La revisión independiente corrigió S01, S14, S16, S23 y N04.

## Fuentes

- `docs/diseno/011-S0-03-rag-citas.md` y su spike (`tmp/mvp/fase-0/011-S0-03-rag-citas/`): estrategia, umbral
  `keep-answered`, prefijos y parámetros del índice.
- Normograma de la Cancillería: `https://cancilleria.gov.co/sites/default/files/Normograma/docs/`.
- pgvector (escaneo iterativo): <https://github.com/pgvector/pgvector>.
- `@google/genai` 3.9.0 (`dist/genai.d.ts`: `HttpOptions.baseUrl` y `timeout`; `{model}:batchEmbedContents`).
- `../documentos/decisiones_mvp_copiloto_auditor.md` § 5 (curaduría y vigencia) y § 9.

## Reprocesar el corpus

La **huella** de una versión es el SHA-256 de su texto limpio: si la huella no cambia, la ingesta responde
`unchanged` y no hay nada que aprobar. Nada se borra para reprocesar, a diferencia de un RAG sin historia
(borrar por fuente y volver a insertar): los informes ya emitidos guardan la versión y el perfil con que
citaron, mientras se reinsertan unos 300 vectores la búsqueda vería un corpus a medias, y sin las dos versiones
lado a lado no se puede medir si la nueva es mejor. Según qué cambie:

| Cambia | Qué hacer |
|---|---|
| **El texto de la norma** (la reforman o el publicador la corrige) | Ya resuelto: `watch` o `ingest` crea una candidata y se aprueba con una vigencia posterior a la actual. Desde esa fecha se cita la nueva; antes, la anterior |
| **Una norma reemplaza a otra** | La nueva se registra (`source:add`), se ingiere y se aprueba. Si la anterior queda derogada entera, por ahora sigue vigente en el corpus: se retira con fecha desde la pantalla (F0-13, F0-18), y desde F0-17 un retiro se puede deshacer |
| **El analizador o el fragmentador** (el texto no) | Hay que **agregar a la huella la versión del procesamiento**: una constante en el código (`corpusProcessing = 'avance-juridico-2'`) guardada en la versión, y `unchanged` solo si coinciden la huella del texto y esa constante. Cambiar la constante crea candidatas con el mismo texto, que se aprueban con vigencia posterior. No está implementado: en desarrollo se vació el corpus (abajo). **Desde F0-17** una carga reutiliza los vectores de los fragmentos con el mismo encabezado y cuerpo: si cambia el texto que lee el modelo (`embeddingTextOf`) y no el fragmento, hay que excluirlos |
| **El modelo de *embeddings* o sus dimensiones** | Los fragmentos no cambian; se agregan los vectores del modelo nuevo junto a los viejos (hoy `corpus_chunk_embeddings` tiene un vector por fragmento: hará falta la clave `(chunk_id, model)` y un índice HNSW por modelo), se calibra un perfil nuevo y se cambia el perfil en el código. Los informes viejos conservan el id del perfil anterior |

**Antes de aprobar en producción, medir:** las aprobaciones no se deshacen, así que la candidata se prueba en una
rama de Neon (copia instantánea de la base): ingerir, aprobar, `pnpm regulations:calibrate` y comparar con CA10.
Si cumple, se repite en la base principal con el umbral que dio y el id de perfil nuevo.

**En desarrollo** (antes de que haya informes que citen el corpus) basta vaciar las tablas `corpus_*` como
superusuario, desactivando sus *triggers* de solo escritura, y volver a ingerir, aprobar y calibrar.

## Queda abierto

- **Ruta, pantalla y capacidades del operador** (`regulations:version:approve`…), `approvedBy` como usuario
  y la vigilancia como Cloud Run Job programado → F0-12.
- **Documentos de la entidad, Guía del DAFP, normas por auditoría** (el puerto de `audits` hacia `regulations`)
  → F0-13. **Ejecutor general** del conjunto de búsqueda → F0-11.
- **Versión del procesamiento en la huella**, **retiro de una norma derogada entera** y **vectores de más de un
  modelo** (§ Reprocesar el corpus): antes del primer cambio de analizador o de modelo en producción.
- Una referencia a un artículo derogado entero ("artículo 2.2.21.6.1") no tiene fragmento con vector y cae a la
  búsqueda por significado; debería responder "derogado por…".
- El parágrafo no está en el `Locator`: sus literales se citan como del artículo (únicos en él, pero inexactos).
  Un párrafo sin marca que continúa un literal ("Coordinan la evaluación…", 2.2.21.3.4) queda como fragmento
  del artículo, sin el sujeto.
- **Mensaje de "sin fuente" con `--codes`:** una referencia a una norma fuera del filtro dice "no está en el
  corpus", aunque sí esté; F0-13 (normas por auditoría) debe distinguir "fuera de las normas elegidas".
- La ingesta del 1083 en la capa gratuita tarda unos 4 minutos por las cuotas; con el plan de pago, medir de nuevo.
