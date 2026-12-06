# 011 · S0-03 · RAG con citas: búsqueda sobre normas y procedimientos, y regla de "sin fuente"

**Fase:** 0 · **Fecha de cierre:** 2026-12-06 · **Tipo:** prueba de concepto
**Módulos y rutas:** ninguno del código definitivo. El spike y su conclusión quedan como referencia local, fuera
de git: `tmp/mvp/fase-0/011-S0-03-rag-citas/` (`conclusion.md`, `journal.md`, `validacion-independiente.md`,
`spike/measurements.md`, `spike/src/`, `spike/checks/`, `spike/eval/queries.json`, `spike/work/grid.json`).

## Qué entrega

Responde qué modelo de *embeddings*, qué fragmentación y qué estrategia recuperan el fragmento correcto de la
Ley 87 de 1993, el Decreto 648 de 2017 y los PR-EM-01, 09 y 10, y cómo decide la búsqueda "sin fuente":
- **`gemini-embedding-2` a 768 dimensiones.**
- **Normas fragmentadas por literal**, y los PR-EM **por sección nombrada**.
- **Búsqueda vectorial más un lector de referencias** (`vector-ref`), sin texto completo.
- **"Sin fuente" en dos pasos:** el lector rechaza artículos, literales y normas que no existen; para lo demás,
  umbral de similitud 0,750.

