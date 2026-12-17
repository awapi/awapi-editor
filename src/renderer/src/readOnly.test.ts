import { describe, it, expect } from 'vitest';
import {
  READ_ONLY_EDITOR_MESSAGE,
  canMutateTab,
  canToggleReadOnly,
  isTabReadOnly,
  toggleReadOnlyFlag,
} from './readOnly';

describe('readOnly helpers', () => {
  it('never unlocks or mutates paged views', () => {
    const tab = { paged: {}, readOnly: false };
    expect(canMutateTab(tab)).toBe(false);
    expect(canToggleReadOnly(tab)).toBe(false);
    expect(toggleReadOnlyFlag(tab)).toBe(tab);
  });
  it('identifies read-only and mutable tabs accurately', () => {
    expect(isTabReadOnly(null)).toBe(false);
    expect(isTabReadOnly(undefined)).toBe(false);
    expect(isTabReadOnly({})).toBe(false);
    expect(isTabReadOnly({ readOnly: false })).toBe(false);
    expect(isTabReadOnly({ readOnly: true })).toBe(true);
    expect(isTabReadOnly({ gitDiff: { repoRoot: '/repo', filePath: 'a.ts' } })).toBe(true);
    expect(isTabReadOnly({ clipboardDiff: { original: 'a', modified: 'b' } })).toBe(true);

    expect(canMutateTab(null)).toBe(false);
    expect(canMutateTab({})).toBe(true);
    expect(canMutateTab({ readOnly: false })).toBe(true);
    expect(canMutateTab({ readOnly: true })).toBe(false);
    expect(canMutateTab({ gitDiff: {} })).toBe(false);
  });

  it('allows toggling normal tabs but not inherently read-only Git diff tabs', () => {
    expect(canToggleReadOnly(null)).toBe(false);
    expect(canToggleReadOnly({})).toBe(true);
    expect(canToggleReadOnly({ gitDiff: { filePath: 'a.ts' } })).toBe(false);
    expect(canToggleReadOnly({ clipboardDiff: { original: 'a', modified: 'b' } })).toBe(false);
  });

  it('flips readOnly while preserving pending edits and dirty state', () => {
    const dirtyTab = {
      id: 'tab-1',
      title: 'notes.txt',
      content: 'unsaved edits',
      savedContent: 'original',
      isDirty: true,
      readOnly: false,
    };

    const locked = toggleReadOnlyFlag(dirtyTab);
    expect(locked.readOnly).toBe(true);
    expect(locked.content).toBe('unsaved edits');
    expect(locked.savedContent).toBe('original');
    expect(locked.isDirty).toBe(true);

    const unlocked = toggleReadOnlyFlag(locked);
    expect(unlocked.readOnly).toBe(false);
    expect(unlocked.content).toBe('unsaved edits');
    expect(unlocked.savedContent).toBe('original');
    expect(unlocked.isDirty).toBe(true);
  });

  it('does not toggle Git diff tabs', () => {
    const gitDiffTab = { id: 'diff-1', gitDiff: { filePath: 'a.ts' }, readOnly: false };
    expect(toggleReadOnlyFlag(gitDiffTab)).toBe(gitDiffTab);
  });

  it('exposes a non-empty read-only editor message', () => {
    expect(READ_ONLY_EDITOR_MESSAGE).toBeTruthy();
  });
});
