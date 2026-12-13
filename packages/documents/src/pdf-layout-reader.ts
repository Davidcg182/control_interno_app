import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import type { PdfPage, PdfReadFailure, WorkerAnswer } from './pdf-layout-worker.ts';

export type { PdfLine, PdfPage, PdfReadFailure, PdfRun } from './pdf-layout-worker.ts';

export interface PdfLayout {
  readonly pageCount: number;
  readonly pages: readonly PdfPage[];
  readonly sha256: string;
  readonly sizeBytes: number;
}

export type PdfLayoutResult = { ok: true; value: PdfLayout } | { ok: false; error: PdfReadFailure };

export interface PdfReadLimits {
  readonly maxBytes: number;
  readonly maxPages: number;
  readonly timeoutMs: number;
  readonly maxMemoryMb: number;
}

export const pdfReadLimits: PdfReadLimits = {
  maxBytes: 20 * 1024 * 1024,
  maxPages: 300,
  timeoutMs: 60_000,
  maxMemoryMb: 512,
};

const signature = new TextEncoder().encode('%PDF-');
const encryptKey = Buffer.from('/Encrypt');

const startsLikePdf = (bytes: Uint8Array) => signature.every((b, i) => bytes[i] === b);

const failed = (error: PdfReadFailure): PdfLayoutResult => ({ ok: false, error });

// The file may come from outside: it is parsed in a worker with a memory cap that is terminated
// when the time is up, and only the reason leaves (pdf.js messages may quote the file). With
// tables, a tagged table gives one line per row and artifacts (headers, page numbers) are left out.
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
  const answer = await runWorker(bytes.slice(), limits, options.tables ?? false);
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

function runWorker(
  data: Uint8Array,
  limits: PdfReadLimits,
  tables: boolean,
): Promise<WorkerAnswer> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./pdf-layout-worker.ts', import.meta.url), {
      workerData: { data, maxPages: limits.maxPages, tables },
      transferList: [data.buffer as ArrayBuffer],
      resourceLimits: { maxOldGenerationSizeMb: limits.maxMemoryMb },
    });
    let settled = false;
    const settle = (answer: WorkerAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(answer);
    };
    const timer = setTimeout(() => {
      settle({ ok: false, error: 'timeout' });
    }, limits.timeoutMs);
    worker.once('message', settle);
    // Out of memory or any crash of the worker: the file is unreadable, never a partial layout.
    worker.once('error', () => {
      settle({ ok: false, error: 'unreadable' });
    });
    worker.once('exit', () => {
      settle({ ok: false, error: 'unreadable' });
    });
  });
}
