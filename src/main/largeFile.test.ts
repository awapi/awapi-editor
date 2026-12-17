import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeString, type EncodingKind } from '../shared/encodings';
import { PAGE_BYTES, PAGED_FILE_BYTES } from '../shared/largeFile';
import { inspectPagedFile, readLargePage } from './largeFile';

let size = PAGED_FILE_BYTES;
let bytes: Buffer;
const close = vi.fn();
const read = vi.fn(async (buffer: Buffer, offset: number, length: number, position: number) => {
  const bytesRead = Math.min(length, 64000);
  buffer.fill(65, offset, offset + bytesRead);
  if (position < bytes.length) bytes.copy(buffer, offset, position, position + bytesRead);
  return { bytesRead };
});
vi.mock('fs', () => {
  const stat = () => ({ size, mtimeMs: 12, isFile: () => true });
  return {
    statSync: stat,
    openSync: () => 5,
    closeSync: () => undefined,
    readSync: (_fd: number, buffer: Buffer) => bytes.copy(buffer),
    promises: { open: async () => ({ stat, read, close }) },
  };
});

describe('large-file reads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    size = PAGED_FILE_BYTES;
    bytes = Buffer.alloc(PAGE_BYTES * 2 + 4, 65);
  });

  it('returns only metadata from the exact threshold and caps the final read at EOF', async () => {
    size--;
    expect(inspectPagedFile('log')).toBeNull();
    size++;
    const view = inspectPagedFile('log')!;
    expect(view.content).toBe('');
    expect(view.byteSize).toBe(size);
    const last = await readLargePage('log', view.paged, Math.ceil(size / PAGE_BYTES) - 1);
    expect(last.end).toBe(size);
    expect(last.text.length).toBe(size % PAGE_BYTES);
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(['utf-8', 'utf-16le', 'utf-16be'] as EncodingKind[])('preserves a split emoji in %s', async encoding => {
    const header = encoding === 'utf-8' ? 0 : 2;
    const width = encoding === 'utf-8' ? 1 : 2;
    const content = 'a'.repeat((PAGE_BYTES - 2 - header) / width) + '😀last';
    bytes = Buffer.from(encodeString(content, encoding));
    const { paged } = inspectPagedFile('log')!;
    expect(paged.encoding).toBe(encoding);
    const first = await readLargePage('log', paged, 0);
    const second = await readLargePage('log', paged, 1);
    expect(first.end).toBe(second.start);
    expect(first.text + second.text.slice(0, 6)).toBe(content);
    expect(read.mock.calls.every(([, , length]) => length <= PAGE_BYTES + 4100)).toBe(true);
  });

  it('keeps lines together and rejects changed files and invalid page numbers', async () => {
    bytes.write('end\r\nnext', PAGE_BYTES - 9);
    const { paged } = inspectPagedFile('log')!;
    expect((await readLargePage('log', paged, 0)).text.endsWith('end\r\n')).toBe(true);
    expect((await readLargePage('log', paged, 1)).text.startsWith('next')).toBe(true);
    await expect(readLargePage('log', paged, -1)).rejects.toThrow('Invalid');
    await expect(readLargePage('log', paged, 1000)).rejects.toThrow('Invalid');
    size++;
    await expect(readLargePage('log', paged, 0)).rejects.toThrow('changed');
    expect(close).toHaveBeenCalledTimes(3);
  });
});
