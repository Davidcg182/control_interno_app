import { DOMParser, onErrorStopParsing, XMLSerializer } from '@xmldom/xmldom';
import type PizZip from 'pizzip';

export interface FillImage {
  readonly png: Uint8Array;
  readonly widthMm: number;
  readonly heightMm: number;
}

// By the field of the design that asks for it.
export type FillImages = Readonly<Record<string, FillImage>>;

const emuPerMm = 36_000;
const imageType = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const relationshipsXml =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>';
// Far above the ids Word gives to the drawings of a design.
const firstDrawingId = 1_000_000;

// The line the picture hangs from, of exactly one point: without a picture there is no line at all.
const lineMm = 0.35;

const emu = (mm: number) => String(Math.round(mm * emuPerMm));

// Floats over the blank space above its line, as signing on paper does: in the line, it would push
// a form that fills its page onto a second one. Why: docs/diseno/033-F1-08-aprobacion-firma.md.
const pictureXml = (relationshipId: string, drawingId: number, image: FillImage) => {
  const size = `cx="${emu(image.widthMm)}" cy="${emu(image.heightMm)}"`;
  const named = `id="${String(drawingId)}" name="${relationshipId}"`;
  const position = `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>center</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${emu(lineMm - image.heightMm)}</wp:posOffset></wp:positionV>`;
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="2"/></w:rPr><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${String(drawingId)}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">${position}<wp:extent ${size}/><wp:wrapNone/><wp:docPr ${named}/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr ${named}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationshipId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`;
};

function withChild(xml: string, name: string, attributes: Record<string, string>): string {
  const document = new DOMParser({ onError: onErrorStopParsing }).parseFromString(xml, 'text/xml');
  const root = document.documentElement;
  if (!root) throw new Error('A part of the document has no root element');
  const qualified = root.prefix ? `${root.prefix}:${name}` : name;
  const child = document.createElementNS(root.namespaceURI, qualified);
  for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, value);
  root.insertBefore(child, root.firstChild);
  return new XMLSerializer().serializeToString(document);
}

const textOf = (zip: PizZip, path: string) => zip.file(path)?.asText();

/** Hands out the markup of each picture while a design is filled, and then adds their files. */
export function createImageInserter(images: FillImages) {
  const used = new Map<string, string>();
  let drawings = 0;
  return {
    // Built here from sizes and ids alone: nothing a person wrote becomes markup.
    xmlFor: (field: string): string => {
      const image = Object.hasOwn(images, field) ? images[field] : undefined;
      if (!image) return '';
      const relationshipId = used.get(field) ?? `appPicture${String(used.size + 1)}`;
      used.set(field, relationshipId);
      drawings += 1;
      return pictureXml(relationshipId, firstDrawingId + drawings, image);
    },
    addFilesTo: (zip: PizZip): void => {
      if (used.size === 0) return;
      const types = textOf(zip, '[Content_Types].xml') ?? '';
      if (!/Extension="png"/i.test(types)) {
        zip.file(
          '[Content_Types].xml',
          withChild(types, 'Default', { Extension: 'png', ContentType: 'image/png' }),
        );
      }
      // Each part, the headers too, has relationships of its own.
      const parts = Object.keys(zip.files).filter((name) => /^word\/[^/]+\.xml$/.test(name));
      for (const [field, relationshipId] of used) {
        const target = `media/${relationshipId}.png`;
        zip.file(`word/${target}`, images[field]?.png ?? new Uint8Array());
        for (const part of parts) {
          if (!textOf(zip, part)?.includes(`r:embed="${relationshipId}"`)) continue;
          const path = part.replace(/^word\/(.*)$/, 'word/_rels/$1.rels');
          const attributes = { Id: relationshipId, Type: imageType, Target: target };
          zip.file(
            path,
            withChild(textOf(zip, path) ?? relationshipsXml, 'Relationship', attributes),
          );
        }
      }
    },
  };
}
