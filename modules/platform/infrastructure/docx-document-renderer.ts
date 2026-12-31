import { fillDocxTemplate } from '@app/documents/docx-renderer';
import { err, ok } from '@app/kernel/result';
import type { DocumentRenderer } from '../application/index.ts';

export const createDocxDocumentRenderer = (): DocumentRenderer => ({
  fill: async (design, values) => {
    const filled = await fillDocxTemplate(design, values);
    if (filled.ok) return ok(filled.value);
    return err(filled.error === 'busy' ? 'busy' : 'failed');
  },
});
