import { createHash } from 'node:crypto';
import { isolationLimits, type IsolationLimits, readIsolated } from './isolated-reader.ts';
import type { PdfAnswer, PdfPage, PdfReadFailure } from './pdf-layout.ts';

export type { PdfLine, PdfPage, PdfReadFailure, PdfRun } from './pdf-layout.ts';

export interface PdfLayout {
  readonly pageCount: number;
  readonly pages: readonly PdfPage[];
  readonly sha256: string;
  readonly sizeBytes: number;
}

export type PdfLayoutResult = { ok: true; value: PdfLayout } | { ok: false; error: PdfReadFailure };

export interface PdfReadLimits extends IsolationLimits {
  readonly maxBytes: number;
  readonly maxPages: number;
}

export const pdfReadLimits: PdfReadLimits = {
  maxBytes: 20 * 1024 * 1024,
  maxPages: 300,
  ...isolationLimits,
};

const signature = new TextEncoder().encode('%PDF-');
const encryptKey = Buffer.from('/Encrypt');

const startsLikePdf = (bytes: Uint8Array) => signature.every((b, i) => bytes[i] === b);

const failed = (error: PdfReadFailure): PdfLayoutResult => ({ ok: false, error });

// The file may come from outside: it is parsed in an isolated process. With tables, a tagged table
// gives one line per row and artifacts (headers, page numbers) are left out.
export async function readPdfLayout(
  bytes: Uint8Array,
  limits: PdfReadLimits = pdfReadLimits,
  options: { tables?: boolean } = {},
): Promise<PdfLayoutResult> {
  if (bytes.byteLength > limits.maxBytes) return failed('too_large');
  if (!startsLikePdf(bytes)) return failed('not_a_pdf');
  // An encryption dictionary is refused before pdf.js tries an empty password on it.
  if (Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(encryptKey)) {
    return failed('encrypted');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const { maxPages } = limits;
  const read = await readIsolated<PdfAnswer>(
    { task: 'pdf_layout', bytes, maxPages, tables: options.tables ?? false },
    limits,
  );
  const answer = read.ok ? read.value : read;
  if (!answer.ok) return answer;
  return {
    ok: true,
    value: {
      pageCount: answer.pages.length,
      pages: answer.pages,
      sha256,
      sizeBytes: bytes.byteLength,
    },
  };
}
