# 015 · F0-11 · Ejecutor del conjunto de evaluación

**Fase:** 0 · **Fecha de cierre:** 2026-12-10 · **Tipo:** feature
**Módulos y rutas:** `evaluation/` (paquete `@app/evaluation`: `src/retrieval/`, `src/findings/`, `src/report.ts`,
`retrieval/corpus-queries.json`, `findings/cases/`), `modules/audits/domain/finding-proposal.ts`,
`modules/audits/application/ports.ts` (`FindingDrafter`), `apps/api/scripts/evaluate.ts`
(`pnpm evaluation:retrieval`, `pnpm evaluation:findings`), `.dependency-cruiser.cjs`

## Qué entrega

Un ejecutor del conjunto de evaluación para el equipo que desarrolla, con dos suites. **`retrieval`** absorbe
`regulations:calibrate`: calibra el umbral de "sin fuente" y verifica CA10, con salida idéntica sobre el mismo
corpus. **`findings`** trae 12 casos versionados (6 de S0-04 y 6 nuevos) y un calificador determinista que corre
contra el puerto `FindingDrafter`. Hoy usa un adaptador de *replay* de salidas guardadas; el redactor real se
conecta en la Fase 1 sin tocar el ejecutor. Verificado: la salida de búsqueda no cambió (`diff` vacío) y el
*replay* de las salidas de S0-04 coincide con el veredicto del spike en los 12 pares.

## Decisiones

| Decisión | Motivo | Quién |
|---|---|---|
| Los hallazgos corren contra el puerto `FindingDrafter` (`modules/audits/application`) con un `ReplayFindingDrafter` | El ejecutor no depende del proveedor; la Fase 1 solo agrega el adaptador real | Usuario |
| Hechos clave calificados con patrones (`anyOf`), más la propuesta completa y su *hash* en el reporte JSON para la revisión humana. Sin juez de IA | Determinista, gratis y repetible | Usuario |
| Casos: los 6 de S0-04 migrados y 6 nuevos derivados de los informes de referencia, con entidad, personas y documentos ficticios | Decisiones § 9; ningún nombre de persona en git | Usuario |
| `evaluation/` es el paquete `@app/evaluation`: importa solo `application` y `contracts` y nada lo importa (`evaluation-public-entries`, `no-evaluation-inward`). El comando vive en `apps/api/scripts/evaluate.ts` | Solo la raíz de composición arma infraestructura | Usuario |
| `regulations:calibrate` y `corpus-calibration.ts` se borran con sus pruebas, después de comprobar que la salida es la misma | Instrucción de la fila F0-11 del índice | Índice de la fase |
| `findings` no tiene umbrales de aprobación: sale con 0 si produjo el reporte | El plan general los fija en la Fase 1, después de la línea base | Claude |
| El calificador es el validador de S0-04 sin la barrera de cifras, con la lectura A1 siempre activa (en "sin hallazgo" o "sin fuente" se puede citar un fragmento para descartarlo) | La barrera de cifras es parte del validador del producto (Fase 1, registro 012) | Claude |
| Casos autocontenidos: los fragmentos van en línea, con `copiedFrom` hacia el corpus | La suite corre sin base ni clave, y el *replay* es repetible | Claude |
| `criteria` es obligatorio en la entrada y `notes` admite `null` | Decisiones § 9: la entrada es criterio, notas y evidencia; las notas son opcionales | Claude |
| Los patrones de los hechos clave se escriben antes de mirar cualquier salida. Un patrón se corrige solo si el hecho está en la salida y la revisión ciega lo confirma | Lección de S0-04: no afinar el calificador con las salidas | Claude |
| Los hechos clave se buscan en la prosa (sin tildes ni mayúsculas), no en las citas literales | Copiar la evidencia no es afirmar el hecho | Claude |
| El nombre del archivo de un caso es su id (*slug*); el *replay* lee `<dir>/<id>.json` y asocia la solicitud por su conjunto de fragmentos | El puerto no recibe el id (el redactor real no lo tiene); el sistema de archivos garantiza que no haya ids repetidos | Claude |
| Ids de fragmento opacos (`F-` y 4 caracteres hexadecimales del SHA-256 de `<caso>:<alias>`), ordenados por ese *hash* | Un alias interno le diría al modelo cuál es el fragmento esperado (S0-04) | Claude |
| `forbiddenClaims` sigue evaluándose sobre el texto con tildes, como en S0-04, y está documentado en la guía | Cambiarlo rompería la equivalencia con el spike (CA5) | Claude, por la revisión adversaria |

## Alternativas descartadas

