import { describe, it, expect } from 'vitest';
import {
  DEFAULT_EDITOR_PREFERENCES,
  EDITOR_FONT_FAMILY_MAX_LENGTH,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  EDITOR_TAB_SIZE_MAX,
  EDITOR_TAB_SIZE_MIN,
  areEditorPreferencesEqual,
  formatEditorFontFamilyForCss,
  hasCustomIndentation,
  mergeEditorPreferences,
  normalizeEditorPreferences,
  sanitizeFontFamily,
  toMonacoEditorOptions,
  validateFontFamilyInput,
  validateFontSizeInput,
  validateTabSizeInput,
} from './editorPreferences';

describe('editorPreferences', () => {
  describe('normalizeEditorPreferences', () => {
    it('returns legacy defaults when input is missing, null, primitive, or array', () => {
      expect(normalizeEditorPreferences(undefined)).toEqual(DEFAULT_EDITOR_PREFERENCES);
      expect(normalizeEditorPreferences(null)).toEqual(DEFAULT_EDITOR_PREFERENCES);
      expect(normalizeEditorPreferences('bad')).toEqual(DEFAULT_EDITOR_PREFERENCES);
      expect(normalizeEditorPreferences([])).toEqual(DEFAULT_EDITOR_PREFERENCES);
      expect(normalizeEditorPreferences({})).toEqual(DEFAULT_EDITOR_PREFERENCES);
    });

    it('clamps fontSize and tabSize to valid integer bounds', () => {
      expect(normalizeEditorPreferences({ fontSize: 2, tabSize: 0 })).toMatchObject({
        fontSize: EDITOR_FONT_SIZE_MIN,
        tabSize: EDITOR_TAB_SIZE_MIN,
      });
      expect(normalizeEditorPreferences({ fontSize: 120, tabSize: 99 })).toMatchObject({
        fontSize: EDITOR_FONT_SIZE_MAX,
        tabSize: EDITOR_TAB_SIZE_MAX,
      });
      expect(normalizeEditorPreferences({ fontSize: 15.6, tabSize: 2.4 })).toMatchObject({
        fontSize: 16,
        tabSize: 2,
      });
    });

    it('falls back per-field on wrong types, NaN, Infinity, or unknown enums', () => {
      const normalized = normalizeEditorPreferences({
        fontFamily: 123,
        fontSize: Number.NaN,
        tabSize: Number.POSITIVE_INFINITY,
        insertSpaces: 'yes',
        wordWrap: 1,
        minimap: 'yes',
        lineNumbers: 'interval',
        renderWhitespace: 'everything',
      });
      expect(normalized).toEqual(DEFAULT_EDITOR_PREFERENCES);
    });

    it('sanitizes fontFamily strings and treats blank strings as null', () => {
      expect(sanitizeFontFamily('  "Fira Code", monospace  ')).toBe('"Fira Code", monospace');
      expect(sanitizeFontFamily('Fira; color: red; {} <>\n')).toBe('Fira color red');
      expect(sanitizeFontFamily('Fira Code,')).toBe('Fira Code');
      expect(sanitizeFontFamily(', Fira Code, , monospace,')).toBe('Fira Code, monospace');
      expect(sanitizeFontFamily(',')).toBeNull();
      expect(sanitizeFontFamily('"Fira Code')).toBeNull();
      expect(sanitizeFontFamily('""')).toBeNull();
      expect(sanitizeFontFamily('   ')).toBeNull();
      expect(sanitizeFontFamily('a'.repeat(EDITOR_FONT_FAMILY_MAX_LENGTH + 50))).toHaveLength(
        EDITOR_FONT_FAMILY_MAX_LENGTH,
      );
      expect(normalizeEditorPreferences({ fontFamily: 'JetBrains Mono' }).fontFamily).toBe('JetBrains Mono');
      expect(normalizeEditorPreferences({ fontFamily: 'Fira Code,' }).fontFamily).toBe('Fira Code');
      expect(normalizeEditorPreferences({ fontFamily: '   ' }).fontFamily).toBeNull();
    });

    it('preserves valid custom preferences', () => {
      const custom = {
        fontFamily: 'Cascadia Code',
        fontSize: 16,
        tabSize: 2,
        insertSpaces: false,
        detectIndentation: false,
        wordWrap: false,
        minimap: false,
        lineNumbers: 'relative' as const,
        renderWhitespace: 'boundary' as const,
      };
      expect(normalizeEditorPreferences(custom)).toEqual(custom);
    });

    it('preserves explicit detectIndentation: false even with 4 spaces and infers false for non-default indentation', () => {
      const explicitFourSpaces = normalizeEditorPreferences({
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
      });
      expect(explicitFourSpaces.detectIndentation).toBe(false);
      expect(hasCustomIndentation(explicitFourSpaces)).toBe(true);
      expect(areEditorPreferencesEqual(explicitFourSpaces, DEFAULT_EDITOR_PREFERENCES)).toBe(false);

      const legacyTwoSpaces = normalizeEditorPreferences({ tabSize: 2 });
      expect(legacyTwoSpaces.detectIndentation).toBe(false);

      const unrelatedOnly = normalizeEditorPreferences({ fontSize: 16 });
      expect(unrelatedOnly.detectIndentation).toBe(true);
    });
  });

  describe('mergeEditorPreferences', () => {
    it('applies partial updates and preserves existing values on invalid fields', () => {
      const base = normalizeEditorPreferences({
        fontFamily: 'Consolas',
        fontSize: 18,
        tabSize: 2,
        wordWrap: false,
      });
      const merged = mergeEditorPreferences(base, {
        fontSize: 'not-a-number',
        minimap: false,
        lineNumbers: 'off',
      });
      expect(merged).toEqual({
        ...base,
        minimap: false,
        lineNumbers: 'off',
      });
    });

    it('keeps detectIndentation false when explicitly setting 4 spaces after 2 spaces or tabs', () => {
      const twoSpaces = mergeEditorPreferences(DEFAULT_EDITOR_PREFERENCES, { tabSize: 2 });
      expect(twoSpaces.detectIndentation).toBe(false);

      const backToFourSpaces = mergeEditorPreferences(twoSpaces, { tabSize: 4 });
      expect(backToFourSpaces).toMatchObject({ tabSize: 4, insertSpaces: true, detectIndentation: false });
      expect(hasCustomIndentation(backToFourSpaces)).toBe(true);
      expect(toMonacoEditorOptions(backToFourSpaces, 'single')).toMatchObject({
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
      });

      const tabs = mergeEditorPreferences(DEFAULT_EDITOR_PREFERENCES, { insertSpaces: false });
      expect(tabs.detectIndentation).toBe(false);
      const backToSpaces = mergeEditorPreferences(tabs, { insertSpaces: true });
      expect(backToSpaces).toMatchObject({ tabSize: 4, insertSpaces: true, detectIndentation: false });

      // Invalid indentation patch does not disable detectIndentation.
      const invalidPatch = mergeEditorPreferences(DEFAULT_EDITOR_PREFERENCES, { tabSize: 'bad' });
      expect(invalidPatch.detectIndentation).toBe(true);
    });

    it('allows explicitly resetting fontFamily and minimap to null', () => {
      const base = normalizeEditorPreferences({ fontFamily: 'Consolas', minimap: true });
      expect(mergeEditorPreferences(base, { fontFamily: null }).fontFamily).toBeNull();
      expect(mergeEditorPreferences(base, { minimap: null }).minimap).toBeNull();
    });

    it('preserves default minimap: null when updating unrelated preferences', () => {
      const merged = mergeEditorPreferences(DEFAULT_EDITOR_PREFERENCES, { fontSize: 16 });
      expect(merged.minimap).toBeNull();
      expect(toMonacoEditorOptions(merged, 'split')).toMatchObject({ minimap: { enabled: false } });
      expect(toMonacoEditorOptions(merged, 'single')).toMatchObject({ minimap: { enabled: true } });
    });
  });

  describe('input validators', () => {
    it('validates font size strings', () => {
      expect(validateFontSizeInput('14')).toEqual({ ok: true, value: 14 });
      expect(validateFontSizeInput(' 8 ')).toEqual({ ok: true, value: 8 });
      expect(validateFontSizeInput('40')).toEqual({ ok: true, value: 40 });
      expect(validateFontSizeInput('7').ok).toBe(false);
      expect(validateFontSizeInput('41').ok).toBe(false);
      expect(validateFontSizeInput('14.5').ok).toBe(false);
      expect(validateFontSizeInput('').ok).toBe(false);
      expect(validateFontSizeInput('abc').ok).toBe(false);
    });

    it('validates tab size strings', () => {
      expect(validateTabSizeInput('2')).toEqual({ ok: true, value: 2 });
      expect(validateTabSizeInput('1')).toEqual({ ok: true, value: 1 });
      expect(validateTabSizeInput('16')).toEqual({ ok: true, value: 16 });
      expect(validateTabSizeInput('0').ok).toBe(false);
      expect(validateTabSizeInput('17').ok).toBe(false);
      expect(validateTabSizeInput('2.5').ok).toBe(false);
      expect(validateTabSizeInput('').ok).toBe(false);
    });

    it('validates font family strings', () => {
      expect(validateFontFamilyInput('')).toEqual({ ok: true, value: null });
      expect(validateFontFamilyInput('  Fira Code  ')).toEqual({ ok: true, value: 'Fira Code' });
      expect(validateFontFamilyInput('  "Fira Code", monospace  ')).toEqual({
        ok: true,
        value: '"Fira Code", monospace',
      });
      expect(validateFontFamilyInput('0xProto, monospace')).toEqual({ ok: true, value: '0xProto, monospace' });
      expect(validateFontFamilyInput('Fira Code,').ok).toBe(false);
      expect(validateFontFamilyInput(', Fira Code').ok).toBe(false);
      expect(validateFontFamilyInput('Fira Code,, monospace').ok).toBe(false);
      expect(validateFontFamilyInput('Fira Code, , monospace').ok).toBe(false);
      expect(validateFontFamilyInput(',').ok).toBe(false);
      expect(validateFontFamilyInput('"Fira Code').ok).toBe(false);
      expect(validateFontFamilyInput('""').ok).toBe(false);
      expect(validateFontFamilyInput('"Fira" Code').ok).toBe(false);
      expect(validateFontFamilyInput('Fira; color: red').ok).toBe(false);
      expect(validateFontFamilyInput('Fira(Code)').ok).toBe(false);
      expect(validateFontFamilyInput('a'.repeat(EDITOR_FONT_FAMILY_MAX_LENGTH + 1)).ok).toBe(false);
    });

    it('formats CSS font-family values safely for Monaco', () => {
      expect(formatEditorFontFamilyForCss(null)).toBeUndefined();
      expect(formatEditorFontFamilyForCss('Fira Code')).toBe('Fira Code');
      expect(formatEditorFontFamilyForCss('Fira Code,')).toBe('Fira Code');
      expect(formatEditorFontFamilyForCss('0xProto, monospace')).toBe('"0xProto", monospace');
      expect(formatEditorFontFamilyForCss('"Fira Code", monospace')).toBe('"Fira Code", monospace');
      expect(formatEditorFontFamilyForCss('default')).toBe('"default"');
      expect(formatEditorFontFamilyForCss('DEFAULT, monospace')).toBe('"DEFAULT", monospace');
      expect(formatEditorFontFamilyForCss('My default Font')).toBe('"My default Font"');
      expect(formatEditorFontFamilyForCss('initial')).toBe('"initial"');
      expect(formatEditorFontFamilyForCss('inherit, monospace')).toBe('"inherit", monospace');
      expect(formatEditorFontFamilyForCss('unset')).toBe('"unset"');
      expect(formatEditorFontFamilyForCss('revert')).toBe('"revert"');
      expect(formatEditorFontFamilyForCss('revert-layer')).toBe('"revert-layer"');
      expect(formatEditorFontFamilyForCss('My initial Font, monospace')).toBe('"My initial Font", monospace');

      // Verify Monaco's fallback stack concatenation produces CSS accepted by JSDOM.
      const el = document.createElement('div');
      for (const raw of [
        'Fira Code',
        'Fira Code,',
        ', Fira Code, , monospace,',
        '"Fira Code", monospace',
        '0xProto',
        '0xProto, monospace',
        'Fira; color: red',
        'default',
        'DEFAULT, monospace',
        'My default Font',
        'initial',
        'inherit',
        'unset',
        'revert',
        'revert-layer',
        'My initial Font, monospace',
        'My inherit Font',
        'My revert-layer Font',
      ]) {
        const opts = toMonacoEditorOptions(normalizeEditorPreferences({ fontFamily: raw }), 'single');
        const emitted = opts.fontFamily
          ? `${opts.fontFamily as string}, Consolas, "Courier New", monospace`
          : 'Consolas, "Courier New", monospace';
        el.style.fontFamily = '';
        el.style.fontFamily = emitted;
        expect(el.style.fontFamily.length).toBeGreaterThan(0);
      }
    });
  });

  describe('toMonacoEditorOptions', () => {
    it('preserves legacy defaults for single, split, and diff contexts', () => {
      const single = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'single');
      expect(Object.prototype.hasOwnProperty.call(single, 'fontFamily')).toBe(true);
      expect(single).toEqual({
        fontSize: 14,
        fontFamily: undefined,
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: true,
        wordWrap: 'on',
        lineNumbers: 'on',
        renderWhitespace: 'none',
        renderControlCharacters: false,
        minimap: { enabled: true },
        formatOnType: true,
        formatOnPaste: true,
        padding: { top: 6 },
        lineNumbersMinChars: 6,
      });

      const split = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'split');
      expect(split).toMatchObject({
        fontSize: 14,
        renderControlCharacters: false,
        minimap: { enabled: false },
        lineNumbersMinChars: 5,
      });

      const diff = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'diff');
      expect(diff).toMatchObject({
        fontSize: 14,
        minimap: { enabled: false },
        renderSideBySide: true,
        readOnly: false,
        originalEditable: false,
      });
      // DiffEditor previously omitted renderControlCharacters so Monaco's default (true) applies.
      expect(Object.prototype.hasOwnProperty.call(diff, 'renderControlCharacters')).toBe(false);
    });

    it('maps custom preferences and sets detectIndentation false only when indentation is customized', () => {
      expect(hasCustomIndentation(DEFAULT_EDITOR_PREFERENCES)).toBe(false);
      const custom = normalizeEditorPreferences({
        fontFamily: 'JetBrains Mono',
        fontSize: 16,
        tabSize: 2,
        insertSpaces: false,
        wordWrap: false,
        minimap: false,
        lineNumbers: 'relative',
        renderWhitespace: 'trailing',
      });
      expect(hasCustomIndentation(custom)).toBe(true);
      expect(areEditorPreferencesEqual(custom, DEFAULT_EDITOR_PREFERENCES)).toBe(false);

      const single = toMonacoEditorOptions(custom, 'single');
      expect(single).toMatchObject({
        fontFamily: 'JetBrains Mono',
        fontSize: 16,
        tabSize: 2,
        insertSpaces: false,
        detectIndentation: false,
        wordWrap: 'off',
        minimap: { enabled: false },
        lineNumbers: 'relative',
        renderWhitespace: 'trailing',
        renderControlCharacters: true,
      });

      const splitDisabled = toMonacoEditorOptions(custom, 'split');
      expect(splitDisabled).toMatchObject({
        fontFamily: 'JetBrains Mono',
        fontSize: 16,
        minimap: { enabled: false },
        lineNumbersMinChars: 5,
      });

      const splitEnabled = toMonacoEditorOptions({ ...custom, minimap: true }, 'split');
      expect(splitEnabled).toMatchObject({
        minimap: { enabled: true },
        lineNumbersMinChars: 5,
      });
    });

    it('applies readOnly overrides for single, split, and diff views while keeping selection/copy enabled', () => {
      const singleLocked = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'single', { readOnly: true });
      expect(singleLocked).toMatchObject({
        readOnly: true,
        domReadOnly: false,
        readOnlyMessage: { value: 'Cannot edit in read-only mode' },
      });

      const singleUnlocked = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'single', { readOnly: false });
      expect(singleUnlocked).toMatchObject({
        readOnly: false,
        domReadOnly: false,
      });

      const splitLocked = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'split', { readOnly: true });
      expect(splitLocked).toMatchObject({
        readOnly: true,
        domReadOnly: false,
      });

      const diffLocked = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'diff', { readOnly: true });
      expect(diffLocked).toMatchObject({
        readOnly: true,
        domReadOnly: false,
        originalEditable: false,
      });

      const diffUnlocked = toMonacoEditorOptions(DEFAULT_EDITOR_PREFERENCES, 'diff', { readOnly: false });
      expect(diffUnlocked).toMatchObject({
        readOnly: false,
        originalEditable: false,
      });
    });
  });
});
