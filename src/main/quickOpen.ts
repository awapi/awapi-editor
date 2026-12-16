import * as fs from 'fs';
import { join, resolve } from 'path';

export const QUICK_OPEN_MAX_FILES = 20_000;
export const QUICK_OPEN_MAX_DEPTH = 20;

export const QUICK_OPEN_IGNORED_DIRS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.idea',
  '.vs',
]);

export type QuickOpenListResult =
  | { ok: true; files: string[]; truncated: boolean; cancelled: boolean }
  | { ok: false; error: string; cancelled: boolean };

export interface ListFilesForQuickOpenOptions {
  signal?: AbortSignal;
  maxFiles?: number;
  maxDepth?: number;
  ignoredDirs?: ReadonlySet<string>;
}

/**
 * Recursively lists files under `rootDir` using an async breadth-first walk.
 * - Skips noisy/generated directories (`QUICK_OPEN_IGNORED_DIRS`).
 * - Does not follow symlinked directories and tracks canonical realpaths to
 *   prevent directory cycles.
 * - Bounds total files and recursion depth.
 * - Cooperatively aborts when `options.signal` is aborted.
 */
export async function listFilesForQuickOpen(
  rootDir: string,
  options: ListFilesForQuickOpenOptions = {},
): Promise<QuickOpenListResult> {
  if (typeof rootDir !== 'string' || !rootDir.trim()) {
    return { ok: false, error: 'Invalid directory path.', cancelled: false };
  }

  const {
    signal,
    maxFiles = QUICK_OPEN_MAX_FILES,
    maxDepth = QUICK_OPEN_MAX_DEPTH,
    ignoredDirs = QUICK_OPEN_IGNORED_DIRS,
  } = options;

  if (signal?.aborted) {
    return { ok: true, files: [], truncated: false, cancelled: true };
  }

  let rootReal: string;
  try {
    rootReal = await fs.promises.realpath(rootDir);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      cancelled: false,
    };
  }

  if (signal?.aborted) {
    return { ok: true, files: [], truncated: false, cancelled: true };
  }

  const visitedRealDirs = new Set<string>([rootReal]);
  const files: string[] = [];
  let truncated = false;

  const queue: Array<{ dir: string; depth: number }> = [{ dir: rootDir, depth: 0 }];
  let head = 0;

  while (head < queue.length) {
    if (signal?.aborted) {
      return { ok: true, files: [], truncated: false, cancelled: true };
    }

    const { dir, depth } = queue[head++];
    let dirents: fs.Dirent[];
    try {
      dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (depth === 0) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          cancelled: false,
        };
      }
      // Tolerate unreadable subdirectories.
      continue;
    }

    if (signal?.aborted) {
      return { ok: true, files: [], truncated: false, cancelled: true };
    }

    for (const dirent of dirents) {
      if (signal?.aborted) {
        return { ok: true, files: [], truncated: false, cancelled: true };
      }

      const name = dirent.name;
      const fullPath = join(dir, name);

      if (dirent.isSymbolicLink()) {
        // Never recurse into symlinked directories to avoid cycles, but allow
        // symlinks pointing to regular files.
        try {
          const stat = await fs.promises.stat(fullPath);
          if (stat.isFile()) {
            files.push(fullPath);
            if (files.length >= maxFiles) {
              truncated = true;
              break;
            }
          }
        } catch {
          // Broken or inaccessible symlink — skip.
        }
        continue;
      }

      if (dirent.isDirectory()) {
        if (ignoredDirs.has(name) || depth >= maxDepth) {
          continue;
        }
        try {
          const realSub = await fs.promises.realpath(fullPath);
          if (visitedRealDirs.has(realSub)) {
            continue;
          }
          visitedRealDirs.add(realSub);
        } catch {
          const resolved = resolve(fullPath);
          if (visitedRealDirs.has(resolved)) continue;
          visitedRealDirs.add(resolved);
        }
        queue.push({ dir: fullPath, depth: depth + 1 });
        continue;
      }

      if (dirent.isFile()) {
        files.push(fullPath);
        if (files.length >= maxFiles) {
          truncated = true;
          break;
        }
      }
    }

    if (truncated) break;
  }

  return { ok: true, files, truncated, cancelled: false };
}

/**
 * Tracks active Quick Open directory scans per renderer WebContents owner so
 * newer queries or modal closes immediately abort stale in-flight walks.
 */
export class QuickOpenRequestManager {
  private readonly active = new Map<number, { requestId: number; controller: AbortController }>();

  start(ownerId: number, requestId: number): AbortSignal {
    const prev = this.active.get(ownerId);
    if (prev) {
      prev.controller.abort();
    }
    const controller = new AbortController();
    this.active.set(ownerId, { requestId, controller });
    return controller.signal;
  }

  cancel(ownerId: number, requestId?: number): void {
    const entry = this.active.get(ownerId);
    if (!entry) return;
    if (requestId !== undefined && entry.requestId !== requestId) return;
    entry.controller.abort();
    this.active.delete(ownerId);
  }

  finish(ownerId: number, requestId: number): void {
    const entry = this.active.get(ownerId);
    if (entry && entry.requestId === requestId) {
      this.active.delete(ownerId);
    }
  }
}
