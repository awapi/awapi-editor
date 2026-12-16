/**
 * Shared editor preference types, defaults, validation, normalization, and
 * Monaco Editor option mapping used across Main, Preload, and Renderer.
 */

export const EDITOR_LINE_NUMBER_MODES = ['on', 'off', 'relative'] as const;
export type EditorLineNumbersMode = (typeof EDITOR_LINE_NUMBER_MODES)[number];

export const EDITOR_WHITESPACE_MODES = ['none', 'boundary', 'selection', 'trailing', 'all'] as const;
export type EditorWhitespaceMode = (typeof EDITOR_WHITESPACE_MODES)[number];

export const EDITOR_FONT_SIZE_MIN = 8;
export const EDITOR_FONT_SIZE_MAX = 40;
export const EDITOR_TAB_SIZE_MIN = 1;
export const EDITOR_TAB_SIZE_MAX = 16;
export const EDITOR_FONT_FAMILY_MAX_LENGTH = 200;

export type EditorViewContext = 'single' | 'split' | 'diff';

export interface EditorPreferences {
  /** Custom editor font family string, or null to use Monaco's default font stack. */
  fontFamily: string | null;
  /** Editor font size in pixels (8–40). */
  fontSize: number;
  /** Spaces per tab stop (1–16). */
  tabSize: number;
  /** True = insert spaces when pressing Tab; false = insert tab characters. */
  insertSpaces: boolean;
  /**
   * Whether Monaco auto-detects per-file indentation (legacy default for users
   * without explicit indentation settings). Automatically becomes `false` when
   * `tabSize` or `insertSpaces` is explicitly changed, and returns to `true` on
   * Reset to defaults.
   */
  detectIndentation: boolean;
  /** Whether lines wrap at the viewport width. */
  wordWrap: boolean;
  /**
   * Minimap display override:
   * - `null`: legacy default (on in normal/pop-out editors, off in split panes)
   * - `true`: on in normal, split, and pop-out editors
   * - `false`: off in all editors
   */
  minimap: boolean | null;
  /** Line numbers display mode ('on' | 'off' | 'relative'). */
  lineNumbers: EditorLineNumbersMode;
  /** Whitespace rendering mode ('none' | 'boundary' | 'selection' | 'trailing' | 'all'). */
  renderWhitespace: EditorWhitespaceMode;
}

/**
 * Default editor preferences matching the legacy behavior for users without
 * persisted editor preferences.
 */
export const DEFAULT_EDITOR_PREFERENCES: Readonly<EditorPreferences> = Object.freeze({
  fontFamily: null,
  fontSize: 14,
  tabSize: 4,
  insertSpaces: true,
  detectIndentation: true,
  wordWrap: true,
  minimap: null,
  lineNumbers: 'on',
  renderWhitespace: 'none',
});

const DISALLOWED_FONT_FAMILY_CHARS = /[;:{}<>\\\x00-\x1f\x7f]/;
const DISALLOWED_FONT_FAMILY_CHARS_GLOBAL = /[;:{}<>\\\x00-\x1f\x7f]/g;
const CSS_IDENT_TOKEN = /^(?:--|-?[A-Za-z_\u0080-\uFFFF])[A-Za-z0-9_\-\u0080-\uFFFF]*$/;
const CSS_RESERVED_CUSTOM_IDENT_KEYWORDS = new Set([
  'default',
  'initial',
  'inherit',
  'unset',
  'revert',
  'revert-layer',
]);
const VALID_UNQUOTED_FONT_NAME_CHAR = /^[A-Za-z0-9_\- .+\u0080-\uFFFF]+$/;

function isValidCssCustomIdentToken(token: string): boolean {
  return CSS_IDENT_TOKEN.test(token) && !CSS_RESERVED_CUSTOM_IDENT_KEYWORDS.has(token.toLowerCase());
}

interface SplitFontFamilyResult {
  segments: string[];
  unclosedQuote: boolean;
}

function splitFontFamilySegments(input: string): SplitFontFamilyResult {
  const segments: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      current += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      segments.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  segments.push(current.trim());
  return { segments, unclosedQuote: quote !== null };
}

