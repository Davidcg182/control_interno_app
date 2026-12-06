# 009 · S0-01 · Extracción de evidencia: PDF, escaneado, foto, Excel, Word, WhatsApp y manuscrito

**Fase:** 0 · **Fecha de cierre:** 2026-12-05 · **Tipo:** prueba de concepto
**Módulos y rutas:** ninguno del código definitivo. El spike y su conclusión quedan como referencia local, fuera
de git: `tmp/mvp/fase-0/009-S0-01-extraccion-evidencia/` (`conclusion.md`, `spike/measurements.md`,
`spike/src/`, `spike/checks/`, `spike/work/results/results.csv`).

## Qué entrega

Responde qué librería extrae cada tipo de evidencia, con su referencia de origen, antes de construir la carga y
la extracción asíncrona de la Fase 1:
- PDF nativo con **pdfplumber**.
- Escaneados con **Tesseract**, enderezando antes cada página.
- Fotos y pantallazos con **RapidOCR** y su modelo de español.
- Excel con **python-calamine**.
- Word con **python-docx**.
- WhatsApp y texto pegado con un **parser propio**.

Todo es local: no se envía evidencia a terceros. Se verificó sobre muestras sintéticas de verdad conocida y
sobre los PR-EM públicos, en un contenedor con los límites de un Cloud Run Job (2 vCPU, 4 GiB). Cada elegido
pasa el umbral de su tipo, y las guardas rechazan los archivos hostiles sin tumbar el contenedor.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| **Umbrales para elegir:** PDF nativo con CER ≤ 0,5 % y referencia 100 %; escaneado a 300 ppp con CER ≤ 3 % y ≥ 95 % de hechos clave; foto con ≥ 90 % de hechos clave. A igual calidad: local, luego más liviano, luego más rápido | Medir contra un criterio fijado antes de ver los resultados | Claude, confirmado por el usuario |
| **PDF nativo: pdfplumber 0.11.11** (MIT), una línea por bloque con su caja | CER 0 % y 14/14 referencias en el sintético; 72/74 hechos en los tres PR-EM con ≥ 98,9 % de las palabras | Claude, confirmado por el usuario |
| **pypdfium2 5.15.2** para rasterizar páginas y decidir cuáles van a OCR | Es 10 veces más rápido que pdfplumber, pero pierde 6 hechos en los PR-EM: sirve para mirar páginas, no para extraer el texto | Claude |
| **Una página va a OCR** si su capa de texto tiene menos de 20 caracteres, o si una imagen cubre ≥ 80 % de la página con menos de 10 caracteres por 10.000 pt² | 48/48 páginas bien clasificadas. Medir solo la densidad manda a OCR páginas nativas con poco texto | Claude |
| **Escaneados: Tesseract 5.5** (tesserocr 2.13.0, modelo `spa` de Debian) **con enderezado previo** (perfil de proyección); las cajas se devuelven al marco original | Es el único que pasa el umbral: CER 2,11 % y 14/14 hechos con su caja a 300 ppp, 0,9 s por página y 216 MB. Sin enderezar falla en tablas con líneas | Claude, confirmado por el usuario |
| **Fotos: RapidOCR 3.10** (Apache-2.0) con `Rec.lang_type="es"` (PP-OCRv6), sin preprocesar | 26/28 hechos (93 %), 4,5 s por página y 864 MB. Tesseract no maneja la perspectiva (9/28) | Claude, confirmado por el usuario |
| **Excel: python-calamine 0.10.0** (MIT) | 10/10 hechos con `Hoja!celda`, fechas como fechas, hoja oculta marcada y rango combinado; también lee el `.xls` antiguo, que openpyxl no abre | Claude, confirmado por el usuario |
| **Word: python-docx 1.2.0** (MIT); la referencia es la ruta de títulos más el número de párrafo o la celda | 6/6 hechos en 18 ms; un `.docx` no tiene páginas fijas | Claude, confirmado por el usuario |
| **WhatsApp y texto pegado: parser propio** | Los parsers encontrados son GPL. El propio separa exportaciones Android e iOS (`.txt` y `.zip`) y el texto copiado, y deja como texto libre el que solo se parece a un chat | Claude |
| **Texto pegado guardado tal cual**, con referencia de rango de líneas y caracteres | La cita apunta siempre a los mismos caracteres | Claude |
| **Pantallazos de chat:** el autor sale del lado de la burbuja y del nombre de la cabecera, **sin paso de confirmación** | Quien sube la evidencia responde por ella y el informe va a su nombre; su aprobación del documento final cubre la atribución | Usuario |
| **Manuscrito: no se extrae.** Una nota o un acta a mano entra como imagen sin texto útil para la IA | Ningún OCR lo lee de forma confiable (dato informativo) | Claude, confirmado por el usuario |
| **Cloud Vision y Docling no se eligen** | Ver "Alternativas descartadas" | Claude, confirmado por el usuario |
| **Guardas antes de extraer, y la extracción en un proceso hijo con tiempo máximo y tope de memoria; falla cerrado** | Las guardas leen solo metadatos: tamaño, directorio del zip, cabecera de imagen y número de páginas. Un `.xlsx` válido de 5,5 MB que se expande a 1,5 GB mata un contenedor de 4 GiB en 19 s si no se revisa antes | Claude |
| **Hilos fijados a las vCPU** (`OMP_NUM_THREADS` e `intra_op_num_threads` de onnxruntime) | Sin fijarlos, los motores ven todos los núcleos del equipo: RapidOCR es 6 veces más lento y choca con el tope de memoria del proceso hijo | Claude |
| **Modelos incluidos en la imagen al construirla**; render de PDF a 300 ppp con tope de 4.000 px de lado mayor | El Job nunca descarga al arrancar. Una página PDF puede medir cualquier cosa: EasyJot mide 2481 × 3507 pt, lo que da 10.300 × 14.600 px | Claude |
| **Cada bloque lleva su método (`native`, `ocr` o `text`), el motor y la confianza**; una línea de OCR con confianza < 0,8 se marca para revisión | RapidOCR baja la confianza justo en las líneas que confunde (0,60 frente a 0,99). El motor y su versión permiten reproducir una cita | Claude |

