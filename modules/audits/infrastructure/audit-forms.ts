import { readFile } from 'node:fs/promises';
import { auditPlanForm } from '../domain/audit-plan-form.ts';

// The forms this module fills, each with the generic design used while an entity has none.
export const auditForms = [
  {
    ...auditPlanForm,
    readBaseDesign: async (): Promise<Uint8Array> =>
      new Uint8Array(await readFile(new URL('./forms/fo-em-03.base.docx', import.meta.url))),
  },
] as const;
