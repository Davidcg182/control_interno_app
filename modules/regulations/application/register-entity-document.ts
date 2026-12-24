import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { embeddingTextOf } from '../domain/chunking.ts';
import { embedMissing } from './embed-missing.ts';
import {
  checkDocumentRegistration,
  type DocumentRegistrationCheck,
  type StoredDocumentVersion,
} from '../domain/document-history.ts';
import type { DocumentChunk, LayoutLine } from '../domain/document-layout.ts';
import {
  checkVersionDetails,
  createEntityDocument,
  type EntityDocument,
  type EntityDocumentError,
  type EntityDocumentKind,
  entityDocumentObjectKey,
  type VersionDetailsError,
} from '../domain/entity-document.ts';
import { chunkProcedure } from '../domain/procedure-chunking.ts';
import { chunkStatute } from '../domain/statute-chunking.ts';
import type { RegulationsActor } from './actor.ts';
import { sectionsContentHash } from './content-hash.ts';
import { decide } from './decide.ts';
import type {
  DocumentLayoutReader,
  DocumentReadFailure,
  EmbeddingModel,
  EntityDocumentRepository,
  RawSourceStore,
  RegulationsAccessPolicy,
  RegulationsActivityLog,
  EmbeddingFailure,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface RegisterEntityDocumentInput {
  actor: RegulationsActor;
  // Reserved by the idempotency key: a retry finds the version it already stored.
  versionId: string;
  code: string;
  title: string;
  kind: string;
  officialVersion: string;
  effectiveFrom: string;
  note: string;
  sourceFile: string;
  bytes: Uint8Array;
  // Someone is waiting for the answer: past this limit nothing is stored.
  signal: AbortSignal;
  correlationId?: string | undefined;
}

export interface RegisteredEntityDocument {
  // unchanged: the text is the one that already governs, so nothing was registered.
  status: 'created' | 'unchanged';
  versionId: string;
  pageCount: number;
  sectionCount: number;
}

export type RegisterEntityDocumentResult =
  | Result<
      RegisteredEntityDocument,
      | EntityDocumentError
      | VersionDetailsError
      | 'forbidden'
      | 'document_conflict'
      | 'effective_from_not_after_current'
      | 'no_sections'
      | EmbeddingFailure
      | 'time_limit_exceeded'
    >
  | { ok: false; error: 'read_failed'; failure: DocumentReadFailure };

interface Placement extends DocumentRegistrationCheck {
  readonly document: EntityDocument;
  readonly stored: StoredDocumentVersion | undefined;
}

const chunkers: Record<
  EntityDocumentKind,
  (document: { title: string }, lines: readonly LayoutLine[]) => DocumentChunk[]
> = { procedure: chunkProcedure, statute: chunkStatute };

// All or nothing, like ingesting a national norm: every check and the vectors come first, then
// the write-once raw copy, then one transaction with the document, version, chunks and vectors.
export async function registerEntityDocument(
  deps: {
    documents: EntityDocumentRepository;
    reader: DocumentLayoutReader;
    rawSources: RawSourceStore;
    embedder: EmbeddingModel;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: RegisterEntityDocumentInput,
): Promise<RegisterEntityDocumentResult> {
  const { actor, versionId, code, bytes, signal, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'regulations:document:register')) return err('forbidden');
  const requested = createEntityDocument({ ...input, entityId, id: newId() });
  if (!requested.ok) return requested;
  const details = checkVersionDetails(input);
  if (!details.ok) return details;

  const outOfTime = () => signal.aborted;
  // Where the version would go in the history of today, which changes while the model answers.
  const place = async (
    contentSha256: string,
  ): Promise<Result<Placement, 'document_conflict' | 'effective_from_not_after_current'>> => {
    const history = await deps.documents.findHistory(entityId, code);
    const document = history?.document ?? requested.value;
    if (document.title !== requested.value.title || document.kind !== requested.value.kind) {
      return err('document_conflict');
    }
    const { effectiveFrom } = details.value;
    const checked = checkDocumentRegistration(history, {
      id: versionId,
      effectiveFrom,
      contentSha256,
    });
    if (!checked.ok) return checked;
    const stored = history?.versions.find((v) => v.id === checked.value.versionId);
    return ok({ ...checked.value, document, stored });
  };
  const answer = async (version: { id: string; pageCount: number; sectionCount: number }) => {
    const created = version.id === versionId;
    if (created) {
      await recordActivity(deps.activityLog, actor, {
        id: versionId,
        action: 'regulations:document:registered',
        subject: { type: 'entity_document_version', id: versionId },
        correlationId,
      });
    }
    return ok({
      status: created ? ('created' as const) : ('unchanged' as const),
      versionId: version.id,
      pageCount: version.pageCount,
      sectionCount: version.sectionCount,
    });
  };

  const known = await deps.documents.findHistory(entityId, code);
  const retried = known?.versions.find((v) => v.id === versionId);
  if (retried) return answer(retried);

  const layout = await deps.reader.read(bytes);
  if (!layout.ok) return { ok: false, error: 'read_failed', failure: layout.error };
  const { lines, rawSha256, pageCount } = layout.value;
  const chunks = chunkers[requested.value.kind](requested.value, lines);
  const indexable = chunks.filter((c) => c.indexable);
  if (indexable.length === 0) return err('no_sections');
  const contentSha256 = await sectionsContentHash(chunks);

  const placed = await place(contentSha256);
  if (!placed.ok) return placed;
  if (placed.value.stored) return answer(placed.value.stored);
  if (outOfTime()) return err('time_limit_exceeded');
  const vectors = await embedMissing(
    deps.embedder,
    (model) => deps.documents.findEmbeddings(entityId, model, indexable),
    indexable,
    embeddingTextOf,
    signal,
  );
  if (outOfTime()) return err('time_limit_exceeded');
  if (!vectors.ok) return vectors;

  const rawObjectKey = entityDocumentObjectKey(entityId, code, rawSha256);
  await deps.rawSources.put(rawObjectKey, bytes);
  const vectorOf = new Map(indexable.map((c, i) => [c, vectors.value[i] ?? null]));
  const decided = await decide(
    () => place(contentSha256),
    ({ document }) =>
      deps.documents.saveVersion(
        document,
        {
          ...details.value,
          id: versionId,
          entityId,
          documentId: document.id,
          documentCode: code,
          contentSha256,
          rawSha256,
          rawObjectKey,
          pageCount,
          registeredBy: actor.displayName,
          registeredByUserId: actor.userId,
        },
        chunks.map((c) => ({ ...c, id: newId(), versionId, embedding: vectorOf.get(c) ?? null })),
        deps.embedder.model,
      ),
  );
  if (!decided.ok) return decided;
  return answer(
    decided.value.stored ?? { id: versionId, pageCount, sectionCount: indexable.length },
  );
}