function normalizeFontFamilySegment(segment: string): string | null {
  const trimmed = segment.trim();
  if (!trimmed) return null;

  const first = trimmed[0];
  if (first === '"' || first === "'") {
    if (trimmed.length < 2 || trimmed[trimmed.length - 1] !== first) return null;
    const inner = trimmed.slice(1, -1);
    if (inner.includes(first)) return null;
    const collapsed = inner.replace(/\s+/g, ' ').trim();
    if (!collapsed) return null;
    return `${first}${collapsed}${first}`;
  }

  if (trimmed.includes('"') || trimmed.includes("'")) return null;
  const collapsed = trimmed.replace(/\s+/g, ' ');
  if (!VALID_UNQUOTED_FONT_NAME_CHAR.test(collapsed)) return null;
  return collapsed;
}

export function isEditorLineNumbersMode(value: unknown): value is EditorLineNumbersMode {
  return typeof value === 'string' && (EDITOR_LINE_NUMBER_MODES as readonly string[]).includes(value);
}

export function isEditorWhitespaceMode(value: unknown): value is EditorWhitespaceMode {
  return typeof value === 'string' && (EDITOR_WHITESPACE_MODES as readonly string[]).includes(value);
}

/**
 * Strips control and CSS-breaking characters, drops empty or malformed
 * comma-separated segments, and length-limits a font family string.
 * Returns null when empty or not a string.
 */
export function sanitizeFontFamily(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const stripped = value
    .replace(DISALLOWED_FONT_FAMILY_CHARS_GLOBAL, '')
    .trim()
    .slice(0, EDITOR_FONT_FAMILY_MAX_LENGTH)
    .trim();
  if (!stripped) return null;

  const { segments } = splitFontFamilySegments(stripped);
  const validSegments: string[] = [];
  let totalLength = 0;

  for (const rawSegment of segments) {
    const normalized = normalizeFontFamilySegment(rawSegment);
    if (!normalized) continue;
    const addedLength = validSegments.length === 0 ? normalized.length : normalized.length + 2;
    if (totalLength + addedLength > EDITOR_FONT_FAMILY_MAX_LENGTH) break;
    validSegments.push(normalized);
    totalLength += addedLength;
  }

  return validSegments.length > 0 ? validSegments.join(', ') : null;
}

/**
 * Formats a normalized editor `fontFamily` for CSS / Monaco `updateOptions`.
 * Returns `undefined` when cleared so Monaco resets to `EDITOR_FONT_DEFAULTS.fontFamily`,
 * and quotes any unquoted segment that is not a valid CSS `<custom-ident>` sequence
 * (such as font names starting with a digit like `0xProto` or containing CSS reserved
 * keywords like `default`, `initial`, `inherit`, `unset`, `revert`, or `revert-layer`).
 */
export function formatEditorFontFamilyForCss(fontFamily: string | null | undefined): string | undefined {
  const sanitized = sanitizeFontFamily(fontFamily);
  if (!sanitized) return undefined;

  const { segments } = splitFontFamilySegments(sanitized);
  const formatted = segments
    .map(segment => {
      if (segment.startsWith('"') || segment.startsWith("'")) return segment;
      const tokens = segment.split(' ');
      if (tokens.every(token => isValidCssCustomIdentToken(token))) return segment;
      return `"${segment}"`;
    })
    .filter(Boolean);

  return formatted.length > 0 ? formatted.join(', ') : undefined;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateFontSizeInput(raw: string): ValidationResult<number> {
  const trimmed = raw.trim();
  if (!trimmed || !/^-?\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Font size must be a whole number between ${EDITOR_FONT_SIZE_MIN} and ${EDITOR_FONT_SIZE_MAX}.`,
    };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < EDITOR_FONT_SIZE_MIN || num > EDITOR_FONT_SIZE_MAX) {
    return {
      ok: false,
      error: `Font size must be between ${EDITOR_FONT_SIZE_MIN} and ${EDITOR_FONT_SIZE_MAX}.`,
    };
  }
  return { ok: true, value: num };
}

export function validateTabSizeInput(raw: string): ValidationResult<number> {
  const trimmed = raw.trim();
  if (!trimmed || !/^-?\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Tab width must be a whole number between ${EDITOR_TAB_SIZE_MIN} and ${EDITOR_TAB_SIZE_MAX}.`,
    };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < EDITOR_TAB_SIZE_MIN || num > EDITOR_TAB_SIZE_MAX) {
    return {
      ok: false,
      error: `Tab width must be between ${EDITOR_TAB_SIZE_MIN} and ${EDITOR_TAB_SIZE_MAX}.`,
    };
  }
  return { ok: true, value: num };
}

