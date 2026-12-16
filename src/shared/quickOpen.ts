import { normalizePathForCompare } from './layout';

export type QuickOpenSource =
  | 'tab'
  | 'recent-file'
  | 'folder-file'
  | 'favorite-folder'
  | 'recent-folder';

export type QuickOpenKind = 'tab' | 'file' | 'folder';

export interface QuickOpenTabInput {
  id: string;
  title: string;
  filePath: string | null;
  isDirty?: boolean;
}

export interface QuickOpenItem {
  id: string;
  kind: QuickOpenKind;
  source: QuickOpenSource;
  label: string;
  path: string | null;
  tabId?: string;
  isDirty?: boolean;
  /** Shortest distinguishing parent path or relative folder hint. */
  detail: string;
  sourceLabel: string;
}

export interface QuickOpenMatch {
  item: QuickOpenItem;
  score: number;
  labelIndices: number[];
}

export interface BuildQuickOpenItemsInput {
  tabs?: readonly QuickOpenTabInput[];
  recentFiles?: readonly string[];
  folderFiles?: readonly string[];
  favoriteFolders?: readonly string[];
  recentFolders?: readonly string[];
  workspaceRoot?: string | null;
  /** Force case-insensitive path deduplication (auto-enabled for Windows drive/UNC paths). */
  caseInsensitive?: boolean;
}

export interface FuzzyScoreResult {
  score: number;
  indices: number[];
}

export const QUICK_OPEN_MAX_RESULTS = 200;

const SOURCE_PRIORITY: Record<QuickOpenSource, number> = {
  tab: 0,
  'recent-file': 1,
  'favorite-folder': 2,
  'recent-folder': 3,
  'folder-file': 4,
};

const SOURCE_LABELS: Record<QuickOpenSource, string> = {
  tab: 'Open Tab',
  'recent-file': 'Recent',
  'folder-file': 'Folder',
  'favorite-folder': 'Favorite Folder',
  'recent-folder': 'Recent Folder',
};

function looksLikeWindowsPath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('//');
}

/**
 * Normalizes a filesystem path into a deduplication key.
 * Uses case-insensitive comparison when `caseInsensitive` is true or when the
 * path uses a Windows drive letter / UNC prefix.
 */
export function normalizeQuickOpenPathKey(p: string, caseInsensitive = false): string {
  const norm = normalizePathForCompare(p);
  if (caseInsensitive || looksLikeWindowsPath(p)) {
    return norm.toLowerCase();
  }
  return norm;
}

