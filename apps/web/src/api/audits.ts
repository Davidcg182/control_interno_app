import {
  type ApproveAuditPlanRequestDto,
  type AuditDto,
  auditListSchema,
  auditOverviewSchema,
  auditParticipantsSchema,
  auditPlanFormSchema,
  type AuditPlanOutputDto,
  auditPlanSchema,
  auditRegulationsSchema,
  auditSchema,
  type ChangeAuditRegulationsRequestDto,
  type CreateAuditRequestDto,
  leadCandidatesSchema,
  planSuggestionsSchema,
  type SaveAuditPlanRequestDto,
  signedPlanDocumentContentType,
} from '@app/audits/contracts';
import { idempotencyKeyHeader } from '@app/platform/contracts';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { deleteResource, getJson, patchJson, postForFile, postJson, putJson } from './client';
import { withKey, withType } from './uploads';

// No focus refetch: every call wakes the database, which scales to zero.
export const auditsQueryOptions = queryOptions({
  queryKey: ['audits'],
  queryFn: () => getJson('/api/audits', auditListSchema),
  refetchOnWindowFocus: false,
});

export const auditOverviewQueryOptions = queryOptions({
  queryKey: ['audit-overview'],
  queryFn: () => getJson('/api/audit-overview', auditOverviewSchema),
  refetchOnWindowFocus: false,
});

export const auditQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId],
    queryFn: () => getJson(`/api/audits/${encodeURIComponent(auditId)}`, auditSchema),
    // Only sharing changes an audit, and it invalidates; the create response seeds this copy.
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

export const createAudit = (
  body: CreateAuditRequestDto,
  idempotencyKey: string,
): Promise<AuditDto> =>
  postJson('/api/audits', auditSchema, {
    body,
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

export const leadCandidatesQueryOptions = queryOptions({
  queryKey: ['audit-lead-candidates'],
  queryFn: () => getJson('/api/audit-lead-candidates', leadCandidatesSchema),
  refetchOnWindowFocus: false,
});

export const assignLead = (auditId: string, userId: string) =>
  putJson(`/api/audits/${encodeURIComponent(auditId)}/lead`, z.undefined(), {
    body: { userId },
  });

export const auditParticipantsQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId, 'participants'],
    queryFn: () =>
      getJson(`/api/audits/${encodeURIComponent(auditId)}/participants`, auditParticipantsSchema),
    refetchOnWindowFocus: false,
  });

const participantPath = (auditId: string, userId: string) =>
  `/api/audits/${encodeURIComponent(auditId)}/participants/${encodeURIComponent(userId)}`;

export const addParticipant = (auditId: string, userId: string) =>
  putJson(participantPath(auditId, userId), z.undefined());

export const removeParticipant = (auditId: string, userId: string) =>
  deleteResource(participantPath(auditId, userId));

const regulationsPath = (auditId: string) =>
  `/api/audits/${encodeURIComponent(auditId)}/regulations`;

export const auditRegulationsQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId, 'regulations'],
    queryFn: () => getJson(regulationsPath(auditId), auditRegulationsSchema),
    // Long enough to go from the norms to the audit and back without reading them again.
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

export const changeAuditRegulations = (auditId: string, body: ChangeAuditRegulationsRequestDto) =>
  patchJson(regulationsPath(auditId), auditRegulationsSchema, { body });

const planPath = (auditId: string) => `/api/audits/${encodeURIComponent(auditId)}/plan`;

export const auditPlanQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId, 'plan'],
    queryFn: () => getJson(planPath(auditId), auditPlanSchema),
    refetchOnWindowFocus: false,
  });

export const saveAuditPlan = (auditId: string, body: SaveAuditPlanRequestDto) =>
  putJson(planPath(auditId), auditPlanSchema, { body });

const suggestionsPath = (auditId: string) => `${planPath(auditId)}/suggestions`;

// Under its own key: a saving reads the plan again, not this.
export const planSuggestionsQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId, 'plan-suggestions'],
    queryFn: () => getJson(suggestionsPath(auditId), planSuggestionsSchema),
    refetchOnWindowFocus: false,
  });