- **Juez de IA para los hechos clave:** costo y no determinismo; la concordancia con la revisión humana ya es
  alta.
- **Buscar los hechos clave también en las citas:** premiaría copiar la evidencia.
- **Que la suite lea los fragmentos de la base:** la haría depender del corpus y de la red, y el *replay* dejaría
  de ser repetible.
- **Dejar `calibrate` como alias:** dos comandos para lo mismo; la fila del índice pedía borrarlo.
- **Consultar las normas en el sitio del Senado para los casos nuevos:** la consulta falló dos veces por tiempo de
  espera. Los criterios son procedimientos ficticios de la entidad y las normas, copias literales del corpus
  aprobado.

## Mediciones

- **CA1:** `pnpm -s evaluation:retrieval` frente a `pnpm -s regulations:calibrate` del mismo día. `diff` vacío y
  salida 0 en ambos: umbral 0,748; exactas 10/10; semánticas 12/12; sin respuesta 8/8; margen 0,704 / 0,756;
  CA10 cumplido.
- **CA5, veredicto:** *replay* de la repetición 1 de `finding-v2` de Gemini 4 Hydrogen y de Sonnet (S0-04). El
  calificador coincide con el veredicto adjudicado del spike, sin la barrera de cifras, en los 12 pares: Sonnet c1
  `wrong_kind`, Sonnet p2 `forbidden_claim`, el resto limpio.
- **CA5, hechos clave:** concordancia con la revisión ciega de S0-04 de 27/28. Antes había sido 26/28; se corrigió
  un patrón de c2 que no reconocía "no existe un consolidado ni un análisis". La discrepancia que queda es Sonnet
  c3: no nombra el artículo, y el patrón lo exige a propósito.
- **Gate:** `pnpm check` en verde (ver el reporte de la feature).

## Desvíos del plan

- El reporte de búsqueda es una unión de dos estados, `rejected | measured`: un rechazo corta la corrida, como en
  `calibrate`.
- Se agregaron al glosario `ProposalSection` y `FindingDraftChunkKind`.
- El id del caso es un *slug* y el *replay* rechaza al construirse un id que se salga del directorio.
- `normCited` y `evidenceCited` valen `null` cuando el caso no espera esas citas (sondas) y no cuentan en el total.
- La prueba de integración usa un código de ley fijo (`LEY-801-1993`): el *embedder* falso hace que el orden
  dependa del número de la ley, y derivarlo del `pid` volvía la prueba inestable.
- La revisión adversaria cambió los seis casos nuevos; el detalle está en "Queda abierto" y en la carpeta de la
  feature. Lo principal:
  - c5 se rehízo: el conteo de sitios no cuadraba y la no conformidad no tenía base temporal;
  - c9 acepta también `potential_nonconformity`;
  - en c8, la trampa del SIMAT anterior pasó a afirmación prohibida, porque `forbiddenChunkIds` no aplica en "sin
    hallazgo";
  - se quitaron los identificadores reales copiados de los informes: contratos, circular, indicador, código de
    procedimiento, barrios y coordenadas.

## Fuentes

- `docs/diseno/011-S0-03-rag-citas.md` (método de calibración y CA10) y `014-F0-10-corpus-normativo.md`.
- `docs/diseno/012-S0-04-hallazgo-estructurado.md` (validador, lectura A1, guarda de negación, revisión ciega).
- `../documentos/decisiones_mvp_copiloto_auditor.md` § 9 (conjunto de evaluación) y PR-EM-01 v09 / PR-EM-10 v06
  (definiciones de los tipos de hallazgo).
- Informes de referencia FO-EM-05 de `../documentos/`: Dirección Administrativa, NTC 5854, Adquisiciones y PAE.
- Zod 4.6.7 (`exactOptional`), dependency-cruiser y Vitest (proyectos `unit` e `integration`).
- Evidencia local (fuera de git): `tmp/mvp/fase-0/015-F0-11-ejecutor-evaluacion/validation/`.

## Queda abierto

- **Adaptador real de `FindingDrafter`** (Gemini con `finding-v3`) y su cola con reintentos: Fase 1, entregable 5.
- **Umbrales de aprobación de `findings`:** se fijan en el plan de la Fase 1, después de la línea base con el
  redactor real.
- **Validador del producto** (cifras con fuente): Fase 1.
- **`selectedRegulations` no viaja todavía en `FindingDraftRequest`:** entra cuando el redactor real busque en el
  corpus (Fase 1).
- **Afirmaciones prohibidas estrictas:** algunas, en c4, c5 y c9, también saltan en frases que las descartan sin
  una palabra de guarda. Se revisan con la línea base de la Fase 1.
