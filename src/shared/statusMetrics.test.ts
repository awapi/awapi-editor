import { describe, expect, it } from 'vitest';
import {
  countUnicodeCharacters,
  countWords,
  formatStatusFileSize,
  getEncodedTextByteSize,
} from './statusMetrics';

describe('statusMetrics', () => {
  it('counts Unicode words and characters', () => {
    expect(countWords('Hello, world!')).toBe(2);
    expect(countWords('café déjà-vu')).toBeGreaterThanOrEqual(2);
    expect(countWords('你好世界')).toBeGreaterThanOrEqual(1);
    expect(countUnicodeCharacters('A😀é')).toBe(3);
  });

  it('calculates encoded in-memory size and line-ending bytes', () => {
    expect(getEncodedTextByteSize('é', 'LF', 'utf-8')).toBe(2);
    expect(getEncodedTextByteSize('a\nb', 'LF', 'utf-8')).toBe(3);
    expect(getEncodedTextByteSize('a\nb', 'CRLF', 'utf-8')).toBe(4);
    expect(getEncodedTextByteSize('é', 'LF', 'utf-16le')).toBe(4);
  });

  it('distinguishes current, on-disk, and untitled sizes', () => {
    expect(formatStatusFileSize(12, 10, true, false)).toBe('Size 12 B, 10 B on disk');
    expect(formatStatusFileSize(12, 10, false, false)).toBe('Size 10 B');
    expect(formatStatusFileSize(12, undefined, true, true)).toBe('Size 12 B');
  });
});
