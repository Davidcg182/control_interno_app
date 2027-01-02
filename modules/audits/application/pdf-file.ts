import { err, ok, type Result } from '@app/kernel/result';

export const maxPdfBytes = 20 * 1024 * 1024;

// Only what it starts with: nobody opens an uploaded file, and it is always given as a download.
export function checkPdf(bytes: Uint8Array): Result<undefined, 'not_a_pdf' | 'too_large'> {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 5));
  if (start !== '%PDF-') return err('not_a_pdf');
  return bytes.byteLength > maxPdfBytes ? err('too_large') : ok(undefined);
}
