import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from './calendar-date.ts';
import type { FormSchema } from './form-schema.ts';

export type FormTemplateVersionError =
  | 'invalid_code'
  | 'invalid_form_version'
  | 'invalid_title'
  | 'invalid_effective_date'
  | 'invalid_source_file'
  | 'unsupported_file_extension';

export interface StoredDesign {
  readonly objectKey: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

// What the head of control writes about a version, apart from what its file says.
export interface FormVersionDetails {
  readonly code: string;
  readonly formVersion: string;
  readonly title: string;
  readonly effectiveFrom: string;
  readonly sourceFile: string;
}

interface FormTemplateVersionProps extends FormVersionDetails {
  readonly id: string;
  readonly entityId: string;
  readonly schema: FormSchema;
  readonly design: StoredDesign;
  readonly registeredBy: string;
  readonly registeredByUserId: string;
}

// Official codes of the entity's document control: FO-EM-05, FO-DE-01, PR-EM-01.
const formCode = /^[A-Z]{2,4}(-[A-Z0-9]{2,4}){1,3}$/;
const formVersion = /^[A-Za-z0-9]{1,10}$/;

export const isFormCode = (code: string): boolean => formCode.test(code);

export const formTemplateObjectKey = (entityId: string, versionId: string): string =>
  `entities/${entityId}/form-templates/${versionId}.docx`;

export function checkDesignFileName(
  name: string,
): Result<string, 'invalid_source_file' | 'unsupported_file_extension'> {
  const sourceFile = name.trim();
  if (sourceFile.length < 1 || sourceFile.length > 255) return err('invalid_source_file');
  return /\.docx$/i.test(sourceFile) ? ok(sourceFile) : err('unsupported_file_extension');
}

export function checkFormVersionDetails(
  input: FormVersionDetails,
): Result<FormVersionDetails, FormTemplateVersionError> {
  if (!isFormCode(input.code)) return err('invalid_code');
  if (!formVersion.test(input.formVersion)) return err('invalid_form_version');
  const title = input.title.trim();
  if (title.length < 3 || title.length > 200) return err('invalid_title');
  if (!isCalendarDate(input.effectiveFrom)) return err('invalid_effective_date');
  const sourceFile = checkDesignFileName(input.sourceFile);
  if (!sourceFile.ok) return sourceFile;
  const { code, effectiveFrom } = input;
  return ok({
    code,
    formVersion: input.formVersion,
    title,
    effectiveFrom,
    sourceFile: sourceFile.value,
  });
}

// Immutable: a correction is a new version, or the annulment of the last one.
export class FormTemplateVersion implements FormTemplateVersionProps {
  readonly id: string;
  readonly entityId: string;
  readonly code: string;
  readonly formVersion: string;
  readonly title: string;
  readonly effectiveFrom: string;
  readonly schema: FormSchema;
  readonly design: StoredDesign;
  readonly sourceFile: string;
  readonly registeredBy: string;
  readonly registeredByUserId: string;

  private constructor(props: FormTemplateVersionProps) {
    this.id = props.id;
    this.entityId = props.entityId;
    this.code = props.code;
    this.formVersion = props.formVersion;
    this.title = props.title;
    this.effectiveFrom = props.effectiveFrom;
    this.schema = props.schema;
    this.design = props.design;
    this.sourceFile = props.sourceFile;
    this.registeredBy = props.registeredBy;
    this.registeredByUserId = props.registeredByUserId;
  }

  static create(
    input: FormTemplateVersionProps,
  ): Result<FormTemplateVersion, FormTemplateVersionError> {
    const details = checkFormVersionDetails(input);
    if (!details.ok) return details;
    return ok(new FormTemplateVersion({ ...input, ...details.value }));
  }
}

// It stops governing as if it had never been registered, and stays in the history.
export interface FormTemplateAnnulment {
  readonly id: string;
  readonly entityId: string;
  readonly versionId: string;
  readonly annulledBy: string;
  readonly annulledByUserId: string;
  readonly note: string;
}

interface FormHistoryEntry {
  readonly id: string;
  readonly formVersion: string;
  readonly effectiveFrom: string;
  readonly annulment?: FormTemplateAnnulment;
}

export const latestLiveVersion = <T extends FormHistoryEntry>(
  history: readonly T[],
): T | undefined =>
  history
    .filter((v) => !v.annulment)
    .reduce<T | undefined>(
      (last, v) => (!last || v.effectiveFrom > last.effectiveFrom ? v : last),
      undefined,
    );

// A document keeps its design while that version lives; then the one in force when its work began,
// then today's. Undefined: the entity has none, and the base design applies.
export function chooseFormVersion<T extends FormHistoryEntry>(
  history: readonly T[],
  {
    pinnedVersionId,
    createdOn,
    today,
  }: {
    readonly pinnedVersionId: string | null;
    readonly createdOn: string;
    readonly today: string;
  },
): T | undefined {
  const inForceOn = (day: string) =>
    latestLiveVersion(history.filter((v) => v.effectiveFrom <= day));
  return (
    history.find((v) => v.id === pinnedVersionId && !v.annulment) ??
    inForceOn(createdOn) ??
    inForceOn(today)
  );
}

// Only among the live ones: what was annulled may be uploaded again with its number and date.
export function checkFormRegistration(
  history: readonly FormHistoryEntry[],
  requested: Pick<FormVersionDetails, 'formVersion' | 'effectiveFrom'>,
): Result<void, 'duplicate_version' | 'duplicate_effective_date'> {
  const live = history.filter((v) => !v.annulment);
  if (live.some((v) => v.formVersion === requested.formVersion)) return err('duplicate_version');
  if (live.some((v) => v.effectiveFrom === requested.effectiveFrom)) {
    return err('duplicate_effective_date');
  }
  return ok(undefined);
}

export interface FormAnnulmentCheck {
  readonly status: 'new' | 'repeated';
  readonly annulment: FormTemplateAnnulment;
}

// Only the last live version: annulling one in the middle would change what governed without a
// trace in the versions after it. Repeating an annulment returns the one stored.
export function checkFormAnnulment(
  history: readonly FormHistoryEntry[],
  requested: FormTemplateAnnulment,
): Result<FormAnnulmentCheck, 'invalid_note' | 'not_latest'> {
  const note = requested.note.trim();
  if (note.length < 1 || note.length > 500) return err('invalid_note');
  const stored = history.find((v) => v.id === requested.versionId)?.annulment;
  if (stored) return ok({ status: 'repeated', annulment: stored });
  if (latestLiveVersion(history)?.id !== requested.versionId) return err('not_latest');
  return ok({ status: 'new', annulment: { ...requested, note } });
}
