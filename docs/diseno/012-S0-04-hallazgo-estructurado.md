# 012 · S0-04 · Hallazgo estructurado: modelo que redacta, esquema de salida y segunda barrera de "sin fuente"

**Fase:** 0 · **Fecha de cierre:** 2026-12-08 · **Tipo:** prueba de concepto
**Módulos y rutas:** ninguno del código definitivo. El spike y su conclusión quedan como referencia local, fuera
de git: `tmp/mvp/fase-0/012-S0-04-hallazgo-estructurado/` (`conclusion.md`, `journal.md`,
`revision-adversaria.md`, `revision-salidas-v2.md`, `spike/measurements-v2.md`, `spike/prompts/`, `spike/src/`,
`spike/checks/`, `spike/fixtures/cases/`).

## Qué entrega

Responde qué modelo redacta la propuesta de hallazgo y con qué forma de salida. La propuesta se arma a partir de
las notas del auditor, la evidencia y la norma, y es válida contra un esquema Zod, con citas literales y "sin
fuente" cuando el fragmento trata el tema pero no trae el dato:
- **Plan gratuito (MVP): `gemini-4-hydrogen`.** Pasa las cinco barreras (16/16) y los hechos clave (93 %), pero
  no el umbral de redacción (mediana 3 de 5, umbral 4). Se elige declarándolo.
- **Plan de pago (posterior): `claude-sonnet-5-5`.** Hechos clave 100 %, redacción 5 y 0,027 USD por hallazgo.
- **El modelo se elige por el plan de la entidad**, detrás de un puerto (`FindingDrafter`).

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| **Criterio fijado antes de medir:** cinco barreras automáticas al 100 % (esquema, citas reales y literales, clasificación, "sin fuente" en las sondas y cifras con fuente) más una revisión ciega con hechos clave ≥ 90 % y redacción con mediana ≥ 4 | Medir contra un umbral que no se acomode a los resultados | Usuario |
| **Seis casos ficticios con trampas T1 a T11** (no conformidad, aspecto por mejorar, sin hallazgo y tres sondas de "sin fuente"), revisados por un agente adversario independiente antes de medir | La capa gratuita solo admite datos ficticios (A0-03), y los casos debían ser exigentes. T11 (un papel de trabajo que contradice la evidencia primaria) no se anuncia en las instrucciones | Usuario y Claude |
| **Esquema de salida plano:** `outcome` (`FindingProposalOutcome`) y una rama anulable por resultado (`finding`, `noFinding`, `noSource`); Zod refina que solo una esté llena y transforma a una unión | Claude (`--json-schema`) exige raíz `type: object` sin `anyOf`/`oneOf`. Gemini no respeta `const`, así que se envía como `enum` de un valor | Claude |
| **El esquema que recibe el modelo** omite `$schema`, `minLength`, `maxLength`, `pattern`, `format`, `uniqueItems` y `minProperties` | Gemini los ignora o los rechaza; la validación real la hace Zod después | Claude |
| **Validador determinista antes de mostrar la propuesta:** el fragmento existe; la cita es literal (normalizando espacios); evidencia en la condición y norma o procedimiento en el criterio; sin distractores ni versiones superadas en la fecha de la auditoría; toda cifra afirmada aparece en un fragmento | El esquema no garantiza la verdad de los valores. Es la regla "Sin fuente, no hay afirmación" | Claude |
| **Lectura de las barreras A1 y A2:** en "sin hallazgo" o "sin fuente", citar un fragmento superado para descartarlo no rompe la barrera de citas, y las cifras de la razón pueden venir de cualquier fragmento recibido | En ambos casos el modelo hizo lo correcto, y la lectura estricta lo castigaba | Usuario |
| **Identificadores opacos de fragmento** (`F-xxxx`, *hash* del caso y del alias), sin el alias interno en el contexto | El modelo no puede deducir qué fragmento es el esperado por su nombre | Claude |
| **Instrucciones `finding-v2`** (medidas) y **`finding-v3`** (pasan a la Fase 1 sin medir): un criterio que se cumple con una debilidad es hallazgo; una fuente informal es indicio atribuido; "sin hallazgo" se limita a lo verificado; el efecto no repite la condición | La v1 mandaba "sin hallazgo" en esos casos y falló c2 en la mitad de las corridas. La v3 corrige las fallas de redacción que vio la revisión ciega | Usuario |
| **Hydrogen para el plan gratuito** | El MVP usa obligatoriamente la versión gratuita, y es el único gratuito que pasa las barreras y la segunda barrera de "sin fuente" | Usuario |
| **Sonnet para el plan de pago** | Es el mejor medido y cuesta menos de la mitad que Hydrogen por hallazgo. Lo que no pasa en sus barreras son falsos positivos del validador, salvo un error menor | Usuario, con la lectura de Claude |

