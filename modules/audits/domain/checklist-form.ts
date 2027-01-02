import { type AuditFormField, texts } from './audit-form-field.ts';
import type { PdcaPhase } from './checklist.ts';

export const phaseFieldOf = {
  plan: 'planItems',
  do: 'doItems',
  check: 'checkItems',
  act: 'actItems',
} as const satisfies Record<PdcaPhase, string>;

// One element by row of the form, not by question: a question with many findings will take more.
const phaseRows = (name: string): AuditFormField => ({
  name,
  kind: 'list',
  fields: [
    { name: 'startsPhase', kind: 'condition' },
    ...texts('question', 'finding', 'observationMark', 'nonconformityMark'),
  ],
});

// Every tag an entity may put in its FO-EM-04. The findings are here before the app fills them, so
// nobody will have to upload the form again.
export const checklistForm = {
  code: 'FO-EM-04',
  title: 'Lista de verificación',
  fields: [
    ...texts('auditType', 'auditNumber', 'date', 'auditedArea', 'auditedProcess', 'processOwner'),
    ...texts('criteria', 'leadAuditor', 'companionAuditors'),
    ...Object.values(phaseFieldOf).map(phaseRows),
  ] satisfies AuditFormField[],
} as const;
