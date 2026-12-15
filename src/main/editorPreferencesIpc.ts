import {
  DEFAULT_EDITOR_PREFERENCES,
  mergeEditorPreferences,
  normalizeEditorPreferences,
  type EditorPreferences,
} from '../shared/editorPreferences';
import type { AppSettings } from './session';

export const EDITOR_PREFERENCES_CHANGED_CHANNEL = 'settings:editorPreferencesChanged';

export interface BroadcastTargetWindow {
  isDestroyed: () => boolean;
  webContents: {
    isDestroyed: () => boolean;
    send: (channel: string, payload: EditorPreferences) => void;
  };
}

export interface EditorPreferencesIpcDeps {
  loadSettings: () => AppSettings;
  saveSettings: (settings: Partial<AppSettings>) => void;
  broadcast: (prefs: EditorPreferences) => void;
}

/**
 * Broadcasts normalized editor preferences to every live BrowserWindow
 * (main window, pop-out editors, etc.) so changes apply live across windows.
 */
export function broadcastEditorPreferences(
  windows: ReadonlyArray<BroadcastTargetWindow>,
  prefs: EditorPreferences,
): void {
  for (const win of windows) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
    win.webContents.send(EDITOR_PREFERENCES_CHANGED_CHANNEL, prefs);
  }
}

/** Validates, merges, persists, and broadcasts a partial editor preferences update. */
export function updateEditorPreferences(
  patch: unknown,
  deps: EditorPreferencesIpcDeps,
): EditorPreferences {
  const current = normalizeEditorPreferences(deps.loadSettings().editorPreferences);
  const next = mergeEditorPreferences(current, patch);
  deps.saveSettings({ editorPreferences: next });
  deps.broadcast(next);
  return next;
}

/** Resets editor preferences to defaults, persists, and broadcasts to all windows. */
export function resetEditorPreferences(
  deps: Pick<EditorPreferencesIpcDeps, 'saveSettings' | 'broadcast'>,
): EditorPreferences {
  const next: EditorPreferences = { ...DEFAULT_EDITOR_PREFERENCES };
  deps.saveSettings({ editorPreferences: next });
  deps.broadcast(next);
  return next;
}
