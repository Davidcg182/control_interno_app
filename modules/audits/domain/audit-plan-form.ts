import type { PlanSigner } from './drawn-signature.ts';

export type AuditFormFieldKind = 'text' | 'condition' | 'list' | 'photos';

export interface AuditFormField {
  readonly name: string;
  readonly kind: AuditFormFieldKind;
  readonly fields?: readonly AuditFormField[];
}

const texts = (...names: string[]): AuditFormField[] =>
  names.map((name) => ({ name, kind: 'text' }));

// Every tag an entity may put in its FO-EM-03. The approval and the signatures are here before the
// app fills them, so approving a plan will not force anyone to upload the form again.
export const auditPlanForm = {
  code: 'FO-EM-03',
  title: 'Plan de auditoría',
  fields: [
    ...texts('startDate', 'endDate', 'auditNumber', 'objective', 'auditedArea', 'auditedProcess'),
    ...texts('processOwner', 'leadAuditor', 'companionAuditors', 'otherNotified'),
    ...texts('scope', 'resources', 'risksAndOpportunities', 'criteria', 'referenceDocuments'),
    ...texts('methodology', 'observations'),
    ...texts('openingDate', 'openingTime', 'openingPlace'),
    ...texts('closingDate', 'closingTime', 'closingPlace'),
    {
      name: 'agenda',
      kind: 'list',
      fields: texts('activity', 'auditee', 'auditor', 'date', 'startTime', 'endTime', 'place'),
    },
    ...texts('approvedMark', 'rejectedMark', 'deliveryDay', 'deliveryMonth', 'deliveryYear'),
    { name: 'leadAuditorSignature', kind: 'photos' },
    { name: 'processOwnerSignature', kind: 'photos' },
  ] satisfies AuditFormField[],
} as const;

export const signatureFieldOf: Readonly<Record<PlanSigner, string>> = {
  lead_auditor: 'leadAuditorSignature',
  process_owner: 'processOwnerSignature',
};
