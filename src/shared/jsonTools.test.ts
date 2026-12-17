import { describe, expect, it } from 'vitest';
import { escapeJsonString, formatJson, minifyJson, parseJson, sortJsonKeys, unescapeJsonString } from './jsonTools';

describe('jsonTools', () => {
  it('reports parse locations and leaves duplicate keys and large numbers intact', () => {
    const duplicate = parseJson('{"a":9007199254740993,"a":2}');
    expect(duplicate.ok).toBe(true);
    expect(formatJson('{"a":9007199254740993,"a":2}').text).toContain('9007199254740993');
    expect(minifyJson('{\n "a": 1,\n "b": [2, 3]\n}').text).toBe('{"a":1,"b":[2,3]}');

    const malformed = parseJson('{"a":}');
    expect(malformed.ok).toBe(false);
    expect(malformed.error?.line).toBe(1);
  });

  it('formats, sorts keys recursively, and sorts array object items while preserving array order', () => {
    expect(formatJson('{"b":2,"a":{"d":4,"c":3},"x":[1,2]}').text).toBe(
      '{\n  "b": 2,\n  "a": {\n    "d": 4,\n    "c": 3\n  },\n  "x": [\n    1,\n    2\n  ]\n}',
    );
    expect(sortJsonKeys('{"b":2,"a":1,"z":[{"b":2,"a":1},3]}').text).toBe(
      '{\n  "a": 1,\n  "b": 2,\n  "z": [\n    {\n      "a": 1,\n      "b": 2\n    },\n    3\n  ]\n}',
    );
  });

  it('escapes and unescapes strings', () => {
    expect(escapeJsonString('a\n"b"')).toBe('"a\\n\\"b\\""' );
    expect(unescapeJsonString('"a\\n\\"b\\""').text).toBe('a\n"b"');
    expect(unescapeJsonString('plain').ok).toBe(false);
  });
});
