import { fillDocxTemplate } from '@app/documents/docx-renderer';
import { drawStrokes } from '@app/documents/stroke-image';
import { err, ok } from '@app/kernel/result';
import type { DocumentRenderer } from '../application/index.ts';

// The shape of the canvas, and the tallest that stays clear of the line above it in the FO-EM-03
// of the entity. Measured: docs/diseno/033-F1-08-aprobacion-firma.md.
const signatureSize = { widthMm: 30, heightMm: 10 } as const;

export const createDocxDocumentRenderer = (): DocumentRenderer => ({
  fill: async (design, values, signatures) => {
    const images = Object.fromEntries(
      Object.entries(signatures).map(([field, strokes]) => [
        field,
        { png: drawStrokes(strokes), ...signatureSize },
      ]),
    );
    const filled = await fillDocxTemplate(design, values, images);
    if (filled.ok) return ok(filled.value);
    return err(filled.error === 'busy' ? 'busy' : 'failed');
  },
});
