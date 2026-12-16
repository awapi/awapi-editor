/**
 * Pure layout and reading-position types and normalization helpers shared
 * between Main, Preload, and Renderer.
 */

export const DEFAULT_EXPLORER_WIDTH = 240;
export const MIN_EXPLORER_WIDTH = 160;
export const MAX_EXPLORER_WIDTH = 520;

export const MAX_EXPANDED_FOLDERS_PER_ROOT = 200;
export const MAX_EXPANDED_FOLDER_ROOTS = 20;

export type EditorViewMode = 'single' | 'split' | 'diff';

export const DEFAULT_SPLIT_RATIO = 0.5;
export const MIN_SPLIT_RATIO = 0.15;
export const MAX_SPLIT_RATIO = 0.85;
export const SPLIT_RATIO_KEYBOARD_STEP = 0.05;

/** Expanded folder paths remembered per normalized workspace root path. */
export type ExpandedFoldersByRoot = Record<string, string[]>;

/** Persisted split/diff pane layout for the main editor window. */
export interface EditorLayoutState {
  viewMode: EditorViewMode;
  secondaryTabId: string | null;
  splitRatio: number;
}

/** Per-document cursor and scroll reading position. */
export interface TabViewState {
  /** 1-based cursor line number. */
  line: number;
  /** 1-based cursor column number. */
  column: number;
  /** Vertical scroll offset in pixels (>= 0). */
  scrollTop: number;
  /** Horizontal scroll offset in pixels (>= 0). */
  scrollLeft: number;
}

/** Normalizes slashes and trailing separators for cross-platform path comparisons. */
export function normalizePathForCompare(p: string): string {
  const unified = p.replace(/\\/g, '/');
  if (/^\/+$/.test(unified)) return '/';
  return unified.replace(/\/+$/, '');
}

/** Clamps a persisted File Explorer sidebar width to the valid pixel range. */
export function clampExplorerWidth(width: unknown): number {
  if (typeof width !== 'number' || !Number.isFinite(width)) {
    return DEFAULT_EXPLORER_WIDTH;
  }
  return Math.round(Math.min(MAX_EXPLORER_WIDTH, Math.max(MIN_EXPLORER_WIDTH, width)));
}

/** Returns true when `targetPath` is strictly nested inside `rootPath`. */
export function isPathInsideRoot(targetPath: string, rootPath: string): boolean {
  const normTarget = normalizePathForCompare(targetPath);
  const normRoot = normalizePathForCompare(rootPath);
  if (!normTarget || !normRoot) return false;
  if (normRoot === '/') {
    return normTarget.startsWith('/') && normTarget.length > 1;
  }
  return normTarget.startsWith(normRoot + '/');
}

/**
 * Filters expanded folder paths for a single root: drops non-strings, paths
 * outside `rootPath`, duplicates (by normalized path), and caps the list length.
 */
export function pruneExpandedFoldersForRoot(paths: unknown, rootPath: string): string[] {
  if (!Array.isArray(paths) || !rootPath) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of paths) {
    if (typeof item !== 'string' || !item) continue;
    if (!isPathInsideRoot(item, rootPath)) continue;
    const norm = normalizePathForCompare(item);
    if (seen.has(norm)) continue;
    seen.add(norm);
    result.push(item);
    if (result.length >= MAX_EXPANDED_FOLDERS_PER_ROOT) break;
  }
  return result;
}

/**
 * Normalizes the persisted map of expanded folders keyed by normalized root path.
 * Drops invalid entries, paths outside their root, empty lists, and excess roots.
 */
export function normalizeExpandedFoldersByRoot(raw: unknown): ExpandedFoldersByRoot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: ExpandedFoldersByRoot = {};
  let rootCount = 0;
  for (const [rootKey, paths] of Object.entries(raw as Record<string, unknown>)) {
    const normRoot = normalizePathForCompare(rootKey);
    if (!normRoot) continue;
    const pruned = pruneExpandedFoldersForRoot(paths, normRoot);
    if (pruned.length === 0) continue;
    result[normRoot] = pruned;
    rootCount += 1;
    if (rootCount >= MAX_EXPANDED_FOLDER_ROOTS) break;
  }
  return result;
}

/** Clamps a split-pane ratio to [MIN_SPLIT_RATIO, MAX_SPLIT_RATIO]. */
export function clampSplitRatio(ratio: unknown): number {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) {
    return DEFAULT_SPLIT_RATIO;
  }
  const clamped = Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
  return Math.round(clamped * 10000) / 10000;
}

function isEditorViewMode(value: unknown): value is EditorViewMode {
  return value === 'single' || value === 'split' || value === 'diff';
}

