# @app/ai

Motores técnicos de IA, sin datos de negocio: el cliente de *embeddings* de Gemini que usa el corpus
normativo (`modules/regulations`) y el que redacta texto estructurado (`modules/audits`). El porqué del
modelo de *embeddings*, los prefijos y las dimensiones: `docs/diseno/011-S0-03-rag-citas.md`; el del
modelo que redacta: `docs/diseno/012-S0-04-hallazgo-estructurado.md` y
`docs/diseno/032-F1-07-sugerencias-ia-plan.md`.

## Qué publica

| Entrada | Qué es |
|---|---|
| `@app/ai/gemini-embedder` | `createGeminiEmbedder({ apiKey, timeoutMs?, maxRetries?, retryDelayMs?, baseUrl? })` → `{ model, dimensions, embedDocuments([{ title, text }]), embedQuery(text) }` |
| `@app/ai/gemini-generator`, `@app/ai/claude-generator` | `createGeminiGenerator` y `createClaudeGenerator`, con `({ apiKey, model, timeoutMs, baseUrl? })` → `generateJson({ instructions, input, schema })` → `{ output, modelVersion }` |
| `@app/ai/json-generator` | El contrato común de los dos (`JsonGenerator`) y su error (`GenerationError`) |

Solo lo importa el `infrastructure/` de un módulo (que lo adapta a su puerto) y la raíz de
composición, que lo construye con `GEMINI_API_KEY` o `CLAUDE_API_KEY`.

## Reglas del cliente de *embeddings*

- **Modelo `gemini-embedding-2` a 768 dimensiones**, renormalizadas a norma 1 (un vector más corto
  es prefijo del completo, pero no de norma 1).
- **Prefijos del modelo 2**: documentos `title: <encabezado> | text: <cuerpo>`; consultas
  `task: search result | query: <consulta>`. Un `Content` por texto y lotes de 20.
- **Timeout por llamada** (`timeoutMs`, 20 s por defecto) y **falla cerrada**: si no responde, lanza
  `GeminiEmbeddingError`.
- **429**: espera y reintenta, con espera exponencial desde `retryDelayMs` (5 s) y hasta
  `maxRetries` (6) veces. Cualquier otro estado lanza.
- **El error no lleva la clave, los textos ni el cuerpo de la respuesta**: solo el estado.

## Reglas del que redacta

- **Una sola solicitud, sin reintentos:** en Gemini un 503 también gasta la cuota diaria. Quien llama decide si vuelve a pedir.
- **`output` es `unknown`:** el esquema JSON guía al modelo, pero no garantiza los valores (Gemini ignora
  `maxLength`). Quien llama lo valida.
- **Falla con `GenerationError` y su `reason`:** `quota_exhausted` (la cuota del día; en Claude, sin créditos o en el
  tope de gasto), `unavailable` (429 del
  minuto, otro estado, red o *timeout*) o `invalid_output` (sin texto, JSON roto o un final que no es el
  normal). El mensaje no lleva la clave, los textos ni el cuerpo de la respuesta.

## Pruebas

`src/gemini-embedder.test.ts` corre contra un servidor HTTP local (`baseUrl`): prefijos, lotes,
recorte y norma, reintento ante 429, *timeout* contra un servidor que acepta y no responde, y error sin
la clave. `src/gemini-generator.test.ts` y `src/claude-generator.test.ts`, igual: qué se
envía, cada motivo de falla y una sola solicitud. Con Gemini real solo se mide fuera del gate (`pnpm evaluation:retrieval` y
`pnpm evaluation:plan`).
