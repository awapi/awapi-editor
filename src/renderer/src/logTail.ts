import { decodeBytes, type EncodingKind } from '../../shared/encodings';
import type { LogChunk, LogCursor } from '../../shared/log';

export const MAX_LOG_LINES = 2000;
export const MAX_LOG_CHARS = 256 * 1024;

export class LogTail {
  cursor?: LogCursor;
  private decoder?: TextDecoder;
  private text = '';
  clipped = false;

  append(chunk: LogChunk, encoding: EncodingKind): string[] {
    if (!this.cursor || chunk.reset) {
      this.text = '';
      this.clipped = chunk.clipped;
      this.decoder = encoding === 'iso-8859-1' ? undefined : new TextDecoder(encoding.replace(/-(bom|nobom)$/, ''));
    }
    const start = chunk.cursor.offset - chunk.bytes.length;
    const bytes = chunk.clipped && encoding.startsWith('utf-16') && start % 2 ? chunk.bytes.subarray(1) : chunk.bytes;
    const incoming = this.decoder ? this.decoder.decode(bytes, { stream: true }) : decodeBytes(bytes, encoding).content;
    this.cursor = chunk.cursor;
    let text = this.text + incoming;
    if (text.length > MAX_LOG_CHARS || chunk.clipped) {
      this.clipped = true;
      text = text.slice(-MAX_LOG_CHARS);
      const newline = text.indexOf('\n');
      if (newline >= 0 && newline < text.length - 1) text = text.slice(newline + 1);
    }
    // Keep the trailing fragment (including a possible CR) until the next append.
    const lines = text.split('\n');
    const limit = MAX_LOG_LINES + Number(text.endsWith('\n'));
    if (lines.length > limit) {
      this.clipped = true;
      lines.splice(0, lines.length - limit);
    }
    this.text = lines.join('\n');
    if (lines.at(-1) === '') lines.pop();
    return lines.map(line => line.endsWith('\r') ? line.slice(0, -1) : line);
  }
}

export function severity(line: string) {
  const match = /\b(fatal|critical|error|err|warn(?:ing)?|info|debug|trace)\b/i.exec(line);
  if (!match) return '';
  const level = match[1].toLowerCase();
  if (level.startsWith('warn')) return 'warn';
  if (level === 'info' || level === 'debug' || level === 'trace') return level;
  return 'error';
}

export function filterLog(lines: string[], include: string, exclude: string, regex: boolean) {
  const pattern = (query: string) => {
    if (regex) {
      const re = new RegExp(query, 'i');
      return (line: string) => re.test(line);
    }
    const literal = query.toLowerCase();
    return (line: string) => line.toLowerCase().includes(literal);
  };
  const keep = pattern(include);
  const skip = pattern(exclude);
  return lines.filter(line => (!include || keep(line)) && (!exclude || !skip(line)));
}
