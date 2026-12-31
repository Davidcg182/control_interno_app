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

const paragraphXml = (text: string) =>
  `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;

// One cell per string, each with a single paragraph.
export const tableXml = (rows: readonly (readonly string[])[]) =>
  `<w:tbl><w:tblPr/><w:tblGrid/>${rows
    .map((cells) => `<w:tr>${cells.map((c) => `<w:tc>${paragraphXml(c)}</w:tc>`).join('')}</w:tr>`)
    .join('')}</w:tbl>`;

const documentXml = (paragraphs: readonly string[], bodyXml: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${paragraphs
    .map(paragraphXml)
    .join('')}${bodyXml}</w:body></w:document>`;

export const relationshipType = (name: string) =>
  `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${name}`;

// The relationships part of the document, with one external target.
export const externalRels = (type: string, target: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId9" Type="${relationshipType(type)}" Target="${target}" TargetMode="External"/>
</Relationships>`;

export const docxMainType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
export const docmMainType = 'application/vnd.ms-word.document.macroEnabled.main+xml';

// Builds a minimal .docx in memory, one paragraph per string: fixtures without versioned binaries.
export function makeDocx(
  paragraphs: readonly string[],
  options: {
    mainType?: string;
    bodyXml?: string;
    extraFiles?: Record<string, string | Uint8Array>;
  } = {},
): Uint8Array {
  const zip = new PizZip();
  zip.file('[Content_Types].xml', contentTypes(options.mainType ?? docxMainType));
  zip.file('_rels/.rels', rootRels);
  zip.file('word/document.xml', documentXml(paragraphs, options.bodyXml ?? ''));
  for (const [path, content] of Object.entries(options.extraFiles ?? {})) zip.file(path, content);
  return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
}

export function makeZip(files: Record<string, string | Uint8Array>): Uint8Array {
  const zip = new PizZip();
  for (const [path, content] of Object.entries(files)) zip.file(path, content);
  return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
}

export const documentXmlOf = (docx: Uint8Array): string =>
  new PizZip(docx).file('word/document.xml')?.asText() ?? '';

// The text a reader sees, one string per paragraph; a line break counts as \n.
export const paragraphsOf = (docx: Uint8Array): string[] =>
  [...documentXmlOf(docx).matchAll(/<w:p[ >].*?<\/w:p>/gs)].map(([paragraph]) =>
    [...paragraph.matchAll(/<w:br\/>|<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)]
      .map(([tag, text]) => (tag === '<w:br/>' ? '\n' : (text ?? '')))
      .join('')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&amp;', '&'),
  );

// Every part of a .docx as text, by its path.
export const filesOf = (docx: Uint8Array): Record<string, string> =>
  Object.fromEntries(
    Object.entries(new PizZip(docx).files).map(([path, file]) => [path, file.asText()]),
  );
