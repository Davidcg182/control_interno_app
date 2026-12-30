# 018 · F0-14 · Guía del DAFP en el corpus nacional

**Fase:** 0 · **Fecha de cierre:** 2026-12-13 · **Tipo:** feature
**Módulos y rutas:** `modules/regulations` (`domain/guide-chunking.ts`, `domain/{citation,references,corpus-source,corpus-version}.ts`,
`application/ingest-corpus-file.ts`, `application/content-hash.ts`, `infrastructure/pdfjs-tagged-layout-reader.ts`),
`packages/documents` (`readPdfLayout(…, { tables })`, `test/make-pdf.ts`), `apps/api` (`scripts/regulations.ts`,
`src/{composition-root,config}.ts`), migración `20261213142352_corpus-guide`, `evaluation/retrieval/corpus-queries.json`;
`GET`/`PUT /api/audits/:auditId/regulations` (sin cambios de ruta: ahora ofrece la guía)

## Qué entrega

La Guía del DAFP para la gestión estratégica de la auditoría interna, v5 (`GUIA-AUD-DAFP`, vigente desde el
2026-07-01), como **primera fuente nacional que entra por archivo PDF**: alta, ingesta desde el PDF, aprobación,
elección por auditoría, cita por sección y página con URL y archivo, referencia exacta ("numeral 5.2.4 de la Guía")
y vigilancia manual. Verificado sobre el PDF real en desarrollo: estructura de títulos, tablas fila por fila,
portada y anexos sin vector, perfil `regulations-gemini2-768-f0-14` con la vara de calidad cumplida.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| La Guía se elige por auditoría, como una norma nacional | Es nacional y se cita como las leyes | Usuario |
| Carga por archivo; la vigilancia solo avisa (`manual_review` con URL y última versión) | No se encontró un enlace directo oficial al PDF, y desde este equipo `funcionpublica.gov.co` falla la verificación TLS: **no se desactiva** (D0-6) | Usuario |
| Tipo `guide`, código `GUIA-AUD-DAFP`; URL citada `https://www.funcionpublica.gov.co/eva_/publicaciones`; vigencia 2026-07-01 escrita al aprobar | "Julio de 2026" sin día, como el Estatuto | Usuario / Claude |
| Columnas nuevas anulables (`official_version`, `source_file`, `page_count`, `path`, `pages`) y valores de *enum* `guide` y `document_section` | Drizzle aplica todas las migraciones pendientes en una transacción y un valor nuevo de *enum* no se usa en la que lo agrega: ningún SQL de la migración los usa | Claude |
| Lector **etiquetado** aparte (`createPdfjsTaggedLayoutReader`); el de los PR-EM no cambia | Las tablas solo se leen bien por sus etiquetas (`TR`/`TH`/`TD`); tocar el lector de F0-13 cambiaría la huella de los PR-EM (CA9) | Claude |
| Títulos por **tamaño de letra y forma del bloque** (28/14/12 pt) | El PDF no tiene etiquetas `H` ni marcadores, y ninguna fuente es negrita | Claude |
| Celda por flujo de contenido (fin de línea = espacio), filas en el orden del árbol, la tabla como bloque | La Tabla 18 está rotada 90°: por altura salían palabras pegadas y filas desordenadas | Claude |
| Las marcas `Artifact` (cabeceras, números de página) se descartan en el *worker* | Más preciso que una franja superior: alcanza también el texto de la figura de la p. 77 | Claude |
| La llamada de nota al pie (tramo de 6,4 pt dentro de la línea) se quita en el adaptador; `PdfRun` lleva `size` | "COSO 2013³" salía "COSO 20133" | Claude |
| Notas al pie al final de la sección; palabras partidas por guion unidas solo en la Guía | No cortan párrafos; los PR-EM conservan su huella | Claude |
| Un fragmento por tabla rotulada ("Tabla N." o "Figura N.", una o dos líneas), tope 3.000 caracteres, el encabezado se repite al partir **si el PDF lo marca `TH`** | 26 de 30 tablas lo marcan; en las demás la primera fila puede ser de datos (p. 90) | Claude |
| Portada/contenido y anexos/referencias se guardan sin vector | Créditos con nombres de personas e índices no responden preguntas | Usuario |
| La cita de una fuente nacional con URL usa el título; "la Guía" en una consulta se completa con la única guía elegida o del corpus | Como "Ley 87" se completa con su año; las pruebas usan códigos de guía propios en una base compartida | Claude |
| La Guía se vectoriza con su cuerpo tal cual, sin `embeddingTextOf` | Ese filtro quita `<…>` (notas del publicador) y la Guía escribe "(>= 70% y < 90%)" | Claude |
| `www.funcionpublica.gov.co` entra a los hosts por defecto | La regla del descargador compara el host exacto; la URL citada se valida contra esa lista | Claude |

