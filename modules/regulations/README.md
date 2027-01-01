# Módulo `regulations`

Normas que cita la IA, en dos fuentes y con una sola búsqueda:

- **Corpus normativo nacional:** normas descargadas del publicador y guías nacionales cargadas desde su PDF
  (la Guía del DAFP, `GUIA-AUD-DAFP`), versiones inmutables que el operador aprueba con fecha de vigencia. Es
  común a todas las entidades: sus tablas `corpus_*` no tienen `entity_id` ni RLS (única excepción del
  proyecto, vigilada por `verify-roles`).
- **Documentos de la entidad:** sus procedimientos (PR-EM) y su estatuto de auditoría, que el Jefe de Control
  registra desde el PDF con su versión oficial y su vigencia; tablas `entity_document*` con `entity_id` y RLS.

Las dos se retiran con fecha. El porqué: `docs/diseno/014-F0-10-corpus-normativo.md`,
`docs/diseno/016-F0-13-documentos-entidad-normas.md`, `docs/diseno/018-F0-14-guia-dafp-corpus.md` y
`docs/diseno/023-F0-21-formatos-documentos-entidad.md`; el método de
búsqueda: `docs/diseno/011-S0-03-rag-citas.md`.

## Capas

| Carpeta | Qué hay |
|---|---|
| `domain/` | Corpus: `CorpusSource` (tipo `law`, `decree` o `guide`; código `LEY-87-1993` o `GUIA-AUD-DAFP`, alcance `articlePrefixes`, `compilesInto`), `CorpusVersion` (de una guía, además `officialVersion`, `sourceFile`, `pageCount`; `checkFileVersion`), `CorpusVersionApproval` (`checkApproval`) y `CorpusVersionDismissal` (`checkDismissal`), `RegulationIngestion` (sus plazos e `isInterrupted`), `compareVersions` (qué cambió, por artículo o sección), `article-scope.ts` (qué artículos cubre un alcance), `checkReactivation`, `RegulationRequest` (`newRegulationRequest`, `checkClosure`), `RegulationText`, `chunkRegulation`, `chunkGuide` (la Guía por títulos, por tamaño de letra). Entidad: `EntityDocument` y `EntityDocumentVersion` (`createEntityDocument`, `checkVersionDetails`, código `entityDocumentCode`), `DocumentHistory` (versiones, retiros y anulaciones; `liveHistory`, `checkDocumentRegistration`, `checkDocumentAnnulment`), `LayoutLine` (columnas `main`, `responsible`, `record`), `chunkProcedure` y `chunkStatute` (`DocumentChunk`, `DocumentSectionLocator`). Comunes: `Retirement` (`checkRetirement`, `effectiveAt`), `formatCitation` (`Locator` = `CorpusLocator` \| `DocumentSectionLocator`), el lector de referencias (`parseReferences`, `resolveReference`, `ReferenceCatalog`) y `decideSource`/`describeNoSource` |
| `application/` | Puertos (`ports.ts`: `CorpusRepository`, `EntityDocumentRepository`, `DocumentLayoutReader`, `ChunkRetriever`, `EmbeddingModel`, `SourceFetcher`, `RegulationParser`, `RawSourceStore`, `RegulationIngestionRepository`, `IngestionLauncher`, `RegulationRequestRepository`, y los que conecta la raíz a `platform`: `RegulationsActivityLog`, `RegulationsEntityNames` y `RegulationsAccessPolicy`), el perfil de búsqueda (`retrieval-profile.ts`) y un caso de uso por archivo: `getCorpusOverview`, `compareCorpusVersion`, `addCorpusSource`, `requestIngestion`, `runIngestion`, `ingestCorpusSource`, `ingestCorpusFile`, `watchCorpusSources`, `approveCorpusVersion`, `dismissCorpusVersion`, `retireCorpusSource`, `reactivateCorpusSource`, `listRegulationsInForce`, `createRegulationRequest`, `cancelRegulationRequest`, `resolveRegulationRequest`, `listRegulationRequests`, `listPendingRegulationRequests`, `listAvailableRegulations`, `listEntityDocuments`, `registerEntityDocument`, `retireEntityDocument`, `annulEntityDocumentEvent`, `searchCorpus`. `testing/` (publicado como `@app/regulations/application/testing`) tiene el falso en memoria, las normas y los documentos de prueba (`testDocuments`, `layoutBytes`, `documentActions`) |
| `infrastructure/` | `regulations.schema.ts` (siete tablas `corpus_*`, seis `entity_document*`, `regulation_ingestions` y `regulation_requests`), `effective-versions.ts` (la versión vigente en SQL), `drizzle-corpus-repository.ts`, `drizzle-entity-document-repository.ts`, `drizzle-regulation-ingestion-repository.ts`, `drizzle-regulation-request-repository.ts`, `in-process-launcher.ts`, `pgvector-chunk-retriever.ts`, `pdfjs-document-layout-reader.ts` y `pdfjs-tagged-layout-reader.ts` (PDF etiquetado: tablas por fila y sin artefactos; los dos sobre `@app/documents`), `avance-juridico-parser.ts` (marcado del normograma), `https-source-fetcher.ts`, `object-storage-raw-source-store.ts` y `gemini-embedding-model.ts` (sobre `@app/ai`) |
| `contracts/` | `regulationsCatalog` (del Jefe: `regulations:access`, `regulations:request:*` salvo `resolve`, y `regulations:document:*`; las demás, en `operatorOnly`), los esquemas de las normas vigentes, las solicitudes y los documentos de la entidad (`entityDocumentListSchema`…), los esquemas de la administración del corpus (`corpusOverviewSchema`, `corpusVersionComparisonSchema`, `addCorpusSourceRequestSchema`…) y los de la búsqueda: `corpusSearchResultSchema`, `corpusCitationSchema`, `locatorSchema`, `noSourceReasonSchema`; `regulationSummarySchema` y `entityDocumentKindSchema` |

