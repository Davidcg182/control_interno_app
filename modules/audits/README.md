# Módulo `audits`

Auditorías de Control Interno: hoy, la auditoría vacía (título y tipo), la participación en ella, sus
pasos, las normas elegidas para ella con su búsqueda de fuentes, el plan anual de la entidad, y el contrato del redactor de hallazgos
(`FindingDrafter`). El porqué: `docs/diseno/007-F0-07-auditoria-vacia.md`,
`docs/diseno/015-F0-11-ejecutor-evaluacion.md`, `docs/diseno/016-F0-13-documentos-entidad-normas.md`, `docs/diseno/028-F1-02-normas-auditoria.md`,
`docs/diseno/029-F1-03-pasos-linea-tiempo.md`, `docs/diseno/030-F1-05-llenado-descarga-formatos.md` y
`docs/diseno/031-F1-06-plan-manual.md` (su aprobación, en `docs/diseno/033-F1-08-aprobacion-firma.md`; el resumen de Inicio, en
`docs/diseno/034-F1-09-inicio-pendientes.md`; el plan anual, en `docs/diseno/035-F1-04-plan-anual.md`; la lista de verificación, en `docs/diseno/036-F2-01-lista-manual.md`).

## Capas

| Carpeta | Qué hay |
|---|---|
| `domain/` | `Audit` (`Audit.create`: título recortado de 3 a 200 caracteres, tipo `internal_control` fijo en el MVP; `auditTypes`), `AuditParticipant` (`lead_auditor`, `auditor` o `assistant`; `leadOf`, `canEditContent`, `canEditPlan`, `canEditChecklist`, `canManageParticipants`), la lista de verificación (`checklist.ts`: `addItem`, `changeItem`, `moveItem`, `isInPlan`), el plan (`audit-plan.ts`: `AuditPlanContent`, `changeAuditPlan`, `criteriaUsing`), su aprobación (`plan-approval.ts`: `missingForApproval`, `approvePlan`, `pendingSignatures`, `startNewVersion`) lo que queda pendiente de él (`plan-attention.ts`: `planAttentionOf`, `byUrgency`; cada paso nuevo suma lo suyo) y la firma dibujada (`drawn-signature.ts`), sus sugerencias (`plan-suggestions.ts`: `reviewDraft`, `decideSuggestions`, `missingForSuggestions`) y el lector de cifras y normas citadas (`cited-figures.ts`), `AuditRegulationSelection` y `ChosenRegulation` (`changeSelection`: qué se agrega y qué se quita, ≤ 50, nunca vacía una vez elegida; `canRemoveRegulation`), los pasos (`audit-steps.ts`: `auditSteps`, `stepsOf`, `completeStep`, `reopenStep`), los campos del FO-EM-03 (`audit-plan-form.ts`) y del FO-EM-04 (`checklist-form.ts`), el plan anual (`annual-audit-plan.ts`: `latestLiveOf`, `nextVersionOf`, `checkAnnualPlanAnnulment`) y los tipos de la propuesta de hallazgo (`finding-proposal.ts`: `FindingProposal`, `findingTypes`, `ProposalCitation`) |
| `application/` | Puertos (`ports.ts`), `AuditActor` y un caso de uso por archivo: `createAudit`, `assignAuditLead`, `listLeadCandidates`, `getAudit`, `listAudits`, `getAuditOverview`, `getAuditRegulations`, `changeAuditRegulations`, `searchAuditSources`, `listAuditParticipants`, `addAuditParticipant`, `removeAuditParticipant`, `getAuditPlan`, `saveAuditPlan`, `getAuditPlanForm`, `downloadAuditPlan`, `approveAuditPlan`, `addSignedPlanDocument`, `startPlanVersion`, `downloadPlanDocument`, `suggestAuditPlan`, `getPlanSuggestions`, `rejectPlanSuggestion`, `getChecklist`, `addChecklistItem`, `changeChecklistItem`, `moveChecklistItem`, `removeChecklistItem`, `getChecklistForm`, `downloadChecklist`, `listAnnualAuditPlans`, `registerAnnualAuditPlan`, `annulAnnualAuditPlan`, `downloadAnnualAuditPlan`. `testing/` (publicado como `@app/audits/application/testing`) tiene el falso en memoria (`createInMemoryAudits`, `createInMemoryAnnualAuditPlans`, `plantAuditor`, `plantAssistant`, `plantHead`, `plantAudit`) y los contratos de `AuditActivityLog`, `AuditForms`, `AuditRegulations` y `AuditTeamDirectory` |
| `infrastructure/` | `audits.schema.ts` (tablas `audits`, `audit_participants`, `audit_regulations`, `audit_plans`, `audit_plan_approvals`, `audit_plan_documents`, `audit_plan_annulments`, `audit_form_versions`, `audit_plan_proposals`, `audit_plan_suggestion_decisions`, `checklist_items`, `annual_audit_plan_versions` y `annual_audit_plan_annulments`), `drizzle-audit-repository.ts` (las versiones del plan, en `audit-plan-versions.ts`; el resumen de muchas auditorías, en `audit-overview-rows.ts`, con una consulta por tipo de fila y nunca una por auditoría), `drizzle-checklist-repository.ts`, `object-storage-plan-documents.ts`, los del plan anual (`drizzle-annual-audit-plan-repository.ts`, `object-storage-annual-audit-plans.ts`), `verified-objects.ts` (el *hash* que comparten los dos almacenes), `drizzle-audit-plan-proposals.ts`, `model-plan-advisor.ts` con sus instrucciones en `prompts/` y `audit-forms.ts` con los diseños base en `forms/` |
| `contracts/` | `auditsCatalog`, `createAuditRequestSchema`, `assignAuditLeadRequestSchema`, `leadCandidatesSchema`, `changeAuditRegulationsRequestSchema`, `auditRegulationsSchema`, `auditPlanSchema`, `saveAuditPlanRequestSchema`, `approveAuditPlanRequestSchema`, `startPlanVersionRequestSchema`, `signatureLimits`, `auditPlanLimits`, `annualAuditPlansSchema`, `annulAnnualAuditPlanRequestSchema`, `planSuggestionsSchema`, `checklistSchema` con sus tres solicitudes y `checklistLimits`, `auditParticipantsSchema`, `auditSchema`, `auditListSchema` y sus tipos |

