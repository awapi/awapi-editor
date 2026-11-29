import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useSourceControl, SOURCE_CONTROL_REFRESH_DEBOUNCE_MS } from './useSourceControl';
import type { GitSourceControlResult } from '../../shared/git';

type OkResult = Extract<GitSourceControlResult, { ok: true }>;

const okResult = (repoRoot: string): OkResult => ({
  ok: true,
  repoRoot,
  mergeInProgress: false,
  branch: 'main',
  upstream: null,
  ahead: 0,
  behind: 0,
  noCommits: false,
  staged: [],
  unstaged: [{ path: 'a.ts', kind: 'modified', absPath: `${repoRoot}/a.ts` }],
  conflicted: [],
});

describe('useSourceControl', () => {
  let repoChanged: (() => void) | null;
  let getGitSourceControl: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    repoChanged = null;
    getGitSourceControl = vi.fn(async (cwd: string) => okResult(cwd));
    (window as any).electronAPI = {
      getGitSourceControl,
      onGitRepoChanged: vi.fn((cb: () => void) => {
        repoChanged = cb;
        return () => {
          repoChanged = null;
        };
      }),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads the repository status for the root and clears it when disabled', async () => {
    const { result, rerender } = renderHook(({ root, enabled }) => useSourceControl(root, enabled), {
      initialProps: { root: '/repo' as string | null, enabled: true },
    });
    await waitFor(() => expect(result.current.result).toEqual(okResult('/repo')));
    expect(getGitSourceControl).toHaveBeenCalledWith('/repo');

    rerender({ root: '/repo', enabled: false });
    expect(result.current.result).toBeNull();
    expect(repoChanged).toBeNull();
  });

  it('does nothing without a root or when the bridge lacks the channel', async () => {
    const { result } = renderHook(() => useSourceControl(null, true));
    expect(result.current.result).toBeNull();
    expect(getGitSourceControl).not.toHaveBeenCalled();

    (window as any).electronAPI = {};
    const { result: noApi } = renderHook(() => useSourceControl('/repo', true));
    expect(noApi.current.result).toBeNull();
  });

  it('debounces refresh requests from calls, .git changes, and window focus into one load', async () => {
    vi.useFakeTimers();
    renderHook(() => useSourceControl('/repo', true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(getGitSourceControl).toHaveBeenCalledTimes(1);

    act(() => {
      repoChanged?.();
      window.dispatchEvent(new Event('focus'));
      repoChanged?.();
    });
    expect(getGitSourceControl).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(SOURCE_CONTROL_REFRESH_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(getGitSourceControl).toHaveBeenCalledTimes(2);
  });

  it('ignores a stale response that arrives after a newer one', async () => {
    let resolveFirst: (r: GitSourceControlResult) => void = () => {};
    getGitSourceControl
      .mockImplementationOnce(() => new Promise<GitSourceControlResult>(r => (resolveFirst = r)))
      .mockImplementationOnce(async () => ({ ...okResult('/repo'), branch: 'newer' }));
    const { result } = renderHook(() => useSourceControl('/repo', true));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.result).toMatchObject({ branch: 'newer' });
    await act(async () => {
      resolveFirst({ ...okResult('/repo'), branch: 'stale' });
      await Promise.resolve();
    });
    expect(result.current.result).toMatchObject({ branch: 'newer' });
  });

  it('turns a rejected IPC call into an error result', async () => {
    getGitSourceControl.mockRejectedValueOnce(new Error('ipc down'));
    const { result } = renderHook(() => useSourceControl('/repo', true));
    await waitFor(() => expect(result.current.result).toEqual({ ok: false, reason: 'error', error: 'ipc down' }));
  });
});
