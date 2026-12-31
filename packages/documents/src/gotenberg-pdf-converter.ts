export interface GotenbergOptions {
  readonly url: string;
  readonly timeoutMs: number;
}

export type PdfConversion = { ok: true; value: Uint8Array } | { ok: false; error: 'unavailable' };

const unavailable: PdfConversion = { ok: false, error: 'unavailable' };
const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Photos at 150 dpi: a report weighs a third (docs/diseno/008-S0-02-plantilla-docx-pdf.md).
const imageSettings = {
  nativeQuality: '75',
  nativeReduceImageResolution: 'true',
  nativeMaxImageResolution: '150',
};

const isPdf = (bytes: Uint8Array) =>
  new TextDecoder('latin1').decode(bytes.subarray(0, 5)) === '%PDF-';

// Whatever goes wrong is one answer: the body of an error may quote the document.
export function createGotenbergPdfConverter({ url, timeoutMs }: GotenbergOptions) {
  const endpoint = new URL('/forms/libreoffice/convert', url);
  return {
    async convert(docx: Uint8Array): Promise<PdfConversion> {
      const form = new FormData();
      form.set('files', new Blob([new Uint8Array(docx)], { type: docxType }), 'document.docx');
      for (const [name, value] of Object.entries(imageSettings)) form.set(name, value);
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          body: form,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status !== 200) {
          await response.body?.cancel();
          return unavailable;
        }
        const pdf = await response.bytes();
        return isPdf(pdf) ? { ok: true, value: pdf } : unavailable;
      } catch {
        return unavailable;
      }
    },
  };
}
