import * as fs from 'fs';
import { decodeBytes, detectEncoding, isEncodingKind, type EncodingKind } from '../shared/encodings';
import { PAGE_BYTES, PAGED_FILE_BYTES, type FilePage, type PagedFile } from '../shared/largeFile';

const LOOKBACK = 4096;

export function inspectPagedFile(filePath: string, forced?: EncodingKind) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size < PAGED_FILE_BYTES) return null;
  const fd = fs.openSync(filePath, 'r');
  try {
    const sample = Buffer.alloc(LOOKBACK + 4);
    const length = fs.readSync(fd, sample, 0, sample.length, 0);
    if (length < sample.length) throw new Error('File changed during open. Please reopen it.');
    let end = LOOKBACK;
    while (end > LOOKBACK - 3 && (sample[end] & 0xc0) === 0x80) end--;
    const detected = detectEncoding(sample);
    const encoding = forced ?? (detected === 'iso-8859-1' ? detectEncoding(sample.subarray(0, end)) : detected);
    const paged: PagedFile = { size: stat.size, mtimeMs: stat.mtimeMs, encoding };
    return { filePath, paged, byteSize: stat.size, encoding, content: '', eol: 'LF' as const };
  } finally {
    fs.closeSync(fd);
  }
}

// Both adjacent pages compute the same cut. Prefer a complete line, but never
// scan an unbounded line or split a UTF-8 sequence or UTF-16 surrogate pair.
function boundary(bytes: Buffer, at: number, encoding: EncodingKind) {
  const wide = encoding.startsWith('utf-16');
  const unit = (offset: number) => wide
    ? encoding.startsWith('utf-16le') ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset)
    : bytes[offset];
  const step = wide ? 2 : 1;
  for (let i = at - step; i >= at - LOOKBACK; i -= step) {
    if (unit(i) === 10) return i + step;
  }
  if (wide && (unit(at - 2) & 0xfc00) === 0xd800) return at - 2;
  if (encoding.startsWith('utf-8')) {
    for (let i = 0; i < 3 && (bytes[at] & 0xc0) === 0x80; i++) at--;
  }
  return at;
}

export async function readLargePage(filePath: string, file: PagedFile, index: number): Promise<FilePage> {
  if (!Number.isSafeInteger(index) || index < 0 || !file || !isEncodingKind(file.encoding) ||
      !Number.isSafeInteger(file.size) || file.size < PAGED_FILE_BYTES || index * PAGE_BYTES >= file.size) {
    throw new Error('Invalid large-file page request.');
  }
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== file.size || stat.mtimeMs !== file.mtimeMs) {
      throw new Error('File changed on disk. Close and reopen it to refresh.');
    }
    const offset = index * PAGE_BYTES;
    const base = Math.max(0, offset - LOOKBACK);
    const limit = Math.min(file.size, offset + PAGE_BYTES);
    const bytes = Buffer.alloc(Math.min(file.size, limit + 4) - base);
    for (let filled = 0; filled < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, base + filled);
      if (!bytesRead) throw new Error('Unexpected end of file. Please reopen it.');
      filled += bytesRead;
    }
    const start = offset ? boundary(bytes, offset - base, file.encoding) : 0;
    const end = limit === file.size ? limit - base : boundary(bytes, limit - base, file.encoding);
    const slice = bytes.subarray(start, end);
    const text = file.encoding === 'iso-8859-1'
      ? decodeBytes(slice, file.encoding).content
      : new TextDecoder(file.encoding.replace(/-(bom|nobom)$/, ''), { ignoreBOM: index > 0 }).decode(slice);
    return { start: base + start, end: base + end, text };
  } finally {
    await handle.close();
  }
}