export function validateFontFamilyInput(raw: string): ValidationResult<string | null> {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > EDITOR_FONT_FAMILY_MAX_LENGTH) {
    return {
      ok: false,
      error: `Font family must be ${EDITOR_FONT_FAMILY_MAX_LENGTH} characters or fewer.`,
    };
  }
  if (DISALLOWED_FONT_FAMILY_CHARS.test(trimmed)) {
    return {
      ok: false,
      error: 'Font family contains invalid characters (; : { } < > \\ or control characters).',
    };
  }

  const { segments, unclosedQuote } = splitFontFamilySegments(trimmed);
  if (unclosedQuote) {
    return {
      ok: false,
      error: 'Font family has an unclosed quote.',
    };
  }

  const normalizedSegments: string[] = [];
  for (const rawSegment of segments) {
    if (!rawSegment) {
      return {
        ok: false,
        error: 'Font family cannot have empty or trailing comma-separated entries.',
      };
    }
    const normalized = normalizeFontFamilySegment(rawSegment);
    if (!normalized) {
      return {
        ok: false,
        error: 'Font family contains invalid CSS font name syntax.',
      };
    }
    normalizedSegments.push(normalized);
  }

  const joined = normalizedSegments.join(', ');
  if (joined.length > EDITOR_FONT_FAMILY_MAX_LENGTH) {
    return {
      ok: false,
      error: `Font family must be ${EDITOR_FONT_FAMILY_MAX_LENGTH} characters or fewer.`,
    };
  }

  return { ok: true, value: joined };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Coerces untrusted input (persisted settings.json, IPC payloads) into a
 * complete, valid `EditorPreferences` object. Invalid or missing fields fall
 * back to `fallback` (defaults to `DEFAULT_EDITOR_PREFERENCES`).
 */
export function normalizeEditorPreferences(
  raw: unknown,
  fallback: Readonly<EditorPreferences> = DEFAULT_EDITOR_PREFERENCES,
): EditorPreferences {
  const result: EditorPreferences = { ...fallback };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;

  const record = raw as Record<string, unknown>;

  if ('fontFamily' in record) {
    if (record.fontFamily === null) {
      result.fontFamily = null;
    } else if (typeof record.fontFamily === 'string') {
      result.fontFamily = sanitizeFontFamily(record.fontFamily);
    }
  }

  if (typeof record.fontSize === 'number' && Number.isFinite(record.fontSize)) {
    result.fontSize = clampInt(record.fontSize, EDITOR_FONT_SIZE_MIN, EDITOR_FONT_SIZE_MAX);
  }

  if (typeof record.tabSize === 'number' && Number.isFinite(record.tabSize)) {
    result.tabSize = clampInt(record.tabSize, EDITOR_TAB_SIZE_MIN, EDITOR_TAB_SIZE_MAX);
  }

  if (typeof record.insertSpaces === 'boolean') {
    result.insertSpaces = record.insertSpaces;
  }

  if (typeof record.detectIndentation === 'boolean') {
    result.detectIndentation = record.detectIndentation;
  } else if (
    result.tabSize !== DEFAULT_EDITOR_PREFERENCES.tabSize ||
    result.insertSpaces !== DEFAULT_EDITOR_PREFERENCES.insertSpaces
  ) {
    result.detectIndentation = false;
  }

  if (typeof record.wordWrap === 'boolean') {
    result.wordWrap = record.wordWrap;
  }

  if ('minimap' in record) {
    if (record.minimap === null) {
      result.minimap = null;
    } else if (typeof record.minimap === 'boolean') {
      result.minimap = record.minimap;
    }
  }

  if (isEditorLineNumbersMode(record.lineNumbers)) {
    result.lineNumbers = record.lineNumbers;
  }

  if (isEditorWhitespaceMode(record.renderWhitespace)) {
    result.renderWhitespace = record.renderWhitespace;
  }

  return result;
}

/**
 * Applies a partial patch onto `current` preferences and returns a normalized
 * `EditorPreferences` object. Unspecified or invalid fields preserve `current`.
 * Explicitly patching `tabSize` or `insertSpaces` disables `detectIndentation`
 * unless the patch explicitly sets `detectIndentation`.
 */
