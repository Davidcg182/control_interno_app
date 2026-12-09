# 000 · D0-3 · Proveedor de modelo y de *embeddings*

**Fase:** 0 · **Fecha de cierre:** 2026-12-08 · **Tipo:** decisión de arquitectura
**Módulos y rutas:** ninguno todavía. Se implementa en la Fase 1: el puerto del modelo que redacta
(`FindingDrafter`) en `modules/audits` y sus adaptadores en `packages/ai`; los *embeddings*, en F0-10.

## Qué entrega

Qué modelos usa la plataforma y por qué vía: el de *embeddings* (búsqueda en el corpus y en las evidencias) y el
que redacta las propuestas. Destila A0-03 (condiciones de datos, `tmp/mvp/fase-0/A0-03-proveedor-modelo.md`), S0-03
(`011-S0-03-rag-citas.md`) y S0-04 (`012-S0-04-hallazgo-estructurado.md`), donde están las mediciones.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| ***Embeddings*: `gemini-embedding-2` a 768 dimensiones** | Único medido que cumple a la vez las referencias exactas, las consultas por significado y el "sin fuente" (S0-03) | Usuario, con las mediciones de S0-03 |
| **El modelo que redacta depende del plan de la entidad (`AiPlan`):** `free` usa `gemini-4-hydrogen` y `paid` usa `claude-sonnet-5-5` | El MVP es obligatoriamente gratuito; más adelante habrá un plan de pago, y Sonnet es el mejor medido | Usuario (08/12/2026) |
| **Un puerto y un adaptador por proveedor**, elegidos por configuración | Cambiar de modelo o de proveedor no toca el dominio (hexagonal), y la capa gratuita de Google cambia con frecuencia | Usuario y Claude |
| **Vía del plan gratuito: API de Gemini sin facturación**, con cola, reintentos espaciados y falla cerrado | Unas 20 solicitudes por día por modelo, y los 503 también las consumen (unos 8 hallazgos al día por proyecto) | Usuario, con las mediciones de S0-04 |
| **Vía del plan de pago: API de Anthropic o Claude en Vertex AI**, a elegir al adoptarlo; antes se repite la medición por esa vía | S0-04 midió Sonnet por `claude -p`, no por la API | Usuario |
| **Los vectores guardan modelo y versión**, y cambiar el modelo de *embeddings* obliga a recalcularlos | Vectores de modelos distintos no se comparan | Claude (A0-03) |

## Alternativas descartadas

- **Gemini en el nivel de pago para el MVP** (la decisión original de A0-03): el MVP no usará nada de pago.
- **Gemini 3.8 Flash y 3.5 Flash Lite, Claude Opus 5.5, modelos de *embeddings* locales:** ver los registros de
  S0-03 y S0-04.
- **OpenAI, Voyage AI, Claude Fable y Mythos:** ver A0-03 ("Excluidos").

## Mediciones

En `011-S0-03-rag-citas.md` (*embeddings*) y `012-S0-04-hallazgo-estructurado.md` (modelo que redacta).

## Desvíos del plan

- **El MVP usa la capa gratuita**, contra la condición de A0-03 de "no entrenar con los datos": en esa capa Google
  usa lo enviado para mejorar sus productos, y sus términos piden no enviar información confidencial ni personal.
  Decisión del usuario del 08/12/2026, pendiente de confirmación del negocio.

## Fuentes

- Términos de la API de Gemini (capa gratuita y de pago): <https://aistudio.google.com/docs/terms>
- Límites: <https://aistudio.google.com/docs/rate-limits>; precios: <https://aistudio.google.com/docs/pricing>
- Condiciones de datos de Vertex AI y de la API de Anthropic: las fuentes de A0-03.

## Queda abierto

- **Confidencialidad en la capa gratuita:** confirmación del negocio. Mientras tanto, los documentos reales solo se
  usan seudonimizados (regla de `CLAUDE.md`).
- **Vigencia de la lista de la SIC y transmisión frente a transferencia:** asesoría jurídica, antes de usar datos
  reales (A0-03).
- **Región y retención del plan de pago:** se fijan al elegir entre la API de Anthropic y Vertex AI.
- **Observabilidad de la IA** (Phoenix o LangSmith).
