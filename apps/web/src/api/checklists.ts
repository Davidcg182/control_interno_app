import {
  type AuditFormOutputDto,
  type ChangeChecklistItemRequestDto,
  checklistFormSchema,
  type ChecklistItemContentDto,
  type ChecklistPhaseDto,
  checklistSchema,
} from '@app/audits/contracts';
import { queryOptions } from '@tanstack/react-query';
import { deleteJson, getJson, postForFile, postJson, putJson } from './client';
import { withKey } from './uploads';

const checklistPath = (auditId: string) => `/api/audits/${encodeURIComponent(auditId)}/checklist`;
const itemPath = (auditId: string, itemId: string) =>
  `${checklistPath(auditId)}/items/${encodeURIComponent(itemId)}`;

// No focus refetch nor polling: every call wakes the database, which scales to zero.
export const checklistQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId, 'checklist'],
    queryFn: () => getJson(checklistPath(auditId), checklistSchema),
    refetchOnWindowFocus: false,
  });

// Every change answers the whole checklist, with what the others did meanwhile.
export const addChecklistItem = (
  auditId: string,
  body: ChecklistItemContentDto,
  idempotencyKey: string,
) =>
  postJson(`${checklistPath(auditId)}/items`, checklistSchema, {
    body,
    headers: withKey(idempotencyKey),
  });

export const changeChecklistItem = (
  auditId: string,
  itemId: string,
  body: ChangeChecklistItemRequestDto,
) => putJson(itemPath(auditId, itemId), checklistSchema, { body });

export const moveChecklistItem = (auditId: string, itemId: string, afterItemId: string | null) =>
  putJson(`${itemPath(auditId, itemId)}/position`, checklistSchema, { body: { afterItemId } });

export const removeChecklistItem = (auditId: string, itemId: string) =>
  deleteJson(itemPath(auditId, itemId), checklistSchema);

export const checklistFormQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId, 'checklist-form'],
    queryFn: () => getJson(`${checklistPath(auditId)}/form`, checklistFormSchema),
    refetchOnWindowFocus: false,
  });

export const downloadChecklist = (auditId: string, output: AuditFormOutputDto) =>
  postForFile(`${checklistPath(auditId)}/downloads`, { body: { output } });

export const checklistPhaseLabels: Record<ChecklistPhaseDto, string> = {
  plan: 'Planear',
  do: 'Hacer',
  check: 'Verificar',
  act: 'Actuar',
};

export const checklistPhases = Object.keys(checklistPhaseLabels) as ChecklistPhaseDto[];
