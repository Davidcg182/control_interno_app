import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from './calendar-date.ts';

export const entityDocumentKinds = ['procedure', 'statute'] as const;
export type EntityDocumentKind = (typeof entityDocumentKinds)[number];

// PR-EM-01, EST-AUD-INT. A code shaped like a national norm (LEY-87-1993) or guide (GUIA-…) is
// refused: a reference to it must mean the national source.
export const entityDocumentCode = /^[A-Z]{2,5}(-[A-Z0-9]{1,6}){1,3}$/;
const nationalNorm = /^((LEY|DEC|RES|ACU)-\d|GUIA-)/;

// A procedure or statute of one entity (alcaldía), registered by the operator for it.
export interface EntityDocument {
  readonly id: string;
  readonly entityId: string;
  readonly code: string;
  readonly title: string;
  readonly kind: EntityDocumentKind;
}

// Immutable and effective from its date, with no candidate step: the entity already approved the
// document it publishes. The raw PDF is kept so a past citation can be checked against it.
export interface EntityDocumentVersion {
  readonly id: string;
  readonly entityId: string;
  readonly documentId: string;
  readonly documentCode: string;
  readonly officialVersion: string;
  readonly effectiveFrom: string;
  readonly contentSha256: string;
  readonly rawSha256: string;
  readonly rawObjectKey: string;
  readonly sourceFile: string;
  readonly pageCount: number;
  readonly registeredBy: string;
  readonly note: string;
}

export type EntityDocumentError = 'invalid_code' | 'invalid_title' | 'invalid_kind';

export function createEntityDocument(input: {
  id: string;
  entityId: string;
  code: string;
  title: string;
  kind: string;
}): Result<EntityDocument, EntityDocumentError> {
  if (!entityDocumentCode.test(input.code) || nationalNorm.test(input.code)) {
    return err('invalid_code');
  }
  const title = input.title.trim();
  if (title.length < 1 || title.length > 200) return err('invalid_title');
  const kind = entityDocumentKinds.find((k) => k === input.kind);
  if (!kind) return err('invalid_kind');
  return ok({ id: input.id, entityId: input.entityId, code: input.code, title, kind });
}

export const entityDocumentObjectKey = (entityId: string, code: string, rawSha256: string) =>
  `entity-documents/${entityId}/${code}/${rawSha256}.pdf`;

export type RegistrationError =
  | 'invalid_official_version'
  | 'invalid_effective_date'
  | 'invalid_registered_by'
  | 'invalid_note'
  | 'invalid_source_file'
  | 'effective_from_not_after_current';

const between = (text: string, min: number, max: number) =>
  text.length >= min && text.length <= max;

// Same rule as approving a national version: a registration takes effect after every version
// and retirement of its document, so the past of issued reports is never rewritten.
export function checkRegistration(
  versions: readonly Pick<EntityDocumentVersion, 'effectiveFrom'>[],
  retirements: readonly { readonly retiredFrom: string }[],
  requested: Pick<
    EntityDocumentVersion,
    'officialVersion' | 'effectiveFrom' | 'registeredBy' | 'note' | 'sourceFile'
  >,
): Result<
  Pick<
    EntityDocumentVersion,
    'officialVersion' | 'effectiveFrom' | 'registeredBy' | 'note' | 'sourceFile'
  >,
  RegistrationError
> {
  const officialVersion = requested.officialVersion.trim();
  if (!between(officialVersion, 1, 10)) return err('invalid_official_version');
  if (!isCalendarDate(requested.effectiveFrom)) return err('invalid_effective_date');
  const registeredBy = requested.registeredBy.trim();
  if (!between(registeredBy, 1, 100)) return err('invalid_registered_by');
  const note = requested.note.trim();
  if (!between(note, 1, 500)) return err('invalid_note');
  const sourceFile = requested.sourceFile.trim();
  if (!between(sourceFile, 1, 255)) return err('invalid_source_file');
  if (
    versions.some((v) => v.effectiveFrom >= requested.effectiveFrom) ||
    retirements.some((r) => r.retiredFrom >= requested.effectiveFrom)
  ) {
    return err('effective_from_not_after_current');
  }
  return ok({
    officialVersion,
    effectiveFrom: requested.effectiveFrom,
    registeredBy,
    note,
    sourceFile,
  });
}
