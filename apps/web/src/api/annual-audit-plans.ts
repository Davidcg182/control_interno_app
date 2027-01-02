import { annualAuditPlansSchema, annualPlanContentType } from '@app/audits/contracts';
import { queryOptions } from '@tanstack/react-query';
import { getFile, getJson, postJson, putJson } from './client';
import { withKey, withType } from './uploads';

const root = '/api/annual-audit-plans';
const versionPath = (versionId: string) => `${root}/versions/${encodeURIComponent(versionId)}`;

// Uploading and annulling answer the list as it stays, so nothing is asked for twice.
export const annualAuditPlansQueryOptions = queryOptions({
  queryKey: ['annual-audit-plans'],
  queryFn: () => getJson(root, annualAuditPlansSchema),
  refetchOnWindowFocus: false,
});

export const uploadAnnualAuditPlan = (year: string, file: File, idempotencyKey: string) =>
  postJson(`${root}/${encodeURIComponent(year)}/versions`, annualAuditPlansSchema, {
    body: withType(file, annualPlanContentType),
    headers: withKey(idempotencyKey),
  });

export const annulAnnualAuditPlan = (versionId: string, reason: string) =>
  putJson(`${versionPath(versionId)}/annulment`, annualAuditPlansSchema, { body: { reason } });

export const downloadAnnualAuditPlan = (versionId: string) =>
  getFile(`${versionPath(versionId)}/file`);
