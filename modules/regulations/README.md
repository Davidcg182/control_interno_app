# Módulo `regulations`

Corpus normativo nacional: normas descargadas del publicador, versiones inmutables que el operador
aprueba con fecha de vigencia y búsqueda con citas sobre las vigentes. Es común a todas las entidades: sus
tablas no tienen `entity_id` ni RLS (única excepción del proyecto, vigilada por `verify-roles`). El
porqué: `docs/diseno/014-F0-10-corpus-normativo.md`; el método de búsqueda: `docs/diseno/011-S0-03-rag-citas.md`.

## Capas

| Carpeta | Qué hay |
|---|---|
| `domain/` | `CorpusSource` (código `LEY-87-1993`, alcance `articlePrefixes`, `compilesInto`), `CorpusVersion` y `CorpusVersionApproval` (`checkApproval`, `effectiveVersionAt`), `RegulationText`, `chunkRegulation` (fragmentos y `Locator`), `formatCitation`, el lector de referencias (`parseReferences`, `resolveReference`, `ReferenceCatalog`) y `decideSource`/`describeNoSource` |
| `application/` | Puertos (`ports.ts`: `CorpusRepository`, `ChunkRetriever`, `EmbeddingModel`, `SourceFetcher`, `RegulationParser`, `RawSourceStore`), el perfil de búsqueda (`retrieval-profile.ts`) y un caso de uso por archivo: `addCorpusSource`, `ingestCorpusSource`, `watchCorpusSources`, `listCorpusCandidates`, `approveCorpusVersion`, `searchCorpus`. `testing/` (publicado como `@app/regulations/application/testing`) tiene el falso en memoria y las normas de prueba |
| `infrastructure/` | `regulations.schema.ts` (cinco tablas `corpus_*`), `drizzle-corpus-repository.ts`, `pgvector-chunk-retriever.ts`, `avance-juridico-parser.ts` (marcado del normograma), `https-source-fetcher.ts`, `object-storage-raw-source-store.ts` y `gemini-embedding-model.ts` (sobre `@app/ai`) |
| `contracts/` | Esquemas Zod de la búsqueda: `corpusSearchResultSchema`, `corpusCitationSchema`, `locatorSchema`, `noSourceReasonSchema` |

## Reglas

- **Nada se busca sin aprobación.** Ingerir crea una versión candidata; solo `approveCorpusVersion` la vuelve
  vigente desde su fecha. La versión vigente en `asOf` es la de la aprobación de mayor fecha `<= asOf`.
- **Solo escritura.** Un texto nuevo es una versión nueva (*hash* del texto normalizado); nada se edita ni se
  borra (triggers `reject_mutation`).
- **Qué se indexa.** Un fragmento por literal o numeral, la introducción y cada parágrafo aparte. Los literales
  de un numeral se citan con los dos (`num. 6, lit. a)`), y una introducción que termina en ":" pasa al
  encabezado de cada literal y queda sin vector. También quedan sin vector, aunque se guardan y citan: preámbulo,
  cierre, texto derogado, las fuentes de compilación ("(Decreto 2145 de 1999, artículo 12)") y lo que un
  decreto modificatorio escribe en el 1083 con la frase que lo introduce ("Decreto 648, art. 4" es una
  redirección a los artículos del 1083 que adiciona). Las notas del publicador (`<Artículo modificado por…>`)
  quedan en la cita, pero no en el texto que lee el modelo (`embeddingTextOf`).
- **Sin fuente, no hay afirmación.** Una referencia a algo que el corpus vigente no tiene responde
  `no_source` sin llamar al modelo; sin referencia, el umbral del perfil decide. Si el modelo no responde,
  `embedding_unavailable`: nunca "sin fuente" ni resultados parciales.
- **Fuentes seguras.** Solo `https`, hosts de `CORPUS_SOURCE_HOSTS`, redirecciones al mismo host, 10 MB,
  `text/html` y 30 s.

## Operar

Los comandos `pnpm regulations:*` y el alta del corpus base: `apps/api/README.md` § Corpus normativo.
Calibrar el umbral: `evaluation/retrieval/README.md`. Reprocesar el corpus (cambia la norma, el analizador o
el modelo): `docs/diseno/014-F0-10-corpus-normativo.md` § Reprocesar el corpus.

## Pruebas

Casos de uso con el falso en memoria (`application/*.test.ts`); dominio directo solo para fragmentación y
referencias; el analizador con HTML sintético en Latin-1; repositorio, recuperador (índice HNSW y
`relaxed_order`) y descargador contra Postgres y un servidor HTTP reales (`*.int.test.ts`).
