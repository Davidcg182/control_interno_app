import { type AuditDto, auditListSchema, auditSchema } from '@app/audits/contracts';
import { idempotencyKeyHeader } from '@app/platform/contracts';
import { queryOptions } from '@tanstack/react-query';
import { getJson, postJson } from './client';

// No focus refetch: every call wakes the database, which scales to zero.
export const auditsQueryOptions = queryOptions({
  queryKey: ['audits'],
  queryFn: () => getJson('/api/audits', auditListSchema),
  refetchOnWindowFocus: false,
});

export const auditQueryOptions = (auditId: string) =>
  queryOptions({
    queryKey: ['audits', auditId],
    queryFn: () => getJson(`/api/audits/${encodeURIComponent(auditId)}`, auditSchema),
    // Nothing edits an audit yet, so the copy seeded by the create response stays valid.
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

export const createAudit = (title: string, idempotencyKey: string): Promise<AuditDto> =>
  postJson('/api/audits', auditSchema, {
    body: { title },
    headers: { [idempotencyKeyHeader]: idempotencyKey },
  });

export const auditTypeLabels: Record<AuditDto['type'], string> = {
  internal_control: 'Control Interno de Gestión',
  quality: 'Calidad',
  occupational_health_safety: 'Seguridad y Salud en el Trabajo',
};

export const auditRoleLabels: Record<AuditDto['role'], string> = {
  lead_auditor: 'Auditor líder',
  auditor: 'Auditor acompañante',
};

const dateFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' });

export const formatAuditDate = (iso: string) => dateFormat.format(new Date(iso));