**Respuestas a los supuestos del plan:**
- **S1, nombres de Docling:** confirmados (`prov[0].page_no`, `bbox.to_top_left_origin`).
- **S2, Docling con Tesseract:** funciona con solo `spa`.
- **S3, modelo de RapidOCR:** trae uno de español, mejor que el latino supuesto.
- **S4, `tessdata_best`:** no hizo falta.
- **S5, formato de exportación:** tomado de fuentes públicas recientes, porque el usuario no tiene chats reales.
- **S6, guardas:** `zipfile` y Pillow alcanzan sin librerías extra.
- **S7, formato del portapapeles de WhatsApp:** sin fuente; el parser cubre las dos variantes posibles.

## Alternativas descartadas

- **Google Cloud Vision:**
  - Tiene la mejor calidad en fotos (28/28) y en manuscrito (4/10).
  - Los locales pasan los umbrales, y a igual resultado gana lo local.
  - Enviaría la evidencia a Google, bajo sus condiciones de datos (decisión 4 del plan).
  - Exige facturación activa en el proyecto.
  - Queda medida como alternativa si las fotos reales de la Fase 1 rinden por debajo del umbral.
- **Docling 2.156.0:**
  - No supera a la librería específica en ningún tipo.
  - En PDF nativo omite encabezados y pies (−4 a −6 % de palabras) y tarda 2,3 s por página.
  - En Excel entrega las fechas como texto, no marca la hoja oculta y pierde una celda.
  - Su imagen pesa 4,41 GB, frente a 1,43 GB de la elegida.
- **EasyOCR 1.7.2:**
  - 31 s por página en escaneados.
  - Se queda sin memoria con 4 GiB en fotos de 12 MP.
  - Arrastra PyTorch (2,77 GB).
- **Tesseract para fotos** (9/28) y **RapidOCR para escaneados** (13/14; con enderezado, 9/14).
- **openpyxl:** iguala a calamine en `.xlsx`, pero no abre `.xls`.
- **Parsers de WhatsApp existentes (`whatstk`):** licencia GPL.
- **PyMuPDF (AGPL) y Surya (pesos con licencia restringida):** excluidos por licencia antes de medir.

## Mediciones

Contenedor con 2 vCPU, 4 GiB, sin GPU y `OMP_NUM_THREADS=2`. Calidad medida contra muestras sintéticas de
verdad conocida:
- Un informe de 2 páginas con 14 hechos clave y sus cajas.
- Ese informe escaneado a 200 y 300 ppp (ruido, 1,5° de giro, JPEG) y en 4 fotos simuladas de 12 MP.
- Un Excel recalculado con LibreOffice.
- Un Word.
- Chats Android e iOS.
- Textos pegados.
- Pantallazos en modo claro y oscuro.
- Los tres PR-EM públicos, usando `pdftotext` como referencia.

| Tipo | Elegido | Calidad | Costo |
|---|---|---|---|
| PDF nativo | pdfplumber | CER 0 %, 14/14; PR-EM 72/74 hechos, ≥ 98,9 % de palabras | 0,1 s/pág., 151 MB |
| Escaneado 300 ppp / 200 ppp | Tesseract + enderezado | CER 2,11 % / 2,42 %, 14/14 hechos y referencias | 0,9 s/pág., 216 MB |
| Foto (4 simuladas) | RapidOCR `es` | 26/28 hechos (93 %) | 4,5 s/pág., 864 MB |
| Pantallazo (claro y oscuro) | RapidOCR + burbujas | CER ≤ 0,68 %; lado 12/12, hora 11/12 | 3 s/pág., 575 MB |
| Excel | calamine | 10/10 (y 10/10 en `.xls`) | 1 ms |
| Word | python-docx | 6/6 | 18 ms |
| Chat y texto pegado | parser propio | 100 % de mensajes, autores, adjuntos y rangos | 0,3 ms; 9.000 mensajes en 0,17 s |
| Manuscrito (informativo) | ninguno | el mejor fue Vision, con CER 24 % y 4/10 | — |