## Reglas

- **Nada se busca sin aprobación.** Ingerir crea una versión candidata; solo `approveCorpusVersion` la vuelve
  vigente desde su fecha. La versión vigente en `asOf` es la de la aprobación de mayor fecha `<= asOf`. Las listas de normas
  vigentes traen su `versionId`: la aprobación de un plan guarda con qué texto se hizo.
- **Quién decide sobre las normas.** Solo el operador, con su cuenta: cada alta, carga, aprobación, descarte y retiro guarda su
  id y su nombre y deja una entrada en la bitácora de "Plataforma". Las capacidades reservadas
  (`operatorOnly`) guardadas en otra entidad no conceden nada.
- **El Jefe pide, el operador decide.** Una solicitud (`include`, `change` o `remove`) no cambia ninguna norma. Se cierra
  una sola vez: la anula cualquier Jefe de su entidad o la responde el operador, y gana quien llegue primero
  (`request_closed`). El Jefe ve la respuesta, no quién la firmó; el operador ve la entidad, no la persona.
  Si el operador da de baja la entidad, `cancelEntityRequests` anula las pendientes con "Desactivación de la entidad"; no
  vuelven al reactivarla.
- **Descartar.** Una candidata descartada no se puede aprobar ni vuelve a salir por revisar; el mismo texto,
  cargado otra vez, es una candidata nueva.
- **El alcance es de cada versión** (`articlePrefixes`): títulos, capítulos o artículos sueltos, sin punto final; vacío es la
  norma completa. `2.2.5` cubre `2.2.5` y lo que empiece por `2.2.5.`, no `2.2.50.1`. El de la fuente es solo el inicial.
  Una carga sin alcance usa el de la última versión no descartada. Si la norma no tiene un artículo pedido, la carga
  falla entera y dice cuál (`missingArticles`).
- **"Sin cambios"** exige el mismo texto **y** el mismo alcance que la última aprobada o que una candidata viva: a un
  texto o a un alcance ya superado se puede volver.
- **Vectores reutilizados.** Una carga solo pide al modelo los fragmentos cuyo encabezado y cuerpo no tenga ya la misma
  norma, en cualquier versión y con el mismo modelo (`embed-missing.ts`). **Límite:** si cambia `embeddingTextOf`, los
  vectores guardados ya no corresponden y se reutilizarían igual; ese cambio exige reprocesar el corpus.
- **Cargas.** `requestIngestion` responde de inmediato y `runIngestion` trabaja aparte, con un tope de 10 min; una
  en curso por norma. A los 15 min sin cerrarse cuenta como interrumpida. Vencido el tope no se guarda nada.
- **Una decisión a la vez.** Aprobar, descartar, retirar, reactivar y guardar una versión toman un candado consultivo por
  norma y vuelven a comprobar la regla dentro de la transacción.
- **Solo escritura.** Un texto nuevo es una versión nueva (*hash* del texto normalizado); nada se edita ni se
  borra (triggers `reject_mutation`).
- **Qué se indexa.** Un fragmento por literal o numeral, la introducción y cada parágrafo aparte. Los literales
  de un numeral se citan con los dos (`num. 6, lit. a)`), y una introducción que termina en ":" pasa al
  encabezado de cada literal y queda sin vector. También quedan sin vector, aunque se guardan y citan: preámbulo,
  cierre, texto derogado, las fuentes de compilación ("(Decreto 2145 de 1999, artículo 12)") y lo que un
  decreto modificatorio escribe en el 1083 con la frase que lo introduce ("Decreto 648, art. 4" es una
  redirección a los artículos del 1083 que adiciona). Las notas del publicador (`<Artículo modificado por…>`)
  quedan en la cita, pero no en el texto que lee el modelo (`embeddingTextOf`).
- **Retiro con fecha.** Una norma o un documento retirado desde F se busca con `asOf` < F y no con
  `asOf` ≥ F; la referencia explícita a él responde `no_source` `retired` con la fecha. Un retiro solo
  cuenta si es posterior a la última aprobación o versión vigente en `asOf`: volver a aprobar o registrar
  después lo deja sin efecto. Retirar dos veces con la misma fecha es idempotente.