/** Returns the final path segment (basename) using either `/` or `\` separators. */
export function getPathBasename(p: string): string {
  const norm = normalizePathForCompare(p);
  if (!norm || norm === '/') return norm;
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

/** Returns the parent directory portion of a normalized path, or `''` if none. */
function getParentPath(p: string): string {
  const norm = normalizePathForCompare(p);
  if (!norm || norm === '/') return '';
  const idx = norm.lastIndexOf('/');
  if (idx === -1) return '';
  if (idx === 0) return '/';
  return norm.slice(0, idx);
}

function splitParentSegments(parentPath: string): string[] {
  if (!parentPath || parentPath === '/') return [];
  return parentPath.split('/').filter(Boolean);
}

/**
 * Computes a relative parent directory when `fullPath` is inside `workspaceRoot`,
 * or `null` when it lies outside.
 */
function getRelativeParent(
  fullPath: string,
  workspaceRoot: string | null | undefined,
  caseInsensitive: boolean,
): string | null {
  if (!workspaceRoot) return null;
  const normRoot = normalizePathForCompare(workspaceRoot);
  const normFull = normalizePathForCompare(fullPath);
  if (!normRoot || !normFull) return null;

  const rootCmp = caseInsensitive || looksLikeWindowsPath(workspaceRoot) ? normRoot.toLowerCase() : normRoot;
  const fullCmp = caseInsensitive || looksLikeWindowsPath(fullPath) ? normFull.toLowerCase() : normFull;

  const prefix = rootCmp === '/' ? '/' : `${rootCmp}/`;
  if (!fullCmp.startsWith(prefix)) return null;

  const rel = normFull.slice(prefix.length);
  const slashIdx = rel.lastIndexOf('/');
  return slashIdx === -1 ? '' : rel.slice(0, slashIdx);
}

/**
 * Computes display detail paths for a list of Quick Open items.
 * Items whose basenames collide receive the shortest distinguishing parent
 * suffix; unique basenames show their workspace-relative parent (when inside
 * `workspaceRoot`) or their parent directory.
 */
export function computeDistinguishingDetails(
  items: readonly QuickOpenItem[],
  workspaceRoot?: string | null,
  caseInsensitive = false,
): string[] {
  const groups = new Map<string, number[]>();
  items.forEach((item, index) => {
    if (!item.path) return;
    const key = `${item.kind === 'folder' ? 'd' : 'f'}:${item.label.toLowerCase()}`;
    const list = groups.get(key);
    if (list) list.push(index);
    else groups.set(key, [index]);
  });

  const details = items.map(item => {
    if (!item.path) return '';
    const relParent = getRelativeParent(item.path, workspaceRoot, caseInsensitive);
    if (relParent !== null) return relParent;
    return getParentPath(item.path);
  });

  for (const indices of groups.values()) {
    if (indices.length <= 1) continue;

    const parentSegsByIndex = new Map<number, string[]>();
    const fullParentByIndex = new Map<number, string>();
    for (const idx of indices) {
      const parent = getParentPath(items[idx].path ?? '');
      fullParentByIndex.set(idx, parent);
      parentSegsByIndex.set(idx, splitParentSegments(parent));
    }

    for (const idx of indices) {
      const segs = parentSegsByIndex.get(idx) ?? [];
      if (segs.length === 0) {
        details[idx] = fullParentByIndex.get(idx) ?? '';
        continue;
      }

      let chosen = fullParentByIndex.get(idx) ?? '';
      for (let len = 1; len <= segs.length; len++) {
        const candidate = segs.slice(segs.length - len).join('/');
        const candidateLower = candidate.toLowerCase();
        const collides = indices.some(otherIdx => {
          if (otherIdx === idx) return false;
          const otherSegs = parentSegsByIndex.get(otherIdx) ?? [];
          const otherSuffix = otherSegs.slice(Math.max(0, otherSegs.length - len)).join('/');
          return otherSuffix.toLowerCase() === candidateLower;
        });
        if (!collides) {
          chosen = candidate;
          break;
        }
      }
      details[idx] = chosen;
    }
  }

  return details;
}

/**
 * Builds deduplicated Quick Open items from open tabs, recent files, current
 * folder files, favorite folders, and recent folders.
 *
 * Priority order:
 * - Files: open tab > recent file > folder file
 * - Folders: favorite folder > recent folder
 */
export function buildQuickOpenItems(input: BuildQuickOpenItemsInput): QuickOpenItem[] {
  const caseInsensitive = Boolean(input.caseInsensitive);
  const items: QuickOpenItem[] = [];
  const seenFiles = new Set<string>();
  const seenFolders = new Set<string>();

  for (const tab of input.tabs ?? []) {
    const filePath = typeof tab.filePath === 'string' && tab.filePath.trim() ? tab.filePath : null;
    if (filePath) {
      const key = normalizeQuickOpenPathKey(filePath, caseInsensitive);
      seenFiles.add(key);
    }
    const label = filePath ? getPathBasename(filePath) || tab.title : tab.title;
    items.push({
      id: `tab:${tab.id}`,
      kind: 'tab',
      source: 'tab',
      label,
      path: filePath,
      tabId: tab.id,
      isDirty: Boolean(tab.isDirty),
      detail: '',
      sourceLabel: SOURCE_LABELS.tab,
    });
  }

  for (const rawPath of input.recentFiles ?? []) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const key = normalizeQuickOpenPathKey(rawPath, caseInsensitive);
    if (seenFiles.has(key)) continue;
    seenFiles.add(key);
    items.push({
      id: `file:${key}`,
      kind: 'file',
      source: 'recent-file',
      label: getPathBasename(rawPath) || rawPath,
      path: rawPath,
      detail: '',
      sourceLabel: SOURCE_LABELS['recent-file'],
    });
  }

  for (const rawPath of input.favoriteFolders ?? []) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const key = normalizeQuickOpenPathKey(rawPath, caseInsensitive);
    if (seenFolders.has(key)) continue;
    seenFolders.add(key);
    items.push({
      id: `folder:${key}`,
      kind: 'folder',
      source: 'favorite-folder',
      label: getPathBasename(rawPath) || rawPath,
      path: rawPath,
      detail: '',
      sourceLabel: SOURCE_LABELS['favorite-folder'],
    });
  }

  for (const rawPath of input.recentFolders ?? []) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const key = normalizeQuickOpenPathKey(rawPath, caseInsensitive);
    if (seenFolders.has(key)) continue;
    seenFolders.add(key);
    items.push({
      id: `folder:${key}`,
      kind: 'folder',
      source: 'recent-folder',
      label: getPathBasename(rawPath) || rawPath,
      path: rawPath,
      detail: '',
      sourceLabel: SOURCE_LABELS['recent-folder'],
    });
  }

  for (const rawPath of input.folderFiles ?? []) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const key = normalizeQuickOpenPathKey(rawPath, caseInsensitive);
    if (seenFiles.has(key)) continue;
    seenFiles.add(key);
    items.push({
      id: `file:${key}`,
      kind: 'file',
      source: 'folder-file',
      label: getPathBasename(rawPath) || rawPath,
      path: rawPath,
      detail: '',
      sourceLabel: SOURCE_LABELS['folder-file'],
    });
  }

  const details = computeDistinguishingDetails(items, input.workspaceRoot, caseInsensitive);
  return items.map((item, idx) => ({ ...item, detail: details[idx] }));
}

function isWordBoundary(target: string, index: number): boolean {
  if (index === 0) return true;
  const prev = target[index - 1];
  if (prev === '/' || prev === '\\' || prev === '-' || prev === '_' || prev === '.' || prev === ' ') {
    return true;
  }
  const curr = target[index];
  return prev >= 'a' && prev <= 'z' && curr >= 'A' && curr <= 'Z';
}

