import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { DEFAULT_EDITOR_PREFERENCES, type EditorPreferences } from '../../shared/editorPreferences';
import { useEditorPreferences } from './useEditorPreferences';

const HookHarness: React.FC = () => {
  const { preferences, updatePreferences, resetPreferences } = useEditorPreferences();
  return (
    <div>
      <span data-testid="prefs-json">{JSON.stringify(preferences)}</span>
      <button data-testid="update-btn" onClick={() => updatePreferences({ fontSize: 18, wordWrap: false })}>
        Update
      </button>
      <button data-testid="reset-btn" onClick={() => resetPreferences()}>
        Reset
      </button>
    </div>
  );
};

describe('useEditorPreferences', () => {
  let broadcastCb: ((prefs: EditorPreferences) => void) | null = null;
  let unsubscribeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    broadcastCb = null;
    unsubscribeSpy = vi.fn();
    (window as unknown as { electronAPI: Record<string, unknown> }).electronAPI = {
      loadSettings: vi.fn().mockResolvedValue({ sessionDir: null }),
      setEditorPreferences: vi.fn().mockImplementation(async (patch: Partial<EditorPreferences>) => ({
        ...DEFAULT_EDITOR_PREFERENCES,
        ...patch,
      })),
      resetEditorPreferences: vi.fn().mockResolvedValue({ ...DEFAULT_EDITOR_PREFERENCES }),
      onEditorPreferencesChanged: vi.fn((cb: (prefs: EditorPreferences) => void) => {
        broadcastCb = cb;
        return unsubscribeSpy;
      }),
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('starts with legacy defaults when no editorPreferences are stored', async () => {
    render(<HookHarness />);
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('prefs-json').textContent!)).toEqual(DEFAULT_EDITOR_PREFERENCES),
    );
  });

  it('loads persisted editorPreferences on mount and updates live on broadcast', async () => {
    const api = (window as unknown as { electronAPI: Record<string, ReturnType<typeof vi.fn>> }).electronAPI;
    api.loadSettings.mockResolvedValue({
      sessionDir: null,
      editorPreferences: { ...DEFAULT_EDITOR_PREFERENCES, fontSize: 20, tabSize: 2 },
    });

    const { unmount } = render(<HookHarness />);
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('prefs-json').textContent!)).toMatchObject({
        fontSize: 20,
        tabSize: 2,
      }),
    );

    act(() => {
      broadcastCb?.({ ...DEFAULT_EDITOR_PREFERENCES, fontFamily: 'Fira Code', lineNumbers: 'relative' });
    });

    expect(JSON.parse(screen.getByTestId('prefs-json').textContent!)).toMatchObject({
      fontFamily: 'Fira Code',
      lineNumbers: 'relative',
    });

    unmount();
    expect(unsubscribeSpy).toHaveBeenCalledOnce();
  });

  it('applies optimistic updates and calls setEditorPreferences / resetEditorPreferences', async () => {
    const api = (window as unknown as { electronAPI: Record<string, ReturnType<typeof vi.fn>> }).electronAPI;
    render(<HookHarness />);

    fireEvent.click(screen.getByTestId('update-btn'));
    expect(JSON.parse(screen.getByTestId('prefs-json').textContent!)).toMatchObject({
      fontSize: 18,
      wordWrap: false,
    });
    expect(api.setEditorPreferences).toHaveBeenCalledWith({ fontSize: 18, wordWrap: false });

    fireEvent.click(screen.getByTestId('reset-btn'));
    expect(JSON.parse(screen.getByTestId('prefs-json').textContent!)).toEqual(DEFAULT_EDITOR_PREFERENCES);
    expect(api.resetEditorPreferences).toHaveBeenCalledOnce();
  });
});
