import { describe, it, expect } from 'vitest';
import { getGitDiffKey, getGitDiffTabTitle, isGitDiffTab, openGitDiffTab, type GitDiffTabLike } from './gitDiffTabs';
import type { GitTarget } from './gitMenu';

const target = (over: Partial<GitTarget> = {}): GitTarget => ({
  path: '/repo/src/app.ts',
  isDirectory: false,
  isRoot: false,
  status: 'modified',
  cwd: '/repo',
  ...over,
});

const fileTab: GitDiffTabLike = { id: 'f1', title: 'a.ts', filePath: '/repo/a.ts', content: 'x', isPreview: true };

describe('getGitDiffKey / getGitDiffTabTitle', () => {
  it('distinguishes working tree, staged and revision diffs of the same file', () => {
    const keys = new Set([
      getGitDiffKey(target()),
      getGitDiffKey(target({ staged: true })),
      getGitDiffKey(target({ revision: 'abc1234567' })),
    ]);
    expect(keys.size).toBe(3);
  });

  it('titles the tab with the file name and the compared side', () => {
    expect(getGitDiffTabTitle(target())).toBe('app.ts (Working Tree)');
    expect(getGitDiffTabTitle(target({ staged: true }))).toBe('app.ts (Staged)');
    expect(getGitDiffTabTitle(target({ revision: 'abc1234567' }))).toBe('app.ts (abc1234)');
    expect(getGitDiffTabTitle(target({ path: 'C:\\repo\\b.ts' }))).toBe('b.ts (Working Tree)');
  });
});

describe('openGitDiffTab', () => {
  it('appends a new preview diff tab and leaves file tabs alone', () => {
    const { tabs, activeId } = openGitDiffTab([fileTab], target(), 'd1');
    expect(activeId).toBe('d1');
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toBe(fileTab);
    expect(tabs[1]).toMatchObject({ id: 'd1', title: 'app.ts (Working Tree)', filePath: null, isPreview: true, isDirty: false });
    expect(isGitDiffTab(tabs[1])).toBe(true);
    expect(isGitDiffTab(tabs[0])).toBe(false);
  });

  it('activates an existing tab for the same diff', () => {
    const first = openGitDiffTab([fileTab], target(), 'd1');
    const again = openGitDiffTab(first.tabs, target(), 'd2');
    expect(again.activeId).toBe('d1');
    expect(again.tabs).toBe(first.tabs);
  });

  it('pins an existing preview diff tab when opened non-preview', () => {
    const first = openGitDiffTab<GitDiffTabLike>([], target(), 'd1');
    const pinned = openGitDiffTab(first.tabs, target(), 'd2', false);
    expect(pinned.tabs[0].isPreview).toBe(false);
  });

  it('reuses the preview diff tab for a different file instead of piling up tabs', () => {
    const first = openGitDiffTab([fileTab], target(), 'd1');
    const next = openGitDiffTab(first.tabs, target({ path: '/repo/other.ts', staged: true }), 'd2');
    expect(next.activeId).toBe('d1');
    expect(next.tabs).toHaveLength(2);
    expect(next.tabs[1]).toMatchObject({ id: 'd1', title: 'other.ts (Staged)' });
    expect(next.tabs[1].gitDiff).toMatchObject({ path: '/repo/other.ts', staged: true });
  });

  it('opens a new tab when the existing diff tab is pinned', () => {
    const first = openGitDiffTab<GitDiffTabLike>([], target(), 'd1', false);
    const next = openGitDiffTab(first.tabs, target({ path: '/repo/other.ts' }), 'd2');
    expect(next.tabs.map(t => t.id)).toEqual(['d1', 'd2']);
    expect(next.activeId).toBe('d2');
  });
});
