import { makeDocx, paragraphsOf } from '@app/documents/testing';
import { expect, it } from 'vitest';
import { createDocxDocumentRenderer } from './docx-document-renderer.ts';

const renderer = createDocxDocumentRenderer();

it('fills a design with its values (CA1)', async () => {
  const filled = await renderer.fill(makeDocx(['Alcance: {scope}']), { scope: 'Contratación' });

  expect(filled.ok && paragraphsOf(filled.value)).toEqual(['Alcance: Contratación']);
});

it('answers failed for a design that cannot be filled', async () => {
  expect(await renderer.fill(new TextEncoder().encode('x'), {})).toEqual({
    ok: false,
    error: 'failed',
  });
});