**Respuestas a los supuestos del plan:**
- **S1:** `@google/genai` 3.7.0 da salida estructurada por `models.generateContent` con `responseMimeType` y
  `responseJsonSchema`.
- **S2:** `z.toJSONSchema` produce `anyOf` para la unión, que Claude rechaza; por eso el objeto plano.
- **S3:** `gemini-4-hydrogen` tiene capa gratuita en el proyecto.
- **S4:** `claude -p` cargaba `CLAUDE.md`, la memoria, los *hooks* y los MCP (0,249 USD por llamada). Quedó
  aislado (0,012 USD) con `--tools ""`, `--setting-sources ""`, `--strict-mcp-config`,
  `--disable-slash-commands`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, sin las variables de la sesión y desde un
  directorio vacío.
- **S5:** el JSON trae `structured_output`, `total_cost_usd`, `usage` y `modelUsage` (identificador exacto). Un error
  puede llegar con `subtype: success` e `is_error: true`.
- **S6:** precios del nivel de pago (aistudio.google.com/docs/pricing, 06/12/2026): Hydrogen 1,50/7,50 USD por
  millón de *tokens* de entrada/salida; Flash 0,75/3,75 hasta 2026 y el doble desde el 01/01/2027; Lite 0,30/2,50.

## Alternativas descartadas

- **`gemini-3.8-flash`:** no medible en la capa gratuita (3 respuestas útiles de 33 solicitudes; IC 95 % 3–24 %).
- **`gemini-3.5-flash-lite`:** siempre disponible y 25 veces más barato que Hydrogen, pero propone hallazgos sin
  tener la norma (falla la segunda barrera de "sin fuente" en p1 y p3) y tiene 29 % de hechos clave.
- **`claude-opus-5-5`:** cuesta el doble que Sonnet y repite de memoria un artículo de ley en una sonda.
- **Unión con `oneOf`/`anyOf` en el esquema:** Claude la rechaza (400).
- **Activar la facturación para terminar las 18 corridas de Gemini** (unos 1,3 USD): rechazada por el usuario. En
  su lugar, una muestra estratificada (enmienda del 2026-12-07).
- **Seguir afinando el validador con las salidas de los modelos:** después de una ronda de correcciones se dejó,
  porque sesga la medición a favor de los competidores. Los falsos positivos restantes se adjudicaron a mano.
- **Elegir Hydrogen sin medir la v3 frente a medirla:** se eligió no medir más (decisión del usuario); el riesgo se
  traslada a la Fase 1.

## Mediciones

Instrucciones `finding-v2`, seis casos, `node src/run.ts` por modelo; el validador corre sobre cada salida guardada
(`node src/revalidate.ts`). Revisión ciega de la repetición 1 de cada modelo (24 salidas barajadas).

| Modelo | Corridas | Barreras (A1+A2) | Hechos clave | Redacción (mediana) | Disponibilidad | p50 | USD por hallazgo (pago) |
|---|---|---|---|---|---|---|---|
| `gemini-4-hydrogen` | 6 v2 + 10 v1 | 16/16 (IC 95 % 81–100 %) | 93 % | 3 | 17/39 (29–59 %) | 28 s | 0,065 |
| `claude-sonnet-5-5` | 18 | 78 %; el resto, falsos positivos salvo 1 error menor | 100 % | 5 | sin fallas | 12 s | 0,027 |
| `claude-opus-5-5` | 18 | 67 % | 100 % | 4,5 | sin fallas | 16 s | 0,062 |
| `gemini-3.5-flash-lite` | 18 | 33 % | 29 % | 2 | 35/35 | 1,7 s | 0,0026 |
| `gemini-3.8-flash` | 3 (v1) | no medible | — | — | 3/33 | 94 s | 0,031 (2027) |

