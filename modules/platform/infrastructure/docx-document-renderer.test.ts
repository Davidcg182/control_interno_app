import { documentXmlOf, filesOf, makeDocx, paragraphsOf } from '@app/documents/testing';
import { expect, it } from 'vitest';
import { createDocxDocumentRenderer } from './docx-document-renderer.ts';

const renderer = createDocxDocumentRenderer();

it('fills a design with its values (CA1)', async () => {
  const filled = await renderer.fill(makeDocx(['Alcance: {scope}']), { scope: 'Contratación' }, {});

  expect(filled.ok && paragraphsOf(filled.value)).toEqual(['Alcance: Contratación']);
});

it('draws a signature in its box, 3 by 1 centimetres (F1-08, CA4)', async () => {
  const filled = await renderer.fill(
    makeDocx(['{@signature}', 'Firma']),
    { signature: '' },
    {
      signature: [
        [
          [0, 0],
          [500, 150],
        ],
      ],
    },
  );

  if (!filled.ok) throw new Error(filled.error);
  expect(documentXmlOf(filled.value)).toContain('<wp:extent cx="1080000" cy="360000"/>');
  expect(Object.keys(filesOf(filled.value)).filter((n) => n.endsWith('.png'))).toHaveLength(1);
});

it('answers failed for a design that cannot be filled', async () => {
  expect(await renderer.fill(new TextEncoder().encode('x'), {}, {})).toEqual({
    ok: false,
    error: 'failed',
  });
});