- **Imagen del Job elegida:** 1,43 GB, frente a docling 4,41 GB, easyocr 2,77 GB, rapidocr 1,26 GB y
  tesseract 952 MB.
- **Arranque en frío:** 2,0 s para 2 páginas con Tesseract y 6,3 s para una foto con RapidOCR.
- **Guardas:** 9/9 casos rechazados en milisegundos. Sin guarda, las bombas válidas `.xlsx` y `.docx` matan
  el contenedor (exit 137) en 19 s y 7 s.
- **Vision:** unas 85 unidades usadas, a USD 1,50 por cada 1.000 después de las 1.000 gratis al mes.

Métricas:
- **CER y WER:** porcentaje de caracteres y de palabras errados, sobre texto normalizado.
- **Palabras %:** recuperación de palabras sin importar el orden, porque el CER castiga el orden de lectura
  de las tablas.
- **Hechos clave:** cada hecho, en su página, celda, párrafo o mensaje.
- **Referencia:** además, que la caja cubra ≥ 50 % de la del hecho.

## Desvíos del plan

- **Sin fotos de celular reales y con chat 100 % sintético**, por decisión del usuario (no tiene esos datos).
  Los formatos de WhatsApp salen de fuentes públicas de menos de 6 meses. P3 y P5b quedan medidos solo con
  muestras simuladas.
- **Preprocesamiento:** enderezar las páginas resolvió los escaneados; en fotos no aportó nada.
- **Métrica agregada:** "Palabras %", sin orden de lectura.
- **Bombas de zip válidas agregadas:** las de solo ceros fallan por estructura y no demostraban que la guarda
  hiciera falta.
- **Vision con una configuración de gcloud aislada** (`CLOUDSDK_CONFIG` propio), sin tocar la de otro
  proyecto del usuario.
- **Pendiente 7 en otra sección:** está en la sección 9 del documento de decisiones, no en la 10 que citaba
  el plan.

## Fuentes

- Versiones y licencias: API JSON de PyPI, consultada el 05/12/2026.
- Docling, "Supported formats" e "Installation":
  - <https://docling-project.github.io/docling/usage/supported_formats/>
  - <https://docling-project.github.io/docling/getting_started/installation/>
- RapidOCR:
  - <https://github.com/RapidAI/RapidOCR>
  - Lista de idiomas de PP-OCRv6 en `rapidocr/utils/model_resolver.py`.
- Precios de Cloud Vision: <https://cloud.google.com/vision/pricing>. API: `DetectedBreak.BreakType`.
- Formato de WhatsApp en español:
  - ChatLab issue #517 (28/11/2026): <https://github.com/ChatLab/ChatLab/issues/517>.
  - "Parsing a WhatsApp chat export" (dev.to, 04/12/2026): U+200E en iOS.
- Tesseract en Debian trixie: `apt-cache policy` (`tesseract-ocr` 5.5.0, `tesseract-ocr-spa` 4.1.0).
  tesserocr trae su propia libtesseract 5.5.4.
- Python: `zipfile.ZipInfo` y Pillow (`MAX_IMAGE_PIXELS`, `DecompressionBombError`).
- Procedimientos PR-EM-01, PR-EM-09 y PR-EM-10 (PDF públicos de la entidad).

## Queda abierto

- **Fase 1 (entregable "Evidencias"):**
  - Reescribir en `services/extractor` el flujo guardas → tipo → extractor, con sus pruebas.
  - Definir la forma del resultado en la cola: el esquema Zod que se convierte en JSON Schema y se valida con
    pydantic. Las referencias de origen van como unión discriminada por `kind` (`pdf_page`, `image_region`,
    `sheet_cell`, `docx_paragraph`, `chat_message`, `text_range`), con cajas en fracciones de 0 a 1 desde
    arriba a la izquierda.
  - Guardar con cada extracción el motor y su versión, y la del modelo.
  - Medir RapidOCR con las primeras fotos reales seudonimizadas; si quedan debajo del 90 %, reabrir Vision con
    la revisión de sus condiciones de datos.
  - Confirmar el formato del texto copiado de WhatsApp (S7) y el agrupador de burbujas con capturas reales.
  - Decidir si el texto pegado pasa por la cola o lo procesa la API. La recomendación es la cola: un solo
    parser, en Python.
  - Leer el `.doc` antiguo convirtiéndolo con Gotenberg.
- **S0-03:** el fragmentador recibe bloques por línea o por párrafo. Debe unir líneas consecutivas de la misma
  página o celda y conservar la lista de referencias de origen de cada fragmento.
- **Despliegue (antes de entregar la Fase 1):**
  - Imagen del extractor de unos 1,4 GB, con los modelos incluidos.
  - Cloud Run Job con 2 vCPU y 2 GiB (pico medido: 863 MB), y `OMP_NUM_THREADS` igual a las vCPU.
- **Fuera del MVP:** notas de voz y video de WhatsApp.
