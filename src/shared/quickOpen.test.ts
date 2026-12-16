import { describe, it, expect } from 'vitest';
import {
  buildQuickOpenItems,
  computeDistinguishingDetails,
  fuzzyScore,
  normalizeQuickOpenPathKey,
  rankQuickOpenItems,
} from './quickOpen';

describe('quickOpen', () => {
  describe('fuzzyScore', () => {
    it('returns null when query is not a subsequence', () => {
      expect(fuzzyScore('xyz', 'index.ts')).toBeNull();
      expect(fuzzyScore('abcdef', 'abc')).toBeNull();
    });

    it('matches case-insensitively and returns matched indices', () => {
      const result = fuzzyScore('qom', 'QuickOpenModal.tsx');
      expect(result).not.toBeNull();
      expect(result!.indices).toEqual([0, 5, 9]);
    });

    it('ranks exact and prefix matches above scattered matches', () => {
      const exact = fuzzyScore('app', 'app')!;
      const prefix = fuzzyScore('app', 'App.tsx')!;
      const scattered = fuzzyScore('app', 'a_long_path_p.ts')!;

      expect(exact.score).toBeGreaterThan(prefix.score);
      expect(prefix.score).toBeGreaterThan(scattered.score);
    });

    it('rewards contiguous and word-boundary matches', () => {
      const boundary = fuzzyScore('qo', 'QuickOpen.tsx')!;
      const midword = fuzzyScore('qo', 'aqxxxoxxx.tsx')!;

      expect(boundary.score).toBeGreaterThan(midword.score);
    });
  });

  describe('normalizeQuickOpenPathKey', () => {
    it('normalizes slashes and lowercases Windows paths for deduplication', () => {
      expect(normalizeQuickOpenPathKey('C:\\Projects\\App\\Index.ts')).toBe('c:/projects/app/index.ts');
      expect(normalizeQuickOpenPathKey('c:/projects/app/index.ts/')).toBe('c:/projects/app/index.ts');
    });

    it('preserves case on POSIX paths unless caseInsensitive is set', () => {
      expect(normalizeQuickOpenPathKey('/Users/Dev/App.ts')).toBe('/Users/Dev/App.ts');
      expect(normalizeQuickOpenPathKey('/Users/Dev/App.ts', true)).toBe('/users/dev/app.ts');
    });
  });

  describe('buildQuickOpenItems', () => {
    it('deduplicates across tabs, recent files, and folder files with priority tab > recent > folder', () => {
      const items = buildQuickOpenItems({
        tabs: [
          { id: 't1', title: 'App.tsx', filePath: 'C:\\repo\\src\\App.tsx', isDirty: true },
          { id: 't2', title: 'Untitled-1', filePath: null },
        ],
        recentFiles: [
          'c:/repo/src/app.tsx', // duplicate of open tab (Windows case-insensitive)
          'C:\\repo\\README.md',
        ],
        folderFiles: [
          'C:\\repo\\src\\App.tsx', // duplicate of open tab
          'C:\\repo\\README.md', // duplicate of recent file
          'C:\\repo\\src\\main.ts',
        ],
        workspaceRoot: 'C:\\repo',
      });

      expect(items.map(i => ({ id: i.id, source: i.source, label: i.label }))).toEqual([
        { id: 'tab:t1', source: 'tab', label: 'App.tsx' },
        { id: 'tab:t2', source: 'tab', label: 'Untitled-1' },
        { id: 'file:c:/repo/readme.md', source: 'recent-file', label: 'README.md' },
        { id: 'file:c:/repo/src/main.ts', source: 'folder-file', label: 'main.ts' },
      ]);
      expect(items[0].isDirty).toBe(true);
    });

    it('deduplicates folders with priority favorite > recent', () => {
      const items = buildQuickOpenItems({
        favoriteFolders: ['/work/alpha', '/work/beta'],
        recentFolders: ['/work/alpha/', '/work/gamma'],
      });

      expect(items.map(i => ({ source: i.source, label: i.label }))).toEqual([
        { source: 'favorite-folder', label: 'alpha' },
        { source: 'favorite-folder', label: 'beta' },
        { source: 'recent-folder', label: 'gamma' },
      ]);
    });

    it('computes shortest distinguishing parent paths for duplicate basenames', () => {
      const items = buildQuickOpenItems({
        folderFiles: [
          '/repo/packages/web/src/index.ts',
          '/repo/packages/api/src/index.ts',
          '/repo/README.md',
        ],
        workspaceRoot: '/repo',
      });

      const byPath = new Map(items.map(i => [i.path, i.detail]));
      expect(byPath.get('/repo/packages/web/src/index.ts')).toBe('web/src');
      expect(byPath.get('/repo/packages/api/src/index.ts')).toBe('api/src');
      expect(byPath.get('/repo/README.md')).toBe('');
    });

    it('handles single-level distinguishing parent paths for duplicate basenames', () => {
      const items = buildQuickOpenItems({
        folderFiles: ['/repo/a/config.json', '/repo/b/config.json'],
        workspaceRoot: '/repo',
      });
      const details = computeDistinguishingDetails(items, '/repo');
      expect(details).toEqual(['a', 'b']);
    });
  });

  describe('rankQuickOpenItems', () => {
    it('matches untitled tabs by title and prefers open tabs over folder files on ties', () => {
      const items = buildQuickOpenItems({
        tabs: [{ id: 'u1', title: 'Untitled-2', filePath: null }],
        folderFiles: ['/repo/src/Untitled-2.txt'],
        workspaceRoot: '/repo',
      });

      const ranked = rankQuickOpenItems(items, 'Untitled-2');
      expect(ranked.length).toBe(2);
      expect(ranked[0].item.kind).toBe('tab');
      expect(ranked[0].item.tabId).toBe('u1');
    });

    it('matches against distinguishing path segments when query includes directory context', () => {
      const items = buildQuickOpenItems({
        folderFiles: [
          '/repo/packages/web/src/index.ts',
          '/repo/packages/api/src/index.ts',
        ],
        workspaceRoot: '/repo',
      });

      const ranked = rankQuickOpenItems(items, 'api/index');
      expect(ranked).toHaveLength(1);
      expect(ranked[0].item.path).toBe('/repo/packages/api/src/index.ts');
    });

    it('caps returned results at the requested limit', () => {
      const folderFiles = Array.from({ length: 30 }, (_, i) => `/repo/file-${i}.ts`);
      const items = buildQuickOpenItems({ folderFiles, workspaceRoot: '/repo' });
      expect(rankQuickOpenItems(items, '', 10)).toHaveLength(10);
      expect(rankQuickOpenItems(items, 'file', 5)).toHaveLength(5);
    });
  });
});
