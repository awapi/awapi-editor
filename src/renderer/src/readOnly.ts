export interface ReadOnlyTabLike {
  paged?: unknown;
  readOnly?: boolean;
  gitDiff?: unknown;
  clipboardDiff?: unknown;
}

/** Tooltip / Monaco message displayed when attempting to edit a locked tab. */
export const READ_ONLY_EDITOR_MESSAGE = 'Cannot edit in read-only mode';

/**
 * Returns true when a tab is locked against edits — either because the user
 * enabled Read-only mode on the tab or because it is an inherently read-only
 * diff or paged file tab.
 */
export function isTabReadOnly(tab: ReadOnlyTabLike | null | undefined): boolean {
  return Boolean(tab?.readOnly || tab?.gitDiff || tab?.clipboardDiff || tab?.paged);
}

/**
 * Returns true when Read-only mode can be toggled on the tab.
 * Diffs and paged files are permanently read-only.
 */
export function canToggleReadOnly(tab: ReadOnlyTabLike | null | undefined): boolean {
  return Boolean(tab && !tab.paged && !tab.gitDiff && !('clipboardDiff' in tab));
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