## Alternativas descartadas

- Agrupar celdas por altura → falla en las tablas rotadas.
- Regla de repetición o franja superior para las cabeceras → no alcanza la figura de la p. 77.
- Tomar la primera fila como encabezado cuando no hay `TH` → falla en la p. 90.
- Fijar "Guía del DAFP" → `GUIA-AUD-DAFP` en el lector de referencias → rompía las pruebas en la base compartida.
- Topes de 2.000 o 4.000 caracteres → más fragmentos sin ganancia, o tablas largas mezcladas.
- Citar el cuerpo de 5.3.2 en la consulta S59 → aceptaría también las Tablas 25 y 26.
- Subir `testTimeout` de todo el proyecto `unit` → escondería pruebas lentas nuevas (ver Desvíos).

## Mediciones

- **Spike** (PDF real, 114 páginas): lectura etiquetada 0,7-0,9 s y 213 MB (F0-13: 1,9 s, y mezcla la Tabla 18);
  saltos de 24 pt (920, mismo párrafo) y 48 pt (159, párrafo nuevo) → umbral 2,6 × tamaño; tope 3.000 → 100
  fragmentos con vector (media 1.654, máx. 2.998), 2.000 → 125, 4.000 → 86.
- **Ingesta real en desarrollo:** 10,8 s; 109 fragmentos, 99 con vector (máx. 2.998, media 1.671 caracteres);
  27 tablas rotuladas; 0 palabras partidas; 0 llamadas de nota pegadas; los 33 títulos más Introducción, marco y
  5 capítulos con su página.
- **Evaluación** (`pnpm evaluation:retrieval --entity …0002`, 107 consultas, 54 de validación): umbral 0,764;
  exactas 13/13; *recall@5* 28/30 (93,3 %; S16 y S41 ya fallaban en F0-13); sin respuesta 11/11; margen
  0,740 / 0,766. Antes de las consultas nuevas, la Guía respondía N09 ("tres líneas de defensa") con 0,776: se
  reclasificó como S70. 21 consultas nuevas revisadas por un agente independiente antes de medir (corrigió S69).

## Desvíos del plan

- Tres pruebas lentas previas (`boundaries`, `strip-types`, `docx-template-inspector`, 3,3-4,7 s solas) fallaban
  por *timeout* en el gate completo, también sin las pruebas nuevas: llevan `{ timeout: 15_000 }` con su porqué.
- La segunda parte de la Tabla 15 no repite el encabezado (el PDF no lo marca); conserva el rótulo en su ruta.
- `missing_document` informa el código completado y no el leído (también para las normas).
- El lector etiquetado reutiliza `frameLines` y `lineOf` del de F0-13, y las filas de tabla no cuentan para la
  regla del marco.

## Fuentes

- `pdfjs-dist@6.5.438` (`getStructTree`, `includeMarkedContent`, `hasEOL`); pdf.js sube por `/P` de cada
  `StructElem` hasta la raíz.
- <https://www.postgresql.org/docs/current/sql-altertype.html> (valor de *enum* en transacción).
- `evaluation/retrieval/README.md`; `docs/diseno/014-F0-10-corpus-normativo.md`;
  `docs/diseno/016-F0-13-documentos-entidad-normas.md`.
- Conclusión del spike (local, no versionada): `tmp/mvp/fase-0/018-F0-14-guia-dafp-corpus/spike/conclusion.md`.

## Queda abierto

- La vigilancia manual no detecta sola una versión 6 → F0-16 (enlace directo o aviso periódico).
- Pantallas y rutas del operador → F0-16; pantalla de elección de normas → Fase 1.
- Versión 4, figuras (OCR o descripción), caja de herramientas y NTC ISO 19011: fuera.
- La "versión del procesamiento en la huella" sigue pendiente (`014` § Reprocesar): la Guía se fragmenta distinto.
- El margen del umbral sigue corto (0,740 / 0,766); S16 y S41 quedan fuera. **Decidido en S1-01**
  (`026-S1-01-regla-sin-fuente.md`): `gemini-decision-2` reemplaza el umbral; se implementa en la Fase 1.
- `apps/web/src/reminders.test.tsx` ("shows how many notices…") falló una vez en el gate completo y pasa sola
  (3 de 3): prueba intermitente bajo carga, previa a esta feature.
