import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_EDITOR_PREFERENCES,
  areEditorPreferencesEqual,
  mergeEditorPreferences,
  normalizeEditorPreferences,
  type EditorPreferences,
} from '../../shared/editorPreferences';

export interface UseEditorPreferencesResult {
  preferences: EditorPreferences;
  updatePreferences: (patch: Partial<EditorPreferences>) => void;
  resetPreferences: () => void;
}

/**
 * Loads persisted editor preferences on mount, subscribes to live cross-window
 * updates (main + pop-out windows), and provides optimistic update/reset helpers.
 */
export function useEditorPreferences(): UseEditorPreferencesResult {
  const [preferences, setPreferences] = useState<EditorPreferences>(() => ({
    ...DEFAULT_EDITOR_PREFERENCES,
  }));
  const prefsRef = useRef<EditorPreferences>(preferences);
  const mountedRef = useRef(true);

  const commitState = useCallback((next: EditorPreferences) => {
    if (areEditorPreferencesEqual(prefsRef.current, next)) return;
    prefsRef.current = next;
    setPreferences(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const api = (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI;
    let cancelled = false;

    if (typeof api?.loadSettings === 'function') {
      void Promise.resolve(api.loadSettings())
        .then(settings => {
          if (cancelled || !settings || settings.editorPreferences === undefined) return;
          commitState(normalizeEditorPreferences(settings.editorPreferences));
        })
        .catch(() => {
          // Keep defaults if settings cannot be loaded.
        });
    }

    const unsubscribe =
      typeof api?.onEditorPreferencesChanged === 'function'
        ? api.onEditorPreferencesChanged(next => {
            if (!cancelled) commitState(normalizeEditorPreferences(next));
          })
        : undefined;

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [commitState]);

  const updatePreferences = useCallback(
    (patch: Partial<EditorPreferences>) => {
      const optimistic = mergeEditorPreferences(prefsRef.current, patch);
      commitState(optimistic);

      const api = (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI;
      if (typeof api?.setEditorPreferences === 'function') {
        void Promise.resolve(api.setEditorPreferences(patch))
          .then(saved => {
            if (mountedRef.current && saved) {
              commitState(normalizeEditorPreferences(saved));
            }
          })
          .catch(() => {
            // Keep optimistic state if IPC fails.
          });
      }
    },
    [commitState],
  );

  const resetPreferences = useCallback(() => {
    const defaults: EditorPreferences = { ...DEFAULT_EDITOR_PREFERENCES };
    commitState(defaults);

    const api = (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI;
    if (typeof api?.resetEditorPreferences === 'function') {
      void Promise.resolve(api.resetEditorPreferences())
        .then(saved => {
          if (mountedRef.current && saved) {
            commitState(normalizeEditorPreferences(saved));
          }
        })
        .catch(() => {
          // Keep defaults if IPC fails.
        });
    }
  }, [commitState]);

  return { preferences, updatePreferences, resetPreferences };
}