export function mergeEditorPreferences(
  current: Readonly<EditorPreferences>,
  patch: unknown,
): EditorPreferences {
  const base = normalizeEditorPreferences(current);
  const merged = normalizeEditorPreferences(patch, base);
  if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
    const record = patch as Record<string, unknown>;
    const hasExplicitDetect = typeof record.detectIndentation === 'boolean';
    const hasExplicitTabSize = typeof record.tabSize === 'number' && Number.isFinite(record.tabSize);
    const hasExplicitInsertSpaces = typeof record.insertSpaces === 'boolean';
    if (!hasExplicitDetect && (hasExplicitTabSize || hasExplicitInsertSpaces)) {
      merged.detectIndentation = false;
    }
  }
  return merged;
}

export function areEditorPreferencesEqual(
  a: Readonly<EditorPreferences>,
  b: Readonly<EditorPreferences>,
): boolean {
  return (
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    a.tabSize === b.tabSize &&
    a.insertSpaces === b.insertSpaces &&
    a.detectIndentation === b.detectIndentation &&
    a.wordWrap === b.wordWrap &&
    a.minimap === b.minimap &&
    a.lineNumbers === b.lineNumbers &&
    a.renderWhitespace === b.renderWhitespace
  );
}

/**
 * Returns true when the user has explicitly customized indentation, so Monaco's
 * per-file `detectIndentation` should not override `tabSize` / `insertSpaces`.
 */
export function hasCustomIndentation(prefs: Readonly<EditorPreferences>): boolean {
  return !prefs.detectIndentation;
}

export interface MonacoEditorViewOverrides {
  /** When true, locks the editor against typing/paste/formatting while keeping selection, copy, and search enabled. */
  readOnly?: boolean;
}

/**
 * Builds the Monaco `options` object for a given editor view context so normal,
 * pop-out, split, and diff editors share one consistent source of truth while
 * preserving per-context defaults (minimap off in split/diff by default,
 * explicit minimap on/off honored in normal/split/pop-out, lineNumbersMinChars).
 */
export function toMonacoEditorOptions(
  prefs: Readonly<EditorPreferences>,
  context: EditorViewContext,
  overrides?: MonacoEditorViewOverrides,
): Record<string, unknown> {
  const showControlChars = prefs.renderWhitespace !== 'none';
  const readOnly = overrides?.readOnly;
  const readOnlyOptions: Record<string, unknown> =
    readOnly === undefined
      ? {}
      : readOnly
        ? {
            readOnly: true,
            domReadOnly: false,
            readOnlyMessage: { value: 'Cannot edit in read-only mode' },
          }
        : {
            readOnly: false,
            domReadOnly: false,
          };
  const shared: Record<string, unknown> = {
    fontSize: prefs.fontSize,
    // Keep `fontFamily` as an own property with value `undefined` when cleared so
    // Monaco's `updateOptions` resets back to `EDITOR_FONT_DEFAULTS.fontFamily`
    // (passing `''` causes Monaco to emit invalid CSS `, Consolas, ...`).
    fontFamily: formatEditorFontFamilyForCss(prefs.fontFamily),
    tabSize: prefs.tabSize,
    insertSpaces: prefs.insertSpaces,
    detectIndentation: !hasCustomIndentation(prefs),
    wordWrap: prefs.wordWrap ? 'on' : 'off',
    lineNumbers: prefs.lineNumbers,
    renderWhitespace: prefs.renderWhitespace,
  };

  if (context === 'diff') {
    return {
      ...shared,
      renderSideBySide: true,
      readOnly: readOnly === true,
      ...(readOnly === true
        ? {
            domReadOnly: false,
            readOnlyMessage: { value: 'Cannot edit in read-only mode' },
          }
        : {}),
      originalEditable: false,
      minimap: { enabled: false },
    };
  }

  if (context === 'split') {
    return {
      ...shared,
      ...readOnlyOptions,
      renderControlCharacters: showControlChars,
      minimap: { enabled: prefs.minimap === true },
      formatOnType: true,
      formatOnPaste: true,
      padding: { top: 6 },
      lineNumbersMinChars: 5,
    };
  }

  return {
    ...shared,
    ...readOnlyOptions,
    renderControlCharacters: showControlChars,
    minimap: { enabled: prefs.minimap !== false },
    formatOnType: true,
    formatOnPaste: true,
    padding: { top: 6 },
    lineNumbersMinChars: 6,
  };
}
