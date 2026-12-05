# 008 · S0-02 · Plantilla: FO-EM-05 con docxtemplater, fotos, PDF y FO-EM-15

**Fase:** 0 · **Fecha de cierre:** 2026-12-05 · **Tipo:** prueba de concepto
**Módulos y rutas:** ninguno del código definitivo. El spike y su conclusión quedan como referencia local, fuera
de git: `tmp/mvp/fase-0/008-S0-02-plantilla-docx-pdf/` (`conclusion.md`, `spike/measurements.md`, `spike/src/`,
`spike/checks/`).

## Qué entrega

Responde cómo se generan los documentos oficiales antes de F0-08 y de la descarga de la Fase 1:
- **FO-EM-05:** convertido de `.doc` a `.docx` con LibreOffice y llenado con el núcleo libre de docxtemplater,
  fotos incluidas, sin el módulo de pago.
- **PDF:** con Gotenberg.
- **FO-EM-15:** editando el XML de la hoja, porque ExcelJS pierde las listas desplegables.

Criterios verificados con chequeos automáticos sobre un caso sintético (8 hallazgos, 10 fotos) y con la
revisión del usuario en Word y Excel para la web, Google Drive y LibreOffice: todo abre sin reparar y se ve
como el original.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Convertir los formatos `.doc` a `.docx` con **LibreOffice headless** | Conserva encabezado (logo, código, versión, fecha), la tabla de 37 filas y el pie con `PAGE`/`NUMPAGES`; el render antes y después difiere solo en el suavizado del logo | Claude, confirmado por el usuario |
| **docxtemplater 3.71.1, núcleo MIT**, con `paragraphLoop` y `linebreaks` | Llena secciones, ciclos por tipo de hallazgo, controversia condicional, una tabla de conteos anidada y firmas, y escapa `<`, `>` y `&` | Claude, confirmado por el usuario |
| **Fotos como párrafos de XML crudo** (`{@…}`): medios, relaciones y tipo `jpg` se agregan al zip antes de `render` | Pasa todos los chequeos sin ajustes, es la opción más rápida, no agrega dependencias ni ejecuta código de la plantilla. El XML de la foto y el escape del pie de foto quedan a cargo nuestro | Claude, confirmado por el usuario; módulo de pago descartado por el usuario |
| **Lista de marcadores con `InspectModule`** del núcleo | `getAllTags()` funciona sin datos ni `render` y `getAllStructuredTags()` da el tipo de cada marcador: base de la validación al cargar de F0-08. Pide declarar `lodash`, que docxtemplater usa ahí pero solo tiene en `devDependencies` | Claude |
| **PDF con Gotenberg 9 en versión exacta** (`gotenberg/gotenberg:9.12.0`; en Cloud Run, la variante `-cloudrun`) | 0,5 s en caliente y 1,2 s en frío frente a 11–12 s de LibreOffice local, con el mismo resultado visual | Claude, confirmado por el usuario (D0-5 ya lo elegía) |
| **Arial sale como Liberation Sans** (métrica compatible); sin imagen propia con fuentes | El usuario aceptó los PDF; `failOnMissingFonts` no lo marca como faltante | Usuario |
| **PDF comprimido** (`nativeQuality=75`, `nativeMaxImageResolution=150`) | Baja de 2,1 MB a 636 KB; calidad aceptada por el usuario | Claude, confirmado por el usuario |
| **FO-EM-15 editando `xl/worksheets/sheet1.xml` con PizZip**, no con ExcelJS | ExcelJS 4.4.0 pierde las 5 validaciones `x14` que apuntan a la hoja oculta y deja la tabla de Excel incoherente; la edición del XML amplía las validaciones y la tabla, desplaza las filas y combinaciones de abajo, retira `calcChain.xml` y pide recálculo al abrir | Claude, confirmado por el usuario |

## Alternativas descartadas

- **`docx-templates` 4.15.1:**
  - Funciona, pero solo con dos ajustes que su README no documenta:
    - `processLineBreaksAsNewText`: sin esta opción escribe `<w:br/>` dentro de `<w:t>`, y los saltos de línea se pierden.
    - `FOR` en filas propias para los ciclos de tabla.
  - Es ≈1,5× más lento.
  - **Evalúa JavaScript de la plantilla** con un *sandbox* que, según su propio README, no es una barrera de seguridad. Es inaceptable si a futuro el administrador de la entidad sube plantillas.
- **`docxtemplater-image-module-free` 1.1.1:**
  - Declara los JPEG como PNG.
  - Repite `docPr id="0"` en todas las fotos.
  - No se publica desde 12/2022.
  - Arrastra `xmldom@0.1.31`, con 1 vulnerabilidad crítica y 11 altas.
