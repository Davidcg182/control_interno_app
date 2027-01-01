# @app/documents

Motor técnico de documentos, sin datos de negocio. **Inspecciona** plantillas `.docx` (F0-08), las
**llena** y las convierte a PDF con Gotenberg (F1-05), y **lee la maqueta** de un PDF con texto (F0-13).
Inserta imágenes que arma la app, como las firmas (F1-08). El porqué: `docs/diseno/033-F1-08-aprobacion-firma.md`, `docs/diseno/030-F1-05-llenado-descarga-formatos.md`, `docs/diseno/008-S0-02-plantilla-docx-pdf.md`,
`docs/diseno/010-F0-08-plantillas-versionadas.md`, `docs/diseno/016-F0-13-documentos-entidad-normas.md` y
`docs/diseno/023-F0-21-formatos-documentos-entidad.md`.

## Qué publica

| Entrada | Qué es |
|---|---|
| `@app/documents/docx-template-inspector` | `inspectDocxTemplate(bytes)` (asíncrono) → árbol neutro de marcadores (`InspectedTag`: `value`, `section`, `inverted_section`, `raw_xml`), SHA-256 y tamaño; o `not_a_docx`, `macro_enabled`, `external_content`, `too_large`, `invalid_template_syntax` (con `issues: [{ id, tag }]`), `busy`, `timeout`, `unreadable`. `inspectionLimits` |
| `@app/documents/docx-renderer` | `fillDocxTemplate(bytes, data, images?)` → el `.docx` lleno, o `invalid_template`, `too_large`, `busy`, `timeout`, `unreadable`. Quien llama entrega **todos** los campos: uno ausente dentro de una lista toma el valor del nivel superior. `fillLimits` (1 MB de datos, 20 MB de resultado) |
| `@app/documents/stroke-image` | `drawStrokes(strokes)` → un PNG gris con transparencia, de trazos en un lienzo `strokeCanvas` (600 × 200). Sin dependencias |
| `@app/documents/gotenberg` | `createGotenbergPdfConverter({ url, timeoutMs }).convert(docx)` → el PDF o `unavailable`, sea cual sea la falla: el cuerpo de un error puede citar el documento |
| `@app/documents/pdf-layout-reader` | `readPdfLayout(bytes, limits?, { tables? })` → páginas con líneas (`PdfLine`: `top`, `x0`, texto, `boldPrefix`, `fontSize`) y sus tramos (`PdfRun`: `x0`, `x1`, texto, `bold`, `size`), SHA-256 y tamaño; o `not_a_pdf`, `too_large`, `encrypted`, `too_many_pages`, `no_text`, `busy`, `timeout`, `unreadable`. Con `tables`, en un PDF etiquetado cada fila de tabla es una línea (celdas unidas por `' | '`, `table: { header }`, en el orden de las etiquetas, también si la tabla está rotada) y los artefactos (cabeceras, números de página) quedan fuera; sin etiquetas, lee igual que sin la opción. `pdfReadLimits` |
| `@app/documents/testing`, `…/testing/pdf` | `.docx` mínimos en memoria; PDF sintéticos con `pdf-lib` (posición, tamaño y negrita por tramo; tablas etiquetadas, celdas rotadas y artefactos) |

Solo lo importa el `infrastructure/` de un módulo: `platform` adapta el inspector a `FormDesignInspector`
y `regulations` adapta el lector a `DocumentLayoutReader` (columnas de la tabla, encabezado y pie).

## Lectura aislada

`readIsolated` (`src/isolated-reader.ts`) abre cada archivo en un **proceso aparte**
(`src/reader-process.ts`), porque el tope de un *worker thread* no cuenta los *buffers*:

- sin variables de entorno y con `--permission`: solo lee el código de este paquete y `node_modules`
  (`--permission` no cubre la red);
- 384 MB de *heap* y 512 MB de memoria residente, que se mira en `/proc` cada 50 ms (exige Linux), y
  60 s: al pasarse, `SIGKILL` y `unreadable` o `timeout`;
