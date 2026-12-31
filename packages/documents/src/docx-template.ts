import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { DOMParser, onErrorStopParsing } from '@xmldom/xmldom';
import Docxtemplater from 'docxtemplater';
import inspectModule from 'docxtemplater/js/inspect-module.js';
import PizZip from 'pizzip';

type InspectModule = InstanceType<typeof inspectModule.default>;
// The .d.ts declares an ES default export, but the file is CommonJS: Node's default import is
// module.exports, a factory.
const newInspectModule = inspectModule as unknown as () => InspectModule;

export type InspectedTagKind = 'value' | 'section' | 'inverted_section' | 'raw_xml';

export interface InspectedTag {
  readonly name: string;
  readonly kind: InspectedTagKind;
  readonly children: readonly InspectedTag[];
}

export interface TemplateSyntaxIssue {
  readonly id: string;
  readonly tag?: string;
}

export type DocxRefusal = 'not_a_docx' | 'macro_enabled' | 'external_content' | 'too_large';

export type DocxInspection =
  | {
      ok: true;
      value: { tags: readonly InspectedTag[]; sha256: string; sizeBytes: number };
    }
  | { ok: false; error: DocxRefusal }
  | { ok: false; error: 'invalid_template_syntax'; issues: readonly TemplateSyntaxIssue[] };

export const inspectionLimits = {
  maxFileBytes: 10 * 1024 * 1024,
  maxEntries: 1000,
  maxUncompressedBytes: 50 * 1024 * 1024,
  // The tags leave the isolated process: whoever asked walks them in its own.
  maxTags: 5000,
  maxTagDepth: 20,
} as const;

type GuardError = 'not_a_docx' | 'too_large';

class GuardFailure extends Error {
  readonly reason: GuardError;
  constructor(reason: GuardError) {
    super(reason);
    this.reason = reason;
  }
}

const fail = (reason: GuardError): never => {
  throw new GuardFailure(reason);
};

const localFileHeader = 0x04034b50;
const centralDirectoryHeader = 0x02014b50;
const endOfCentralDirectory = 0x06054b50;
const maxCommentBytes = 0xffff;

// Reads the central directory (APPNOTE 4.3.12) and inflates each entry with a cap at its declared
// size, so neither a long directory nor a lying size makes us allocate past the limits.
function guardZip(bytes: Uint8Array): string[] {
  if (bytes.byteLength > inspectionLimits.maxFileBytes) fail('too_large');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) =>
    at + 2 <= bytes.byteLength ? view.getUint16(at, true) : fail('not_a_docx');
  const u32 = (at: number) =>
    at + 4 <= bytes.byteLength ? view.getUint32(at, true) : fail('not_a_docx');
  if (bytes.byteLength < 22 || u32(0) !== localFileHeader) fail('not_a_docx');

  let end = -1;
  for (
    let at = bytes.byteLength - 22;
    at >= Math.max(0, bytes.byteLength - 22 - maxCommentBytes);
    at--
  ) {
    if (view.getUint32(at, true) === endOfCentralDirectory) {
      end = at;
      break;
    }
  }
  if (end < 0) fail('not_a_docx');
  const entries = u16(end + 10);
  if (entries > inspectionLimits.maxEntries) fail('too_large');
  // ZIP64 markers: a document this small never needs them.
  if (entries === 0xffff || u32(end + 16) === 0xffffffff) fail('not_a_docx');

  const names: string[] = [];
  let declaredTotal = 0;
  let at = u32(end + 16);
  for (let i = 0; i < entries; i++) {
    if (u32(at) !== centralDirectoryHeader) fail('not_a_docx');
    const flags = u16(at + 8);
    const method = u16(at + 10);
    const compressedSize = u32(at + 20);
    const uncompressedSize = u32(at + 24);
    const nameLength = u16(at + 28);
    const localOffset = u32(at + 42);
    if ((flags & 0x1) !== 0 || (method !== 0 && method !== 8)) fail('not_a_docx');
    declaredTotal += uncompressedSize;
    if (declaredTotal > inspectionLimits.maxUncompressedBytes) fail('too_large');
    names.push(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    checkEntryData(bytes, u16, u32, { localOffset, method, compressedSize, uncompressedSize });
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
  }
  return names;
}

function checkEntryData(
  bytes: Uint8Array,
  u16: (at: number) => number,
  u32: (at: number) => number,
  entry: { localOffset: number; method: number; compressedSize: number; uncompressedSize: number },
): void {
  if (u32(entry.localOffset) !== localFileHeader) fail('not_a_docx');
  const start = entry.localOffset + 30 + u16(entry.localOffset + 26) + u16(entry.localOffset + 28);
  if (start + entry.compressedSize > bytes.byteLength) fail('not_a_docx');
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) fail('not_a_docx');
    return;
  }
  let inflated: Buffer;
  try {
    inflated = inflateRawSync(bytes.subarray(start, start + entry.compressedSize), {
      maxOutputLength: Math.max(1, entry.uncompressedSize),
    });
  } catch (error) {
    return fail(error instanceof RangeError ? 'too_large' : 'not_a_docx');
  }
  if (inflated.byteLength !== entry.uncompressedSize) fail('not_a_docx');
}

