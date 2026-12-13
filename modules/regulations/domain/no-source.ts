import { documentName } from './citation.ts';
import type { MissingReference, Resolution } from './references.ts';

export const noSourceReasonCodes = [
  'missing_document',
  'missing_article',
  'missing_literal',
  'missing_numeral',
  'missing_section',
  'retired',
  'outside_selection',
  'none_selected',
  'below_threshold',
  'empty',
] as const;

export type NoSourceReason =
  | MissingReference
  | { readonly code: 'none_selected' }
  | { readonly code: 'below_threshold'; readonly similarity: number; readonly threshold: number }
  | { readonly code: 'empty' };

export type SourceDecision = { kind: 'source' } | { kind: 'no_source'; reason: NoSourceReason };

// First barrier of "sin fuente": a reference to something the corpus lacks, nothing found, or a
// best match too far from the query. An exact reference that resolved answers by itself.
export function decideSource(
  resolution: Resolution | undefined,
  bestSimilarity: number | null,
  threshold: number,
): SourceDecision {
  if (resolution?.status === 'missing') return { kind: 'no_source', reason: resolution.reason };
  if (resolution?.status === 'found' && resolution.targets.length > 0) return { kind: 'source' };
  if (bestSimilarity === null) return { kind: 'no_source', reason: { code: 'empty' } };
  if (bestSimilarity < threshold) {
    return {
      kind: 'no_source',
      reason: { code: 'below_threshold', similarity: bestSimilarity, threshold },
    };
  }
  return { kind: 'source' };
}

const decimal = (n: number) => n.toFixed(3).replace('.', ',');
const ofDocument = (document: string | undefined) =>
  document ? ` de ${documentName(document)}` : '';

export function describeNoSource(reason: NoSourceReason): string {
  switch (reason.code) {
    case 'missing_document':
      return `${documentName(reason.document)} no está en el corpus`;
    case 'missing_article':
      return reason.document
        ? `${documentName(reason.document)} no tiene artículo ${reason.article} en el corpus`
        : `ninguna norma del corpus tiene artículo ${reason.article}`;
    case 'missing_literal':
      return `el artículo ${reason.article}${ofDocument(reason.document)} no tiene literal ${reason.literal}`;
    case 'missing_numeral':
      return `el artículo ${reason.article}${ofDocument(reason.document)} no tiene numeral ${reason.numeral}`;
    case 'missing_section':
      return `${documentName(reason.document)} no tiene la sección «${reason.section}»`;
    case 'retired':
      return `${documentName(reason.document)} está retirada desde el ${reason.retiredFrom}`;
    case 'outside_selection':
      return `${documentName(reason.document)} no está entre las normas elegidas para la auditoría`;
    case 'none_selected':
      return 'la auditoría no tiene normas elegidas';
    case 'below_threshold':
      return `mejor similitud ${decimal(reason.similarity)} < umbral ${decimal(reason.threshold)}`;
    case 'empty':
      return 'la búsqueda no devolvió fragmentos';
  }
}