- **Reactivar** deshace un retiro desde una fecha posterior a él, con la última versión aprobada y sin cargarla: es otra
  fila en `corpus_version_approvals`, así que una versión puede aparecer más de una vez en el historial.
- **Documentos de la entidad.** Se leen del PDF (nunca escaneado: `no_text`), sin encabezado ni pie
  repetidos. Un procedimiento se corta por numeral, definición y actividad (las actividades se citan por
  nombre: la numeración del PR-EM-01 se repite), con Responsable y Registro de la tabla en el cuerpo; un
  estatuto, por numeral (`6.3.2.`). Lo que precede al primer numeral (portada, firmas) se guarda sin vector.
  La cita lleva el camino, las páginas, la versión oficial y el archivo (`p. 7`). El PDF se guarda en una
  copia de escritura única (`entity-documents/<entidad>/<código>/<sha256>.pdf`); el texto que ya rige es
  `unchanged`, y una vigencia no posterior a la última versión o retiro se rechaza. Un texto retirado o
  reemplazado sí se puede registrar otra vez.
- **Anular** es para lo que se registró por error: solo el último evento vivo (versión o retiro), con motivo. Es
  otra fila (`entity_document_annulments`) y el evento deja de contar también para fechas pasadas; el historial
  y lo ya citado se conservan. Retirar, en cambio, es para lo que dejó de regir.
- **Guías nacionales.** Se cargan desde el PDF (`ingestCorpusFile`; la ingesta por URL responde
  `source_needs_file` y la de archivo sobre una ley o decreto, `source_needs_url`) con su versión oficial y
  el nombre del archivo; el mismo texto otra vez es `unchanged`. La Guía se corta por sus títulos (capítulo,
  numeral y subtítulo, por tamaño de letra): cada tabla rotulada es un fragmento aparte, fila por fila
  (`a | b | c`), con su encabezado repetido al partirse si el PDF lo marca; las notas al pie van al final de
  la sección y las palabras partidas por guion se unen. Portada, contenido, anexos y referencias se guardan
  sin vector. La cita lleva título, versión, camino, páginas, URL y archivo; "numeral 5.2.4 de la Guía" la
  resuelve el lector de referencias. La vigilancia no descarga una guía: informa `manual_review` con su URL
  y la última versión cargada.
- **Doble barrera.** Toda consulta a `entity_document*` pasa por `withEntityContext` **y** filtra
  `entity_id`; la búsqueda nacional nunca toca esas tablas, y la de una entidad las une a las nacionales en
  una sola transacción.
- **Fragmentos para redactar.** `findPassages` trae los más cercanos de **cada** norma pedida, sin el umbral de
  similitud: se calibró con preguntas, y aquí la consulta es el objetivo y el alcance. Quien los usa comprueba la cita.
  Un numeral o literal trae además `leadIn`, la introducción de su lista, sin las notas del editor: se resuelve al buscar,
  no al partir la norma.
- **Selección por auditoría.** `searchCorpus` recibe `documentCodes` (las normas nacionales elegidas) y
  `entity` (sus documentos). Sin ninguna, `none_selected` sin llamar al modelo; una referencia a una norma
  no elegida, `outside_selection`. Quién elige y dónde se guarda es de `audits`.
- **Sin fuente, no hay afirmación.** Una referencia a algo que el corpus vigente no tiene responde
  `no_source` sin llamar al modelo; sin referencia, el umbral del perfil decide. Si el modelo no responde,
  `embedding_unavailable`: nunca "sin fuente" ni resultados parciales.
- **Fuentes seguras.** Solo `https`, hosts de `CORPUS_SOURCE_HOSTS`, redirecciones al mismo host, 10 MB,
  `text/html` y 30 s.

## Operar

La pantalla "Normas", los comandos `pnpm regulations:*`, el alta del corpus base y los documentos de la entidad:
`apps/api/README.md` § Corpus normativo. Reemplazar o retirar un documento:
`docs/diseno/016-F0-13-documentos-entidad-normas.md` § Reemplazar y retirar.
Calibrar el umbral: `evaluation/retrieval/README.md`. Reprocesar el corpus (cambia la norma, el analizador o
el modelo): `docs/diseno/014-F0-10-corpus-normativo.md` § Reprocesar el corpus.

## Pruebas

Casos de uso con el falso en memoria (`application/*.test.ts`); dominio directo solo para fragmentación,
referencias y retiro; el analizador con HTML sintético en Latin-1; el lector de PDF con PDF sintéticos de
`@app/documents/testing/pdf`; repositorios, recuperador (índice HNSW, `relaxed_order` y aislamiento entre
entidades con el índice forzado) y descargador contra Postgres y un servidor HTTP reales (`*.int.test.ts`).
Los PDF reales no se versionan.