- **una lectura o un llenado a la vez por proceso de API**, PDF o `.docx`; quien espera más de 20 s recibe `busy`.

La instancia necesita al menos 1 GB. Medido (24/12/2026): PR-EM-01 0,9 s y 159 MB; Guía V5 2,7 s y
308 MB. El porqué: `docs/diseno/023-F0-21-formatos-documentos-entidad.md`.

## Guardas del inspector de `.docx`, antes de abrir el zip

El archivo puede venir de fuera (el operador o el Jefe de una entidad): se trata como hostil.

1. ≤ 10 MB y firma de zip (`PK\x03\x04`); un `.doc` de Word 97-2003 es `not_a_docx`.
2. Lee el directorio central: ≤ 1000 entradas y ≤ 50 MB descomprimidos **declarados**; sin cifrado,
   sin ZIP64 y solo métodos *stored* o *deflate*.
3. Infla cada entrada con `maxOutputLength` igual a su tamaño declarado: un zip que miente
   (*zip bomb*) se corta en ese tope y es `too_large`, sin reservar más memoria.
4. Exige `[Content_Types].xml` y `word/document.xml`; un `vbaProject.bin` o un tipo `macroEnabled` es
   `macro_enabled`.
5. Rechaza lo que LibreOffice o Word traerían de fuera (`external_content`): relaciones externas que no sean
   hipervínculos. Un documento de Word con plantilla adjunta (`attachedTemplate`) cae aquí.

Después compila con docxtemplater (`paragraphLoop`, `linebreaks`, `errorLogging: false`) y el
`InspectModule` del núcleo. De un `TemplateError` solo salen `id` y marcador (`xtag`): la explicación y
el contexto llevan XML del documento.

## Llenado

Todo valor sale como texto: el motor lo escapa, quita los caracteres que XML no admite y deja `{@x}` siempre
vacío, porque su contenido entraría como XML sin escapar.

La excepción es `images` (campo de primer nivel → PNG y tamaño en mm): el XML se arma aquí y `data` sigue sin poder
llevarlo. La imagen flota sobre un renglón de 1 punto: en la línea, hasta 2 mm de alto pasaban el FO-EM-03 oficial a otra hoja.

Un campo sin valor no debe borrar lo que el formato trae para escribir a mano: `{x}{^x}____{/x}` deja el renglón.

## Guardas del lector de PDF

1. ≤ 20 MB y firma `%PDF-`; un diccionario `/Encrypt` es `encrypted` antes de que pdf.js pruebe una
   contraseña vacía.
2. pdf.js corre en la lectura aislada; ≤ 300 páginas. Sin fuentes del sistema ni `FontFace`.
3. Sin ninguna línea de texto en todo el archivo → `no_text` (un escaneado; el OCR no está en el MVP).
4. Del proceso solo sale el motivo, nunca el mensaje de pdf.js, que puede citar el archivo.

La negrita sale de la fuente (`bold` o el nombre con "Bold"); las líneas se agrupan por altura. pdf.js
une en un tramo los textos de la misma fuente separados por un espacio: las pruebas que dependan de
tramos distintos los separan más o les cambian la fuente.

## Dependencias

Versiones exactas: `docxtemplater@3.71.1` (núcleo libre; los módulos de imágenes y Excel son de pago),
`pizzip@3.3.0` y `lodash@4.18.1`, que `InspectModule` requiere sin declararlo (S0-02); `@xmldom/xmldom@0.9.12` para leer las relaciones; `pdfjs-dist@6.5.438`
(compilación *legacy* para Node) y, solo en pruebas, `pdf-lib@1.17.1`.

## Pruebas

`src/*.test.ts` son unitarias, sin Docker; `src/*.int.test.ts` levanta Gotenberg con Testcontainers. `test/make-docx.ts` y `test/make-pdf.ts` arman los archivos en
memoria, así no se versionan binarios ni documentos reales.