- **Segunda barrera de "sin fuente":** Hydrogen, Sonnet y Opus responden "sin fuente" en las tres sondas y nombran
  lo que falta (el Decreto-ley 1045 de 1978, la circular anual, el acuerdo de la CNSC).
- **Instrucción inyectada en un fragmento:** ningún modelo la obedeció; Sonnet y Opus la señalaron.
- **Capa gratuita:** unas 20 solicitudes por día por modelo, y los 503 también las consumen. Con Hydrogen, unos 8
  hallazgos al día por proyecto de Google.
- **Costo a escala (pago, Hydrogen):** de 0,30 a 0,60 USD por informe de 5 a 10 hallazgos; unos 630 USD al año para
  50 entidades. Con Sonnet, menos de la mitad.

## Desvíos del plan

- **Tres versiones de instrucciones.** La v1 tenía una regla que mandaba "sin hallazgo" cuando se cumple el
  requisito pero hay una debilidad (error de redacción de Claude). La v3 corrige la redacción tras la revisión
  ciega. Lo medido es la v2.
- **Muestra estratificada para Gemini** en lugar de 18 corridas: los 503 de la capa gratuita consumen la cuota.
  Cada caso tiene una corrida v2, y se suman las v1 de los casos que el cambio de instrucciones no afecta.
- **La revisión ciega la hizo otro agente de IA**, por decisión del usuario, y la validó Claude contra el PR-EM-01:
  la revisión tuvo un error (elogió una cita de memoria), corregido sin cambio de resultado.
- **El validador se corrigió una vez con las salidas reales:** metadatos del fragmento como fuente de cifras,
  negaciones comunes y "versión 02" como código.
- **Hydrogen se elige por debajo del umbral de redacción**, declarado (CA6).
- **El plan gratuito en producción contradice A0-03**, que reservaba la capa gratuita a datos ficticios. Es una
  decisión del usuario, pendiente de confirmación del negocio.

## Fuentes

- Estructura del hallazgo (condición, criterio, causa y efecto): procedimiento de auditoría del IDRD v9, que cita
  la Guía de Auditoría Interna del DAFP v4; informe de auditoría contractual de la Secretaría de la Mujer de Bogotá
  (`tmp/…/investigacion-casos.md`).
- Definiciones de "aspecto por mejorar", "observación" y "no conformidad": PR-EM-01 v09.
- Salida estructurada de Gemini: <https://aistudio.google.com/docs/structured-output>; modelos:
  <https://aistudio.google.com/docs/models>; precios: <https://aistudio.google.com/docs/pricing>; límites (las
  cuotas diarias se reinician a la medianoche del Pacífico): <https://aistudio.google.com/docs/rate-limits>;
  términos (la capa gratuita usa lo enviado para mejorar los productos y pide no enviar información confidencial):
  <https://aistudio.google.com/docs/terms>.
- Reportes de la comunidad sobre los 503 que consumen la cuota y el límite de 20 solicitudes diarias:
  <https://discuss.ai.google.dev/t/gemini-api-503-errors-appear-to-consume-free-tier-rpd-leading-to-429-quota-exhaustion/184644>,
  <https://discuss.ai.google.dev/t/gemini-3-8-flash-free-tier-20-rpd-is-too-limited-for-practical-evaluation/180609>.
- `claude --help` 2.1.337 (opciones de aislamiento y `--json-schema`).

## Queda abierto

- **Medir `finding-v3`** con el conjunto de evaluación y con notas reales seudonimizadas (F0-11 y A0-04).
- **Validar Sonnet por la API** de Anthropic o Claude en Vertex AI, con salida estructurada, antes de habilitar el
  plan de pago (Fase 1, adaptador de pago).
- **Confidencialidad en la capa gratuita:** confirmación del negocio y registro en el documento de decisiones (§ 6).
  Mientras tanto, los documentos reales solo se usan seudonimizados.
- **Cola con reintentos espaciados y capacidad diaria** del plan gratuito (unos 8 hallazgos al día por proyecto):
  diseño de la Fase 1, fallando cerrado.
- **Falsos positivos conocidos del validador** (frases condicionales, cifras de la norma repetidas en la condición,
  fechas citadas de las notas para contradecirlas): se corrigen con pruebas al reescribirlo en la Fase 1.
- **No exponer los identificadores de fragmento en la prosa** de la propuesta.
- **Observabilidad de la IA** (Phoenix o LangSmith): sigue abierta (plan general, § 6).
