# Conjunto de consultas del corpus normativo

`corpus-queries.json` mide la búsqueda unificada de `modules/regulations` (corpus normativo nacional, con la
Guía del DAFP desde F0-14, más los documentos de una entidad: PR-EM y estatuto de auditoría) y calibra el umbral de "sin fuente" del perfil de
búsqueda (`CorpusRetrievalProfile`). El método y la barra de
calidad vienen de S0-03 (`docs/diseno/011-S0-03-rag-citas.md`); el uso con el corpus nuevo, de F0-10
(`docs/diseno/014-F0-10-corpus-normativo.md`); los documentos de la entidad, de F0-13
(`docs/diseno/016-F0-13-documentos-entidad-normas.md`); la Guía, de F0-14 (`docs/diseno/018-F0-14-guia-dafp-corpus.md`).

## Formato

Un arreglo de consultas:

| Campo | Qué es |
|---|---|
| `id` | Único. `E` exactas, `S` por significado, `N` sin respuesta |
| `type` | `exact` (una referencia que resuelve el lector: norma y artículo, o "actividad «…»" de un PR-EM), `semantic` (pregunta en lenguaje natural) o `no-answer` (el corpus no la responde) |
| `group` | `calibration` (fija el umbral) o `validation` (mide CA10). Mitad y mitad por tipo |
| `text` | La consulta, tal como la escribiría un auditor |
| `expected` | Citas que la responden. De una norma: `document` (código, p. ej. `DEC-1083-2015`), `article` y, si aplica, `literal` o `numeral`. De un documento de la entidad o de la Guía: `document` (`PR-EM-01`, `EST-AUD-INT`, `GUIA-AUD-DAFP`) y `section`, el comienzo del camino de la sección (`5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»`), copiado tal como sale, con sus caracteres raros de origen (`PROPÓSlTO`). Vale cualquiera de ellas. Vacío en `no-answer` |
| `reason` | Por qué esas citas, con el texto que lo respalda |

Las respuestas se identifican **por cita**, nunca por id de fragmento: el conjunto sobrevive a una nueva
ingesta. Un artículo sin literal acierta con cualquier fragmento de ese artículo; con literal o numeral,
solo con ese. Una sección acierta con ella misma y con sus subsecciones, nunca con una hermana que empiece
igual (`Actividad 8` no es `Actividad 80`): por eso se cita la sección que responde y no su numeral padre. Un artículo que una norma modificatoria adiciona o modifica en el 1083 se cita como artículo
del 1083.

Texto público o de la entidad, sin datos personales.

## Calibrar y medir

Con el corpus ingerido y aprobado:

Desde F0-13 se mide **siempre con la entidad de validación** (`--entity`), que tiene registrados PR-EM-01 v09,
PR-EM-09 v05, PR-EM-10 v06 y `EST-AUD-INT` v2. Sin ella, las citas de documentos de la entidad no tienen fuente
y la medición no sirve.

```
pnpm evaluation:retrieval --entity <uuid>        # este archivo, fecha de hoy, con los documentos de esa entidad
pnpm evaluation:retrieval                        # solo el corpus nacional (no vale para este conjunto)
pnpm evaluation:retrieval --as-of 2026-12-09     # otra fecha de vigencia
pnpm evaluation:retrieval --out tmp/eval/retrieval.json   # además, el reporte en JSON (fuera de git)
```

1. Busca cada consulta **sin umbral** (k = 5), con el lector de referencias activo.
2. Umbral `keep-answered`: el más alto que conserva todas las consultas de calibración con respuesta que el
   lector de referencias no resolvió (mínima similitud − 0,002, truncada a tres decimales).
3. Con ese umbral mide el grupo de validación. **CA10:** exactas en primer lugar = 100 %, por significado
   *recall@5* ≥ 90 % y sin respuesta rechazadas = 100 %. Sale con 0 si se cumple, con 1 si no o si una
   búsqueda falla, y con 2 si el archivo de consultas o los argumentos son inválidos.

La lógica es la suite `retrieval` del paquete (`evaluation/src/retrieval/`); `apps/api/scripts/evaluate.ts`
solo conecta la búsqueda del corpus como `RetrievalSubject`. El comando no cambia el código: el umbral calibrado se fija a mano en
`modules/regulations/application/retrieval-profile.ts`, con su fecha y un id de perfil nuevo.

## Cuándo recalibrar

Al cambiar el modelo de *embeddings* o sus dimensiones, la fragmentación, la estrategia de búsqueda o el
corpus de manera sustancial (una norma nueva). Una consulta nueva se agrega con su cita verificada contra el
texto vigente, en el grupo que equilibre la mitad, y se revisa antes de medir.
