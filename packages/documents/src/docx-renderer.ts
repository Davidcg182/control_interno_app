import type { DocxFill, FillData } from './docx-filler.ts';
import type { FillImages } from './docx-images.ts';
import { inspectionLimits } from './docx-template.ts';
import { type IsolationFailure, isolationLimits, readIsolated } from './isolated-reader.ts';

export type { FillData } from './docx-filler.ts';
export type { FillImage, FillImages } from './docx-images.ts';

export const fillLimits = {
  maxDataBytes: 1024 * 1024,
  maxResultBytes: 20 * 1024 * 1024,
} as const;

export type FilledDocx = DocxFill | { ok: false; error: IsolationFailure };

// A person uploaded the design, so it is filled where the files that may be hostile are read.
export async function fillDocxTemplate(
  bytes: Uint8Array,
  data: FillData,
  images: FillImages = {},
  limits: { maxDataBytes: number; maxResultBytes: number } = fillLimits,
): Promise<FilledDocx> {
  if (
    bytes.byteLength > inspectionLimits.maxFileBytes ||
    Buffer.byteLength(JSON.stringify(data)) > limits.maxDataBytes
  ) {
    return { ok: false, error: 'too_large' };
  }
  const { maxResultBytes } = limits;
  const filled = await readIsolated<DocxFill>(
    { task: 'docx_fill', bytes, data, images, maxResultBytes },
    isolationLimits,
  );
  return filled.ok ? filled.value : filled;
}
