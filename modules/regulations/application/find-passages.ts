import { ok, type Result } from '@app/kernel/result';
import { embeddingTextOf } from '../domain/chunking.ts';
import { formatCitation, formatLocation } from '../domain/citation.ts';
import type { ChunkRetriever, EmbeddingFailure, EmbeddingModel } from './ports.ts';

export interface FindPassagesInput {
  query: string;
  asOf: string;
  codes: readonly string[];
  perDocument: number;
}

export interface RegulationPassage {
  passageId: string;
  versionId: string;
  documentCode: string;
  // Where it sits inside the norm; citation also names the norm.
  location: string;
  citation: string;
  // The title of its article or section: an item of a list says little without it.
  heading: string;
  // What opens the list it belongs to, without the notes of the publisher.
  leadIn?: string;
  text: string;
}

// The closest passages of each norm, one search by norm so a long one does not hide the rest.
// Without the similarity threshold: it was calibrated with questions, and this query is not one.
export async function findPassages(
  deps: { retriever: ChunkRetriever; embedder: EmbeddingModel },
  { query, asOf, codes, perDocument }: FindPassagesInput,
): Promise<Result<RegulationPassage[], EmbeddingFailure>> {
  const vector = await deps.embedder.embedQuery(query);
  if (!vector.ok) return vector;
  const byNorm = await Promise.all(
    codes.map((code) =>
      deps.retriever.searchSimilar(vector.value, { asOf, k: perDocument, documentCodes: [code] }),
    ),
  );
  return ok(
    byNorm.flat().map((chunk) => ({
      passageId: chunk.chunkId,
      versionId: chunk.versionId,
      documentCode: chunk.documentCode,
      location: formatLocation(chunk),
      citation: formatCitation(chunk),
      heading: chunk.heading,
      ...(chunk.leadIn ? { leadIn: embeddingTextOf(chunk.leadIn) } : {}),
      text: chunk.body,
    })),
  );
}
