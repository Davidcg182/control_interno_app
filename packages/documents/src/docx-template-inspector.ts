import { type DocxInspection, inspectionLimits } from './docx-template.ts';
import { isolationLimits, readIsolated } from './isolated-reader.ts';

export type { InspectedTag, InspectedTagKind, TemplateSyntaxIssue } from './docx-template.ts';
export { inspectionLimits } from './docx-template.ts';

export type IsolatedDocxInspection =
  | DocxInspection
  | { ok: false; error: 'busy' }
  | { ok: false; error: 'timeout' }
  | { ok: false; error: 'unreadable' };

// The file may come from outside: the zip is opened and compiled in an isolated process.
export async function inspectDocxTemplate(bytes: Uint8Array): Promise<IsolatedDocxInspection> {
  if (bytes.byteLength > inspectionLimits.maxFileBytes) return { ok: false, error: 'too_large' };
  const read = await readIsolated<DocxInspection>(
    { task: 'docx_template', bytes },
    isolationLimits,
  );
  return read.ok ? read.value : read;
}
