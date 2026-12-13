import { isUuid, newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { embeddingTextOf } from '../domain/chunking.ts';
import type { DocumentChunk, LayoutLine } from '../domain/document-layout.ts';
import {
  checkRegistration,
  createEntityDocument,
  type EntityDocumentError,
  type EntityDocumentKind,
  entityDocumentObjectKey,
  type RegistrationError,
} from '../domain/entity-document.ts';
import { chunkProcedure } from '../domain/procedure-chunking.ts';
import { chunkStatute } from '../domain/statute-chunking.ts';
import type {
  DocumentLayoutReader,
  DocumentReadFailure,
  EmbeddingModel,
  EntityDocumentRepository,
  RawSourceStore,
  StoredDocumentChunk,
} from './ports.ts';

export interface RegisterEntityDocumentInput {
  entityId: string;
  code: string;
  title: string;
  kind: string;
  officialVersion: string;
  effectiveFrom: string;
  registeredBy: string;
  note: string;
  sourceFile: string;
  bytes: Uint8Array;
}

export type RegisterEntityDocumentOutcome =
  | { status: 'unchanged'; versionId: string }
  | {
      status: 'created';
      versionId: string;
      documentId: string;
      pageCount: number;
      chunkCount: number;
      indexableCount: number;
    };

export type RegisterEntityDocumentResult =
  | Result<
      RegisterEntityDocumentOutcome,
      | EntityDocumentError
      | RegistrationError
      | 'invalid_entity'
      | 'document_conflict'
      | 'no_sections'
      | 'embedding_unavailable'
    >
  | { ok: false; error: 'read_failed'; failure: DocumentReadFailure };

const chunkers: Record<
  EntityDocumentKind,
  (document: { title: string }, lines: readonly LayoutLine[]) => DocumentChunk[]
> = { procedure: chunkProcedure, statute: chunkStatute };

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

// The text the chunker read, not the file: a new export of the same document is unchanged.
const contentHashOf = async (chunks: readonly DocumentChunk[]) =>
  hex(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(chunks.map((c) => [c.locator.path, c.body]))),
    ),
  );

// All or nothing, like ingesting a national norm: every check and the vectors come first, then
// the write-once raw copy, then one transaction with the document, version, chunks and vectors.
export async function registerEntityDocument(
  deps: {
    documents: EntityDocumentRepository;
    reader: DocumentLayoutReader;
    rawSources: RawSourceStore;
    embedder: EmbeddingModel;
  },
  input: RegisterEntityDocumentInput,
): Promise<RegisterEntityDocumentResult> {
  if (!isUuid(input.entityId)) return err('invalid_entity');
  const created = createEntityDocument({ ...input, id: newId() });
  if (!created.ok) return created;
  const existing = await deps.documents.findDocument(input.entityId, input.code);
  if (
    existing &&
    (existing.title !== created.value.title || existing.kind !== created.value.kind)
  ) {
    return err('document_conflict');
  }
  const document = existing ?? created.value;

  const layout = await deps.reader.read(input.bytes);
  if (!layout.ok) return { ok: false, error: 'read_failed', failure: layout.error };
  const chunks = chunkers[document.kind](document, layout.value.lines);
  const indexable = chunks.filter((c) => c.indexable);
  if (indexable.length === 0) return err('no_sections');

  const contentSha256 = await contentHashOf(chunks);
  if (existing) {
    const same = await deps.documents.findVersionByContent(
      input.entityId,
      existing.id,
      contentSha256,
    );
    if (same) return ok({ status: 'unchanged', versionId: same.id });
  }
  const checked = checkRegistration(
    existing ? await deps.documents.listVersions(input.entityId, existing.id) : [],
    existing ? await deps.documents.listRetirements(input.entityId, existing.id) : [],
    input,
  );
  if (!checked.ok) return checked;

  const vectors = await deps.embedder.embedDocuments(
    indexable.map((c) => ({ title: c.heading, text: embeddingTextOf(c.body) })),
  );
  if (!vectors.ok) return vectors;

  const { rawSha256, pageCount } = layout.value;
  const version = {
    ...checked.value,
    id: newId(),
    entityId: input.entityId,
    documentId: document.id,
    documentCode: document.code,
    contentSha256,
    rawSha256,
    rawObjectKey: entityDocumentObjectKey(input.entityId, document.code, rawSha256),
    pageCount,
  };
  const vectorOf = new Map(indexable.map((c, i) => [c, vectors.value[i] ?? null]));
  const stored: StoredDocumentChunk[] = chunks.map((c) => ({
    ...c,
    id: newId(),
    versionId: version.id,
    embedding: vectorOf.get(c) ?? null,
  }));

  await deps.rawSources.put(version.rawObjectKey, input.bytes);
  await deps.documents.saveVersion(document, version, stored, deps.embedder.model);
  return ok({
    status: 'created',
    versionId: version.id,
    documentId: document.id,
    pageCount,
    chunkCount: stored.length,
    indexableCount: indexable.length,
  });
}
