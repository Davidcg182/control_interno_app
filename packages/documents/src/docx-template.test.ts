import { createHash } from 'node:crypto';
import PizZip from 'pizzip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  docmMainType,
  externalRels,
  makeDocx,
  makeZip,
  relationshipType,
} from '../test/make-docx.ts';
import { inspectDocxTemplate, inspectionLimits } from './docx-template.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// Overwrites the uncompressed size that the central directory declares for every entry.
function lieAboutUncompressedSize(zip: Uint8Array, declared: number): Uint8Array {
  const bytes = zip.slice();
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < bytes.length - 4; i++) {
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, declared, true);
  }
  return bytes;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('inspectDocxTemplate', () => {
  it('lists the tags of a template as a neutral tree, with the hash and size of the file', () => {
    const docx = makeDocx([
      'Título: {auditTitle}',
      '{#findings}{title}{/findings}',
      '{^hasScope}Sin alcance{/hasScope}',
      '{@photos}',
    ]);

    const result = inspectDocxTemplate(docx);

    expect(result).toEqual({
      ok: true,
      value: {
        tags: [
          { name: 'auditTitle', kind: 'value', children: [] },
          {
            name: 'findings',
            kind: 'section',
            children: [{ name: 'title', kind: 'value', children: [] }],
          },
          { name: 'hasScope', kind: 'inverted_section', children: [] },
          { name: 'photos', kind: 'raw_xml', children: [] },
        ],
        sha256: sha256(docx),
        sizeBytes: docx.byteLength,
      },
    });
  });

  it('rejects an OLE .doc (Word 97-2003) as not_a_docx', () => {
    const ole = new Uint8Array([
      0xd0,
      0xcf,
      0x11,
      0xe0,
      0xa1,
      0xb1,
      0x1a,
      0xe1,
      ...new Uint8Array(504),
    ]);

    expect(inspectDocxTemplate(ole)).toEqual({ ok: false, error: 'not_a_docx' });
  });

  it('rejects a zip without word/document.xml as not_a_docx', () => {
    const zip = makeZip({ '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<workbook/>' });

    expect(inspectDocxTemplate(zip)).toEqual({ ok: false, error: 'not_a_docx' });
  });

  it('rejects a macro-enabled document by its content type or by its VBA project', () => {
    const docm = makeDocx(['{x}'], { mainType: docmMainType });
    const withVba = makeDocx(['{x}'], { extraFiles: { 'word/vbaProject.bin': 'binary' } });

    expect(inspectDocxTemplate(docm)).toEqual({ ok: false, error: 'macro_enabled' });
    expect(inspectDocxTemplate(withVba)).toEqual({ ok: false, error: 'macro_enabled' });
  });

  it('rejects broken template syntax with the docxtemplater error ids and tags', () => {
    const docx = makeDocx(['{#findings}{title}', '{name']);

    expect(inspectDocxTemplate(docx)).toEqual({
      ok: false,
      error: 'invalid_template_syntax',
      issues: [
        { id: 'unclosed_tag', tag: 'name' },
        { id: 'unclosed_loop', tag: 'findings' },
      ],
    });
  });

  it('rejects a raw XML tag that shares its paragraph with text', () => {
    expect(inspectDocxTemplate(makeDocx(['Fotos: {@photos}']))).toEqual({
      ok: false,
      error: 'invalid_template_syntax',
      issues: [{ id: 'raw_xml_tag_should_be_only_text_in_paragraph', tag: 'photos' }],
    });
  });

  describe('content outside the file (CA9)', () => {
    const relsPath = 'word/_rels/document.xml.rels';
    const withRels = (rels: string, path = relsPath) =>
      inspectDocxTemplate(makeDocx(['{x}'], { extraFiles: { [path]: rels } }));
    const url = 'http://169.254.169.254/latest';

    it.each(['image', 'attachedTemplate', 'oleObject', 'subDocument', 'frame'])(
      'rejects an external %s',
      (type) => {
        expect(withRels(externalRels(type, url))).toEqual({ ok: false, error: 'external_content' });
      },
    );

    it.each(['word/_rels/header1.xml.rels', '_rels/.rels', 'word/_rels/HEADER2.XML.RELS'])(
      'looks at every relationships part: %s',
      (path) => {
        expect(withRels(externalRels('image', url), path)).toEqual({
          ok: false,
          error: 'external_content',
        });
      },
    );

    it.each([
      ['single quotes', externalRels('image', url).replaceAll('"', "'")],
      ['an encoded mode', externalRels('image', url).replace('"External"', '"&#69;xternal"')],
      ['another case', externalRels('image', url).replace('"External"', '"external"')],
      [
        'a namespace prefix',
        externalRels('image', url)
          .replace('xmlns=', 'xmlns:p=')
          .replaceAll('<Relationship', '<p:Relationship')
          .replaceAll('</Relationship', '</p:Relationship'),
      ],
      ['XML that cannot be read', '<Relationships><Relationship'],
    ])('is not fooled by %s', (_case, rels) => {
      expect(withRels(rels)).toEqual({ ok: false, error: 'external_content' });
    });

    it('accepts an ordinary hyperlink and an internal image', () => {
      expect(withRels(externalRels('hyperlink', 'https://www.funcionpublica.gov.co')).ok).toBe(
        true,
      );
      expect(
        withRels(
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relationshipType('image')}" Target="media/a.png"/></Relationships>`,
        ).ok,
      ).toBe(true);
    });
  });

  describe('limits, checked before the zip is opened', () => {
    const openZip = () => vi.spyOn(PizZip.prototype, 'load');

    it('rejects a file larger than the size limit', () => {
      const spy = openZip();
      const big = new Uint8Array(inspectionLimits.maxFileBytes + 1);
      big.set([0x50, 0x4b, 0x03, 0x04]);

      expect(inspectDocxTemplate(big)).toEqual({ ok: false, error: 'too_large' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('rejects a zip with more entries than the limit', () => {
      const files = Object.fromEntries(
        Array.from({ length: inspectionLimits.maxEntries }, (_, i) => [
          `word/media/f${String(i)}.xml`,
          'x',
        ]),
      );
      const spy = openZip();

      expect(inspectDocxTemplate(makeDocx(['{x}'], { extraFiles: files }))).toEqual({
        ok: false,
        error: 'too_large',
      });
      expect(spy).not.toHaveBeenCalled();
    });

    // Slow by nature (it compresses a file the size of the limit): in a full parallel run it
    // outgrows 5 s.
    it(
      'rejects a zip whose declared uncompressed size exceeds the limit',
      { timeout: 15_000 },
      () => {
        const docx = makeDocx(['{x}'], {
          extraFiles: { 'word/media/big.xml': 'a'.repeat(inspectionLimits.maxUncompressedBytes) },
        });
        const spy = openZip();

        expect(inspectDocxTemplate(docx)).toEqual({ ok: false, error: 'too_large' });
        expect(spy).not.toHaveBeenCalled();
      },
    );

    it('rejects a zip that inflates beyond the size its directory declares (zip bomb)', () => {
      const docx = lieAboutUncompressedSize(
        makeDocx(['{x}'], { extraFiles: { 'word/media/bomb.xml': 'a'.repeat(1_000_000) } }),
        10,
      );
      const spy = openZip();

      expect(inspectDocxTemplate(docx)).toEqual({ ok: false, error: 'too_large' });
      expect(spy).not.toHaveBeenCalled();
    });
  });
});
