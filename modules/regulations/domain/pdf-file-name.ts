import { err, ok, type Result } from '@app/kernel/result';

export type PdfFileNameError = 'invalid_source_file' | 'unsupported_file_extension';

// Only the last extension counts; the content decides later whether it is a PDF.
export function checkPdfFileName(name: string): Result<string, PdfFileNameError> {
  const fileName = name.trim();
  if (fileName.length < 1 || fileName.length > 255) return err('invalid_source_file');
  return /\.pdf$/i.test(fileName) ? ok(fileName) : err('unsupported_file_extension');
}