interface StructuredPart {
  type: string;
  value?: string;
  module?: string;
  inverted?: boolean;
  subparsed?: StructuredPart[];
}

const kindOf = (part: StructuredPart): InspectedTagKind => {
  if (part.module === undefined) return 'value';
  if (part.module === 'loop') return part.inverted ? 'inverted_section' : 'section';
  if (part.module === 'rawxml') return 'raw_xml';
  throw new Error(`Unexpected docxtemplater module ${part.module}`);
};

const toTags = (parts: readonly StructuredPart[]): InspectedTag[] =>
  parts
    .filter((part) => part.type === 'placeholder' && part.value !== undefined)
    .map((part) => ({
      name: part.value ?? '',
      kind: kindOf(part),
      children: toTags(part.subparsed ?? []),
    }));

interface TemplateErrorLike {
  name: string;
  properties: { id: string; xtag?: string; errors?: TemplateErrorLike[] };
}

export const isTemplateError = (error: unknown): error is TemplateErrorLike =>
  error instanceof Error && error.name === 'TemplateError' && 'properties' in error;

// Only the id and the tag leave: docxtemplater's explanation and context carry document XML.
const issuesOf = (error: TemplateErrorLike): TemplateSyntaxIssue[] =>
  (error.properties.errors ?? [error]).map(({ properties: { id, xtag } }) => ({
    id,
    ...(xtag === undefined ? {} : { tag: xtag }),
  }));

function isWithinTagLimits(tags: readonly InspectedTag[]): boolean {
  let level = tags;
  let count = 0;
  for (let depth = 0; level.length > 0; depth += 1) {
    count += level.length;
    if (depth >= inspectionLimits.maxTagDepth || count > inspectionLimits.maxTags) return false;
    level = level.flatMap((tag) => tag.children);
  }
  return true;
}

const isInternal = (mode: string | null) => mode === null || mode === 'Internal';

// Converting the document would fetch it from our server (SSRF); a hyperlink waits for a click.
function linksOutside(rels: string): boolean {
  try {
    const xml = new DOMParser({ onError: onErrorStopParsing }).parseFromString(rels, 'text/xml');
    return [...xml.getElementsByTagNameNS('*', 'Relationship')].some(
      (relationship) =>
        !isInternal(relationship.getAttribute('TargetMode')) &&
        !(relationship.getAttribute('Type') ?? '').endsWith('/hyperlink'),
    );
  } catch {
    // What cannot be read cannot be trusted.
    return true;
  }
}

// Every check on a file that may be hostile, before docxtemplater sees it.
export function openDocx(
  bytes: Uint8Array,
): { ok: true; value: PizZip } | { ok: false; error: DocxRefusal } {
  let names: string[];
  try {
    names = guardZip(bytes);
  } catch (error) {
    if (error instanceof GuardFailure) return { ok: false, error: error.reason };
    throw error;
  }
  if (!names.includes('[Content_Types].xml') || !names.includes('word/document.xml')) {
    return { ok: false, error: 'not_a_docx' };
  }
  if (names.some((name) => name.toLowerCase().endsWith('vbaproject.bin'))) {
    return { ok: false, error: 'macro_enabled' };
  }
  const zip = new PizZip(bytes);
  if (/macroEnabled/i.test(zip.file('[Content_Types].xml')?.asText() ?? '')) {
    return { ok: false, error: 'macro_enabled' };
  }
  const rels = names.filter((name) => name.toLowerCase().endsWith('.rels'));
  if (rels.some((name) => linksOutside(zip.file(name)?.asText() ?? ''))) {
    return { ok: false, error: 'external_content' };
  }
  return { ok: true, value: zip };
}

// The same for inspecting and filling: what is accepted at upload is what will be filled.
export const templateOptions = {
  paragraphLoop: true,
  linebreaks: true,
  errorLogging: false,
} as const;

export function inspectDocxTemplate(bytes: Uint8Array): DocxInspection {
  const opened = openDocx(bytes);
  if (!opened.ok) return opened;

  const inspect = newInspectModule();
  try {
    new Docxtemplater(opened.value, { modules: [inspect], ...templateOptions });
  } catch (error) {
    if (isTemplateError(error)) {
      return { ok: false, error: 'invalid_template_syntax', issues: issuesOf(error) };
    }
    throw error;
  }
  const tags = toTags(inspect.getAllStructuredTags());
  if (!isWithinTagLimits(tags)) return { ok: false, error: 'too_large' };
  return {
    ok: true,
    value: {
      tags,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.byteLength,
    },
  };
}
