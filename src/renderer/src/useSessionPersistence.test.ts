import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSessionPersistence, loadSession, SessionData } from './useSessionPersistence';

describe('useSessionPersistence', () => {
  let mockSaveSession: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    mockSaveSession = vi.fn().mockResolvedValue(true);
    (window as any).electronAPI = { saveSession: mockSaveSession };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    delete (window as any).electronAPI;
  });

  it('does not save immediately on mount', () => {
    const tabs = [{ id: '1', title: 'Untitled', filePath: null, content: 'hello', isDirty: true }];
    renderHook(() => useSessionPersistence(tabs, '1'));
    expect(mockSaveSession).not.toHaveBeenCalled();
  });

  it('saves session after debounce delay', () => {
    const tabs = [{ id: '1', title: 'Untitled', filePath: null, content: 'hello', isDirty: true }];
    renderHook(() => useSessionPersistence(tabs, '1'));

    act(() => { vi.advanceTimersByTime(800); });

    expect(mockSaveSession).toHaveBeenCalledOnce();
    const call = mockSaveSession.mock.calls[0][0] as SessionData;
    expect(call.activeTabId).toBe('1');
    expect(call.tabs).toHaveLength(1);
    expect(call.tabs[0].content).toBe('hello');
    expect(call.tabs[0].isDirty).toBe(true);
  });

  it('stores content for unsaved files (no filePath)', () => {
    const tabs = [{ id: '1', title: 'Untitled', filePath: null, content: 'draft text', isDirty: false }];
    renderHook(() => useSessionPersistence(tabs, '1'));
    act(() => { vi.advanceTimersByTime(800); });

    const call = mockSaveSession.mock.calls[0][0] as SessionData;
    expect(call.tabs[0].content).toBe('draft text');
  });

  it('omits content for clean saved files to let restore re-read from disk', () => {
    const tabs = [{ id: '1', title: 'file.txt', filePath: '/home/user/file.txt', content: 'disk content', isDirty: false }];
    renderHook(() => useSessionPersistence(tabs, '1'));
    act(() => { vi.advanceTimersByTime(800); });

    const call = mockSaveSession.mock.calls[0][0] as SessionData;
    expect(call.tabs[0].content).toBe('');
    expect(call.tabs[0].filePath).toBe('/home/user/file.txt');
    expect(call.tabs[0].isDirty).toBe(false);
  });

  it('stores content for dirty saved files', () => {
    const tabs = [{ id: '1', title: 'file.txt', filePath: '/home/user/file.txt', content: 'modified', isDirty: true }];
    renderHook(() => useSessionPersistence(tabs, '1'));
    act(() => { vi.advanceTimersByTime(800); });

    const call = mockSaveSession.mock.calls[0][0] as SessionData;
    expect(call.tabs[0].content).toBe('modified');
  });

  it('persists per-tab themeOverride when set', () => {
    const tabs = [
      { id: '1', title: 'a.txt', filePath: '/a.txt', content: '', isDirty: false, themeOverride: 'dark' as const },
      { id: '2', title: 'b.txt', filePath: '/b.txt', content: '', isDirty: false, themeOverride: 'light' as const },
      { id: '3', title: 'c.txt', filePath: '/c.txt', content: '', isDirty: false },
    ];
    renderHook(() => useSessionPersistence(tabs, '1'));
    act(() => { vi.advanceTimersByTime(800); });

    const call = mockSaveSession.mock.calls[0][0] as SessionData;
    expect(call.tabs[0].themeOverride).toBe('dark');
    expect(call.tabs[1].themeOverride).toBe('light');
    expect(call.tabs[2].themeOverride).toBeUndefined();
  });

  it('debounces multiple rapid changes into a single save', () => {
    const { rerender } = renderHook(
      ({ tabs, active }: { tabs: typeof initialTabs; active: string }) =>
        useSessionPersistence(tabs, active),
      {
        initialProps: {
          tabs: [{ id: '1', title: 'T', filePath: null, content: 'a', isDirty: true }],
          active: '1',
        },
      }
    );

    act(() => { vi.advanceTimersByTime(400); });
    rerender({ tabs: [{ id: '1', title: 'T', filePath: null, content: 'ab', isDirty: true }], active: '1' });
    act(() => { vi.advanceTimersByTime(400); });
    rerender({ tabs: [{ id: '1', title: 'T', filePath: null, content: 'abc', isDirty: true }], active: '1' });
    act(() => { vi.advanceTimersByTime(800); });

    expect(mockSaveSession).toHaveBeenCalledOnce();
    const call = mockSaveSession.mock.calls[0][0] as SessionData;
    expect(call.tabs[0].content).toBe('abc');
  });

  it('handles multiple tabs correctly', () => {
    const tabs = [
      { id: '1', title: 'clean.txt', filePath: '/clean.txt', content: 'on disk', isDirty: false },
      { id: '2', title: 'dirty.txt', filePath: '/dirty.txt', content: 'unsaved edits', isDirty: true },
      { id: '3', title: 'Untitled', filePath: null, content: 'new file', isDirty: false },
    ];
    renderHook(() => useSessionPersistence(tabs, '2'));
    act(() => { vi.advanceTimersByTime(800); });

    const call = mockSaveSession.mock.calls[0][0] as SessionData;
    expect(call.activeTabId).toBe('2');
    expect(call.tabs[0].content).toBe('');          // clean → omitted
    expect(call.tabs[1].content).toBe('unsaved edits'); // dirty → stored
    expect(call.tabs[2].content).toBe('new file');      // no path → stored
  });

  it('does nothing when electronAPI is unavailable', () => {
    delete (window as any).electronAPI;
    const tabs = [{ id: '1', title: 'T', filePath: null, content: '', isDirty: false }];
    expect(() => {
      renderHook(() => useSessionPersistence(tabs, '1'));
      act(() => { vi.advanceTimersByTime(800); });
    }).not.toThrow();
    expect(mockSaveSession).not.toHaveBeenCalled();
  });

  it('does not save when enabled is false (popout mode)', () => {
    const tabs = [{ id: '1', title: 'Untitled', filePath: null, content: 'hello', isDirty: true }];
    renderHook(() => useSessionPersistence(tabs, '1', false));
    act(() => { vi.advanceTimersByTime(800); });
    expect(mockSaveSession).not.toHaveBeenCalled();
  });

  it('persists per-tab viewState and re-saves when viewStateVersion increments', () => {
    const tabs = [{ id: '1', title: 'notes.md', filePath: '/notes.md', content: 'abc', isDirty: false }];
    let currentViewState = { line: 5, column: 3, scrollTop: 80, scrollLeft: 0 };
    const getTabViewState = (id: string) => (id === '1' ? currentViewState : undefined);

    const { rerender } = renderHook(
      ({ version }) =>
        useSessionPersistence(tabs, '1', true, {
          getTabViewState,
          viewStateVersion: version,
        }),
      { initialProps: { version: 0 } },
    );

    act(() => { vi.advanceTimersByTime(800); });
    expect(mockSaveSession).toHaveBeenCalledTimes(1);
    expect((mockSaveSession.mock.calls[0][0] as SessionData).tabs[0].viewState).toEqual({
      line: 5,
      column: 3,
      scrollTop: 80,
      scrollLeft: 0,
    });

    currentViewState = { line: 22, column: 9, scrollTop: 420, scrollLeft: 15 };
    rerender({ version: 1 });
    act(() => { vi.advanceTimersByTime(800); });
    expect(mockSaveSession).toHaveBeenCalledTimes(2);
    expect((mockSaveSession.mock.calls[1][0] as SessionData).tabs[0].viewState).toEqual({
      line: 22,
      column: 9,
      scrollTop: 420,
      scrollLeft: 15,
    });
  });

  it('flushes updated reading position immediately on beforeunload before debounce expires', () => {
    const tabs = [{ id: '1', title: 'notes.md', filePath: '/notes.md', content: 'abc', isDirty: false }];
    let currentViewState = { line: 1, column: 1, scrollTop: 0, scrollLeft: 0 };
    const getTabViewState = (id: string) => (id === '1' ? currentViewState : undefined);

    renderHook(() =>
      useSessionPersistence(tabs, '1', true, {
        getTabViewState,
        viewStateVersion: 0,
      }),
    );

    act(() => { vi.advanceTimersByTime(800); });
    expect(mockSaveSession).toHaveBeenCalledTimes(1);
    expect((mockSaveSession.mock.calls[0][0] as SessionData).tabs[0].viewState?.line).toBe(1);

    // Cursor moves to line 42; window closes before viewStateVersion or 800ms debounce fires.
    currentViewState = { line: 42, column: 7, scrollTop: 640, scrollLeft: 12 };
    act(() => {
      window.dispatchEvent(new Event('beforeunload'));
      window.dispatchEvent(new Event('pagehide'));
    });

    // Flushed once with line 42, and pagehide does not duplicate the identical write.
    expect(mockSaveSession).toHaveBeenCalledTimes(2);
    expect((mockSaveSession.mock.calls[1][0] as SessionData).tabs[0].viewState).toEqual({
      line: 42,
      column: 7,
      scrollTop: 640,
      scrollLeft: 12,
    });
  });

  it('uses saveSessionSync on close when available and flushes on unmount before debounce', () => {
    const mockSaveSessionSync = vi.fn().mockReturnValue(true);
    (window as any).electronAPI.saveSessionSync = mockSaveSessionSync;

    const tabs = [{ id: '1', title: 'notes.md', filePath: '/notes.md', content: 'abc', isDirty: false }];
    let currentViewState = { line: 42, column: 3, scrollTop: 300, scrollLeft: 0 };
    const getTabViewState = (id: string) => (id === '1' ? currentViewState : undefined);

    const { unmount } = renderHook(() =>
      useSessionPersistence(tabs, '1', true, {
        getTabViewState,
        viewStateVersion: 0,
      }),
    );

    expect(mockSaveSession).not.toHaveBeenCalled();
    expect(mockSaveSessionSync).not.toHaveBeenCalled();

    unmount();
    expect(mockSaveSessionSync).toHaveBeenCalledOnce();
    expect((mockSaveSessionSync.mock.calls[0][0] as SessionData).tabs[0].viewState).toEqual({
      line: 42,
      column: 3,
      scrollTop: 300,
      scrollLeft: 0,
    });
  });

  it.each(['false', 'rejection'])('reports save failure (%s) and retries on close', async mode => {
    if (mode === 'false') mockSaveSession.mockResolvedValueOnce(false);
    else mockSaveSession.mockRejectedValueOnce(new Error('offline'));
    const sync = vi.fn().mockReturnValue(true);
    window.electronAPI.saveSessionSync = sync;
    const { result } = renderHook(() => useSessionPersistence(initialTabs, '1'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(result.current.failed).toBe(true);
    act(() => { window.dispatchEvent(new Event('beforeunload')); });
    expect(sync).toHaveBeenCalledOnce();
    expect(result.current.failed).toBe(false);
  });

  it('resumes normal backups after an unsuccessful workspace switch', async () => {
    window.electronAPI.manageWorkspaces = vi.fn().mockRejectedValue(new Error('no space'));
    const { result } = renderHook(() => useSessionPersistence(initialTabs, '1'));
    await act(async () => { await expect(result.current.switchWorkspace('a', 'b')).rejects.toThrow('no space'); });
    expect(mockSaveSession).toHaveBeenCalledWith({ tabs: initialTabs, activeTabId: '1' });
  });

  it('does not wipe session on unmount before initial tabs are loaded', () => {
    const { unmount } = renderHook(() => useSessionPersistence([], null, true));
    unmount();
    expect(mockSaveSession).not.toHaveBeenCalled();
  });
});

// workaround: variable needed to satisfy TypeScript for destructured prop type
const initialTabs = [{ id: '1', title: 'T', filePath: null, content: 'a', isDirty: true }];

describe('loadSession', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete (window as any).electronAPI;
  });

  it('returns session data from electronAPI', async () => {
    const mockSession: SessionData = {
      activeTabId: 'tab-1',
      tabs: [{ id: 'tab-1', title: 'notes.txt', filePath: '/notes.txt', content: '', isDirty: false }],
    };
    (window as any).electronAPI = { loadSession: vi.fn().mockResolvedValue(mockSession) };

    const result = await loadSession();
    expect(result).toEqual(mockSession);
  });

  it('returns null when electronAPI is unavailable', async () => {
    const result = await loadSession();
    expect(result).toBeNull();
  });

  it('distinguishes failed IPC from an absent session', async () => {
    (window as any).electronAPI = {
      loadSession: vi.fn().mockRejectedValue(new Error('IPC error')),
    };

    await expect(loadSession()).rejects.toThrow('IPC error');
  });
});
