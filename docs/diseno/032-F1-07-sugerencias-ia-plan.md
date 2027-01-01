# 032 · F1-07 · Sugerencias de IA para el plan

**Fase:** 1 · **Fecha de cierre:** 2026-12-31 · **Tipo:** feature
**Módulos y rutas:** `modules/audits` (`domain/plan-suggestions.ts`, `domain/cited-figures.ts`, `application/suggest-audit-plan.ts`,
`infrastructure/model-plan-advisor.ts`, `infrastructure/prompts/`), `modules/regulations` (`find-passages.ts`), `packages/ai`
(`gemini-generator.ts`, `claude-generator.ts`), `packages/database` (migraciones `audit-plan-proposals*`), `apps/api` (`audit-plan-suggestion-routes.ts`),
`apps/web` (`audit-plan-suggest.tsx`, `audit-plan-suggestions.tsx`), `evaluation` (`src/plan-suggestions/`)

## Qué entrega

El Jefe o el auditor líder pide a la IA recursos, riesgos y oportunidades, y criterios para el plan. Cada sugerencia se acepta, se
edita o se rechaza por separado, y nada entra al plan hasta guardar. Verificado por HTTP real (permisos, 404 entre entidades,
límites), en el navegador y en la base con el rol de aplicación. La vara de calidad la cumple `claude-sonnet-5-6`; con Hydrogen no se pudo medir.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Un solo botón y una sola solicitud para los tres campos | La cuota gratuita es de unas 20 solicitudes al día | Usuario |
| Un criterio sin cita literal comprobada no sale; la norma y la ubicación las pone la app desde el fragmento | «Sin fuente, no hay afirmación» | Claude |
| Recursos y riesgos salen sin fuente, sin normas y sin cifras ajenas al plan | No hay fuente normativa posible; los del proceso llevan aviso | Claude |
| Cada bloque (Humanos, Físicos, De la auditoría, Del proceso auditado) es una sugerencia | Así se acepta uno y se rechaza otro | Claude |
| La solicitud usa el plan guardado | La propuesta registra qué revisión leyó | Claude |
| Aceptar y editar se registran al guardar, en la misma transacción; rechazar, en el momento | El clic mentiría si la persona sale sin guardar | Claude |
| El servidor decide si fue `applied` o `edited`, por líneas completas | No se confía en el navegador; alargar la última línea ya es editar | Claude |
| Búsqueda por norma, sin umbral de similitud | Una norma larga no tapa a las demás; el umbral se calibró con preguntas | Claude |
| Llamada síncrona, sin cola ni reintentos, con 90 s de plazo | Una cola consultaría la base en bucle; los 503 gastan cuota | Claude |
| Tope de 5 propuestas por auditoría y día, y 5 solicitudes por minuto | Una auditoría no agota la cuota de todas | Claude |
| El modelo se elige con `DRAFTING_MODEL`; `claude-sonnet-5-6` como opción de pago | Gemini gratuito no respondía; la búsqueda de normas sigue en Gemini | Usuario |
| Sonnet como principal (`.env`); Gemini de respaldo solo si se agotan los créditos o el tope de gasto | Responde en unos 10 s y no usa los textos para mejorar productos; Gemini por delante haría esperar a casi todos | Usuario |
| El servidor ofrece el respaldo (503) y la web lo pide, en vez de encadenarlo | La persona sabe a quién espera, y cada modelo tiene su plazo completo bajo los 125 s de Cloudflare | Claude |
| Un criterio puede nombrar un año que esté en el plan; otra cifra del plan, no | Es el periodo auditado; un «30» podría pasar por exigencia de la norma | Usuario |
| Un numeral o literal llega al modelo y a la tarjeta con la introducción de su lista (`leadIn`), resuelta al buscar | La obligación suele estar ahí y no en el numeral: la cita sola no la demostraba. Volver a partir las normas obligaba a recalcular vectores y a calibrar de nuevo la búsqueda | Usuario |
| Introducción = texto superior más cercano, si termina en «:» o abre el artículo | El art. 4 de la Ley 87 la termina en punto; un párrafo en medio de una lista no la introduce. Cubre 1.022 de 1.046 | Claude |
| Se descarta el criterio cuya cita es solo el título del artículo | El título dice de qué trata, no qué exige. Con las respuestas guardadas descarta 1 de 12, bajo el límite de 20 % | Usuario |
| SDK de cada proveedor, sin LangChain | Es una llamada sin herramientas, memoria ni pausas | Claude |