Medido con 53 consultas revisadas por un agente independiente, la mitad para calibrar y la otra mitad para
validar. En validación, las exactas aciertan en el primer lugar el 100 %, las consultas por significado tienen
la respuesta entre las 5 primeras el 90,9 % y las sin respuesta salen "sin fuente" 7/7. Con 2.860 fragmentos de
otras entidades, ninguna estrategia devuelve fragmentos ajenos, y el índice aproximado coincide con la búsqueda
exacta en 38/38 consultas.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| **Umbrales para elegir:** exactas con acierto en el primer lugar = 100 %; por significado con *recall@5* ≥ 90 %; sin respuesta 100 % "sin fuente". Calibración y validación en grupos separados | Medir contra un criterio fijado antes de ver los resultados, sin medir con lo que se calibró | Plan, confirmado por el usuario |
| **Modelo: `gemini-embedding-2`, 768 dimensiones**, `vector(768)` con `vector_ip_ops` | Es la única familia que cumple los tres umbrales a la vez. 768 y 1.536 empatan en todo, y 768 ocupa la mitad | Claude, confirmado por el usuario |
| **Una llamada a 1.536 recortada y renormalizada** sirve para 768 y 1.536 | Es idéntica a pedir 768 (coseno 1,000000): se probaron dos tamaños con una sola cuota | Claude |
| **Prefijos** `title: <encabezado> \| text: <cuerpo>` para fragmentos y `task: search result \| query: <consulta>` para consultas; cada texto en su propio `Content` | Así lo indica la documentación del modelo 2, que no acepta `task_type`. Varias entradas en un `Content` producen un solo vector agregado | Claude |
| **Normas por literal:** el encabezado del artículo como prefijo, y la introducción y los parágrafos aparte. En el Decreto 648, la unidad es el artículo del Decreto 1083 que adiciona o modifica (`compiledArticle`) | También "por artículo" cumple los umbrales (umbral 0,736), pero por literal el umbral queda más lejos del tema vecino que se cuela (0,032 frente a 0,018), y permite citar "art. 12, lit. e)" | Claude, confirmado por el usuario |
| **PR-EM por sección nombrada:** una definición por término y una actividad por nombre («Actividad 8 «…»»), con páginas | El PR-EM-01 repite los números de actividad 8 a 11, así que se citan por nombre (como pide `CLAUDE.md`); la página hace verificable la cita | Claude |
| **Lector de referencias** como lógica pura: entiende artículo, literal, norma y PR-EM en las grafías usuales; resuelve "Decreto 1083 art. 2.2.21.4.8" al fragmento del Decreto 648; filtra por metadatos y antepone lo encontrado | Resuelve el 100 % de las exactas. El texto completo no lo hace: la "e" de "literal e" es palabra vacía en español | Claude |
| **Sin texto completo en el MVP** | La híbrida con RRF baja el primer lugar por significado (72,7 % frente a 100 %) y, con el lector, no aporta en las exactas | Claude, confirmado por el usuario |
| **"Sin fuente", paso 1:** una referencia a algo que el corpus no tiene se rechaza con el motivo ("la Ley 87 de 1993 no tiene artículo 45") | Sin el lector, ningún umbral distingue "artículo 30 de la Ley 87" (inexistente, 0,825) de un artículo real | Claude |
| **"Sin fuente", paso 2:** umbral 0,750 sobre la similitud del mejor fragmento, calibrado como "el más alto que conserva todas las respuestas de calibración" | El umbral "justo sobre lo visto" (0,675) deja pasar una consulta sin respuesta en validación. Gana no inventar, aunque se pierda una consulta con respuesta (S16) | Claude, confirmado por el usuario |
| **El umbral depende del modelo y del corpus**: se recalibra con el conjunto de evaluación cada vez que cambie cualquiera de los dos, y se versiona | Las similitudes de cada modelo viven en escalas distintas (BGE-M3 0,638, e5 0,844) | Claude |
| **Escaneo iterativo `relaxed_order`** e índice HNSW con `m = 24` y `ef_construction = 200` (`ef_search` 40 por defecto) | pgvector filtra por entidad después de recorrer el índice: sin escaneo iterativo pierde fragmentos de la entidad en 12 de 38 consultas | Claude |
| **Doble barrera en la búsqueda:** filtro explícito por entidad en la consulta **y** RLS con un rol sin `BYPASSRLS` | Regla de `CLAUDE.md`. Sin `app.entity_id`, los documentos de la entidad no se ven (falla cerrado) | Claude |
| **Corpus normativo sin `entity_id`** (excepción a "`entity_id` en todas las tablas"): tablas propias, solo lectura para el rol de la aplicación, unidas a las de la entidad en la búsqueda | Las normas son de alcance nacional, no de una entidad. Más adelante se decide entre una entidad "nacional" por defecto o `entity_id` nulo; por ahora, sin entidad | Usuario |
| **Forma de la cita** (para F0-10): `documentCode`, `documentTitle`, `documentVersion`, `locator` (`article` con artículo, literal y artículo compilado; o `section` con nombre y páginas), `sourceUrl` o `sourceFile` y el texto citado | Es lo que necesita una respuesta para citar "Ley 87 de 1993, art. 12, lit. e)" o "PR-EM-01 v09, 5. CONTENIDO › Actividad 8 «…», p. 8" | Claude |
| **Ingesta fuera de la API** (Cloud Run Job); la búsqueda solo consulta cuando hay una solicitud | Regla de no mantener Neon encendido sin necesidad | Claude |

**Respuestas a los supuestos del plan:**
- **S1, la "e" de "literal e" en el texto completo:** confirmado, es palabra vacía; por eso el lector de referencias.
- **S2, dimensiones de multilingual-e5-large en ONNX:** 1.024.
- **S3, Decreto 648 sin problema de TLS:** no; Función Pública falla por TLS y se usó el normograma de la Cancillería.
- **S4, cuota gratuita:** alcanza con esperas (78.082 *tokens* en la ingesta, 14 reintentos por límite de velocidad).
- **S5, el planificador y HNSW con pocas filas:** la comparación con la búsqueda exacta fuerza el índice
  (`enable_seqscan = off`) y la exacta lo apaga (`enable_indexscan = off`).
- **S6, versión de los PR-EM desde su encabezado:** confirmado con pdfplumber (PR-EM-01 v09, PR-EM-09 v05, PR-EM-10 v06).

## Alternativas descartadas

