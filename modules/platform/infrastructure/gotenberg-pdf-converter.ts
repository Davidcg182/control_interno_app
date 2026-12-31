import { createGotenbergPdfConverter, type GotenbergOptions } from '@app/documents/gotenberg';
import type { PdfConverter } from '../application/index.ts';

export type { GotenbergOptions } from '@app/documents/gotenberg';

export const createPdfConverter = (options: GotenbergOptions): PdfConverter =>
  createGotenbergPdfConverter(options);
