# Módulo `audits`

Auditorías de Control Interno: hoy, la auditoría vacía (título y tipo) y la participación en ella,
más el contrato del redactor de hallazgos (`FindingDrafter`). El porqué:
`docs/diseno/007-F0-07-auditoria-vacia.md` y `docs/diseno/015-F0-11-ejecutor-evaluacion.md`.

## Capas

| Carpeta | Qué hay |
|---|---|
| `domain/` | `Audit` (`Audit.create`: título recortado de 3 a 200 caracteres, tipo `internal_control` fijo en el MVP; `auditTypes`), `AuditParticipant` (`lead_auditor` o `auditor`; `leadOf`) y los tipos de la propuesta de hallazgo (`finding-proposal.ts`: `FindingProposal`, `findingTypes`, `ProposalCitation`) |
| `application/` | Puertos (`ports.ts`), `AuditActor` y un caso de uso por archivo: `createAudit`, `getAudit`, `listAudits`. `testing/` (publicado como `@app/audits/application/testing`) tiene el falso en memoria (`createInMemoryAudits`, `plantAuditor`) y el contrato de `AuditActivityLog` |
| `infrastructure/` | `audits.schema.ts` (tablas `audits` y `audit_participants`) y `drizzle-audit-repository.ts` |
| `contracts/` | `auditsCatalog`, `createAuditRequestSchema`, `auditSchema`, `auditListSchema` y sus tipos |

## Reglas

- **No importa `platform`** ni la declara como dependencia (`pnpm boundaries`). Lo que necesita de
  ella lo declara como puerto propio, y `apps/api/src/composition-root.ts` lo conecta:
  `AuditActivityLog` → `recordActivity`; `AuditAccessPolicy` → la `AccessPolicy` central.
  `AuditActor` tiene la misma forma que el `Actor` de la plataforma.
- **Sin llaves foráneas hacia `platform`**: `audits` y `audit_participants` guardan `user_id` sin
  referenciar `users`. Dentro del módulo, la FK es compuesta con `entity_id`.
- **Participación**: ver y listar devuelven solo las auditorías en las que el actor participa; la
  regla la aplica la consulta del repositorio (`…ForParticipant`). Una auditoría ajena, de otra
  entidad o inexistente dan el mismo `not_found`.
- **Un solo líder** por auditoría: índice único parcial `audit_participants_one_lead_idx`.
- **Capacidades**: `audits:audit:create` y `audits:audit:read`, comprobadas en el caso de uso con
  `AuditAccessPolicy` (y en la ruta con `requireCapability`).
- **Idempotente por id**: `createAudit` recibe el id (la API lo toma de la `Idempotency-Key`); crear
  y registrar dos veces con el mismo id deja una auditoría, un participante y una entrada de
  bitácora. Si la bitácora falla, la excepción sube y el reintento completa lo que faltó.
- **Bitácora**: `audits:audit:created`, `origin = user`, sujeto `audit` + id; el `id` de la entrada
  es el de la auditoría (un solo evento de creación por auditoría). El título nunca va a la bitácora.
- **Redactor de hallazgos**: `FindingDrafter` (puerto en `ports.ts`) recibe una `FindingDraftRequest`
  (auditoría con criterios, fecha, notas opcionales y fragmentos con id opaco) y devuelve una
  `FindingProposal` o `unavailable` / `invalid_output`. Hoy solo lo implementa el `ReplayFindingDrafter`
  del conjunto de evaluación (`evaluation/`); el adaptador por proveedor llega en la Fase 1.
- **Contratos**: repiten los valores de los enums del dominio; `contracts/contracts.test.ts` verifica
  que coincidan.

## Pruebas

- Casos de uso: `application/*.test.ts` con `createInMemoryAudits()`.
- Contrato de `AuditActivityLog`: `application/audit-activity-log.contract.test.ts` (falso) y
  `apps/api/src/audit-activity-log.contract.int.test.ts` (adaptador de la raíz sobre Postgres).
- Repositorio: `infrastructure/audit-repository.int.test.ts` contra Postgres real.
