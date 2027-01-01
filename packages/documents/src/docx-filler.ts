import Docxtemplater from 'docxtemplater';
import { createImageInserter, type FillImages } from './docx-images.ts';
import { isTemplateError, openDocx, templateOptions } from './docx-template.ts';

// No raw XML on purpose: whatever a person writes ends up as text.
export interface FillData {
  readonly [field: string]: string | boolean | readonly FillData[];
}

export interface FillRequest {
  readonly bytes: Uint8Array;
  readonly data: FillData;
  readonly images: FillImages;
  readonly maxResultBytes: number;
}

export type DocxFill =
  { ok: true; value: Uint8Array } | { ok: false; error: 'invalid_template' | 'too_large' };

// Outside the Char production of XML 1.0; \r too, since a line break is \n alone. docxtemplater's own
// cleaning leaves lone surrogates and U+FFFE, which break the document.
const notXmlText = /[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

// A raw XML tag never takes its value from the data, or a design could turn what a person wrote into
// markup: it gets an image given for it, and only outside the lists, whose rows share their names.
const parserWith = (data: FillData, imageXml: (field: string) => string) => (field: string) => ({
  get: (scope: FillData, { meta }: { meta: { part: { module?: string } } }) => {
    if (meta.part.module === 'rawxml') return scope === data ? imageXml(field) : '';
    const value = scope[field];
    return typeof value === 'string' ? value.replace(notXmlText, '') : value;
  },
});

export function fillDocx({ bytes, data, images, maxResultBytes }: FillRequest): DocxFill {
  const opened = openDocx(bytes);
  if (!opened.ok) {
    return { ok: false, error: opened.error === 'too_large' ? 'too_large' : 'invalid_template' };
  }
  const inserter = createImageInserter(images);
  try {
    const document = new Docxtemplater(opened.value, {
      ...templateOptions,
      parser: parserWith(data, inserter.xmlFor),
      nullGetter: () => '',
    });
    document.render(data);
    inserter.addFilesTo(document.getZip());
    const filled = document.toUint8Array({ compression: 'DEFLATE' });
    return filled.byteLength > maxResultBytes
      ? { ok: false, error: 'too_large' }
      : { ok: true, value: filled };
  } catch (error) {
    if (isTemplateError(error)) return { ok: false, error: 'invalid_template' };
    throw error;
  }
}
