import type { GitTarget } from './gitMenu';

/** Minimal tab shape needed to place a Git diff tab among the editor tabs. */
export interface GitDiffTabLike {
  id: string;
  title: string;
  filePath: string | null;
  content: string;
  isDirty?: boolean;
  isPreview?: boolean;
  gitDiff?: GitTarget;
}

/** Stable identity of a diff: same file + same side (staged / working tree / revision). */
export function getGitDiffKey(target: GitTarget): string {
  const side = target.revision ? `rev:${target.revision}` : target.staged ? 'staged' : 'worktree';
  return `${side}|${target.path}`;
}

/** Tab title, e.g. `App.tsx (Working Tree)`, `App.tsx (Staged)`, `App.tsx (abc1234)`. */
export function getGitDiffTabTitle(target: GitTarget): string {
  const name = target.path.split(/[\\/]/).pop() || target.path;
  const side = target.revision ? target.revision.slice(0, 7) : target.staged ? 'Staged' : 'Working Tree';
  return `${name} (${side})`;
}

/**
 * Opens a diff tab for `target`:
 * - an existing tab for the same diff is just activated (and pinned when `preview` is false);
 * - otherwise a clean preview diff tab is reused, so clicking through the change list
 *   doesn't pile up tabs (same behavior as single-clicking files in the Explorer);
 * - otherwise a new tab is appended.
 */
export function openGitDiffTab<T extends GitDiffTabLike>(
  tabs: T[],
  target: GitTarget,
  newId: string,
  preview = true,
): { tabs: T[]; activeId: string } {
  const key = getGitDiffKey(target);
  const existing = tabs.find(t => t.gitDiff && getGitDiffKey(t.gitDiff) === key);
  if (existing) {
    const next = !preview && existing.isPreview
      ? tabs.map(t => (t.id === existing.id ? { ...t, isPreview: false } : t))
      : tabs;
    return { tabs: next, activeId: existing.id };
  }
  const fields = {
    title: getGitDiffTabTitle(target),
    filePath: null,
    content: '',
    isDirty: false,
    isPreview: preview,
    gitDiff: target,
  };
  const reusable = preview ? tabs.find(t => t.gitDiff && t.isPreview) : undefined;
  if (reusable) {
    return {
      tabs: tabs.map(t => (t.id === reusable.id ? ({ ...t, ...fields } as T) : t)),
      activeId: reusable.id,
    };
  }
  return { tabs: [...tabs, { id: newId, ...fields } as T], activeId: newId };
}

/** True for tabs that show a Git diff rather than an editable document. */
export function isGitDiffTab(tab: { gitDiff?: GitTarget } | null | undefined): boolean {
  return !!tab?.gitDiff;
}
