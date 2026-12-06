# @app/documents

Motor técnico de documentos, sin datos de negocio. Hoy solo **inspecciona** plantillas `.docx`
(F0-08); el llenado (`DocumentRenderer`), las fotos por XML crudo y el PDF con Gotenberg llegan en la
Fase 1. El porqué: `docs/diseno/008-S0-02-plantilla-docx-pdf.md` y
`docs/diseno/010-F0-08-plantillas-versionadas.md`.

## Qué publica

| Entrada | Qué es |
|---|---|
| `@app/documents/docx-template-inspector` | `inspectDocxTemplate(bytes)` → árbol neutro de marcadores (`InspectedTag`: `value`, `section`, `inverted_section`, `raw_xml`), SHA-256 y tamaño; o `not_a_docx`, `macro_enabled`, `too_large`, `invalid_template_syntax` (con `issues: [{ id, tag }]`). `inspectionLimits` |

Solo lo importa el `infrastructure/` de un módulo (`platform` lo adapta a `FormDesignInspector`).

## Guardas, antes de abrir el zip

El archivo puede venir de fuera (hoy el operador, mañana la entidad): se trata como hostil.

1. ≤ 10 MB y firma de zip (`PK\x03\x04`); un `.doc` de Word 97-2003 es `not_a_docx`.
2. Lee el directorio central: ≤ 1000 entradas y ≤ 50 MB descomprimidos **declarados**; sin cifrado,
   sin ZIP64 y solo métodos *stored* o *deflate*.
3. Infla cada entrada con `maxOutputLength` igual a su tamaño declarado: un zip que miente
   (*zip bomb*) se corta en ese tope y es `too_large`, sin reservar más memoria.
4. Exige `[Content_Types].xml` y `word/document.xml`; un `vbaProject.bin` o un tipo `macroEnabled` es
   `macro_enabled`.

Después compila con docxtemplater (`paragraphLoop`, `linebreaks`, `errorLogging: false`) y el
`InspectModule` del núcleo. De un `TemplateError` solo salen `id` y marcador (`xtag`): la explicación y
el contexto llevan XML del documento.

## Dependencias

Versiones exactas: `docxtemplater@3.71.1` (núcleo libre; los módulos de imágenes y Excel son de pago),
`pizzip@3.3.0` y `lodash@4.18.1`, que `InspectModule` requiere sin declararlo (S0-02).

## Pruebas

`src/*.test.ts` son unitarias, sin Docker. `test/make-docx.ts` arma `.docx` mínimos en memoria
(un párrafo por texto), así no se versionan binarios.
