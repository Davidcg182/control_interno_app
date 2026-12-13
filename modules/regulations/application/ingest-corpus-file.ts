import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import {
  checkFileVersion,
  type CorpusVersion,
  type FileVersionError,
  rawObjectKey,
} from '../domain/corpus-version.ts';
import { chunkGuide } from '../domain/guide-chunking.ts';
import { sectionsContentHash } from './content-hash.ts';
import type {
  CorpusRepository,
  DocumentLayoutReader,
  DocumentReadFailure,
  EmbeddingModel,
  RawSourceStore,
  StoredChunk,
} from './ports.ts';

export interface IngestCorpusFileInput {
  code: string;
  officialVersion: string;
  sourceFile: string;
  bytes: Uint8Array;
}

export type IngestCorpusFileOutcome =
  | { status: 'unchanged'; versionId: string }
  | {
      status: 'created';
      versionId: string;
      pageCount: number;
      chunkCount: number;
      indexableCount: number;
    };

export type IngestCorpusFileResult =
  | Result<
      IngestCorpusFileOutcome,
      | FileVersionError
      | 'source_not_found'
      | 'source_needs_url'
      | 'no_sections'
      | 'embedding_unavailable'
    >
  | { ok: false; error: 'read_failed'; failure: DocumentReadFailure };

// A national guide from its PDF, as a candidate like a downloaded norm: all or nothing, the raw
// copy right before the one write with the version, its chunks and their vectors.
export async function ingestCorpusFile(
  deps: {
    corpus: CorpusRepository;
    reader: DocumentLayoutReader;
    rawSources: RawSourceStore;
    embedder: EmbeddingModel;
    now: () => Date;
  },
  input: IngestCorpusFileInput,
): Promise<IngestCorpusFileResult> {
  const source = await deps.corpus.findSource(input.code);
  if (!source) return err('source_not_found');
  if (source.kind !== 'guide') return err('source_needs_url');
  const file = checkFileVersion(input);
  if (!file.ok) return file;

  const layout = await deps.reader.read(input.bytes);
  if (!layout.ok) return { ok: false, error: 'read_failed', failure: layout.error };
  const chunks = chunkGuide(source, layout.value.lines);
  const indexable = chunks.filter((c) => c.indexable);
  if (indexable.length === 0) return err('no_sections');

  const contentSha256 = await sectionsContentHash(chunks);
  const existing = await deps.corpus.findVersionByContent(source.id, contentSha256);
  if (existing) return ok({ status: 'unchanged', versionId: existing.id });

  // Not embeddingTextOf: it drops <…> publisher notes, and the Guide writes "(>= 70% y < 90%)".
  const vectors = await deps.embedder.embedDocuments(
    indexable.map((c) => ({ title: c.heading, text: c.body })),
  );
  if (!vectors.ok) return vectors;

  const { rawSha256, pageCount } = layout.value;
  const version: CorpusVersion = {
    id: newId(),
    sourceId: source.id,
    sourceCode: source.code,
    contentSha256,
    rawSha256,
    rawObjectKey: rawObjectKey(source.code, rawSha256, 'pdf'),
    retrievedAt: deps.now().toISOString(),
    ...file.value,
    pageCount,
    articleCount: 0,
  };
  const vectorOf = new Map(indexable.map((c, i) => [c, vectors.value[i] ?? null]));
  const stored: StoredChunk[] = chunks.map((c) => ({
    ...c,
    id: newId(),
    versionId: version.id,
    embedding: vectorOf.get(c) ?? null,
  }));

  await deps.rawSources.put(version.rawObjectKey, input.bytes);
  await deps.corpus.saveVersion(version, stored, deps.embedder.model);
  return ok({
    status: 'created',
    versionId: version.id,
    pageCount,
    chunkCount: stored.length,
    indexableCount: indexable.length,
  });
}
