import { describe, it, expect, vi, beforeEach } from 'vitest';

interface MockDirent {
  name: string;
  isDirectory: () => boolean;
  isFile: () => boolean;
  isSymbolicLink: () => boolean;
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '') || '/';

const mockDirs = new Map<string, MockDirent[]>();
const mockRealpaths = new Map<string, string>();
const unreadableDirs = new Set<string>();
const symlinkFileTargets = new Set<string>();

function dirEntry(name: string): MockDirent {
  return { name, isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
}

function fileEntry(name: string): MockDirent {
  return { name, isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
}

function symlinkEntry(name: string): MockDirent {
  return { name, isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true };
}

vi.mock('path', () => ({
  join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
  resolve: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
}));

vi.mock('fs', () => ({
  promises: {
    realpath: vi.fn(async (p: string) => {
      const key = norm(p);
      if (mockRealpaths.has(key)) return mockRealpaths.get(key)!;
      if (mockDirs.has(key)) return key;
      throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
    }),
    readdir: vi.fn(async (p: string) => {
      const key = norm(p);
      if (unreadableDirs.has(key)) {
        throw Object.assign(new Error(`EACCES: ${p}`), { code: 'EACCES' });
      }
      const entries = mockDirs.get(key);
      if (!entries) {
        throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
      }
      return entries;
    }),
    stat: vi.fn(async (p: string) => {
      const key = norm(p);
      return {
        isFile: () => symlinkFileTargets.has(key),
        isDirectory: () => mockDirs.has(key),
      };
    }),
  },
}));

import { listFilesForQuickOpen, QuickOpenRequestManager } from './quickOpen';

beforeEach(() => {
  mockDirs.clear();
  mockRealpaths.clear();
  unreadableDirs.clear();
  symlinkFileTargets.clear();
  vi.clearAllMocks();
});

describe('listFilesForQuickOpen', () => {
  it('lists nested files and skips ignored directories', async () => {
    mockDirs.set('/repo', [
      fileEntry('README.md'),
      dirEntry('src'),
      dirEntry('node_modules'),
      dirEntry('.git'),
      dirEntry('dist'),
    ]);
    mockDirs.set('/repo/src', [fileEntry('index.ts'), dirEntry('components')]);
    mockDirs.set('/repo/src/components', [fileEntry('Button.tsx')]);
    mockDirs.set('/repo/node_modules', [dirEntry('pkg')]);
    mockDirs.set('/repo/node_modules/pkg', [fileEntry('index.js')]);
    mockDirs.set('/repo/.git', [fileEntry('HEAD')]);
    mockDirs.set('/repo/dist', [fileEntry('bundle.js')]);

    const res = await listFilesForQuickOpen('/repo');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.cancelled).toBe(false);
    expect(res.truncated).toBe(false);
    const normalized = res.files.map(norm).sort();
    expect(normalized).toEqual([
      '/repo/README.md',
      '/repo/src/components/Button.tsx',
      '/repo/src/index.ts',
    ]);
  });

  it('respects maxFiles cap and marks truncated', async () => {
    mockDirs.set(
      '/repo',
      Array.from({ length: 10 }, (_, i) => fileEntry(`file-${i}.txt`)),
    );

    const res = await listFilesForQuickOpen('/repo', { maxFiles: 4 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.files).toHaveLength(4);
    expect(res.truncated).toBe(true);
    expect(res.cancelled).toBe(false);
  });

  it('aborts cleanly when AbortSignal is aborted', async () => {
    mockDirs.set('/repo', [fileEntry('a.txt')]);

    const controller = new AbortController();
    controller.abort();

    const res = await listFilesForQuickOpen('/repo', { signal: controller.signal });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.cancelled).toBe(true);
    expect(res.files).toEqual([]);
  });

  it('returns an error for a nonexistent root directory', async () => {
    const res = await listFilesForQuickOpen('/does-not-exist');
    expect(res.ok).toBe(false);
    expect(res.cancelled).toBe(false);
  });

  it('tolerates unreadable subdirectories and skips symlinked directory loops', async () => {
    mockDirs.set('/repo', [dirEntry('sub'), dirEntry('secret')]);
    mockDirs.set('/repo/sub', [
      fileEntry('hello.txt'),
      symlinkEntry('loop'),
      symlinkEntry('linked-file.txt'),
    ]);
    mockDirs.set('/repo/secret', [fileEntry('hidden.txt')]);
    unreadableDirs.add('/repo/secret');
    // Symlink pointing back to root (directory) is skipped, while symlink to file is included.
    mockRealpaths.set('/repo/sub/loop', '/repo');
    symlinkFileTargets.add('/repo/sub/linked-file.txt');

    const res = await listFilesForQuickOpen('/repo');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const normalized = res.files.map(norm).sort();
    expect(normalized).toEqual(['/repo/sub/hello.txt', '/repo/sub/linked-file.txt']);
  });
});

describe('QuickOpenRequestManager', () => {
  it('aborts previous request for the same owner when a new request starts', () => {
    const mgr = new QuickOpenRequestManager();
    const s1 = mgr.start(1, 10);
    expect(s1.aborted).toBe(false);

    const s2 = mgr.start(1, 11);
    expect(s1.aborted).toBe(true);
    expect(s2.aborted).toBe(false);

    // Cancelling an older requestId does not abort the newer request.
    mgr.cancel(1, 10);
    expect(s2.aborted).toBe(false);

    mgr.cancel(1, 11);
    expect(s2.aborted).toBe(true);
  });
});