- **Modelos locales (BGE-M3 y multilingual-e5-large, con transformers.js):**
  - Ninguna combinación cumple a la vez exactas, significado y sin respuesta.
  - Con su mejor regla que rechaza 7/7, BGE-M3 llega al 81,8 % por significado; e5 llega al 90,9 % pero deja
    pasar una sin respuesta.
  - La variante sin cuantizar (fp32) no mejora: la cuantización no explica la diferencia, y fp32 no cabe en 2 GB.
  - En 1 CPU y 2 GB solo cabe la variante `q8` (BGE-M3 en el límite: 1.992 MB) y la ingesta tarda ≈ 45 min.
- **Gemini a 1.536:** empata con 768 y ocupa el doble.
- **Búsqueda híbrida con RRF:** baja el primer lugar por significado (ver "Decisiones").
- **Texto completo solo:** con AND (`websearch_to_tsquery`) encuentra el 18 % por significado; con OR, el 73 %, y
  casi ninguna exacta.
- **Umbral "justo sobre lo visto"** (`reject-seen`): se cuela N14 ("horas de capacitación del auditor").
- **`strict_order`:** coincide con la búsqueda exacta en menos consultas (34/38) que `relaxed_order`.
- **Corpus con `entity_id` nulo y política `entity_id = actual OR NULL`:** mezcla en un índice filas compartidas y de
  todas las entidades, justo el caso en que el filtro posterior pierde fragmentos.
- **Saltarse la verificación TLS de Función Pública (`curl -k`):** no se hace; el Decreto 648 se tomó del normograma
  de la Cancillería.

## Mediciones

Conjunto de evaluación de 53 consultas: 16 exactas, 23 por significado y 14 sin respuesta, con 27 de
calibración y 26 de validación. Un agente sin el contexto del spike lo validó: 50 correctas, 1 dudosa y
1 incorrecta, ambas corregidas tras verificarlas contra el texto.

| Validación (26 consultas) | Exactas, 1.er lugar | Significado, *recall@5* | Sin respuesta rechazadas |
|---|---|---|---|
| **Gemini 768 · `vector-ref` · literal · umbral 0,750** | 100 % | 90,9 % | 7/7 |
| Gemini 768 · `vector-ref` · artículo · umbral 0,736 | 100 % | 90,9 % | 7/7 |
| BGE-M3 q8 · `vector-ref` · literal · umbral 0,638 | 100 % | 81,8 % | 7/7 |
| e5-large q8 · `vector-ref` · literal · umbral 0,844 | 100 % | 90,9 % | 6/7 |
| Gemini 768 · `vector-ref` · literal · umbral 0,675 (`reject-seen`) | 100 % | 100 % | 6/7 |

- **Margen del umbral:** la consulta sin respuesta más parecida llega a 0,718, y la respondida más débil a 0,728.
- **Ranking sin regla, 53 consultas:** Gemini 768 `vector-ref` por literal, primer lugar en exactas 100 %,
  *recall@5* por significado 100 %, primer lugar por significado 95,7 %. La híbrida baja este último a 72,7 %.
- **Aislamiento:** entidad A con 110 de 2.970 filas; el relleno son copias con ruido de los vectores de A, el peor
  caso. Top 5 idéntico al de la búsqueda exacta:

  | Índice | Sin escaneo iterativo | `relaxed_order` | `strict_order` |
  |---|---|---|---|
  | `m = 16`, `ef_construction = 64` | 26/38 | 37/38 | 32/38 |
  | `m = 24`, `ef_construction = 200` | 27/38 | 38/38 | 34/38 |

  Con `ef_search` 100 y 200, `relaxed_order` da lo mismo. La búsqueda tarda ≈ 5 ms.
- **Costo de Gemini:**
  - Ingesta de 591 textos únicos: 78.082 *tokens*, 22 llamadas y 253 s en la capa gratuita, con 14 reintentos
    por límite de velocidad.
  - En el nivel de pago costaría US$0,016 (US$0,20 por millón; en lote, US$0,10).
  - Consulta: p50 404 ms y p95 813 ms; búsqueda en Postgres ≈ 10 ms.
