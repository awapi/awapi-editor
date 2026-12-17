import * as fs from 'fs';
import { LOG_CHUNK_BYTES, type LogChunk, type LogCursor } from '../shared/log';

const CHECKPOINT_BYTES = 64;

/** Reopen the path on each poll so rotation does not leave a stale handle. */
export async function readLogChunk(path: string, cursor?: LogCursor): Promise<LogChunk> {
  if (cursor && (!Number.isSafeInteger(cursor.offset) || cursor.offset < 0 ||
      typeof cursor.identity !== 'string' || typeof cursor.checkpoint !== 'string')) {
    throw new Error('Invalid log cursor.');
  }
  const file = await fs.promises.open(path, 'r');
  try {
    const stat = await file.stat({ bigint: true });
    if (!stat.isFile()) throw new Error('Select a regular log file.');
    const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
    const size = Number(stat.size);
    const read = async (start: number, length: number) => {
      const bytes = Buffer.alloc(length);
      for (let offset = 0; offset < length;) {
        const { bytesRead } = await file.read(bytes, offset, length - offset, start + offset);
        if (!bytesRead) throw new Error('Log changed during read. Retrying…');
        offset += bytesRead;
      }
      return bytes;
    };
    let reset: LogChunk['reset'];
    let prefix = Buffer.alloc(0);
    if (cursor) {
      if (cursor.identity !== identity) reset = 'rotated';
      else if (cursor.offset > size) reset = 'truncated';
      else {
        // A copy-truncated log may already have grown past the last offset.
        const length = Math.min(cursor.offset, CHECKPOINT_BYTES);
        prefix = await read(cursor.offset - length, length);
        if (prefix.toString('hex') !== cursor.checkpoint) reset = 'truncated';
      }
    }
    const initial = !cursor || !!reset;
    const start = initial ? Math.max(0, size - LOG_CHUNK_BYTES) : cursor.offset;
    const bytes = await read(start, Math.min(LOG_CHUNK_BYTES, size - start));
    const checkpoint = Buffer.concat([initial ? Buffer.alloc(0) : prefix, bytes.subarray(-CHECKPOINT_BYTES)])
      .subarray(-CHECKPOINT_BYTES).toString('hex');
    return {
      cursor: { identity, offset: start + bytes.length, checkpoint },
      bytes, reset, clipped: initial && start > 0,
    };
  } finally {
    await file.close();
  }
}