## Reglas

- **No importa `platform`** ni la declara como dependencia (`pnpm boundaries`). Lo que necesita de
  ella lo declara como puerto propio, y `apps/api/src/composition-root.ts` lo conecta:
  `AuditActivityLog` → `recordActivity`; `AuditAccessPolicy` → la `AccessPolicy` central;
  `AuditRegulations` → la búsqueda de `regulations` (`auditRegulationsOf`, con DTO planos);
  `AuditTeamDirectory` → `listActiveMembers` (`auditTeamDirectoryOf`);
  `AuditForms` → `describeForm` y `renderForm` (`auditFormsOf`).
  `AuditActor` tiene la misma forma que el `Actor` de la plataforma.
- **Sin llaves foráneas hacia `platform`**: `audits` y `audit_participants` guardan `user_id` sin
  referenciar `users`. Dentro del módulo, la FK es compuesta con `entity_id`.
- **Visibilidad**: ver y listar devuelven las auditorías en las que el actor participa, o todas las de
  la entidad con `audits:audit:read_all` (`findVisible`, `listVisible`; `role` es `null` donde no
  participa). Una auditoría ajena, de otra entidad o inexistente dan el mismo `not_found`.
- **Editar** exige `audits:audit:update` **y** un papel que edite (líder o acompañante), o
  `audits:audit:update_all` (el Jefe), que no pide participar: el asistente y quien solo lee reciben
  `forbidden`.
- **Compartir**: agrega y quita el líder (`audits:participant:assign`) o quien tiene
  `audits:participant:assign_all`. El papel sale de lo que la persona puede hacer al agregarla
  (`auditor` o `assistant`); el líder nunca se quita. Los nombres llegan por `AuditTeamDirectory`
  (solo usuarios activos).
- **Crear**: solo quien tiene `audits:audit:create` (hoy, el Jefe), con título y líder obligatorios. No
  existe la auditoría sin líder. Asignable como líder = usuario activo que puede editar auditorías; todo lo
  demás responde `lead_not_assignable`, sin decir por qué. Un reintento no vuelve a validar el líder.
- **Cambiar el líder**: exige `audits:participant:assign_all`; el anterior queda como acompañante. Si la
  bitácora falla, se restaura el líder anterior (si no, el reintento vería "sin cambios").
- **Un solo líder** por auditoría: índice único parcial `audit_participants_one_lead_idx`. `assignLead`
  bloquea la fila de la auditoría para serializar cambios simultáneos, y `removeParticipant` nunca borra al líder.
