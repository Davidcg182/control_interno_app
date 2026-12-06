import { err, ok, type Result } from '@app/kernel/result';
import type { FormSchema } from './form-schema.ts';

export type FormTemplateVersionError =
  'invalid_code' | 'invalid_form_version' | 'invalid_title' | 'invalid_effective_date';

export interface StoredDesign {
  readonly objectKey: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

// Official codes of the entity's document control: FO-EM-05, FO-DE-01, PR-EM-01.
const formCode = /^[A-Z]{2,4}(-[A-Z0-9]{2,4}){1,3}$/;
const formVersion = /^[A-Za-z0-9]{1,10}$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

const isCalendarDate = (text: string): boolean =>
  isoDate.test(text) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

export const formTemplateObjectKey = (entityId: string, versionId: string): string =>
  `entities/${entityId}/form-templates/${versionId}.docx`;

// Immutable: a correction is a new version with a later effective date.
export class FormTemplateVersion {
  readonly id: string;
  readonly entityId: string;
  readonly code: string;
  readonly formVersion: string;
  readonly title: string;
  readonly effectiveFrom: string;
  readonly schema: FormSchema;
  readonly design: StoredDesign;

  private constructor(input: {
    id: string;
    entityId: string;
    code: string;
    formVersion: string;
    title: string;
    effectiveFrom: string;
    schema: FormSchema;
    design: StoredDesign;
  }) {
    this.id = input.id;
    this.entityId = input.entityId;
    this.code = input.code;
    this.formVersion = input.formVersion;
    this.title = input.title;
    this.effectiveFrom = input.effectiveFrom;
    this.schema = input.schema;
    this.design = input.design;
  }

  static create(input: {
    id: string;
    entityId: string;
    code: string;
    formVersion: string;
    title: string;
    effectiveFrom: string;
    schema: FormSchema;
    design: StoredDesign;
  }): Result<FormTemplateVersion, FormTemplateVersionError> {
    if (!formCode.test(input.code)) return err('invalid_code');
    if (!formVersion.test(input.formVersion)) return err('invalid_form_version');
    const title = input.title.trim();
    if (title.length < 3 || title.length > 200) return err('invalid_title');
    if (!isCalendarDate(input.effectiveFrom)) return err('invalid_effective_date');
    return ok(new FormTemplateVersion({ ...input, title }));
  }
}
