import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_EDITOR_PREFERENCES, type EditorPreferences } from '../shared/editorPreferences';
import type { AppSettings } from './session';
import {
  EDITOR_PREFERENCES_CHANGED_CHANNEL,
  broadcastEditorPreferences,
  resetEditorPreferences,
  updateEditorPreferences,
  type BroadcastTargetWindow,
} from './editorPreferencesIpc';

function makeWindow(destroyed = false, wcDestroyed = false): BroadcastTargetWindow & {
  send: ReturnType<typeof vi.fn>;
} {
  const send = vi.fn();
  return {
    isDestroyed: () => destroyed,
    webContents: {
      isDestroyed: () => wcDestroyed,
      send,
    },
    send,
  };
}

describe('editorPreferencesIpc', () => {
  it('merges, normalizes, persists, and broadcasts partial updates', () => {
    let stored: AppSettings = {
      sessionDir: null,
      editorPreferences: {
        ...DEFAULT_EDITOR_PREFERENCES,
        fontSize: 16,
        fontFamily: 'Consolas',
      },
    };
    const saveSettings = vi.fn((patch: Partial<AppSettings>) => {
      stored = { ...stored, ...patch };
    });
    const broadcast = vi.fn();

    const next = updateEditorPreferences(
      { tabSize: 2, insertSpaces: false, fontSize: 100 },
      { loadSettings: () => stored, saveSettings, broadcast },
    );

    expect(next).toEqual({
      ...DEFAULT_EDITOR_PREFERENCES,
      fontFamily: 'Consolas',
      fontSize: 40,
      tabSize: 2,
      insertSpaces: false,
      detectIndentation: false,
    });
    expect(saveSettings).toHaveBeenCalledWith({ editorPreferences: next });
    expect(broadcast).toHaveBeenCalledWith(next);

    // Explicitly switching back to 4 spaces keeps detectIndentation: false (unlike Reset).
    const explicitFourSpaces = updateEditorPreferences(
      { tabSize: 4, insertSpaces: true },
      { loadSettings: () => stored, saveSettings, broadcast },
    );
    expect(explicitFourSpaces).toMatchObject({
      tabSize: 4,
      insertSpaces: true,
      detectIndentation: false,
    });
  });

  it('resets preferences to defaults, persists, and broadcasts', () => {
    const saveSettings = vi.fn();
    const broadcast = vi.fn();

    const next = resetEditorPreferences({ saveSettings, broadcast });
    expect(next).toEqual(DEFAULT_EDITOR_PREFERENCES);
    expect(saveSettings).toHaveBeenCalledWith({ editorPreferences: DEFAULT_EDITOR_PREFERENCES });
    expect(broadcast).toHaveBeenCalledWith(DEFAULT_EDITOR_PREFERENCES);
  });

  it('broadcasts to all live windows and skips destroyed ones', () => {
    const mainWin = makeWindow(false, false);
    const popoutWin = makeWindow(false, false);
    const closedWin = makeWindow(true, false);
    const closedWcWin = makeWindow(false, true);

    const prefs: EditorPreferences = { ...DEFAULT_EDITOR_PREFERENCES, wordWrap: false };
    broadcastEditorPreferences([mainWin, popoutWin, closedWin, closedWcWin], prefs);

    expect(mainWin.send).toHaveBeenCalledWith(EDITOR_PREFERENCES_CHANGED_CHANNEL, prefs);
    expect(popoutWin.send).toHaveBeenCalledWith(EDITOR_PREFERENCES_CHANGED_CHANNEL, prefs);
    expect(closedWin.send).not.toHaveBeenCalled();
    expect(closedWcWin.send).not.toHaveBeenCalled();
  });
});
