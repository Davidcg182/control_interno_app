import Docxtemplater from 'docxtemplater';
import { isTemplateError, openDocx, templateOptions } from './docx-template.ts';

// No raw XML on purpose: whatever a person writes ends up as text.
export interface FillData {
  readonly [field: string]: string | boolean | readonly FillData[];
}

export interface FillRequest {
  readonly bytes: Uint8Array;
  readonly data: FillData;
  readonly maxResultBytes: number;
}

export type DocxFill =
  { ok: true; value: Uint8Array } | { ok: false; error: 'invalid_template' | 'too_large' };

// Outside the Char production of XML 1.0; \r too, since a line break is \n alone. docxtemplater's own
// cleaning leaves lone surrogates and U+FFFE, which break the document.
const notXmlText = /[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

// Photos will arrive as files, not as data: until then a raw XML tag always comes out empty, or a
// design could turn what a person wrote into markup.
const parser = (field: string) => ({
  get: (scope: FillData, { meta }: { meta: { part: { module?: string } } }) => {
    if (meta.part.module === 'rawxml') return '';
    const value = scope[field];
    return typeof value === 'string' ? value.replace(notXmlText, '') : value;
  },
});

export function fillDocx({ bytes, data, maxResultBytes }: FillRequest): DocxFill {
  const opened = openDocx(bytes);
  if (!opened.ok) {
    return { ok: false, error: opened.error === 'too_large' ? 'too_large' : 'invalid_template' };
  }
  try {
    const document = new Docxtemplater(opened.value, {
      ...templateOptions,
      parser,
      nullGetter: () => '',
    });
    document.render(data);
    const filled = document.toUint8Array({ compression: 'DEFLATE' });
    return filled.byteLength > maxResultBytes
      ? { ok: false, error: 'too_large' }
      : { ok: true, value: filled };
  } catch (error) {
    if (isTemplateError(error)) return { ok: false, error: 'invalid_template' };
    throw error;
  }
}
