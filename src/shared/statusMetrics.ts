import type { EncodingKind } from './encodings';
import { encodeString } from './encodings';
import { formatByteSize } from './images';

/**
 * Counts human-readable words without scanning cursor/selection state.
 * Uses Intl.Segmenter when available so Unicode scripts and CJK text are handled
 * correctly, with a Unicode-property fallback for older runtimes.
 */
export function countWords(text: string): number {
  if (!text) return 0;

  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
    let count = 0;
    for (const segment of segmenter.segment(text)) {
      if (segment.isWordLike) count += 1;
    }
    return count;
  }

  const matches = text.match(/[\p{L}\p{N}\p{M}]+(?:['’_-][\p{L}\p{N}\p{M}]+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu);
  return matches?.length ?? 0;
}

export function countUnicodeCharacters(text: string): number {
  if (!text) return 0;
  return Array.from(text).length;
}

export function getEncodedTextByteSize(
  content: string,
  eol: 'LF' | 'CRLF',
  encoding: EncodingKind,
): number {
  const normalized = content.replace(/\r\n?/g, '\n');
  const onDiskContent = eol === 'CRLF' ? normalized.replace(/\n/g, '\r\n') : normalized;
  return encodeString(onDiskContent, encoding).byteLength;
}

export function formatStatusFileSize(
  contentBytes: number,
  onDiskBytes: number | undefined,
  isDirty: boolean,
  isUntitled: boolean,
): string {
  const current = formatByteSize(contentBytes);
  if (isUntitled) return `Size ${current}`;
  if (isDirty && onDiskBytes !== undefined) {
    return `Size ${current}, ${formatByteSize(onDiskBytes)} on disk`;
  }
  return `Size ${onDiskBytes !== undefined ? formatByteSize(onDiskBytes) : current}`;
}
