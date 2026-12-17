import { useCallback, useEffect, useRef, useState } from 'react';
import type { TabViewState } from '../../shared/layout';
import type { SessionData, SessionTab } from '../../shared/session';

export type { SessionData, SessionTab } from '../../shared/session';

const SAVE_DEBOUNCE_MS = 800;

export function useSessionPersistence(
  tabs: Array<Omit<SessionTab, 'isDirty'> & { isDirty?: boolean }>,
  activeTabId: string | null,
  enabled = true,
  options?: {
    getTabViewState?: (tabId: string) => TabViewState | undefined;
    viewStateVersion?: number;
  },
) {
  const [failed, setFailed] = useState(false);
  const latest = useRef({ tabs, activeTabId, enabled, options });
  latest.current = { tabs, activeTabId, enabled, options };
  const lastSaved = useRef<string | null>(null);
  const pending = useRef<string | null>(null);
  const attempt = useRef(0);
  const switching = useRef(false);

  const snapshot = useCallback((): SessionData => {
    const { tabs, activeTabId, options } = latest.current;
    return {
      activeTabId,
      tabs: tabs.map(tab => {
        const viewState = options?.getTabViewState?.(tab.id) ?? tab.viewState;
        return {
          id: tab.id,
          title: tab.title,
          filePath: tab.filePath,
          content: tab.isDirty || !tab.filePath ? tab.content : '',
          isDirty: tab.isDirty ?? false,
          language: tab.language,
          eol: tab.eol,
          encoding: tab.encoding,
          themeOverride: tab.themeOverride,
          ...(tab.readOnly ? { readOnly: true } : {}),
          ...(viewState ? { viewState } : {}),
        };
      }),
    };
  }, []);

  const persist = useCallback((sync: boolean) => {
    const { tabs, enabled } = latest.current;
    const api = window.electronAPI;
    if (switching.current || !enabled || !api?.saveSession || (!tabs.length && !attempt.current)) return;
    const session = snapshot();
    const serialized = JSON.stringify(session);
    if (sync && (serialized === lastSaved.current || (!api.saveSessionSync && serialized === pending.current))) return;
    const request = ++attempt.current;
    lastSaved.current = null;
    pending.current = serialized;
    const complete = (ok: boolean) => {
      if (request !== attempt.current) return;
      pending.current = null;
      if (ok) lastSaved.current = serialized;
      setFailed(!ok);
    };
    const fail = (error: unknown) => {
      console.error('Session backup failed:', error);
      complete(false);
    };
    try {
      if (sync && api.saveSessionSync) complete(api.saveSessionSync(session));
      else void api.saveSession(session).then(complete, fail);
    } catch (error) {
      fail(error);
    }
  }, [snapshot]);

  const switchWorkspace = useCallback(async (from: string, id: string) => {
    if (!latest.current.enabled || switching.current) throw new Error('Session backups must be ready before switching.');
    // An outgoing debounce or unmount flush must never write to the newly activated workspace.
    switching.current = true;
    try {
      await window.electronAPI.manageWorkspaces({ action: 'switch', from, id, session: snapshot() });
    } catch (error) {
      switching.current = false;
      persist(false);
      throw error;
    }
  }, [persist, snapshot]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => persist(false), SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [tabs, activeTabId, enabled, options?.viewStateVersion, persist]);

  useEffect(() => {
    const flush = () => persist(true);
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [persist]);
  return { failed, switchWorkspace };
}

export async function loadSession(): Promise<SessionData | null> {
  return window.electronAPI?.loadSession?.() ?? null;
}
