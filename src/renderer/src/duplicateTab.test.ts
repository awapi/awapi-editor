import { describe, it, expect } from 'vitest';
import {
  buildDuplicateTab,
  buildDuplicateTitle,
  canDuplicateTab,
} from './duplicateTab';

describe('duplicateTab helpers', () => {
  describe('canDuplicateTab', () => {
    it('allows regular text tabs, untitled tabs, and SVG tabs', () => {
      expect(canDuplicateTab({ title: 'notes.md', filePath: '/docs/notes.md' })).toBe(true);
      expect(canDuplicateTab({ title: 'Untitled', filePath: null })).toBe(true);
      expect(canDuplicateTab({ title: 'icon.svg', filePath: '/assets/icon.svg' })).toBe(true);
    });

    it('disallows null/undefined, diff tabs, and raster image tabs', () => {
      expect(canDuplicateTab(null)).toBe(false);
      expect(canDuplicateTab(undefined)).toBe(false);
      expect(canDuplicateTab({ title: 'large.txt', filePath: '/large.txt', paged: {} })).toBe(false);
      expect(
        canDuplicateTab({
          title: 'app.ts (Working Tree)',
          filePath: null,
          gitDiff: { repoRoot: '/repo', path: 'app.ts' },
        }),
      ).toBe(false);
      expect(
        canDuplicateTab({
          title: 'Clipboard vs notes.txt',
          filePath: null,
          clipboardDiff: { original: 'a', modified: 'b' },
        }),
      ).toBe(false);
      expect(canDuplicateTab({ title: 'photo.png', filePath: '/img/photo.png' })).toBe(false);
      expect(canDuplicateTab({ title: 'banner.JPG', filePath: null })).toBe(false);
    });
  });

  describe('buildDuplicateTitle', () => {
    it('appends (copy) before the extension and increments on collisions', () => {
      expect(buildDuplicateTitle('notes.md', ['notes.md'])).toBe('notes (copy).md');
      expect(
        buildDuplicateTitle('notes.md', ['notes.md', 'notes (copy).md']),
      ).toBe('notes (copy 2).md');
      expect(
        buildDuplicateTitle('notes.md', ['notes.md', 'notes (copy).md', 'notes (copy 2).md']),
      ).toBe('notes (copy 3).md');
    });

    it('avoids stacking (copy) when duplicating an already-duplicated tab', () => {
      expect(
        buildDuplicateTitle('notes (copy).md', ['notes.md', 'notes (copy).md']),
      ).toBe('notes (copy 2).md');
      expect(
        buildDuplicateTitle('notes (copy 2).md', ['notes.md', 'notes (copy).md', 'notes (copy 2).md']),
      ).toBe('notes (copy 3).md');
    });

    it('handles extensionless titles, dotfiles, trailing dots, and case-insensitive collisions', () => {
      expect(buildDuplicateTitle('Untitled', ['Untitled'])).toBe('Untitled (copy)');
      expect(buildDuplicateTitle('Untitled', ['Untitled', 'untitled (copy)'])).toBe('Untitled (copy 2)');
      expect(buildDuplicateTitle('.gitignore', ['.gitignore'])).toBe('.gitignore (copy)');
      expect(buildDuplicateTitle('.env.local', ['.env.local'])).toBe('.env (copy).local');
      expect(buildDuplicateTitle('file.', ['file.'])).toBe('file. (copy)');
      expect(buildDuplicateTitle('   ', [])).toBe('Untitled (copy)');
    });
  });

  describe('buildDuplicateTab', () => {
    it('copies live content, resolved language, eol, encoding, and view overrides into a dirty untitled tab', () => {
      const copy = buildDuplicateTab(
        {
          id: 'tab-orig',
          title: 'script.ts',
          filePath: '/work/script.ts',
          content: 'const x = 1; // unsaved edit',
          eol: 'CRLF',
          encoding: 'utf-16le',
          themeOverride: 'dark',
          csvViewMode: 'text',
          imageViewMode: 'code',
        },
        ['script.ts'],
        'tab-copy',
      );

      expect(copy).toEqual({
        id: 'tab-copy',
        title: 'script (copy).ts',
        filePath: null,
        content: 'const x = 1; // unsaved edit',
        isDirty: true,
        savedContent: undefined,
        language: 'typescript',
        eol: 'CRLF',
        encoding: 'utf-16le',
        themeOverride: 'dark',
        csvViewMode: 'text',
        imageViewMode: 'code',
        readOnly: false,
        isPreview: false,
      });
    });

    it('creates an unlocked copy when duplicating a read-only tab', () => {
      const copy = buildDuplicateTab(
        {
          id: 'tab-locked',
          title: 'locked.txt',
          filePath: '/work/locked.txt',
          content: 'frozen text',
          readOnly: true,
        },
        ['locked.txt'],
        'tab-copy',
      );

      expect(copy.readOnly).toBe(false);
      expect(copy.filePath).toBeNull();
      expect(copy.content).toBe('frozen text');
    });

    it('preserves explicit language overrides and defaults eol/encoding when absent', () => {
      const copy = buildDuplicateTab(
        {
          id: 'tab-orig',
          title: 'Dockerfile',
          filePath: '/work/Dockerfile',
          content: 'FROM node:20\n',
        },
        ['Dockerfile'],
        'tab-copy',
      );

      expect(copy.title).toBe('Dockerfile (copy)');
      expect(copy.language).toBe('dockerfile');
      expect(copy.eol).toBe('LF');
      expect(copy.encoding).toBe('utf-8');
      expect(copy.filePath).toBeNull();
      expect(copy.isDirty).toBe(true);
      expect(copy.savedContent).toBeUndefined();
      expect(copy.isPreview).toBe(false);
    });

    it('prefers explicit source.language over filename inference', () => {
      const copy = buildDuplicateTab(
        {
          id: 'tab-orig',
          title: 'notes.txt',
          filePath: '/work/notes.txt',
          content: '{"a": 1}',
          language: 'json',
          encoding: 'iso-8859-1',
        },
        ['notes.txt'],
        'tab-copy',
      );

      expect(copy.language).toBe('json');
      expect(copy.encoding).toBe('iso-8859-1');
    });
  });
});
