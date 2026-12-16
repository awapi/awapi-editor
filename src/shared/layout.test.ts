import { describe, it, expect } from 'vitest';
import {
  DEFAULT_EXPLORER_WIDTH,
  MIN_EXPLORER_WIDTH,
  MAX_EXPLORER_WIDTH,
  MAX_EXPANDED_FOLDERS_PER_ROOT,
  DEFAULT_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  clampExplorerWidth,
  isPathInsideRoot,
  pruneExpandedFoldersForRoot,
  normalizeExpandedFoldersByRoot,
  clampSplitRatio,
  normalizeEditorLayout,
  resolveRestoredEditorLayout,
  sanitizeTabViewState,
  clampTabViewState,
  clampScrollOffset,
} from './layout';

describe('layout helpers', () => {
  describe('clampExplorerWidth', () => {
    it('returns default width for non-numeric or non-finite values', () => {
      expect(clampExplorerWidth(undefined)).toBe(DEFAULT_EXPLORER_WIDTH);
      expect(clampExplorerWidth(null)).toBe(DEFAULT_EXPLORER_WIDTH);
      expect(clampExplorerWidth(NaN)).toBe(DEFAULT_EXPLORER_WIDTH);
      expect(clampExplorerWidth(Infinity)).toBe(DEFAULT_EXPLORER_WIDTH);
      expect(clampExplorerWidth('300')).toBe(DEFAULT_EXPLORER_WIDTH);
    });

    it('clamps width to [MIN_EXPLORER_WIDTH, MAX_EXPLORER_WIDTH] and rounds', () => {
      expect(clampExplorerWidth(50)).toBe(MIN_EXPLORER_WIDTH);
      expect(clampExplorerWidth(900)).toBe(MAX_EXPLORER_WIDTH);
      expect(clampExplorerWidth(312.6)).toBe(313);
    });
  });

  describe('expanded folders pruning and normalization', () => {
    it('detects paths strictly inside a root and rejects siblings or the root itself', () => {
      expect(isPathInsideRoot('/workspace/src/utils', '/workspace')).toBe(true);
      expect(isPathInsideRoot('C:\\proj\\src', 'C:\\proj\\')).toBe(true);
      expect(isPathInsideRoot('C:\\Users', 'C:\\')).toBe(true);
      expect(isPathInsideRoot('/home', '/')).toBe(true);
      expect(isPathInsideRoot('/home/dev', '/')).toBe(true);
      expect(isPathInsideRoot('/', '/')).toBe(false);
      expect(isPathInsideRoot('C:\\Users', '/')).toBe(false);
      expect(isPathInsideRoot('/workspace', '/workspace')).toBe(false);
      expect(isPathInsideRoot('/workspace-other/src', '/workspace')).toBe(false);
    });

    it('prunes outside-root paths, deduplicates normalized paths, and caps length', () => {
      const pruned = pruneExpandedFoldersForRoot(
        [
          '/workspace/src',
          '/workspace/src/',
          '/outside/folder',
          '/workspace-two/a',
          '/workspace/docs',
          123,
          '',
        ],
        '/workspace',
      );
      expect(pruned).toEqual(['/workspace/src', '/workspace/docs']);

      expect(pruneExpandedFoldersForRoot(['/home', '/home/', '/', 'C:\\Users', '/etc/nginx'], '/')).toEqual([
        '/home',
        '/etc/nginx',
      ]);

      const many = Array.from({ length: MAX_EXPANDED_FOLDERS_PER_ROOT + 25 }, (_, i) => `/workspace/dir-${i}`);
      expect(pruneExpandedFoldersForRoot(many, '/workspace')).toHaveLength(MAX_EXPANDED_FOLDERS_PER_ROOT);
    });

    it('normalizes expanded folders map by root and drops empty roots', () => {
      expect(normalizeExpandedFoldersByRoot(null)).toEqual({});
      expect(normalizeExpandedFoldersByRoot(['bad'])).toEqual({});
      expect(
        normalizeExpandedFoldersByRoot({
          'C:\\proj\\': ['C:\\proj\\src', 'C:\\other\\dir'],
          '/': ['/home', '/home/', '/'],
          '/empty': ['/outside/only'],
        }),
      ).toEqual({
        'C:/proj': ['C:\\proj\\src'],
        '/': ['/home'],
      });
    });
  });

  describe('split ratio and editor layout restoration', () => {
    it('clamps split ratio and rejects invalid numbers', () => {
      expect(clampSplitRatio(undefined)).toBe(DEFAULT_SPLIT_RATIO);
      expect(clampSplitRatio(NaN)).toBe(DEFAULT_SPLIT_RATIO);
      expect(clampSplitRatio(0.02)).toBe(MIN_SPLIT_RATIO);
      expect(clampSplitRatio(0.99)).toBe(MAX_SPLIT_RATIO);
      expect(clampSplitRatio(0.625)).toBe(0.625);
    });

    it('normalizes raw editor layout safely', () => {
      expect(normalizeEditorLayout(null)).toEqual({
        viewMode: 'single',
        secondaryTabId: null,
        splitRatio: DEFAULT_SPLIT_RATIO,
      });
      expect(
        normalizeEditorLayout({ viewMode: 'bogus', secondaryTabId: 'tab-2', splitRatio: 0.7 }),
      ).toEqual({
        viewMode: 'single',
        secondaryTabId: 'tab-2',
        splitRatio: 0.7,
      });
    });

    it('restores valid split/diff layout and falls back to single when secondary tab is missing', () => {
      expect(
        resolveRestoredEditorLayout(
          { viewMode: 'split', secondaryTabId: 'tab-2', splitRatio: 0.65 },
          ['tab-1', 'tab-2'],
          'tab-1',
        ),
      ).toEqual({
        viewMode: 'split',
        secondaryTabId: 'tab-2',
        splitRatio: 0.65,
      });

      expect(
        resolveRestoredEditorLayout(
          { viewMode: 'split', secondaryTabId: 'missing-tab', splitRatio: 0.65 },
          ['tab-1', 'tab-2'],
          'tab-1',
        ),
      ).toEqual({
        viewMode: 'single',
        secondaryTabId: null,
        splitRatio: 0.65,
      });

      expect(
        resolveRestoredEditorLayout(
          { viewMode: 'diff', secondaryTabId: 'tab-2', splitRatio: 0.4 },
          ['tab-1', 'tab-2'],
          'tab-1',
          { diffSupported: false },
        ),
      ).toEqual({
        viewMode: 'single',
        secondaryTabId: null,
        splitRatio: 0.4,
      });
    });
  });

  describe('tab view state sanitization and clamping', () => {
    it('sanitizes valid view states and rejects corrupt/missing line data', () => {
      expect(sanitizeTabViewState(null)).toBeUndefined();
      expect(sanitizeTabViewState({ column: 5 })).toBeUndefined();
      expect(sanitizeTabViewState({ line: NaN, column: 2, scrollTop: 10, scrollLeft: 0 })).toBeUndefined();
      expect(
        sanitizeTabViewState({ line: -5, column: 0, scrollTop: -120, scrollLeft: -10 }),
      ).toEqual({ line: 1, column: 1, scrollTop: 0, scrollLeft: 0 });
      expect(
        sanitizeTabViewState({ line: 42.9, column: 12.4, scrollTop: 512.6, scrollLeft: 24.2 }),
      ).toEqual({ line: 42, column: 12, scrollTop: 513, scrollLeft: 24 });
    });

    it('clamps cursor to the last valid line and column when a file was shortened', () => {
      const lineMaxColumns: Record<number, number> = { 1: 10, 2: 25, 3: 6 };
      const clamped = clampTabViewState(
        { line: 50, column: 40, scrollTop: 1200, scrollLeft: 80 },
        3,
        line => lineMaxColumns[line] ?? 1,
      );
      expect(clamped).toEqual({
        lineNumber: 3,
        column: 6,
        scrollTop: 1200,
        scrollLeft: 80,
      });
    });

    it('handles empty files and negative values safely', () => {
      expect(
        clampTabViewState(
          { line: 15, column: 9, scrollTop: -20, scrollLeft: -5 },
          0,
          () => 1,
        ),
      ).toEqual({
        lineNumber: 1,
        column: 1,
        scrollTop: 0,
        scrollLeft: 0,
      });

      expect(
        clampTabViewState(
          { line: -3, column: -10, scrollTop: NaN, scrollLeft: Infinity },
          5,
          () => 20,
        ),
      ).toEqual({
        lineNumber: 1,
        column: 1,
        scrollTop: 0,
        scrollLeft: 0,
      });
    });

    it('clamps vertical and horizontal scroll offsets against editor extent and viewport', () => {
      // Shortened/narrowed document fits inside viewport -> max scroll is 0.
      expect(clampScrollOffset(500, 120, 600)).toBe(0);
      expect(clampScrollOffset(900, 60, 400)).toBe(0);
      // Partially scrollable document -> clamped to scrollSize - viewportSize.
      expect(clampScrollOffset(500, 750, 600)).toBe(150);
      expect(clampScrollOffset(80, 750, 600)).toBe(80);
      // Missing/invalid measurements preserve non-negative target; negative/NaN targets clamp to 0.
      expect(clampScrollOffset(42, undefined, 600)).toBe(42);
      expect(clampScrollOffset(42, 800, 0)).toBe(42);
      expect(clampScrollOffset(-25, 800, 600)).toBe(0);
      expect(clampScrollOffset(NaN, 800, 600)).toBe(0);
    });
  });
});
