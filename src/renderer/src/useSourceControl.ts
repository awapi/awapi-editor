import { useCallback, useEffect, useRef, useState } from 'react';
import type { GitSourceControlResult } from '../../shared/git';

/** Coalesces bursts of refresh requests (saves, `.git` events, focus) into one `git status`. */
export const SOURCE_CONTROL_REFRESH_DEBOUNCE_MS = 300;

/**
 * Loads the Source Control panel data (staged / unstaged / conflicted changes
 * and branch info) for the repository containing `rootFolderPath`.
 *
 * Refreshes when the root changes, when the watched `.git` folder changes
 * (`onGitRepoChanged`, set up by `useGitStatus`), when the window regains
 * focus, and whenever `refresh()` is called (debounced). There is no polling.
 */
export function useSourceControl(rootFolderPath: string | null, enabled: boolean) {
  const [result, setResult] = useState<GitSourceControlResult | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef(0);
  const rootRef = useRef<string | null>(null);
  rootRef.current = enabled ? rootFolderPath : null;

  const load = useCallback(async () => {
    const root = rootRef.current;
    const api = window.electronAPI;
    if (!root || !api?.getGitSourceControl) return;
    const request = ++requestRef.current;
    try {
      const res = await api.getGitSourceControl(root);
      // Ignore results superseded by a newer request or a different root.
      if (request !== requestRef.current || rootRef.current !== root) return;
      setResult(res ?? null);
    } catch (err) {
      if (request !== requestRef.current || rootRef.current !== root) return;
      setResult({ ok: false, reason: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  const refresh = useCallback(() => {
    if (!rootRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void load();
    }, SOURCE_CONTROL_REFRESH_DEBOUNCE_MS);
  }, [load]);

  const activeRoot = enabled ? rootFolderPath : null;

  useEffect(() => {
    setResult(null);
    if (!activeRoot) return;
    void load();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      // Drop any response still in flight for the previous root.
      requestRef.current++;
    };
  }, [activeRoot, load]);

  useEffect(() => {
    if (!activeRoot) return;
    const unsubscribe = window.electronAPI?.onGitRepoChanged?.(() => refresh());
    window.addEventListener('focus', refresh);
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
      window.removeEventListener('focus', refresh);
    };
  }, [activeRoot, refresh]);

  return { result, refresh, reload: load };
}