- **Capacidades**: `audits:audit:create`, `audits:audit:read`, `audits:audit:update` (cambiar las normas) y `audits:audit:update_all`,
  `audits:checklist:update`, además de `audits:audit:read_all`, `audits:participant:assign` y `audits:participant:assign_all`, comprobadas en el caso de uso con `AuditAccessPolicy` (y en la ruta con `requireCapability`).
- **Idempotente por id**: `createAudit` recibe el id (la API lo toma de la `Idempotency-Key`); crear
  y registrar dos veces con el mismo id deja una auditoría, un participante y una entrada de
  bitácora. Si la bitácora falla, la excepción sube y el reintento completa lo que faltó. La entrada lleva
  `details.leadUserId`; la de cambio (`audits:audit:lead_changed`), además `previousLeadUserId`.
- **Bitácora**: `audits:audit:created`, `origin = user`, sujeto `audit` + id; el `id` de la entrada
  es el de la auditoría (un solo evento de creación por auditoría). El título nunca va a la bitácora.
- **Normas de la auditoría**: el cambio lleva solo lo que se agrega y lo que se quita. Se agregan
  códigos nacionales vigentes hoy (los demás vuelven en `unknown_codes`); una elegida que se retira
  se conserva. Quita quien la agregó (`addedBy`) o quien tiene `audits:audit:update_all`; sin autor
  (anteriores a F1-02), solo este último. Una norma usada en un criterio del plan no la quita nadie
  (`regulation_in_use`). Una vez elegidas, siempre queda al menos una. La regla vive
  en el dominio y `updateSelection` la aplica con la auditoría bloqueada. La bitácora
  (`audits:audit:regulations_updated`) solo si cambió, sin decir qué normas. La búsqueda de fuentes de una auditoría pasa la
  elección y la entidad a `regulations`: sin normas elegidas responde "sin fuente" `none_selected`, y los
  documentos de la entidad entran siempre. Si `regulations` no responde, `unavailable`.
- **Pasos**: seis y secuenciales, también para el Jefe. Se guarda solo cuántos van completados
  (`completed_steps`, de 0 a 6); el estado de cada uno se calcula al leer y sale en `steps`. Completar
  habilita el siguiente y reabrir bloquea los posteriores. La regla vive en el dominio y
  `updateProgress` la aplica con la auditoría bloqueada. La aprobación del plan y su versión nueva la aplican en su
  propia transacción.
- **Plan** (`audit_plans`, una fila por versión; rige la última): lo leen quienes ven la auditoría y lo guardan el
  Jefe y el líder (`canEditPlan`), aunque esté incompleto y sin normas. El `content` (`jsonb`) se lee y se escribe
  entero; un campo sin llenar es `''`. Quien guarda envía la `revision` que leyó: si cambió, `plan_changed`. Guardar
  lo mismo no cambia nada y repite la misma entrada de bitácora (`lastChangeId`), así un reintento la completa. Un
  criterio solo usa una norma elegida, también si se retiró. `updatePlan` y `updateSelection` esperan la misma fila
  de la auditoría. Con el paso 1 completado, `plan_approved`.
- **Sugerencias de la IA para el plan** (`suggestAuditPlan`): las piden y deciden quienes editan el plan. Parten del
  plan **guardado** (objetivo, alcance y al menos una norma) y de los fragmentos de las normas elegidas. El borrador
  del modelo pasa por `reviewDraft`: un criterio sin cita literal comprobada no sale; recursos y riesgos no nombran
  normas ni traen cifras ajenas al plan; lo descartado se cuenta. Nada entra al plan hasta aceptar y guardar.
  `updatePlan` guarda en la misma transacción si cada aceptada quedó igual (`applied`) o cambió (`edited`); rechazar
  es inmediato. Solo se decide sobre la última propuesta. Tope: 5 por auditoría y día. Las dos tablas son de solo
  escritura. Cambiar las instrucciones es un archivo nuevo en `prompts/` y otra medición (`pnpm evaluation:plan`).
  El porqué: `docs/diseno/032-F1-07-sugerencias-ia-plan.md`.
