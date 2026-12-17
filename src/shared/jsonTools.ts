export type JsonNode =
  | { kind: 'null'; raw: 'null'; path: string; start: number; end: number }
  | { kind: 'boolean'; value: boolean; raw: string; path: string; start: number; end: number }
  | { kind: 'number'; value: string; raw: string; path: string; start: number; end: number }
  | { kind: 'string'; value: string; raw: string; path: string; start: number; end: number }
  | { kind: 'array'; items: JsonNode[]; path: string; start: number; end: number }
  | { kind: 'object'; entries: Array<{ key: string; keyRaw: string; keyStart: number; keyEnd: number; value: JsonNode }>; path: string; start: number; end: number };

export interface JsonParseResult {
  ok: boolean;
  value?: JsonNode;
  error?: { message: string; position: number; line: number; column: number };
}

export interface JsonOperationResult {
  ok: boolean;
  text?: string;
  error?: { message: string; position: number; line: number; column: number };
}

class JsonParser {
  private index = 0;

  constructor(private readonly text: string) {}

  parse(): JsonParseResult {
    try {
      this.skipWhitespace();
      const value = this.parseValue('$');
      this.skipWhitespace();
      if (this.index !== this.text.length) {
        throw this.error('Unexpected trailing content');
      }
      return { ok: true, value };
    } catch (error) {
      if (error instanceof JsonParseError) return { ok: false, error: error.diagnostic };
      return { ok: false, error: this.error(String(error)).diagnostic };
    }
  }

  private error(message: string): JsonParseError {
    const before = this.text.slice(0, this.index);
    const line = before.split('\n').length;
    const column = this.index - before.lastIndexOf('\n');
    return new JsonParseError({ message, position: this.index, line, column });
  }

  private skipWhitespace() {
    while (/\s/.test(this.text[this.index] ?? '')) this.index++;
  }

  private parseValue(path: string): JsonNode {
    const ch = this.text[this.index];
    if (ch === '{') return this.parseObject(path);
    if (ch === '[') return this.parseArray(path);
    if (ch === '"') return this.parseString(path);
    if (ch === '-' || /[0-9]/.test(ch ?? '')) return this.parseNumber(path);
    if (this.text.startsWith('true', this.index)) {
      const start = this.index;
      this.index += 4;
      return { kind: 'boolean', value: true, raw: 'true', path, start, end: this.index };
    }
    if (this.text.startsWith('false', this.index)) {
      const start = this.index;
      this.index += 5;
      return { kind: 'boolean', value: false, raw: 'false', path, start, end: this.index };
    }
    if (this.text.startsWith('null', this.index)) {
      const start = this.index;
      this.index += 4;
      return { kind: 'null', raw: 'null', path, start, end: this.index };
    }
    throw this.error(`Unexpected token${ch ? ` '${ch}'` : ' at end of input'}`);
  }

  private parseObject(path: string): JsonNode {
    const start = this.index;
    this.index++;
    const entries: Array<{ key: string; keyRaw: string; keyStart: number; keyEnd: number; value: JsonNode }> = [];
    this.skipWhitespace();
    if (this.text[this.index] === '}') {
      this.index++;
      return { kind: 'object', entries, path, start, end: this.index };
    }
    while (this.index < this.text.length) {
      this.skipWhitespace();
      if (this.text[this.index] !== '"') throw this.error('Expected a quoted object key');
      const keyStart = this.index;
      const keyNode = this.parseString(path);
      if (keyNode.kind !== 'string') throw this.error('Expected a string object key');
      const keyRaw = this.text.slice(keyStart, this.index);
      this.skipWhitespace();
      if (this.text[this.index] !== ':') throw this.error("Expected ':' after object key");
      this.index++;
      this.skipWhitespace();
      const childPath = `${path}.${keyNode.value}`;
      entries.push({ key: keyNode.value, keyRaw, keyStart, keyEnd: this.index, value: this.parseValue(childPath) });
      this.skipWhitespace();
      if (this.text[this.index] === '}') {
        this.index++;
        return { kind: 'object', entries, path, start, end: this.index };
      }
      if (this.text[this.index] !== ',') throw this.error("Expected ',' or '}'");
      this.index++;
    }
    throw this.error("Expected '}'");
  }

  private parseArray(path: string): JsonNode {
    const start = this.index;
    this.index++;
    const items: JsonNode[] = [];
    this.skipWhitespace();
    if (this.text[this.index] === ']') {
      this.index++;
      return { kind: 'array', items, path, start, end: this.index };
    }
    while (this.index < this.text.length) {
      items.push(this.parseValue(`${path}[${items.length}]`));
      this.skipWhitespace();
      if (this.text[this.index] === ']') {
        this.index++;
        return { kind: 'array', items, path, start, end: this.index };
      }
      if (this.text[this.index] !== ',') throw this.error("Expected ',' or ']'");
      this.index++;
      this.skipWhitespace();
    }
    throw this.error("Expected ']'");
  }

