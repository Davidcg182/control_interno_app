import { describe, expect, it } from 'vitest';
import { childrenOf } from '../test/isolation/children.ts';
import { makeDocx } from '../test/make-docx.ts';
import { inspectionLimits } from './docx-template.ts';
import { inspectDocxTemplate } from './docx-template-inspector.ts';
import { readPdfLayout } from './pdf-layout-reader.ts';

describe('inspectDocxTemplate', { timeout: 30_000 }, () => {
  it('reads the tags in a process of its own, gone when it answers', async () => {
    const answer = await inspectDocxTemplate(makeDocx(['{auditTitle}']));

    expect(answer).toMatchObject({
      ok: true,
      value: { tags: [{ name: 'auditTitle', kind: 'value', children: [] }] },
    });
    expect(childrenOf(process.pid)).toEqual([]);
  });

  it('passes on why a file is refused', async () => {
    expect(await inspectDocxTemplate(new TextEncoder().encode('print("hola")'))).toEqual({
      ok: false,
      error: 'not_a_docx',
    });
    expect(await inspectDocxTemplate(makeDocx(['{name']))).toEqual({
      ok: false,
      error: 'invalid_template_syntax',
      issues: [{ id: 'unclosed_tag', tag: 'name' }],
    });
  });

  it('refuses a file over the size limit without opening a process', async () => {
    const reading = inspectDocxTemplate(new Uint8Array(inspectionLimits.maxFileBytes + 1));

    expect(childrenOf(process.pid)).toEqual([]);
    expect(await reading).toEqual({ ok: false, error: 'too_large' });
  });

  it('survives a document that inflates up to the limit (CA10)', async () => {
    const paragraphs = Array.from({ length: 400_000 }, () => 'x');
    const docx = makeDocx(['{auditTitle}', ...paragraphs]);

    const answer = await inspectDocxTemplate(docx);

    expect(answer).toEqual({ ok: false, error: 'unreadable' });
    expect(childrenOf(process.pid)).toEqual([]);
  });

  it.each([
    ['too many tags', Array.from({ length: 5001 }, (_, i) => `{t${String(i)}}`)],
    [
      'sections inside sections without end',
      [
        ...Array.from({ length: 21 }, (_, i) => `{#s${String(i)}}`),
        ...Array.from({ length: 21 }, (_, i) => `{/s${String(20 - i)}}`),
      ],
    ],
  ])('refuses a document with %s, which its reader would have to walk', async (_case, texts) => {
    expect(await inspectDocxTemplate(makeDocx(texts))).toEqual({ ok: false, error: 'too_large' });
  });

  it('shares the turn with the PDF reader (CA10)', async () => {
    const reading = inspectDocxTemplate(makeDocx(['{auditTitle}']));

    expect(
      await readPdfLayout(new TextEncoder().encode('%PDF-1.7'), {
        maxBytes: 100,
        maxPages: 1,
        timeoutMs: 1000,
        maxMemoryMb: 512,
        turnTimeoutMs: 1,
      }),
    ).toEqual({ ok: false, error: 'busy' });
    expect((await reading).ok).toBe(true);
  });
});
