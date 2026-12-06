import PizZip from 'pizzip';

const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const contentTypes = (mainType: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="${mainType}"/>
</Types>`;

const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const documentXml = (paragraphs: readonly string[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`)
    .join('')}</w:body></w:document>`;

export const docxMainType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
export const docmMainType = 'application/vnd.ms-word.document.macroEnabled.main+xml';

// Builds a minimal .docx in memory, one paragraph per string: fixtures without versioned binaries.
export function makeDocx(
  paragraphs: readonly string[],
  options: { mainType?: string; extraFiles?: Record<string, string | Uint8Array> } = {},
): Uint8Array {
  const zip = new PizZip();
  zip.file('[Content_Types].xml', contentTypes(options.mainType ?? docxMainType));
  zip.file('_rels/.rels', rootRels);
  zip.file('word/document.xml', documentXml(paragraphs));
  for (const [path, content] of Object.entries(options.extraFiles ?? {})) zip.file(path, content);
  return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
}

export function makeZip(files: Record<string, string | Uint8Array>): Uint8Array {
  const zip = new PizZip();
  for (const [path, content] of Object.entries(files)) zip.file(path, content);
  return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
}
