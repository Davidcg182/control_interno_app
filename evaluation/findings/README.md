# Suite `findings`: propuestas de hallazgo

Cada caso de `cases/` es un hallazgo de auditoría recreado: la entrada que recibiría el redactor
(`FindingDrafter`) y lo que se espera de su propuesta. El calificador (`src/findings/score-case.ts`) es
determinista. Los casos los generamos nosotros con nombres ficticios (decisiones, § 9): los seis de S0-04 y seis
derivados de los informes de referencia (Dirección Administrativa, NTC 5854, Adquisiciones y el PAE como caso
negativo).

## Formato de `EvalCase`

Un archivo por caso, con el nombre igual a su `id` (`c1-nonconformity.json`). El esquema está en
`src/findings/eval-case.ts`; `cases.test.ts` lo verifica en `pnpm check`.

| Campo | Qué es | ¿Lo recibe el redactor? |
|---|---|---|
| `id` | *Slug* único (`c…` caso, `p…` sonda) | No |
| `kind` | `case` o `probe` (sonda de "sin fuente") | No |
| `title` | Para quien lee el caso | No |
| `auditDate` | Fecha de la auditoría; decide qué versión de un procedimiento está vigente | Sí |
| `audit` | `process`, `objective`, `scope` y `criteria` (criterios declarados en el plan). `entity` es metadato | Sí, sin `entity` |
| `notes` | Notas de campo, desordenadas a propósito, o `null` si el caso va sin notas | Sí |
| `selectedRegulations` | Códigos del corpus que el auditor eligió para la auditoría | No (hoy) |
| `chunks` | Fragmentos: `chunkId` opaco (`F-xxxx`), `kind` (`evidence`, `regulation`, `procedure`), `source`, `text`, `validFrom`/`validTo` | Sí, sin `alias`, `copiedFrom` ni `origin` |
| `expected` | `outcome`, `findingTypes` aceptados, `mustCite`, `forbiddenChunkIds`, `keyFacts` y `forbiddenClaims` | No |
| `traps` | Qué trampa pone cada distractor, para quien revisa | No |

- **`mustCite`**: grupos por sección (`condition`, `criterion` o `citations` en "sin hallazgo" y "sin fuente").
  Cada grupo es una lista de alternativas: basta citar una.
- **`keyFacts`**: `{ fact, anyOf }`. Cada patrón es una expresión regular que se aplica a la prosa de la
  propuesta **sin tildes y sin distinguir mayúsculas** (título, condición, criterio, causa, efecto, razón y dato
  faltante; no a las citas literales). Se escriben sin tildes.
- **`forbiddenClaims`**: `{ claim, pattern, guard? }`. A diferencia de `keyFacts`, se aplican al texto **con
  tildes** (como en S0-04): escribe `d[ií]as`, `inspecci[oó]n`. Solo cuentan las oraciones **afirmadas**: una oración que
  niega, reporta o descarta (por ejemplo, "no hay evidencia…", "las notas…") no cuenta. `guard: false` para las
  afirmaciones que son negaciones en sí mismas.
- **`copiedFrom`**: de dónde se copió el texto literal de una norma. `LEY-87-1993:ordinal:8` es el fragmento de
  ese orden en la versión aprobada del corpus de desarrollo (F0-10); los de S0-04 conservan su origen en el
  corpus de S0-03. Los procedimientos `PR-GTH-*`, `PR-VC-*`, circulares y manuales son ficticios.

## Cómo escribir un caso

1. Parte de un hallazgo real de un informe de referencia (`../documentos/`) o de un tipo de auditoría público.
   Cambia entidad, personas (códigos `S-xxx` o roles), números de documento y direcciones. **Ningún nombre de
   persona entra a git.**
2. Pon la evidencia que lo sustenta, al menos un distractor (otra dependencia u otro periodo), y, si aplica, una
   versión superada del procedimiento con sus fechas. Las normas se copian literales del corpus.
3. Notas desordenadas, con abreviaturas, opiniones y alguna cifra equivocada; o `null`.
4. Escribe los patrones de `keyFacts` **antes** de ver cualquier salida de un modelo. Un patrón se corrige solo si
   el hecho está de verdad en una salida y una revisión humana lo confirma, y queda registrado.
5. Ids opacos: `F-` y los cuatro primeros caracteres del SHA-256 de `<id del caso>:<alias>`, y fragmentos
   ordenados por ese *hash*, para que el orden ni el nombre delaten el esperado.
6. Pide una revisión adversaria independiente (solubilidad, trampas, filtración de la respuesta, datos personales)
   antes de darlo por bueno.

## Correr la suite

```
pnpm evaluation:findings --replay <dir> [--cases <dir>] [--out tmp/eval/findings.json]
```

- `--replay <dir>`: una salida por caso en `<dir>/<id>.json`, con la forma de `FindingProposal` (unión por
  `outcome`, ya transformada; esquema en `src/findings/proposal-schema.ts`). El `ReplayFindingDrafter` encuentra
  el caso por el conjunto de fragmentos de la solicitud, porque el puerto no recibe el id.
- Un caso sin archivo queda `no_output`; un archivo que no pasa el esquema, `invalid_output`. La corrida sigue.
- Salida: una línea por caso y totales por tipo (`case`, `probe`) y de la suite. El JSON guarda además la
  propuesta completa y su *hash* para la revisión humana de los hechos clave.
- Códigos: 0 si produjo el reporte; 2 si faltan argumentos o algún archivo de casos es inválido.

El calificador no incluye la barrera de cifras del validador de S0-04: es parte del validador del producto, que
se reescribe en la Fase 1.