export const suggestAuditPlan = (auditId: string, idempotencyKey: string, useBackup = false) =>
  postJson(suggestionsPath(auditId), planSuggestionsSchema, {
    headers: { [idempotencyKeyHeader]: idempotencyKey },
    body: { useBackup },
  });

export const rejectPlanSuggestion = (auditId: string, suggestionId: string) =>
  postJson(
    `${suggestionsPath(auditId)}/${encodeURIComponent(suggestionId)}/rejection`,
    z.undefined(),
  );

export const auditPlanFormQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId, 'plan-form'],
    queryFn: () => getJson(`${planPath(auditId)}/form`, auditPlanFormSchema),
    refetchOnWindowFocus: false,
  });

export const downloadAuditPlan = (auditId: string, output: AuditPlanOutputDto) =>
  postForFile(`${planPath(auditId)}/downloads`, { body: { output } });

export const approveAuditPlan = (
  auditId: string,
  body: ApproveAuditPlanRequestDto,
  idempotencyKey: string,
) =>
  postJson(`${planPath(auditId)}/approval`, auditPlanSchema, {
    body,
    headers: withKey(idempotencyKey),
  });

export const addSignedPlanDocument = (
  auditId: string,
  planId: string,
  file: File,
  idempotencyKey: string,
) =>
  postJson(
    `${planPath(auditId)}/versions/${encodeURIComponent(planId)}/signed-documents`,
    auditPlanSchema,
    { body: withType(file, signedPlanDocumentContentType), headers: withKey(idempotencyKey) },
  );

export const startPlanVersion = (auditId: string, reason: string, idempotencyKey: string) =>
  postJson(`${planPath(auditId)}/versions`, auditPlanSchema, {
    body: { reason },
    headers: withKey(idempotencyKey),
  });

export const downloadPlanDocument = (auditId: string, documentId: string) =>
  postForFile(`${planPath(auditId)}/documents/${encodeURIComponent(documentId)}/downloads`, {});

export const auditTypeLabels: Record<AuditDto['type'], string> = {
  internal_control: 'Control Interno de Gestión',
  quality: 'Calidad',
  occupational_health_safety: 'Seguridad y Salud en el Trabajo',
};

export const auditRoleLabels: Record<NonNullable<AuditDto['role']>, string> = {
  lead_auditor: 'Auditor líder',
  auditor: 'Auditor acompañante',
  assistant: 'Auxiliar',
};

export const auditRoleLabel = (role: AuditDto['role']) =>
  role === null ? 'No participas' : auditRoleLabels[role];

type AuditStepDto = AuditDto['steps'][number];

export const auditStepLabels: Record<AuditStepDto['step'], { name: string; form: string }> = {
  plan: { name: 'Plan de auditoría', form: 'FO-EM-03' },
  checklist: { name: 'Lista de verificación', form: 'FO-EM-04' },
  preliminary_report: { name: 'Informe preliminar', form: 'FO-EM-05' },
  auditor_evaluation: { name: 'Evaluación del auditor', form: 'FO-EM-06' },
  final_report: { name: 'Informe definitivo', form: 'FO-EM-05' },
  improvement_plan: { name: 'Plan de mejoramiento', form: 'FO-EM-15' },
};

export const auditStepsInOrder = Object.keys(auditStepLabels) as AuditStepDto['step'][];

export const stepLabel = (step: AuditStepDto['step']): string =>
  `Paso ${String(auditStepsInOrder.indexOf(step) + 1)} de ${String(auditStepsInOrder.length)} · ${auditStepLabels[step].name}`;

export function currentStepLabel(steps: AuditStepDto[]): string {
  const current = steps.find(({ status }) => status === 'available');
  return current ? stepLabel(current.step) : 'Completada';
}

export const auditStepStatusLabels: Record<AuditStepDto['status'], string> = {
  completed: 'Completado',
  available: 'Habilitado',
  locked: 'Bloqueado',
};

const dateFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' });

export const formatAuditDate = (iso: string) => dateFormat.format(new Date(iso));

const momentFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeStyle: 'short' });

export const formatAuditMoment = (iso: string) => momentFormat.format(new Date(iso));
