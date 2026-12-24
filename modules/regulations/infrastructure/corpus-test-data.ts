import { newId } from '@app/kernel/id';
import type { CorpusSource, CorpusVersion, StoredChunk } from '../application/index.ts';

// Helpers for the integration tests: unique codes per test, since tests share one database.
let sequence = 0;
const nextNumber = () => `${String(process.pid % 1000)}${String(++sequence).padStart(3, '0')}`;

export function newSource(overrides: Partial<CorpusSource> = {}): CorpusSource {
  const number = nextNumber();
  return {
    id: newId(),
    code: `LEY-${number}-1993`,
    title: `Ley ${number} de 1993`,
    kind: 'law',
    url: `https://cancilleria.gov.co/sites/default/files/Normograma/docs/ley_${number}.htm`,
    articlePrefixes: [],
    ...overrides,
  };
}

export function newGuideSource(): CorpusSource {
  return newSource({
    code: `GUIA-T-${nextNumber()}`,
    title: 'Guía de prueba para la auditoría interna',
    kind: 'guide',
    url: 'https://www.funcionpublica.gov.co/eva_/publicaciones',
  });
}

// A version loaded from a PDF file: official version, file and pages, no publisher date.
export function newGuideVersion(
  source: CorpusSource,
  contentSha256 = 'g'.repeat(64),
): CorpusVersion {
  return {
    id: newId(),
    sourceId: source.id,
    sourceCode: source.code,
    contentSha256,
    rawSha256: 'p'.repeat(64),
    rawObjectKey: `regulations/${source.code}/${'p'.repeat(64)}.pdf`,
    retrievedAt: '2026-12-13T15:00:00.000Z',
    articlePrefixes: [],
    articleCount: 0,
    officialVersion: '5',
    sourceFile: 'Guia_V5.pdf',
    pageCount: 114,
  };
}

export const guideSection = (path: string, pages: number[]) =>
  ({ kind: 'document_section', path, pages }) as const;

export function newVersion(source: CorpusSource, contentSha256 = 'c'.repeat(64)): CorpusVersion {
  return {
    id: newId(),
    sourceId: source.id,
    sourceCode: source.code,
    contentSha256,
    rawSha256: 'r'.repeat(64),
    rawObjectKey: `regulations/${source.code}/${'r'.repeat(64)}.html`,
    retrievedAt: '2026-12-09T15:00:00.000Z',
    articlePrefixes: source.articlePrefixes,
    publisherUpdatedOn: '2024-09-30',
    articleCount: 1,
  };
}

// A unit vector along one axis: inner products are 1 with itself and 0 with any other axis.
export const axis = (index: number, dimensions = 768): number[] =>
  Array.from({ length: dimensions }, (_, i) => (i === index ? 1 : 0));

// Two axes mixed: similarity with axis(a) is cos, with axis(b) is sin.
export const between = (a: number, b: number, angle: number): number[] =>
  axis(a).map((v, i) => v * Math.cos(angle) + (i === b ? Math.sin(angle) : 0));

export function newChunk(
  version: CorpusVersion,
  ordinal: number,
  locator: StoredChunk['locator'],
  embedding: number[] | null,
): StoredChunk {
  return {
    id: newId(),
    versionId: version.id,
    ordinal,
    heading: `${version.sourceCode} — ${String(ordinal)}`,
    body: `Texto ${String(ordinal)}`,
    locator,
    indexable: embedding !== null,
    embedding,
  };
}

// A dense unit vector at `angle` from axis(0), in a seeded random direction: like real embeddings,
// unlike sparse axes, which leave parts of an HNSW graph unreachable.
export function nearQuery(angle: number, seed: number, dimensions = 768): number[] {
  let state = seed * 2_654_435_761;
  const random = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648 - 0.5;
  };
  const direction = Array.from({ length: dimensions }, (_, i) => (i === 0 ? 0 : random()));
  const length = Math.hypot(...direction);
  return direction.map((v, i) => (i === 0 ? Math.cos(angle) : (Math.sin(angle) * v) / length));
}
