export interface ReadOnlyTabLike {
  readOnly?: boolean;
  gitDiff?: unknown;
}

/** Tooltip / Monaco message displayed when attempting to edit a locked tab. */
export const READ_ONLY_EDITOR_MESSAGE = 'Cannot edit in read-only mode';

/**
 * Returns true when a tab is locked against edits — either because the user
 * enabled Read-only mode on the tab or because it is an inherently read-only
 * Git diff tab.
 */
export function isTabReadOnly(tab: ReadOnlyTabLike | null | undefined): boolean {
  return Boolean(tab?.readOnly || tab?.gitDiff);
}

/**
 * Returns true when Read-only mode can be toggled on the tab.
 * Git diff tabs are permanently read-only and cannot be unlocked.
 */
export function canToggleReadOnly(tab: Pick<ReadOnlyTabLike, 'gitDiff'> | null | undefined): boolean {
  return Boolean(tab && !tab.gitDiff);
}

/**
 * Returns true when the tab exists and is allowed to be mutated by user or
 * automated edit actions (typing, paste, formatting, replace-all, grid/diff
 * edits, EOL/encoding writes, or overwriting the original file).
 */
export function canMutateTab(tab: ReadOnlyTabLike | null | undefined): boolean {
  return Boolean(tab && !isTabReadOnly(tab));
}

/**
 * Returns a copy of `tab` with its `readOnly` flag flipped, preserving all
 * pending edits (`content`, `isDirty`, `savedContent`, etc.). No-ops for
 * non-toggleable tabs such as Git diff tabs.
 */
export function toggleReadOnlyFlag<T extends ReadOnlyTabLike>(tab: T): T {
  if (!canToggleReadOnly(tab)) return tab;
  return { ...tab, readOnly: !tab.readOnly };
}
