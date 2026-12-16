import { useEffect, useRef, useCallback } from 'react';
import type { EolKind } from './lineEndings';
import type { EncodingKind } from '../../shared/encodings';
import type { TabViewState } from '../../shared/layout';

export interface SessionTab {
  id: string;
  title: string;
  filePath: string | null;
  content: string;
  isDirty: boolean;
  /** Explicit Monaco language override (undefined = infer from filename). */
  language?: string;
  /** Line-ending kind used when saving this tab. Defaults to LF on restore. */
  eol?: EolKind;
  /** Character encoding used when saving this tab. Defaults to utf-8 on restore. */
  encoding?: EncodingKind;
  /** Per-tab editor theme override (light/dark). Undefined = follow global theme. */
  themeOverride?: 'light' | 'dark';
  /** Per-tab read-only lock state. */
  readOnly?: boolean;
  /** Per-tab cursor and scroll reading position. */
  viewState?: TabViewState;
}

export interface SessionData {
  activeTabId: string | null;
  tabs: SessionTab[];
}

/** Debounce delay (ms) before writing session to disk. */
const SAVE_DEBOUNCE_MS = 800;

/**
 * Auto-saves the current editor session (open tabs + active tab ID + reading positions)
 * to disk via IPC whenever the tab state or reading position version changes.
 * Debounced to limit disk writes.
 *
 * For clean saved files (not dirty, has a filePath) the content is omitted
 * from the session so it is always re-read fresh from disk on restore.
 * For unsaved / dirty files the full content is stored so nothing is lost.
 */
export function useSessionPersistence(
  tabs: Array<{
    id: string;
    title: string;
    filePath: string | null;
    content: string;
    isDirty?: boolean;
    language?: string;
    eol?: EolKind;
    encoding?: EncodingKind;
    themeOverride?: 'light' | 'dark';
    readOnly?: boolean;
    viewState?: TabViewState;
  }>,
  activeTabId: string | null,
  enabled = true,
  options?: {
    getTabViewState?: (tabId: string) => TabViewState | undefined;
    viewStateVersion?: number;
  },
): void {
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const getTabViewStateRef = useRef(options?.getTabViewState);
  getTabViewStateRef.current = options?.getTabViewState;
  const viewStateVersion = options?.viewStateVersion ?? 0;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const tabsLengthRef = useRef(tabs.length);
  tabsLengthRef.current = tabs.length;
  const lastPersistedJsonRef = useRef<string | null>(null);

  const buildSession = useCallback((): SessionData => ({
    activeTabId,
    tabs: tabs.map(tab => {
      const viewState = getTabViewStateRef.current?.(tab.id) ?? tab.viewState;
      return {
        id: tab.id,
        title: tab.title,
        filePath: tab.filePath,
        // Omit content for clean disk-backed files; restore will re-read from disk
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
  }), [tabs, activeTabId, viewStateVersion]);

  const buildSessionRef = useRef(buildSession);
  buildSessionRef.current = buildSession;

  const persist = useCallback((sync = false) => {
    if (!enabledRef.current) return;
    const w = window as any;
    const saveFn = sync
      ? (w.electronAPI?.saveSessionSync ?? w.electronAPI?.saveSession)
      : w.electronAPI?.saveSession;
    if (typeof saveFn !== 'function') return;

    const session = buildSessionRef.current();
    lastPersistedJsonRef.current = JSON.stringify(session);
    saveFn(session);
  }, []);

  const flush = useCallback((sync = true) => {
    if (!enabledRef.current) return;
    const hadPendingTimer = saveTimerRef.current !== null;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    // Avoid wiping an existing session on disk if the component tears down
    // before initial session restore has populated any tabs.
    if (tabsLengthRef.current === 0 && lastPersistedJsonRef.current === null) {
      return;
    }
    const w = window as any;
    const saveFn = sync
      ? (w.electronAPI?.saveSessionSync ?? w.electronAPI?.saveSession)
      : w.electronAPI?.saveSession;
    if (typeof saveFn !== 'function') return;

    const session = buildSessionRef.current();
    const serialized = JSON.stringify(session);
    if (!hadPendingTimer && serialized === lastPersistedJsonRef.current) {
      return;
    }
    lastPersistedJsonRef.current = serialized;
    saveFn(session);
  }, []);

  useEffect(() => {
    if (!enabled) {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      return;
    }
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      persist(false);
    }, SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [buildSession, enabled, persist]);

  useEffect(() => {
    const handleWindowClose = () => {
      flush(true);
    };
    window.addEventListener('beforeunload', handleWindowClose);
    window.addEventListener('pagehide', handleWindowClose);
    return () => {
      window.removeEventListener('beforeunload', handleWindowClose);
      window.removeEventListener('pagehide', handleWindowClose);
      flush(true);
    };
  }, [flush]);
}

/**
 * Loads the previous session from disk via IPC.
 * Returns null if no session exists or if electronAPI is unavailable.
 */
export async function loadSession(): Promise<SessionData | null> {
  const w = window as any;
  if (!w.electronAPI?.loadSession) return null;
  try {
    return await w.electronAPI.loadSession();
  } catch {
    return null;
  }
}
