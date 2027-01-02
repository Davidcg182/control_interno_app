import { readFile } from 'node:fs/promises';
import { auditPlanForm } from '../domain/audit-plan-form.ts';
import { checklistForm } from '../domain/checklist-form.ts';

const readDesign = async (path: string): Promise<Uint8Array> =>
  new Uint8Array(await readFile(new URL(path, import.meta.url)));

// The forms this module fills, each with the generic design used while an entity has none.
export const auditForms = [
  { ...auditPlanForm, readBaseDesign: () => readDesign('./forms/fo-em-03.base.docx') },
  { ...checklistForm, readBaseDesign: () => readDesign('./forms/fo-em-04.base.docx') },
] as const;
