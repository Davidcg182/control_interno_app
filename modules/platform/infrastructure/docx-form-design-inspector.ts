import { inspectDocxTemplate } from '@app/documents/docx-template-inspector';
import type { FormDesignInspector } from '../application/index.ts';

// A document that exhausts the time or the memory of a read is as useless as a damaged one.
export const createDocxFormDesignInspector = (): FormDesignInspector => ({
  inspect: async (bytes) => {
    const inspection = await inspectDocxTemplate(bytes);
    if (!inspection.ok && (inspection.error === 'timeout' || inspection.error === 'unreadable')) {
      return { ok: false, error: 'not_a_docx' };
    }
    return inspection;
  },
});