- **Costo local en contenedor de 1 CPU y 2 GB, variante `q8`:**
  - BGE-M3: carga 8,4 s, consulta p50 397 ms, 4,8 s por fragmento al ingerir, pico de 1.992 MB.
  - e5: carga 8,2 s, consulta p50 498 ms, 4,4 s por fragmento, pico de 1.773 MB.
- **Tamaño:** tabla e índice de Gemini 768 para el corpus, 3,4 MB y 1,3 MB.

## Desvíos del plan

- **Quinta estrategia, `vector-ref`:** apareció al ver que la híbrida empeoraba las consultas por significado.
- **Texto completo con OR** además del AND del plan, y **dos calibraciones** del umbral en lugar de una.
- **Variantes fp32** de los modelos locales, para descartar la cuantización como causa.
- **Índice HNSW con `m = 24` y `ef_construction = 200`** en lugar de los valores por defecto.
- **El Decreto 648 se tomó del normograma de la Cancillería:** Función Pública falla por TLS y SUIN-Juriscol ya no
  sirve el texto en HTML.
- **Correcciones del conjunto de evaluación tras la validación independiente:**
  - S22 se reformuló: el corpus remite a otro decreto y no trae la cifra de días de vacaciones.
  - S18 sumó las otras dos periodicidades que da el corpus.
  - Seis consultas sumaron respuestas válidas.
- **S23 agregada:** el ejemplo del plan para `ask.ts` salía "sin fuente" con 0,757. El umbral bajó a 0,750 y la
  validación no cambió.
- **El usuario no hizo la verificación manual:** Claude ejecutó la guía tal como está escrita. Encontró que la base
  del spike se perdía al reiniciar el contenedor (no tenía volumen con nombre) y lo corrigió.
- **Tope de *tokens* de Gemini en el spike:** registro acumulado y rechazo antes de llamar, a pedido del usuario.

## Fuentes

- Embeddings de Gemini (modelo 2, dimensiones, prefijos, un vector por `Content`):
  <https://aistudio.google.com/docs/embeddings>
- Precios y capa gratuita: <https://aistudio.google.com/docs/pricing> (leído de un resumen)
- Límites por proyecto: <https://aistudio.google.com/docs/rate-limits>
- pgvector: HNSW, `ef_search`, `m`, `ef_construction`, escaneo iterativo, producto interno y búsqueda híbrida:
  <https://github.com/pgvector/pgvector>
- Texto completo en Postgres: <https://www.postgresql.org/docs/current/textsearch-controls.html> y
  <https://www.postgresql.org/docs/current/unaccent.html>
- transformers.js y los modelos `Xenova/bge-m3` y `Xenova/multilingual-e5-large`, en Hugging Face.
- Ley 87 de 1993, en la Secretaría del Senado; Decreto 648 de 2017, en el normograma de la Cancillería.
- PR-EM-01 v09, PR-EM-09 y PR-EM-10 de la entidad (`../documentos/`).

## Queda abierto

- **Segunda barrera de "sin fuente"** (el modelo que redacta dice "sin fuente" cuando el fragmento no trae el dato):
  el margen del umbral es estrecho, así que es indispensable → **S0-04**.
- **Recalibrar el umbral** con el conjunto de evaluación cada vez que cambie el modelo o el corpus → **F0-11** y
  **F0-10**.
- **Entidad "nacional" por defecto o `entity_id` nulo** para el corpus normativo, y su excepción explícita en
  `CLAUDE.md` → **F0-10**.
- **Vía de descarga de los decretos** (Función Pública falla por TLS; SUIN ya no sirve HTML) → **F0-10**.
- **El catálogo de artículos y literales por norma**, que el lector de referencias necesita, se mantiene al ingerir
  → **F0-10**.
- **"Sin fuente" en el RAG de evidencias:** sin artículos que leer, depende solo del umbral, que se recalibra con
  texto de OCR y chats → **Fase 1**.
- **Vía de producción de Gemini** (Vertex AI o API con facturación) → **A0-03**, al cerrar S0-04.