  private parseString(path: string): JsonNode {
    const start = this.index++;
    let escaped = false;
    for (; this.index < this.text.length; this.index++) {
      const ch = this.text[this.index];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') escaped = true;
      else if (ch === '"') {
        this.index++;
        const raw = this.text.slice(start, this.index);
        try {
          return { kind: 'string', value: JSON.parse(raw) as string, raw, path, start, end: this.index };
        } catch {
          throw this.error('Invalid JSON string escape');
        }
      }
      else if (ch.charCodeAt(0) < 0x20) throw this.error('Unescaped control character in string');
    }
    throw this.error("Expected '\"'");
  }

  private parseNumber(path: string): JsonNode {
    const start = this.index;
    if (this.text[this.index] === '-') this.index++;
    if (this.text[this.index] === '0') this.index++;
    else {
      if (!/[1-9]/.test(this.text[this.index] ?? '')) throw this.error('Invalid number');
      while (/[0-9]/.test(this.text[this.index] ?? '')) this.index++;
    }
    if (this.text[this.index] === '.') {
      this.index++;
      if (!/[0-9]/.test(this.text[this.index] ?? '')) throw this.error('Invalid fractional number');
      while (/[0-9]/.test(this.text[this.index] ?? '')) this.index++;
    }
    if (/[eE]/.test(this.text[this.index] ?? '')) {
      this.index++;
      if (/[+-]/.test(this.text[this.index] ?? '')) this.index++;
      if (!/[0-9]/.test(this.text[this.index] ?? '')) throw this.error('Invalid exponent');
      while (/[0-9]/.test(this.text[this.index] ?? '')) this.index++;
    }
    const raw = this.text.slice(start, this.index);
    return { kind: 'number', value: raw, raw, path, start, end: this.index };
  }
}

class JsonParseError extends Error {
  constructor(public readonly diagnostic: NonNullable<JsonParseResult['error']>) {
    super(diagnostic.message);
  }
}

export function parseJson(text: string): JsonParseResult {
  return new JsonParser(text).parse();
}

export function serializeJson(node: JsonNode, indent = 2, sortKeys = false, level = 0): string {
  const pad = ' '.repeat(level * indent);
  const childPad = ' '.repeat((level + 1) * indent);
  switch (node.kind) {
    case 'null':
    case 'boolean':
    case 'number':
    case 'string':
      return node.kind === 'string' ? node.raw : node.raw;
    case 'array':
      if (node.items.length === 0) return '[]';
      return indent > 0
        ? `[\n${node.items.map(item => `${childPad}${serializeJson(item, indent, sortKeys, level + 1)}`).join(',\n')}\n${pad}]`
        : `[${node.items.map(item => serializeJson(item, indent, sortKeys, level + 1)).join(',')}]`;
    case 'object': {
      if (node.entries.length === 0) return '{}';
      const entries = sortKeys
        ? [...node.entries].sort((a, b) => a.key.localeCompare(b.key))
        : node.entries;
      const rendered = entries.map(entry =>
        `${childPad}${entry.keyRaw}: ${serializeJson(entry.value, indent, sortKeys, level + 1)}`,
      );
      return indent > 0
        ? `{\n${rendered.join(',\n')}\n${pad}}`
        : `{${entries.map(entry => `${entry.keyRaw}:${serializeJson(entry.value, 0, sortKeys, level + 1)}`).join(',')}}`;
    }
  }
}

export function formatJson(text: string, indent = 2): JsonOperationResult {
  const parsed = parseJson(text);
  if (!parsed.ok || !parsed.value) return { ok: false, error: parsed.error };
  return { ok: true, text: serializeJson(parsed.value, indent) };
}

export function minifyJson(text: string): JsonOperationResult {
  const parsed = parseJson(text);
  if (!parsed.ok || !parsed.value) return { ok: false, error: parsed.error };
  return { ok: true, text: serializeJson(parsed.value, 0) };
}

export function sortJsonKeys(text: string): JsonOperationResult {
  const parsed = parseJson(text);
  if (!parsed.ok || !parsed.value) return { ok: false, error: parsed.error };
  return { ok: true, text: serializeJson(parsed.value, 2, true) };
}

export function escapeJsonString(text: string): string {
  return JSON.stringify(text);
}

export function unescapeJsonString(text: string): JsonOperationResult {
  try {
    const value = JSON.parse(text);
    if (typeof value !== 'string') return { ok: false, error: { message: 'Input must be a JSON string', position: 0, line: 1, column: 1 } };
    return { ok: true, text: value };
  } catch (error) {
    return { ok: false, error: { message: error instanceof Error ? error.message : 'Invalid JSON string', position: 0, line: 1, column: 1 } };
  }
}
