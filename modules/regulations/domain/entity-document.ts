import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from './calendar-date.ts';
import { checkPdfFileName, type PdfFileNameError } from './pdf-file-name.ts';
import { isNote } from './signature.ts';

export const entityDocumentKinds = ['procedure', 'statute'] as const;
export type EntityDocumentKind = (typeof entityDocumentKinds)[number];

// PR-EM-01, EST-AUD-INT. A code shaped like a national norm (LEY-87-1993) or guide (GUIA-…) is
// refused: a reference to it must mean the national source.
export const entityDocumentCode = /^[A-Z]{2,5}(-[A-Z0-9]{1,6}){1,3}$/;
const nationalNorm = /^((LEY|DEC|RES|ACU)-\d|GUIA-)/;

// A procedure or statute of one entity (alcaldía), registered by its head of control.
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
  // Missing in the versions registered by command, before F0-21.
  readonly registeredByUserId?: string;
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

export type VersionDetails = Pick<
  EntityDocumentVersion,
  'officialVersion' | 'effectiveFrom' | 'note' | 'sourceFile'
>;

export type VersionDetailsError =
  PdfFileNameError | 'invalid_official_version' | 'invalid_effective_date' | 'invalid_note';

// What can be refused before reading the file. Its place in the history: document-history.ts.
export function checkVersionDetails(
  requested: VersionDetails,
): Result<VersionDetails, VersionDetailsError> {
  const officialVersion = requested.officialVersion.trim();
  if (officialVersion.length < 1 || officialVersion.length > 10) {
    return err('invalid_official_version');
  }
  const { effectiveFrom } = requested;
  if (!isCalendarDate(effectiveFrom)) return err('invalid_effective_date');
  const note = requested.note.trim();
  if (!isNote(note)) return err('invalid_note');
  const sourceFile = checkPdfFileName(requested.sourceFile);
  if (!sourceFile.ok) return sourceFile;
  return ok({ officialVersion, effectiveFrom, note, sourceFile: sourceFile.value });
}