/** Validates and normalizes a persisted EditorLayoutState object. */
export function normalizeEditorLayout(raw: unknown): EditorLayoutState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      viewMode: 'single',
      secondaryTabId: null,
      splitRatio: DEFAULT_SPLIT_RATIO,
    };
  }
  const obj = raw as Record<string, unknown>;
  const viewMode: EditorViewMode = isEditorViewMode(obj.viewMode) ? obj.viewMode : 'single';
  const secondaryTabId =
    typeof obj.secondaryTabId === 'string' && obj.secondaryTabId.length > 0
      ? obj.secondaryTabId
      : null;
  const splitRatio = clampSplitRatio(obj.splitRatio);
  return { viewMode, secondaryTabId, splitRatio };
}

/**
 * Resolves a persisted split/diff layout against the actually restored tabs.
 * Falls back to `'single'` when the secondary tab (or active tab) is missing,
 * or when `'diff'` mode is unavailable, while preserving the clamped `splitRatio`.
 */
export function resolveRestoredEditorLayout(
  saved: unknown,
  tabIds: readonly string[],
  activeTabId: string | null,
  options?: { diffSupported?: boolean },
): EditorLayoutState {
  const layout = normalizeEditorLayout(saved);
  if (layout.viewMode === 'single') {
    return { viewMode: 'single', secondaryTabId: null, splitRatio: layout.splitRatio };
  }
  const hasActive = !!activeTabId && tabIds.includes(activeTabId);
  const hasSecondary = !!layout.secondaryTabId && tabIds.includes(layout.secondaryTabId);
  if (!hasActive || !hasSecondary) {
    return { viewMode: 'single', secondaryTabId: null, splitRatio: layout.splitRatio };
  }
  if (layout.viewMode === 'diff' && options?.diffSupported === false) {
    return { viewMode: 'single', secondaryTabId: null, splitRatio: layout.splitRatio };
  }
  return {
    viewMode: layout.viewMode,
    secondaryTabId: layout.secondaryTabId,
    splitRatio: layout.splitRatio,
  };
}

/** Validates a raw persisted reading position, returning undefined if unusable. */
export function sanitizeTabViewState(raw: unknown): TabViewState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.line !== 'number' || !Number.isFinite(obj.line)) return undefined;
  const line = Math.max(1, Math.floor(obj.line));
  const column =
    typeof obj.column === 'number' && Number.isFinite(obj.column)
      ? Math.max(1, Math.floor(obj.column))
      : 1;
  const scrollTop =
    typeof obj.scrollTop === 'number' && Number.isFinite(obj.scrollTop)
      ? Math.max(0, Math.round(obj.scrollTop))
      : 0;
  const scrollLeft =
    typeof obj.scrollLeft === 'number' && Number.isFinite(obj.scrollLeft)
      ? Math.max(0, Math.round(obj.scrollLeft))
      : 0;
  return { line, column, scrollTop, scrollLeft };
}

/**
 * Clamps a restored reading position against a document's current line count
 * and per-line max column (e.g. after the file was shortened or emptied on disk).
 */
export function clampTabViewState(
  viewState: TabViewState,
  lineCount: number,
  getLineMaxColumn: (lineNumber: number) => number,
): { lineNumber: number; column: number; scrollTop: number; scrollLeft: number } {
  const safeLineCount = Number.isFinite(lineCount) && lineCount >= 1 ? Math.floor(lineCount) : 1;
  const rawLine = Number.isFinite(viewState.line) ? Math.floor(viewState.line) : 1;
  const lineNumber = Math.min(safeLineCount, Math.max(1, rawLine));

  const rawMaxColumn = getLineMaxColumn(lineNumber);
  const maxColumn = Number.isFinite(rawMaxColumn) && rawMaxColumn >= 1 ? Math.floor(rawMaxColumn) : 1;
  const rawColumn = Number.isFinite(viewState.column) ? Math.floor(viewState.column) : 1;
  const column = Math.min(maxColumn, Math.max(1, rawColumn));

  const scrollTop = Number.isFinite(viewState.scrollTop) ? Math.max(0, Math.round(viewState.scrollTop)) : 0;
  const scrollLeft = Number.isFinite(viewState.scrollLeft) ? Math.max(0, Math.round(viewState.scrollLeft)) : 0;

  return { lineNumber, column, scrollTop, scrollLeft };
}

/**
 * Clamps a vertical or horizontal scroll offset against the editor's current
 * scrollable extent and viewport size so shortened/narrowed files never retain
 * a stale out-of-range offset.
 */
export function clampScrollOffset(
  target: number,
  scrollSize: unknown,
  viewportSize: unknown,
): number {
  const safeTarget = Number.isFinite(target) ? Math.max(0, Math.round(target)) : 0;
  if (
    typeof scrollSize === 'number' &&
    Number.isFinite(scrollSize) &&
    typeof viewportSize === 'number' &&
    Number.isFinite(viewportSize) &&
    viewportSize > 0
  ) {
    const maxScroll = Math.max(0, Math.round(scrollSize - viewportSize));
    return Math.min(safeTarget, maxScroll);
  }
  return safeTarget;
}
