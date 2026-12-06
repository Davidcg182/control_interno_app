# Extractor de evidencia

Servicio en Python que extrae texto y referencias (página, región) de las evidencias: PDF, imágenes,
Excel y chats exportados. En el beta corre como Cloud Run Job (ver
`docs/diseno/000-D0-5-infraestructura-cloud.md`).

## La cola es el contrato

El extractor no expone una API ni importa código TypeScript: toma trabajos de una tabla de cola en
Postgres y escribe ahí su resultado. Esa tabla es su único contrato con el resto de la plataforma.

La forma del trabajo se define **una sola vez**, en Zod, en el módulo dueño de la cola. De ahí sale un
JSON Schema (`z.toJSONSchema()`, nativo en Zod 4) y Python lo valida con pydantic. El esquema concreto
se escribe en la feature que crea la cola; hoy no existe (decisión 7 de F0-01).

## Desarrollo

```bash
uv sync                      # crea .venv con Python 3.12 y las herramientas
uv run pytest                # pruebas
pnpm check:extractor         # desde la raíz: ruff, formato, mypy estricto y pytest
```

## Librerías elegidas

Decididas en la prueba de concepto S0-01, con sus mediciones y alternativas descartadas en
`docs/diseno/009-S0-01-extraccion-evidencia.md`:

| Evidencia | Librería |
|---|---|
| PDF nativo | pdfplumber (pypdfium2 para rasterizar y decidir qué páginas van a OCR) |
| PDF escaneado | Tesseract (tesserocr, modelo `spa`) con enderezado previo |
| Foto y pantallazo de chat | RapidOCR con el modelo de español (`es`) |
| Excel (`.xlsx` y `.xls`) | python-calamine |
| Word | python-docx |
| Chat de WhatsApp y texto pegado | parser propio |

Antes de abrir un archivo se revisan sus metadatos, y la extracción corre en un proceso hijo con tiempo y
memoria máximos: si algo falla, la evidencia queda como "no extraída". Los modelos van dentro de la imagen
y los hilos se fijan a las vCPU del Job (`OMP_NUM_THREADS`).
