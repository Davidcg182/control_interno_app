# Conjunto de evaluación (`@app/evaluation`)

Dice si la IA mejora o empeora antes de cada entrega. Es una herramienta del equipo que desarrolla, no del
auditor: no tiene datos en la base ni se despliega. El porqué: `docs/diseno/015-F0-11-ejecutor-evaluacion.md`.

## Suites

| Suite | Qué mide | Datos | Comando |
|---|---|---|---|
| `retrieval` | La búsqueda del corpus normativo: calibra el umbral de "sin fuente" y verifica CA10 | `retrieval/corpus-queries.json` ([guía](retrieval/README.md)) | `pnpm evaluation:retrieval` |
| `findings` | Las propuestas de hallazgo del redactor (`FindingDrafter`): resultado, clasificación, citas, hechos clave y afirmaciones prohibidas | `findings/cases/*.json` ([guía](findings/README.md)) | `pnpm evaluation:findings --replay <dir>` |
| `plan-suggestions` | Las sugerencias del plan con el modelo real: artículos ajenos, artículos esperados, normas que no aplican, instrucciones inyectadas y criterios descartados | `plan-suggestions/cases.json` | `pnpm evaluation:plan --live` |

Con `--out <archivo>` cada comando escribe además el `EvalReport` en JSON; si va a `tmp/`, queda fuera de git.

## Cuándo se corre

- **Antes de cada entrega** que toque la IA: instrucciones, modelo, fragmentación o búsqueda.
- **`retrieval`**, además, al cambiar el modelo de *embeddings*, el corpus o la estrategia de búsqueda. Necesita
  el corpus ingerido y aprobado y la clave de Gemini (`.env`).
- **`findings`** hoy corre solo sobre salidas guardadas (*replay*): no toca la base ni la red. El redactor real
  se conecta en la Fase 1, sin cambiar el ejecutor.
- **`plan-suggestions`** gasta una solicitud por caso de la cuota diaria de Gemini (unas 20), por eso exige `--live`.
  Un caso sin respuesta (503, 504) no es un veredicto: se repite solo ese con `--cases <id,id>`.
- En `pnpm check` corren las pruebas del paquete y la validación de los archivos de casos
  (`findings/cases.test.ts`), no la medición.

## Estructura y límites

```
src/retrieval/   query-set, calibration (keep-answered y CA10), run-retrieval (RetrievalSubject)
src/findings/    eval-case (esquema y solicitud), score-case (calificador), replay-finding-drafter, run-findings
src/plan-suggestions/  plan-case (esquema), run-plan-suggestions (vara y ejecutor)
src/report.ts    EvalReport y líneas de consola
```

- Importa solo `application` y `contracts` de los módulos (como la API) y nunca `apps/`; ningún módulo ni
  paquete lo importa (`evaluation-public-entries` y `no-evaluation-inward` en `pnpm boundaries`).
- El comando vive en `apps/api/scripts/evaluate.ts` porque solo la raíz de composición arma infraestructura.
- Sin umbrales de aprobación para `findings` hasta la línea base de la Fase 1: el comando sale con 0 si produjo
  el reporte.
