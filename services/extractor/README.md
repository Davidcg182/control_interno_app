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

Las librerías de extracción se eligen en la prueba de concepto S0-01.
