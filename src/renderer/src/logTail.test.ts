import { describe, expect, it } from 'vitest';
import type { LogChunk } from '../../shared/log';
import { filterLog, LogTail, MAX_LOG_CHARS, MAX_LOG_LINES, severity } from './logTail';

const chunk = (bytes: Uint8Array, reset?: LogChunk['reset']): LogChunk => ({
  bytes, reset, clipped: false, cursor: { offset: bytes.length, identity: 'file', checkpoint: '' },
});
const encode = (text: string) => new TextEncoder().encode(text);

describe('log tail', () => {
  it('joins partial lines, split UTF-8 and CRLF exactly once and discards old fragments on reset', () => {
    const tail = new LogTail();
    const bytes = encode('A🌱\r');
    expect(tail.append(chunk(bytes.slice(0, 3)), 'utf-8')).toEqual(['A']);
    expect(tail.append(chunk(bytes.slice(3)), 'utf-8')).toEqual(['A🌱']);
    expect(tail.append(chunk(encode('\nB\nC')), 'utf-8')).toEqual(['A🌱', 'B', 'C']);
    expect(tail.append(chunk(encode('new'), 'rotated'), 'utf-8')).toEqual(['new']);
    expect(tail.append(chunk(encode(''), 'truncated'), 'utf-8')).toEqual([]);
  });

  it('bounds many short records and a continuously growing unterminated record', () => {
    const tail = new LogTail();
    const lines = tail.append(chunk(encode('old\n' + 'row\n'.repeat(MAX_LOG_LINES))), 'utf-8');
    expect(lines).toHaveLength(MAX_LOG_LINES);
    expect(lines[0]).toBe('row');
    expect(tail.clipped).toBe(true);
    const [line] = tail.append(chunk(encode('x'.repeat(MAX_LOG_CHARS * 2))), 'utf-8');
    expect(line.length).toBe(MAX_LOG_CHARS);
  });

  it('combines literal or regex include/exclude patterns with severity detection', () => {
    const lines = ['[WARN] a.b', 'ERROR axb', 'debug a.b', 'INFO other'];
    expect(filterLog(lines, 'a.b', 'debug', false)).toEqual([lines[0]]);
    expect(filterLog(lines, 'a.b$', '^\\[warn|debug', true)).toEqual([lines[1]]);
    expect(lines.map(severity)).toEqual(['warn', 'error', 'debug', 'info']);
    expect(() => filterLog(lines, '[', '', true)).toThrow();
  });
});
