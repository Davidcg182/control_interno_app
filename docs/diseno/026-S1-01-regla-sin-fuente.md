# 026 · S1-01 · Regla de "sin fuente": corte de similitud, modelo de decisiones o reordenador

**Fase:** 1 · **Fecha de cierre:** 2026-12-28 · **Tipo:** prueba de concepto
**Módulos y rutas:** ninguno del código definitivo. El spike y su conclusión quedan como referencia local, fuera de git:
`tmp/mvp/fase-1/026-S1-01-regla-sin-fuente/` (`conclusion.md`, `journal.md`, `validacion-independiente.md`, `spike/`).

## Qué entrega

Responde quién decide que la búsqueda normativa no tiene fuente. **Decisión:** `gemini-decision-2` puntúa los 10 primeros
fragmentos y hay fuente si el mayor llega a 0,379083; reemplaza el corte fijo de similitud (0,764). Es la única regla que cumplió la
vara fijada antes de medir, con 60 consultas nuevas verificadas por un agente independiente. **Falta implementarla:** hasta entonces
rige el corte de similitud.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| **Vara fijada antes de medir:** exactas 100 %, por significado ≥ 90 %, sin respuesta 100 %; igual con el corte congelado en cuatro corpus; p95 ≤ 5 s; capa gratuita | No acomodar el criterio a los números | Plan |
| **124 consultas para elegir, 60 nuevas para medir una vez,** congeladas por *hash* | Las conocidas ya habían servido para ajustar el corte | Plan |
| Reemplazar N103 y N104, y ajustar las citas de cinco consultas antes de congelar | El verificador halló que el corpus sí traía un dato | Usuario |
| **Decide `gemini-decision-2`** | 29/30 y 30/30, y cumple en los cuatro corpus | La vara |
| Todos los fragmentos en una solicitud, con la pregunta "¿responde?" | Separa mejor que una solicitud por fragmento y que "¿se puede citar?" | Claude |
| **N = 10** | Con 5 la separación es menor (0,299 frente a 0,683); con 20 sube a 0,826, pero gasta el doble de la cuota por minuto | Claude |
| **El puntaje también ordena** los 5 que se muestran | La respuesta queda de primera en 29/30 en vez de 25/30 | Claude |
| Si el modelo falla, la búsqueda da error | Ni "sin fuente" ni una respuesta sin juzgar (D0-6) | Plan |

## Alternativas descartadas

- **Corte de similitud, vigente o recalibrado:** 22/30. La búsqueda encuentra la respuesta, pero la similitud de las buenas (desde 0,718)
  se cruza con la de las sin respuesta (hasta 0,769): ningún corte las separa.
- **`bge-reranker-v2-m3` local:** 19/30, y 10,3 s (p95) con 1 CPU y 2 GB.

## Mediciones

| Consultas nuevas, corpus completo | Exactas | Por significado | Sin respuesta | p95 añadido |
|---|---|---|---|---|
| Corte 0,764 | 14/14 | 22/30 | 28/30 | — |
| Corte 0,767 | 14/14 | 22/30 | 29/30 | — |
| `gemini-decision-2` | 14/14 | 29/30 | 30/30 | 0,53 s |
| `bge-reranker-v2-m3` | 14/14 | 19/30 | 29/30 | 10,3 s |

- **Otros corpus** (sin la Guía, sin el 1083, sin los documentos de la entidad), corte congelado: el modelo de decisiones acierta
  26/26, 17/18 y 20/21 por significado, y 30/30 sin respuesta en los tres.
- **Margen:** sin respuesta hasta 0,162; respondidas desde 0,929, salvo una que la búsqueda no encuentra (0,168).
- **Costo:** 3.765 *tokens* por búsqueda; 13 por minuto en la capa gratuita; 0,38 USD por mil en la de pago. Repetir 30 consultas no
  cambió ningún puntaje.
- **Al quitar documentos,** aceptó 32 consultas sin el esperado: 28 se responden con otro y 4 solo tratan el tema.

## Desvíos del plan

— ninguno

## Fuentes

- <https://aistudio.google.com/docs/decisions-api>, <https://aistudio.google.com/docs/models/gemini-decision-2> y
  <https://aistudio.google.com/docs/rate-limits>.
- Tipos y código de `@google/genai` 3.9.0: exige `apiVersion: 'v1beta'`, y el *timeout* y los reintentos van en el segundo argumento
  de `decisions.create`; en otro lugar se ignoran sin avisar.

## Queda abierto

- **Implementar la regla** (Fase 1): puerto y adaptador, perfil, motivo de "sin fuente", error si el modelo falla y
  `evaluation/retrieval` con las 60 consultas.
- **13 búsquedas por minuto** para toda la aplicación: definir en ese ítem qué ve el usuario al agotarse.
- **La segunda barrera sigue siendo necesaria:** la búsqueda puede aceptar un fragmento que trata el tema sin responder.
- La próxima decisión de este tipo necesita consultas nuevas.