- **Documento del plan** (`downloadAuditPlan`): lo descarga quien ve la auditoría, y solo si tiene normas
  (`regulations_required`). Lleva el plan guardado, líder, acompañantes y normas; la aprobación y las firmas salen
  vacías. Con el plan aprobado responde `plan_approved`: se entrega el PDF guardado. La primera descarga con una versión oficial la fija en
  `audit_form_versions`; el formato base nunca se fija. Fijar y anotar en la bitácora
  (`audits:audit:plan_downloaded`, con `details.formVersionId` si es oficial) van antes de entregar: si algo
  falla, no se entrega. Un campo nuevo se agrega en `audit-plan-form.ts`, en el diseño base y en
  `apps/web/src/lib/form-field-names.ts`; la prueba del diseño base falla si los dos primeros difieren.
- **Aprobar el plan** (`approveAuditPlan`): los mismos que lo editan. Exige el formato oficial y todas las casillas
  menos observaciones (`missingForApproval`). Genera el PDF con cero, una o dos firmas, lo guarda y, en una transacción
  con la auditoría bloqueada, repite la revisión y escribe aprobación, documento y avance. Si esa revisión lo rechaza,
  el archivo queda sin fila y nadie lo alcanza. El trazo llega como puntos, nunca como imagen, y no se guarda aparte.
  Aprobado, ni el plan ni sus normas cambian. El PDF firmado (`addSignedPlanDocument`) quita el aviso de las firmas y
  no se abre: se confía en quien lo sube. Cambiar algo es `startPlanVersion`, con motivo: anula la versión, copia el
  contenido y reabre el paso. Las tres tablas son de solo escritura; no hay columna de estado. Repetir una solicitud
  con su mismo id responde igual y completa la bitácora. La clave del archivo
  (`entities/<entityId>/audits/<auditId>/plans/<planId>/<id>.pdf`) no se cambia: la usará la limpieza de huérfanos.
- **Lista de verificación** (`checklist_items`, una fila por pregunta): la cambian todos los que participan, también el
  auxiliar, y el Jefe (`audits:checklist:update` y participar, o `audits:audit:update_all`). Solo con el plan aprobado
  (`checklist_locked`); si se reabre, queda en pausa con sus preguntas. Se guarda por pregunta y con su `revision`
  (`checklist_item_changed`), así dos personas escriben a la vez; todos los cambios esperan la fila de la auditoría. El
  criterio es una copia del plan, porque allí no tiene id: una pregunta nueva solo toma uno vigente, y la que se quedó
  con uno retirado lo conserva y sale con `criterionInPlan: false`. Mover es relativo a una vecina y no va a la
  bitácora. Quitar conserva la fila (`removed_at`), para que el reintento complete la bitácora.
- **Documento de la lista** (`downloadChecklist`): lo descarga quien ve la auditoría, también sin preguntas, pero no en
  pausa. Cada fase es una lista de **filas**, rellena hasta las 9, 7, 7 y 7 del formato. Comparte con el plan
  `audit-document-parts.ts` y `deliver-audit-form.ts` (fijar versión y bitácora antes de entregar).
- **Plan anual** (`annual_audit_plan_versions`): el PDF del FO-EM-02, ya elaborado. Solo el Jefe
  (`audits:annual_plan:read`, `:register`, `:annul`) y nunca se liga a las auditorías. Rige la viva de mayor número de
  cada año; el número se asigna bajo un candado por entidad y año, y una anulada conserva el suyo. Se anula solo la última
  viva, con motivo. El archivo se guarda antes que la fila, fuera de `audits/`
  (`entities/<entityId>/annual-plans/<versionId>.pdf`). Las dos tablas son de solo escritura. La bitácora lleva el sujeto
  `annual_audit_plan_version`, sin el motivo; descargar no deja rastro. Ver `docs/diseno/035-F1-04-plan-anual.md`.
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
- Contrato de `AuditRegulations`: `application/audit-regulations.contract.test.ts` (falso) y
  `apps/api/src/audit-regulations.contract.int.test.ts` (adaptador de la raíz sobre Postgres).
- Contrato de `AuditTeamDirectory`: `application/audit-team-directory.contract.test.ts` (falso) y
  `apps/api/src/audit-team-directory.contract.int.test.ts` (adaptador de la raíz sobre Postgres).
- Contrato de `AuditForms`: `application/audit-forms.contract.test.ts` (falso) y
  `apps/api/src/audit-forms.contract.int.test.ts` (adaptador de la raíz sobre Postgres y Garage).
- Diseños base del FO-EM-03 y del FO-EM-04: `infrastructure/audit-forms.test.ts`.
- Repositorio: `infrastructure/audit-repository.int.test.ts` contra Postgres real; el del plan anual, `annual-audit-plan-repository.int.test.ts`; el de la lista, `checklist-repository.int.test.ts`.
