# @app/ai

Motores técnicos de IA, sin datos de negocio. Hoy, el cliente de *embeddings* de Gemini que usa el
corpus normativo (`modules/regulations`). El porqué del modelo, los prefijos y las dimensiones:
`docs/diseno/011-S0-03-rag-citas.md`.

## Qué publica

| Entrada | Qué es |
|---|---|
| `@app/ai/gemini-embedder` | `createGeminiEmbedder({ apiKey, timeoutMs?, maxRetries?, retryDelayMs?, baseUrl? })` → `{ model, dimensions, embedDocuments([{ title, text }]), embedQuery(text) }` |

Solo lo importa el `infrastructure/` de un módulo (que lo adapta a su puerto) y la raíz de
composición, que lo construye con `GEMINI_API_KEY`.

## Reglas del cliente

- **Modelo `gemini-embedding-2` a 768 dimensiones**, renormalizadas a norma 1 (un vector más corto
  es prefijo del completo, pero no de norma 1).
- **Prefijos del modelo 2**: documentos `title: <encabezado> | text: <cuerpo>`; consultas
  `task: search result | query: <consulta>`. Un `Content` por texto y lotes de 20.
- **Timeout por llamada** (`timeoutMs`, 20 s por defecto) y **falla cerrada**: si no responde, lanza
  `GeminiEmbeddingError`.
- **429**: espera y reintenta, con espera exponencial desde `retryDelayMs` (5 s) y hasta
  `maxRetries` (6) veces. Cualquier otro estado lanza.
- **El error no lleva la clave, los textos ni el cuerpo de la respuesta**: solo el estado.

## Pruebas

`src/gemini-embedder.test.ts` corre contra un servidor HTTP local (`baseUrl`): prefijos, lotes,
recorte y norma, reintento ante 429, *timeout* contra un servidor que acepta y no responde, y error sin
la clave. Con Gemini real solo se mide fuera del gate (`pnpm regulations:calibrate`).
