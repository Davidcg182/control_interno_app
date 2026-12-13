import { newId } from '@app/kernel/id';
import type {
  EntityDocument,
  EntityDocumentVersion,
  StoredDocumentChunk,
} from '../application/index.ts';

// Helpers for the integration tests: unique codes per test, since tests share one database.
let sequence = 0;
const nextCode = () => `PR-T${String(process.pid % 1000)}-${String(++sequence).padStart(3, '0')}`;

export function newDocument(
  entityId: string,
  overrides: Partial<EntityDocument> = {},
): EntityDocument {
  const code = nextCode();
  return {
    id: newId(),
    entityId,
    code,
    title: `Procedimiento ${code}`,
    kind: 'procedure',
    ...overrides,
  };
}

export function newDocumentVersion(
  document: EntityDocument,
  overrides: Partial<EntityDocumentVersion> = {},
): EntityDocumentVersion {
  return {
    id: newId(),
    entityId: document.entityId,
    documentId: document.id,
    documentCode: document.code,
    officialVersion: '09',
    effectiveFrom: '2024-09-09',
    contentSha256: 'c'.repeat(64),
    rawSha256: 'r'.repeat(64),
    rawObjectKey: `entity-documents/${document.entityId}/${document.code}/${'r'.repeat(64)}.pdf`,
    sourceFile: `${document.code}.pdf`,
    pageCount: 12,
    registeredBy: 'Operador',
    note: 'Carga inicial',
    ...overrides,
  };
}

export function newDocumentChunk(
  version: EntityDocumentVersion,
  ordinal: number,
  path: string,
  embedding: number[] | null,
): StoredDocumentChunk {
  return {
    id: newId(),
    versionId: version.id,
    ordinal,
    heading: `${version.documentCode} — ${path}`,
    body: `Texto ${String(ordinal)}`,
    locator: { kind: 'document_section', path, pages: ordinal === 2 ? [8, 9] : [ordinal + 1] },
    indexable: embedding !== null,
    embedding,
  };
}