/**
 * Case-insensitive subsequence fuzzy scorer.
 * Rewards exact matches, prefix matches, consecutive character runs, and word
 * boundaries; penalizes gaps and excessive target length.
 * Returns `null` when `query` is not a subsequence of `target`.
 */
export function fuzzyScore(query: string, target: string): FuzzyScoreResult | null {
  const q = query.trim();
  if (!q) return { score: 0, indices: [] };
  if (!target || q.length > target.length) return null;

  const qLower = q.toLowerCase();
  const tLower = target.toLowerCase();

  // Quick subsequence check before scoring.
  let qi = 0;
  const indices: number[] = [];
  for (let ti = 0; ti < tLower.length && qi < qLower.length; ti++) {
    if (tLower[ti] === qLower[qi]) {
      indices.push(ti);
      qi++;
    }
  }
  if (qi < qLower.length) return null;

  // Prefer the best starting match when the first character repeats (e.g.
  // matching a basename or word boundary later in the string).
  let bestIndices = indices;
  let bestScore = scoreIndices(qLower, target, tLower, indices);

  let searchFrom = indices[0] + 1;
  let attempts = 0;
  while (searchFrom < tLower.length && attempts < 16) {
    const nextStart = tLower.indexOf(qLower[0], searchFrom);
    if (nextStart === -1) break;
    attempts++;
    const cand: number[] = [nextStart];
    let cqi = 1;
    for (let ti = nextStart + 1; ti < tLower.length && cqi < qLower.length; ti++) {
      if (tLower[ti] === qLower[cqi]) {
        cand.push(ti);
        cqi++;
      }
    }
    if (cqi < qLower.length) break;
    const candScore = scoreIndices(qLower, target, tLower, cand);
    if (candScore > bestScore) {
      bestScore = candScore;
      bestIndices = cand;
    }
    searchFrom = nextStart + 1;
  }

  return { score: bestScore, indices: bestIndices };
}

function scoreIndices(
  qLower: string,
  target: string,
  tLower: string,
  indices: readonly number[],
): number {
  let score = 0;
  let consecutive = 0;

  if (tLower === qLower) {
    score += 120;
  } else if (tLower.startsWith(qLower)) {
    score += 60;
  }

  for (let i = 0; i < indices.length; i++) {
    const pos = indices[i];
    score += 10;

    if (pos === 0) {
      score += 18;
    } else if (isWordBoundary(target, pos)) {
      score += 14;
    }

    if (i > 0) {
      const gap = pos - indices[i - 1] - 1;
      if (gap === 0) {
        consecutive++;
        score += 12 + Math.min(consecutive * 3, 18);
      } else {
        consecutive = 0;
        score -= Math.min(gap * 2, 16);
      }
    }
  }

  // Prefer shorter targets when match quality is otherwise equal.
  score -= Math.min(target.length - qLower.length, 40) * 0.5;
  return score;
}

/**
 * Filters and ranks Quick Open items for `query`.
 * Empty queries preserve source priority order; non-empty queries score both
 * the basename/label (with a strong basename bonus) and the full path.
 */
export function rankQuickOpenItems(
  items: readonly QuickOpenItem[],
  query: string,
  limit = QUICK_OPEN_MAX_RESULTS,
): QuickOpenMatch[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return items.slice(0, limit).map(item => ({
      item,
      score: 0,
      labelIndices: [],
    }));
  }

  const matches: QuickOpenMatch[] = [];

  for (const item of items) {
    const labelMatch = fuzzyScore(trimmed, item.label);
    let bestScore: number | null = null;
    let labelIndices: number[] = [];

    if (labelMatch) {
      // Strong basename bonus so matching the filename beats scattered path hits.
      bestScore = labelMatch.score + 50;
      labelIndices = labelMatch.indices;
    }

    const pathTarget = item.detail
      ? `${item.detail}/${item.label}`
      : item.path
        ? normalizePathForCompare(item.path)
        : '';

    if (pathTarget && pathTarget !== item.label) {
      const pathMatch = fuzzyScore(trimmed, pathTarget);
      if (pathMatch && (bestScore === null || pathMatch.score > bestScore)) {
        bestScore = pathMatch.score;
        // Map any matched indices that land inside the trailing label segment.
        const labelStart = pathTarget.length - item.label.length;
        labelIndices = pathMatch.indices
          .filter(idx => idx >= labelStart)
          .map(idx => idx - labelStart);
      }
    }

    if (bestScore === null) continue;

    // Small source-priority tie-breaker favoring open tabs and recents.
    const priorityBoost = (4 - SOURCE_PRIORITY[item.source]) * 2;
    matches.push({
      item,
      score: bestScore + priorityBoost,
      labelIndices,
    });
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const prioDiff = SOURCE_PRIORITY[a.item.source] - SOURCE_PRIORITY[b.item.source];
    if (prioDiff !== 0) return prioDiff;
    return a.item.label.localeCompare(b.item.label, undefined, { sensitivity: 'base' });
  });

  return matches.slice(0, limit);
}
