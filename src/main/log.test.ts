import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOG_CHUNK_BYTES } from '../shared/log';
import { readLogChunk } from './log';

let data: Buffer;
let ino: number;
const close = vi.fn();
vi.mock('fs', () => ({ promises: { open: async () => ({
  stat: () => ({ dev: 1, ino, birthtimeNs: 5, size: data.length, isFile: () => true }),
  read: async (buf: Buffer, offset: number, length: number, position: number) => ({
    bytesRead: data.copy(buf, offset, position, position + Math.min(4096, length)),
  }),
  close,
}) } }));

describe('readLogChunk', () => {
  beforeEach(() => {
    ino = 1;
    data = Buffer.from('old line\n');
    close.mockClear();
  });

  it('reads just the tail, then only new bytes even across short reads', async () => {
    data = Buffer.alloc(LOG_CHUNK_BYTES * 3, 65);
    const first = await readLogChunk('log');
    expect(first.clipped).toBe(true);
    expect(first.bytes.length).toBe(LOG_CHUNK_BYTES);
    data = Buffer.concat([data, Buffer.from('extra')]);
    const next = await readLogChunk('log', first.cursor);
    expect(next.bytes.toString()).toBe('extra');
    expect((await readLogChunk('log', next.cursor)).bytes.length).toBe(0);
    expect(close).toHaveBeenCalledTimes(3);
  });

  it('resets for rotation, shrink and truncate followed by rapid regrowth', async () => {
    const { cursor } = await readLogChunk('log');
    data = Buffer.from('new');
    expect((await readLogChunk('log', cursor)).reset).toBe('truncated');
    data = Buffer.from('a different longer line');
    const next = await readLogChunk('log', cursor);
    expect(next.reset).toBe('truncated');
    expect(next.bytes).toEqual(data);
    ino++;
    expect((await readLogChunk('log', next.cursor)).reset).toBe('rotated');
  });
});
