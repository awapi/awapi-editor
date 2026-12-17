import type { EncodingKind } from './encodings';

export const REDUCED_FILE_BYTES = 20_000_000;
export const PAGED_FILE_BYTES = 50_000_000;
export const PAGE_BYTES = 256 * 1024;

export interface PagedFile {
  size: number;
  mtimeMs: number;
  encoding: EncodingKind;
}

export interface FilePage {
  start: number;
  end: number;
  text: string;
}
