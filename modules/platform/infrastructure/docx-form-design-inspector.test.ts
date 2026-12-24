import { makeDocx } from '@app/documents/testing';
import { expect, it } from 'vitest';
import { createDocxFormDesignInspector } from './docx-form-design-inspector.ts';

const inspector = createDocxFormDesignInspector();

it('gives the tags of a design', async () => {
  expect(await inspector.inspect(makeDocx(['{auditTitle}']))).toMatchObject({
    ok: true,
    value: { tags: [{ name: 'auditTitle', kind: 'value', children: [] }] },
  });
});

it('answers not_a_docx for a file that cannot be read within the limits (CA5, CA10)', async () => {
  const endless = makeDocx(Array.from({ length: 400_000 }, () => 'x'));

  expect(await inspector.inspect(endless)).toEqual({ ok: false, error: 'not_a_docx' });
}, 30_000);