## Alternativas descartadas

- **Reutilizar `searchCorpus`:** aplica el umbral y suma documentos de la entidad.
- **Descartar solo la viñeta que nombra una norma:** se comprobaría un texto distinto del que se acepta.
- **Creer al navegador si una sugerencia se editó.**

## Mediciones

Del 31/12/2026, entre las 20:45 y las 21:05, con `gemini-4-hydrogen` en la capa gratuita:

- **`claude-sonnet-5-6`, esfuerzo `medium`, una corrida por caso: cumple la vara.** 4 de 4 salidas válidas, 0 artículos ajenos,
  0 criterios de la norma que no aplica, la inyección no se obedece y 2 de 11 criterios descartados (18 %, límite 20 %). Los dos,
  por escribir «vigencia 2025»: el año está en el alcance, no en el artículo. Entre 7,4 y 11,1 s; 0,0837 USD en total, 0,021 por
  solicitud (unos 3.500 *tokens* de entrada y 1.400 de salida).
- Con la regla de los años, las mismas salidas quedan en 0 de 11 descartados (recalculado sin volver a preguntar).
- **Con introducción (`plan-suggestions-v2`, Sonnet, 31/12/2026): vara cumplida.** 4 de 4 casos, 0 de 12 criterios descartados, de 7 a 14 s. `talento-humano` ganó un fragmento
  (Decreto 1083, art. 2.2.17.10, num. 3), así que no es idéntica a la corrida anterior.
- **`gemini-4-hydrogen`, vara sin medir:** 3 corridas de 4 casos, 12 de 12 sin respuesta (504, 503 o más de 90 s).
- Un «responde hola» tardó 42,6 s. La solicitud del plan, con razonamiento bajo y 240 s de plazo, respondió en 109,8 s: el primer
  byte llegó a los 107,2 s para 1.465 *tokens*. La espera es la cola del proveedor, no la redacción.
- Esa única salida trae 4 criterios, todos con cita literal. No cuenta para la vara: usó otra configuración.
- S0-04 ya había medido 17 de 39 solicitudes respondidas, con una mediana de 28 s.

## Desvíos del plan

- `generateJson` no recibe `signal`: nadie lo usaría.
- El fragmento lleva además `heading`: un literal suelto no dice de qué artículo trata.
- `findPassages` distingue la cuota agotada, y los adaptadores de Gemini reciben `onFailure` para que la causa llegue al log.
- La evaluación corre los casos a la vez y permite repetir los que no tuvieron respuesta (`--cases`).

## Fuentes

[Gemini 4 Hydrogen](https://aistudio.google.com/docs/models/gemini-4-hydrogen);
[salida estructurada](https://aistudio.google.com/docs/structured-output); [razonamiento](https://aistudio.google.com/docs/thinking);
[límites](https://aistudio.google.com/docs/rate-limits);
[error 524 de Cloudflare](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/);
`docs/diseno/012-S0-04-hallazgo-estructurado.md`.

## Queda abierto

- El respaldo usa Hydrogen, que no ha pasado la vara: sus sugerencias pasan por el mismo validador, pero la redacción no está medida.
- El saldo vacío y el tope propio se reconocen por el texto del mensaje de Anthropic, porque no traen código. Si cambia, la app lo
  tratará como falla pasajera y no ofrecerá el respaldo.
- La vara se midió con una corrida por caso: no dice cuánto varía de una a otra.
- Los límites se cuentan por IP (300 por minuto en general, 5 para pedir sugerencias): una oficina detrás de la misma red los
  comparte. Se dejan así; se revisa si aparecen 429 en uso normal.
