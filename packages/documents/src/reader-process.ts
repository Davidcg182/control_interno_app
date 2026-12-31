import type { FillRequest } from './docx-filler.ts';
import type { PdfRequest } from './pdf-layout.ts';

export type ReadRequest =
  | ({ task: 'pdf_layout' } & PdfRequest)
  | ({ task: 'docx_fill' } & FillRequest)
  | { task: 'docx_template'; bytes: Uint8Array };

// Each library is loaded only by the read that needs it: their memory counts towards the limit.
async function read(request: ReadRequest) {
  if (request.task === 'pdf_layout') return (await import('./pdf-layout.ts')).readPdfPages(request);
  if (request.task === 'docx_fill') return (await import('./docx-filler.ts')).fillDocx(request);
  return (await import('./docx-template.ts')).inspectDocxTemplate(request.bytes);
}

process.once('message', (request: ReadRequest) => {
  void read(request).then((answer) => process.send?.(answer));
});