- **Módulo de imágenes de pago:** no hace falta; una opción libre cumple.
- **LibreOffice local para el PDF:** ≈20× más lento; en el *snap* no escribe en `/tmp` ni en carpetas ocultas; en Cloud Run exigiría una imagen propia, que es lo que ya da Gotenberg.
- **ExcelJS para el FO-EM-15:** pierde las listas desplegables (issue #1184, abierto) y no tiene publicaciones desde el 20/12/2024.

## Mediciones

Caso sintético (8 hallazgos; 10 fotos de 1280×960, 655×874 y una de 4000×3000), Node 24, 3 corridas en caliente;
PDF con frío = primera conversión tras arrancar el contenedor y caliente = mediana de 5.

| Medida | Resultado |
|---|---|
| Llenado FO-EM-05: docxtemplater con XML crudo | ≈185 ms, 538 KB, 12/12 chequeos |
| Llenado FO-EM-05: `docx-templates` | 260–415 ms, 637 KB, 12/12 tras los ajustes |
| Llenado FO-EM-05: `image-module-free` | ≈190 ms, 538 KB, 11/12 (tipo de imagen) |
| PDF Gotenberg 9.12.0 | 9 páginas, 503 ms en caliente, 1247 ms en frío, 2,1 MB; 636 KB comprimido (≈1,7 s) |
| PDF LibreOffice 26.8.3.1 local | 9 páginas, 11,6 s, 1,7 MB |
| Gotenberg, `failOnMissingFonts` | Arial → 200 (sustituida); fuente inexistente → 409 |
| FO-EM-15 con 10 filas: ExcelJS | 185 ms, 4/6 (pierde las 5 validaciones y la tabla) |
| FO-EM-15 con 10 filas: edición del XML | 56 ms, 6/6 |

Cómo se midió: chequeos `node:test` sobre el zip de cada salida (partes XML válidas, sin marcadores, encabezado
y pie, hallazgos por tipo, controversia, saltos de línea, tabla de conteos, escape, fotos resolubles y del tipo
declarado; validaciones `x14`, tabla, comentarios, logo, combinaciones y hoja oculta), PNG por página con
`pdftoppm` y revisión del usuario.

## Desvíos del plan

- La plantilla con marcadores se genera por script en lugar de editarse a mano: es reproducible y permitió comparar las tres opciones de fotos sobre el mismo diseño.
- Los chequeos crecieron. La revisión visual encontró en `docx-templates` líneas pegadas y la tabla desarmada, con los chequeos en verde. Se agregaron pruebas de saltos de línea, de la tabla de conteos y del tipo real de cada imagen.
- Valores alineados a la izquierda y rótulos con `keepNext`: los valores justificados con saltos de línea se estiraban.
- Las fechas del FO-EM-15 se escriben como texto `dd/mm/aaaa`: en las filas 10 a 14, las columnas de fecha tienen formato General.

## Fuentes

- docxtemplater: <https://docxtemplater.com/docs/tag-types/> (`{@…}`, ciclos), <https://docxtemplater.com/docs/faq/>
  § "Get list of placeholders" (`InspectModule`), <https://docxtemplater.com/pricing/> (módulo de imágenes,
  500 €/año), <https://docxtemplater.com/docs/errors/>.
- Gotenberg 9: <https://gotenberg.dev/docs/libreoffice/convert> (`failOnMissingFonts`, opciones `native…`),
  <https://gotenberg.dev/docs/getting-started/installation> (`-cloudrun`, ≥ 1 GiB),
  <https://gotenberg.dev/docs/troubleshooting> (sustitutos métricos de fuentes); versión leída de la etiqueta
  `org.opencontainers.image.version` de la imagen.
- ExcelJS: <https://github.com/exceljs/exceljs> e issue <https://github.com/exceljs/exceljs/issues/1184>.
- `docx-templates`: README y `lib/processTemplate.js` del paquete 4.15.1.
- `pnpm audit` del spike (03/12/2026).
- Formatos `FO-EM-05 Informe de Auditoria.doc` (v02) y `FO-EM-15 Plan de Mejoramiento.xlsx` (v04).

## Queda abierto

- **F0-08:**
  - Puertos `DocumentRenderer` y `PdfConverter` en `packages/documents`.
  - Validación al cargar con `getAllTags()` contra el esquema; marcadores de XML crudo solo donde el esquema declara fotos.
  - Vocabulario de los marcadores en el glosario.
  - La forma de la hoja del FO-EM-15 (fila modelo, nombre de la tabla) guardada con su versión, porque la edición del XML depende de ella.
- **F0-08 o Fase 1:** convertir el FO-EM-04.
- **Fase 1:**
  - Reducir las fotos al subirlas: ninguna opción reduce la resolución.
  - Decidir si las fechas del FO-EM-15 usan el estilo de fecha de la fila 9.
- **Diseño de la plantilla:** LibreOffice no respeta `keepNext` dentro de celdas, así que un rótulo puede quedar al pie de una página separado de su valor.
- **Despliegue (antes de entregar la Fase 1):**
  - `gotenberg/gotenberg:9.12.0-cloudrun`, ≥ 1 GiB.
  - *Timeout* del cliente: 60 s.
  - Gotenberg 9 renombró `quality`, `reduceImageResolution` y `maxImageResolution` a `native…`.
