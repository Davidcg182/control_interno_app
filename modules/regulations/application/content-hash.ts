import type { DocumentSectionLocator } from '../domain/document-layout.ts';

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

export const sha256Hex = async (bytes: Uint8Array): Promise<string> =>
  hex(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));

// The text the chunker read, not the file: a new export of the same document is unchanged.
export const sectionsContentHash = (
  chunks: readonly { readonly locator: DocumentSectionLocator; readonly body: string }[],
): Promise<string> =>
  sha256Hex(new TextEncoder().encode(JSON.stringify(chunks.map((c) => [c.locator.path, c.body]))));
