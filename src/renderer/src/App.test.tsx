import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import App from './App';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { ThemeProvider } from './theme/ThemeContext';

// Capture the latest onChange prop passed to the Monaco Editor component so
// tests can simulate user edits without a real DOM canvas.
let capturedEditorOnChange: ((value: string | undefined) => void) | undefined;
let mockEditorValue = '';
let mockCursorPosition = { lineNumber: 1, column: 1 };
let mockSelectionCharCount = 0;
let cursorPositionListener: ((event: { position: { lineNumber: number; column: number } }) => void) | undefined;
let cursorSelectionListener: (() => void) | undefined;
let modelChangeListeners: Array<() => void> = [];
let currentMockModelPath = '';
const mockModelsByPath = new Map<
  string,
  {
    tabSize: number;
    insertSpaces: boolean;
    getValueLengthInRange: ReturnType<typeof vi.fn>;
    getValueInRange: ReturnType<typeof vi.fn>;
    getOffsetAt: ReturnType<typeof vi.fn>;
    getPositionAt: ReturnType<typeof vi.fn>;
    updateOptions: ReturnType<typeof vi.fn>;
  }
>();

const mockModelUpdateOptions = vi.fn();

const getOrCreateMockModel = (path: string) => {
  const key = path || '__default__';
  let model = mockModelsByPath.get(key);
  if (!model) {
    model = {
      tabSize: 4,
      insertSpaces: true,
      getValueLengthInRange: vi.fn(() => mockSelectionCharCount),
      getValueInRange: vi.fn(() => 'x'.repeat(mockSelectionCharCount)),
      getOffsetAt: vi.fn(({ column }: { column: number }) => column - 1),
      getPositionAt: vi.fn((offset: number) => ({ lineNumber: 1, column: offset + 1 })),
      updateOptions: vi.fn((opts: { tabSize?: number; insertSpaces?: boolean }) => {
        if (typeof opts.tabSize === 'number') model!.tabSize = opts.tabSize;
        if (typeof opts.insertSpaces === 'boolean') model!.insertSpaces = opts.insertSpaces;
        mockModelUpdateOptions(opts);
      }),
    };
    mockModelsByPath.set(key, model);
  }
  return model;
};

let mockSelection = {
  startLineNumber: 1,
  startColumn: 1,
  endLineNumber: 1,
  endColumn: 1,
  isEmpty: () => true,
};

const resetMonacoMockState = () => {
  capturedEditorOnChange = undefined;
  mockEditorValue = '';
  mockCursorPosition = { lineNumber: 1, column: 1 };
  mockSelectionCharCount = 0;
  cursorPositionListener = undefined;
  cursorSelectionListener = undefined;
  modelChangeListeners = [];
  currentMockModelPath = '';
  mockModelsByPath.clear();
  mockSelection = {
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 1,
    endColumn: 1,
    isEmpty: () => true,
  };
};

const setMockCursorPosition = (lineNumber: number, column: number) => {
  mockCursorPosition = { lineNumber, column };
};

const setMockSelection = (
  selection: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number },
  chars: number,
  empty = false,
) => {
  mockSelection = {
    ...selection,
    isEmpty: () => empty,
  };
  mockSelectionCharCount = chars;
};

const emitCursorPositionChange = () => {
  cursorPositionListener?.({ position: mockCursorPosition });
};

const emitCursorSelectionChange = () => {
  cursorSelectionListener?.();
};

const mockEditorInstance = {
  getAction: vi.fn(() => ({ run: vi.fn() })),
  trigger: vi.fn(),
  getValue: vi.fn(() => mockEditorValue),
  getPosition: vi.fn(() => mockCursorPosition),
  getScrollTop: vi.fn(() => 0),
  getScrollLeft: vi.fn(() => 0),
  getSelection: vi.fn(() => mockSelection),
  executeEdits: vi.fn(),
  pushUndoStop: vi.fn(),
  setPosition: vi.fn(),
  setScrollTop: vi.fn(),
  setScrollLeft: vi.fn(),
  setSelection: vi.fn(),
  revealLineInCenter: vi.fn(),
  focus: vi.fn(),
  getModel: vi.fn(() => getOrCreateMockModel(currentMockModelPath)),
  onDidChangeModel: vi.fn((listener: () => void) => {
    modelChangeListeners.push(listener);
    return {
      dispose: () => {
        modelChangeListeners = modelChangeListeners.filter(l => l !== listener);
      },
    };
  }),
  onDidScrollChange: vi.fn((_listener: (event: { scrollTop: number; scrollLeft: number }) => void) => ({ dispose: vi.fn() })),
  onDidChangeCursorPosition: vi.fn((listener: (event: { position: { lineNumber: number; column: number } }) => void) => {
    cursorPositionListener = listener;
    return {
      dispose: () => {
        if (cursorPositionListener === listener) {
          cursorPositionListener = undefined;
        }
      },
    };
  }),
  onDidChangeCursorSelection: vi.fn((listener: () => void) => {
    cursorSelectionListener = listener;
    return {
      dispose: () => {
        if (cursorSelectionListener === listener) {
          cursorSelectionListener = undefined;
        }
      },
    };
  }),
};

let capturedDiffProps: any = undefined;
let capturedEditorPropsList: any[] = [];

// xterm.js needs a real canvas/layout; App tests only need a stand-in.
vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn(function (this: any) {
    this.options = {};
    this.loadAddon = vi.fn();
    this.open = vi.fn();
    this.attachCustomKeyEventHandler = vi.fn();
    this.onData = vi.fn(() => ({ dispose: vi.fn() }));
    this.onResize = vi.fn(() => ({ dispose: vi.fn() }));
    this.write = vi.fn();
    this.focus = vi.fn();
    this.dispose = vi.fn();
    this.hasSelection = vi.fn(() => false);
  }),
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: vi.fn(function (this: any) {
    this.fit = vi.fn();
  }),
}));

vi.mock('@monaco-editor/react', () => ({
  default: vi.fn((props: any) => {
    capturedEditorOnChange = props.onChange;
    capturedEditorPropsList.push(props);
    const mountedRef = React.useRef(false);
    const prevPathRef = React.useRef<string | undefined>(props.path);
    React.useEffect(() => {
      currentMockModelPath = props.path ?? '';
      getOrCreateMockModel(currentMockModelPath);
      if (!mountedRef.current) {
        mountedRef.current = true;
        prevPathRef.current = props.path;
        props.onMount?.(mockEditorInstance);
        return;
      }
      if (prevPathRef.current !== props.path) {
        prevPathRef.current = props.path;
        modelChangeListeners.forEach(listener => listener());
      }
    }, [props.path]);
    return null;
  }),
  DiffEditor: vi.fn((props: any) => {
    capturedDiffProps = props;
    return <div data-testid="mock-monaco-diff-editor" />;
  }),
}));

describe('Editor Core Tests', () => {
  beforeEach(() => {
    resetMonacoMockState();
    capturedDiffProps = undefined;
    capturedEditorPropsList = [];
    mockModelUpdateOptions.mockClear();
    (window as any).electronAPI = {
      onNewFile: vi.fn(),
      onOpenFile: vi.fn(),
      onSaveFile: vi.fn(),
      onSaveAsFile: vi.fn(),
      onSaveAllFiles: vi.fn(),
      onCloseTab: vi.fn(),
      onReopenClosedTab: vi.fn(),
      onDuplicateTab: vi.fn(),
      onFind: vi.fn(),
      onReplace: vi.fn(),
      onFindInTabs: vi.fn(),
      onGoToLine: vi.fn(),
      onQuickOpen: vi.fn(() => () => {}),
      listQuickOpenFiles: vi.fn().mockResolvedValue({ ok: true, files: [], truncated: false, cancelled: false }),
      cancelQuickOpen: vi.fn().mockResolvedValue(undefined),
      getRecentEntries: vi.fn().mockResolvedValue({ recentFiles: [], recentFolders: [] }),
      onToggleWhitespace: vi.fn(),
      onToggleSplitView: vi.fn(),
      onToggleDiffView: vi.fn(),
      onCompareWithClipboard: vi.fn(),
      getAlwaysOnTop: vi.fn().mockResolvedValue(false),
      setAlwaysOnTop: vi.fn().mockResolvedValue(true),
      toggleAlwaysOnTop: vi.fn().mockResolvedValue(true),
      onAlwaysOnTopChanged: vi.fn(),
      onTextOperation: vi.fn(),
      onFormat: vi.fn(),
      onToggleReadOnly: vi.fn(),
      onThemeChange: vi.fn(),
      onPrintPreview: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenShortcuts: vi.fn(),
      onOpenHelp: vi.fn(),
      onShowAllCommands: vi.fn(),
      onOpenFileFromArgs: vi.fn(),
      onPopoutActiveTab: vi.fn(),
      onExternalFileChange: vi.fn(),
      onExternalFileDelete: vi.fn(),
      syncWatchedFiles: vi.fn().mockResolvedValue(undefined),
      confirmReloadExternalChange: vi.fn().mockResolvedValue('reload'),
      showItemInFolder: vi.fn().mockResolvedValue(undefined),
      openInTerminal: vi.fn().mockResolvedValue(true),
      onToggleTerminal: vi.fn(),
      onNewTerminal: vi.fn(),
      ptyCreate: vi.fn().mockResolvedValue({ ok: true, id: 1, cwd: '/tmp', shell: 'zsh' }),
      ptyKill: vi.fn().mockResolvedValue(undefined),
      ptyWrite: vi.fn(),
      ptyResize: vi.fn(),
      onPtyData: vi.fn(() => () => {}),
      onPtyExit: vi.fn(() => () => {}),
      readClipboardText: vi.fn().mockResolvedValue(''),
      copyToClipboard: vi.fn().mockResolvedValue(undefined),
      removeListeners: vi.fn(),
      readFile: vi.fn().mockResolvedValue({ filePath: '/mock/path/file.txt', content: 'mock content' }),
      saveSession: vi.fn().mockResolvedValue(true),
      loadSession: vi.fn().mockResolvedValue(null), // no previous session by default
      loadSettings: vi.fn().mockResolvedValue({ sessionDir: null }),
      saveSettings: vi.fn().mockResolvedValue(true),
      addRecentFolder: vi.fn().mockResolvedValue(undefined),
      setEditorPreferences: vi.fn().mockImplementation(async (patch: Record<string, unknown>) => ({
        fontFamily: null,
        fontSize: 14,
        tabSize: 4,
        insertSpaces: true,
        wordWrap: true,
        minimap: null,
        lineNumbers: 'on',
        renderWhitespace: 'none',
        ...patch,
      })),
      resetEditorPreferences: vi.fn().mockResolvedValue({
        fontFamily: null,
        fontSize: 14,
        tabSize: 4,
        insertSpaces: true,
        wordWrap: true,
        minimap: null,
        lineNumbers: 'on',
        renderWhitespace: 'none',
      }),
      onEditorPreferencesChanged: vi.fn(() => () => {}),
      applyNativeTheme: vi.fn().mockResolvedValue(undefined),
      getPopoutData: vi.fn().mockResolvedValue(null),
      moveToMain: vi.fn().mockResolvedValue(undefined),
      onMoveToMain: vi.fn(),
      onAddTab: vi.fn(),
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Integrated terminal', () => {
    let now = 0;
    beforeEach(() => {
      // Space out toggles beyond the 150ms double-trigger guard.
      now = 10_000;
      vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [{ id: 'tab-1', title: 'alpha.txt', filePath: '/proj/alpha.txt', content: 'a', isDirty: false, eol: 'LF' }],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({ filePath: '/proj/alpha.txt', content: 'a', eol: 'LF' });
      (window as any).electronAPI.ptyCreate.mockResolvedValue({ ok: true, id: 7, cwd: '/proj', shell: 'zsh' });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const renderApp = async () => {
      const { unmount } = render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('tab-title-tab-1'));
    };

    it('toggles the panel with Ctrl+`, starting a shell in the active file folder', async () => {
      await renderApp();
      expect(screen.queryByTestId('terminal-panel')).toBeNull();

      fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true });
      await waitFor(() => expect(screen.getByTestId('terminal-tab-7').textContent).toContain('zsh — proj'));
      expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledWith({ cwd: '/proj/alpha.txt', cols: 80, rows: 24 });
      expect(screen.getByTestId('terminal-panel').style.display).toBe('flex');

      fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true });
      expect(screen.getByTestId('terminal-panel').style.display).toBe('none');

      // Re-opening shows the existing session instead of starting another shell.
      fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true });
      expect(screen.getByTestId('terminal-panel').style.display).toBe('flex');
      expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledTimes(1);
    });

    it('opens an additional terminal with Ctrl+Shift+` and View -> New Terminal', async () => {
      (window as any).electronAPI.ptyCreate
        .mockResolvedValueOnce({ ok: true, id: 7, cwd: '/proj', shell: 'zsh' })
        .mockResolvedValueOnce({ ok: true, id: 8, cwd: '/proj', shell: 'zsh' })
        .mockResolvedValueOnce({ ok: true, id: 9, cwd: '/proj', shell: 'zsh' });
      await renderApp();

      fireEvent.keyDown(window, { key: '~', code: 'Backquote', ctrlKey: true, shiftKey: true });
      await waitFor(() => screen.getByTestId('terminal-tab-7'));
      fireEvent.keyDown(window, { key: '~', code: 'Backquote', ctrlKey: true, shiftKey: true });
      await waitFor(() => screen.getByTestId('terminal-tab-8'));
      expect(screen.getByTestId('terminal-tab-8').getAttribute('aria-selected')).toBe('true');
      expect(screen.getByTestId('terminal-panel').style.display).toBe('flex');

      const menuNew = (window as any).electronAPI.onNewTerminal.mock.calls[0][0];
      act(() => menuNew());
      await waitFor(() => screen.getByTestId('terminal-tab-9'));
      expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledTimes(3);
      expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledWith({ cwd: '/proj/alpha.txt', cols: 80, rows: 24 });
    });

    it('opens new terminals in the selected File Explorer folder when a folder is selected', async () => {
      (window as any).electronAPI.loadSettings = vi.fn().mockResolvedValue({
        explorerFolderPath: '/workspace/my-folder',
        explorerVisible: true,
      });
      (window as any).electronAPI.readDirectory = vi.fn().mockResolvedValue({ ok: true, entries: [] });
      (window as any).electronAPI.ptyCreate
        .mockResolvedValueOnce({ ok: true, id: 7, cwd: '/workspace/my-folder', shell: 'zsh' })
        .mockResolvedValueOnce({ ok: true, id: 8, cwd: '/workspace/my-folder', shell: 'zsh' });
      await renderApp();

      fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true });
      await waitFor(() => screen.getByTestId('terminal-tab-7'));
      expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledWith({
        cwd: '/workspace/my-folder',
        cols: 80,
        rows: 24,
      });

      fireEvent.click(screen.getByTestId('terminal-new'));
      await waitFor(() => screen.getByTestId('terminal-tab-8'));
      expect((window as any).electronAPI.ptyCreate).toHaveBeenLastCalledWith({
        cwd: '/workspace/my-folder',
        cols: 80,
        rows: 24,
      });
    });

    it('opens an integrated terminal from the Explorer context menu in the selected folder', async () => {
      const folderPath = '/workspace/my-folder/subfolder';
      (window as any).electronAPI.loadSettings = vi.fn().mockResolvedValue({
        explorerFolderPath: '/workspace/my-folder',
        explorerVisible: true,
      });
      (window as any).electronAPI.readDirectory = vi.fn().mockImplementation(async (dirPath: string) => ({
        ok: true,
        dirPath,
        name: dirPath.split('/').pop(),
        entries: dirPath === '/workspace/my-folder'
          ? [{ name: 'subfolder', path: folderPath, isDirectory: true }]
          : [],
      }));
      (window as any).electronAPI.ptyCreate.mockResolvedValue({
        ok: true,
        id: 13,
        cwd: folderPath,
        shell: 'zsh',
      });
      await renderApp();

      await waitFor(() => screen.getByTestId('explorer-folder-subfolder'));
      fireEvent.contextMenu(screen.getByTestId('explorer-folder-subfolder'));
      fireEvent.click(screen.getByTestId('explorer-context-open-terminal'));

      await waitFor(() => screen.getByTestId('terminal-tab-13'));
      expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledWith({
        cwd: folderPath,
        cols: 80,
        rows: 24,
      });
    });

    it('collapses a double trigger (menu accelerator + keydown) into one toggle', async () => {
      await renderApp();
      now = 50_000;
      (Date.now as any).mockImplementation(() => now);
      fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true });
      const menuToggle = (window as any).electronAPI.onToggleTerminal.mock.calls[0][0];
      act(() => menuToggle());
      await waitFor(() => screen.getByTestId('terminal-panel'));
      expect(screen.getByTestId('terminal-panel').style.display).toBe('flex');
    });

    it('toggles from the status bar button and the View menu', async () => {
      await renderApp();
      fireEvent.click(screen.getByTestId('status-bar-terminal-toggle'));
      await waitFor(() => screen.getByTestId('terminal-panel'));
      expect(screen.getByTestId('status-bar-terminal-toggle').getAttribute('aria-pressed')).toBe('true');

      const menuToggle = (window as any).electronAPI.onToggleTerminal.mock.calls[0][0];
      act(() => menuToggle());
      expect(screen.getByTestId('terminal-panel').style.display).toBe('none');
      expect(screen.getByTestId('status-bar-terminal-toggle').getAttribute('aria-pressed')).toBe('false');
    });

    it('kills the shell and hides the panel when the last terminal is closed', async () => {
      await renderApp();
      fireEvent.click(screen.getByTestId('status-bar-terminal-toggle'));
      await waitFor(() => screen.getByTestId('terminal-close-7'));
      fireEvent.click(screen.getByTestId('terminal-close-7'));

      expect((window as any).electronAPI.ptyKill).toHaveBeenCalledWith(7);
      expect(screen.queryByTestId('terminal-panel')).toBeNull();
    });

    it('is unavailable when the pty bridge is missing', async () => {
      delete (window as any).electronAPI.ptyCreate;
      await renderApp();
      expect(screen.queryByTestId('status-bar-terminal-toggle')).toBeNull();
      fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true });
      expect(screen.queryByTestId('terminal-panel')).toBeNull();
    });
  });

  it('should pass a basic sanity check', () => {
    expect(true).toBe(true);
  });

  it('should format unsaved file titles', () => {
    const isDirty = true;
    const title = 'example.txt';
    const displayTitle = `${title} ${isDirty ? '*' : ''}`;
    expect(displayTitle).toBe('example.txt *');
  });

  it('should render the word wrap toggle button in the status bar', () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    const statusBar = screen.getByTestId('status-bar');
    const btn = screen.getByTestId('word-wrap-toggle');
    expect(btn).toBeDefined();
    expect(statusBar.contains(btn)).toBe(true);
    expect(btn.title).toBe('Disable Word Wrap');
  });

  it('shows cursor, selection, and total character summaries in the status bar', async () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );

    await waitFor(() => screen.getByTestId('status-cursor-position'));
    expect(screen.getByTestId('status-cursor-position').textContent).toBe('Ln 1, Col 1');
    expect(screen.getByTestId('status-selection-summary').textContent).toBe('Sel 0L, 0C');
    expect(screen.getByTestId('status-selection-summary').hidden).toBe(true);
    expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 0');
  });

  it('shows Unicode word count and clean or unsaved file sizes in the status bar', async () => {
    (window as any).electronAPI.loadSession.mockResolvedValue({
      activeTabId: 'tab-1',
      tabs: [
        {
          id: 'tab-1',
          title: 'hello.txt',
          filePath: '/tmp/hello.txt',
          content: 'Hello 😀 café',
          isDirty: true,
          eol: 'LF',
          encoding: 'utf-8',
          byteSize: 10,
        },
      ],
    });

    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('status-word-count').textContent).toBe('Words 2'));
    expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 12');
    expect(screen.getByTestId('status-file-size').textContent).toBe('Size 16 B, 10 B on disk');
  });

  it('updates total characters when editor content changes', async () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );

    await waitFor(() => screen.getByTestId('status-total-characters'));

    act(() => {
      mockEditorValue = 'hello world';
      capturedEditorOnChange?.('hello world');
    });

    await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 11'));
  });

  it('switches with the latest edit and restores the target without flushing the old session over it', async () => {
    const api = window.electronAPI;
    const items = [{ id: 'a', name: 'First' }, { id: 'b', name: 'Second' }];
    let activeId = 'a';
    api.manageWorkspaces = vi.fn(async request => {
      if (request.action === 'switch') activeId = request.id;
      return { activeId, items };
    });
    api.loadSession = vi.fn(async () => ({
      activeTabId: activeId,
      tabs: [{ id: activeId, title: `${activeId}.txt`, filePath: null, isDirty: true, content: 'initial' }],
    }));
    api.saveSessionSync = vi.fn().mockReturnValue(true);
    render(<ThemeProvider><App /></ThemeProvider>);
    await screen.findByLabelText('Close a.txt');
    act(() => { capturedEditorOnChange?.('last edit'); });
    fireEvent.click(screen.getByLabelText('Manage workspaces'));
    fireEvent.click(await screen.findByText('Second'));
    await screen.findByLabelText('Close b.txt');
    expect(api.manageWorkspaces).toHaveBeenCalledWith(expect.objectContaining({
      action: 'switch', id: 'b', from: 'a',
      session: expect.objectContaining({ activeTabId: 'a', tabs: [expect.objectContaining({ content: 'last edit' })] }),
    }));
    expect(screen.queryByLabelText('Close a.txt')).toBeNull();
    expect(api.saveSessionSync).not.toHaveBeenCalled();
  });

  it('keeps drafts active instead of opening missing files as blank and protects the original session', async () => {
    const api = window.electronAPI;
    api.loadSession = vi.fn().mockResolvedValue({ activeTabId: 'gone', tabs: [
      { id: 'gone', filePath: '/gone.txt', title: 'gone.txt', content: '', isDirty: false },
      { id: 'ok', filePath: null, title: 'draft.txt', content: 'notes', isDirty: true },
    ] });
    api.readFile = vi.fn().mockResolvedValue(null);
    const { unmount } = render(<ThemeProvider><App /></ThemeProvider>);
    expect((await screen.findByRole('alert')).textContent).toContain('Could not reopen /gone.txt');
    expect(screen.getByLabelText('Close draft.txt')).toBeTruthy();
    expect(screen.queryByLabelText('Close gone.txt')).toBeNull();
    unmount();
    expect(api.saveSession).not.toHaveBeenCalled();
  });

  it('does not write a blank session while waiting for restore or after a failed load', async () => {
    const api = window.electronAPI;
    let rejectLoad!: (error: Error) => void;
    api.loadSession = vi.fn(() => new Promise<never>((_, reject) => { rejectLoad = reject; }));
    const { unmount } = render(<ThemeProvider><App /></ThemeProvider>);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 850)); });
    expect(api.saveSession).not.toHaveBeenCalled();
    rejectLoad(new Error('unavailable'));
    expect((await screen.findByRole('alert')).textContent).toContain('Session backups paused');
    unmount();
    expect(api.saveSession).not.toHaveBeenCalled();
  });

  it('follows logs without full-file watching, protects the source and extracts to an independent tab', async () => {
    const api = window.electronAPI;
    const tab = { id: 'log', title: 'app.log', filePath: '/app.log', isDirty: false, content: '' };
    api.loadSession = vi.fn().mockResolvedValue({ tabs: [tab], activeTabId: tab.id });
    api.readFile = vi.fn().mockResolvedValue({ ...tab, content: 'disk text', eol: 'LF' });
    api.readLogChunk = vi.fn().mockResolvedValue({
      cursor: { identity: '1', offset: 9, checkpoint: '' }, bytes: new TextEncoder().encode('INFO line'), clipped: false,
    });
    api.saveFileDialog = vi.fn();
    render(<ThemeProvider><App /></ThemeProvider>);
    fireEvent.click(await screen.findByText('Log viewer'));
    await screen.findByText('INFO line');
    expect(api.syncWatchedFiles).toHaveBeenLastCalledWith([]);
    await act(async () => {
      for (const listener of [api.onSaveFile, api.onSaveAsFile, api.onSaveAllFiles]) {
        await vi.mocked(listener).mock.calls[0][0]();
      }
    });
    expect(api.saveFileDialog).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Extract matches'));
    expect(screen.getByLabelText('Close Matches - app.log.txt')).toBeTruthy();
    expect(capturedEditorPropsList.at(-1)?.value).toBe('INFO line');
    fireEvent.click(screen.getByTestId('tab-title-log'));
    fireEvent.click(await screen.findByText('Exit log viewer'));
    await waitFor(() => expect(capturedEditorPropsList.at(-1)?.value).toBe('disk text'));
  });

  it('restores a paged tab without giving any save or unlock command its partial contents', async () => {
    const api = window.electronAPI;
    const paged = { size: 1_000_000_000, mtimeMs: 1, encoding: 'utf-8' as const };
    const tab = { id: 'large', title: 'large.json', filePath: '/large.json', isDirty: false, content: '' };
    api.loadSession = vi.fn().mockResolvedValue({ tabs: [tab], activeTabId: tab.id });
    api.readFile = vi.fn().mockResolvedValue({ ...tab, paged, byteSize: paged.size, eol: 'LF' });
    api.readLargePage = vi.fn().mockResolvedValue({ text: 'partial data', start: 0, end: 12 });
    api.saveFileDialog = vi.fn();
    render(<ThemeProvider><App /></ThemeProvider>);
    await screen.findByText('partial data');
    expect(screen.queryByTestId('json-view-toolbar')).toBeNull();
    expect(api.syncWatchedFiles).toHaveBeenLastCalledWith([]);
    await act(async () => {
      for (const listener of [api.onToggleReadOnly, api.onSaveFile, api.onSaveAsFile, api.onSaveAllFiles]) {
        await vi.mocked(listener).mock.calls[0][0]();
      }
    });
    expect(api.saveFileDialog).not.toHaveBeenCalled();
    expect(screen.queryByTestId('status-readonly-toggle')).toBeNull();
    expect(screen.getByTestId('large-file-view')).toBeTruthy();
  });

  it('keeps 20 MB documents editable without grid parsing, minimap or word counting', async () => {
    const api = window.electronAPI;
    api.openFileDialog = vi.fn().mockResolvedValue([{
      filePath: '/large.csv', byteSize: 20_000_000, content: 'a,b', eol: 'LF',
    }]);
    render(<ThemeProvider><App /></ThemeProvider>);
    await screen.findByText('Untitled');
    await act(async () => { await vi.mocked(api.onOpenFile).mock.calls[0][0](); });
    expect(screen.getByTestId('reduced-file-mode')).toBeTruthy();
    expect(screen.queryByTestId('status-word-count')).toBeNull();
    expect(capturedEditorPropsList.at(-1)).toMatchObject({
      language: 'plaintext', value: 'a,b', options: { minimap: { enabled: false }, readOnly: false },
    });
  });

  it('offers JSON Text, Tree and Split views and applies local JSON operations', async () => {
    (window as any).electronAPI.loadSession.mockResolvedValue({
      activeTabId: 'json-1',
      tabs: [
        { id: 'json-1', title: 'data.json', filePath: '/tmp/data.json', content: '{"b":2,"a":1}', isDirty: false, eol: 'LF', encoding: 'utf-8' },
      ],
    });
    (window as any).electronAPI.readFile.mockResolvedValue({
      filePath: '/tmp/data.json',
      content: '{"b":2,"a":1}',
      eol: 'LF',
      encoding: 'utf-8',
    });
    const { unmount } = render(<ThemeProvider><App /></ThemeProvider>);
    await waitFor(() => expect(screen.getByTestId('json-view-toolbar')).toBeTruthy());
    expect(screen.getByTestId('json-view-text').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('json-tree-view')).toBeNull();

    fireEvent.click(screen.getByTestId('json-view-tree'));
    expect(screen.getByTestId('json-tree-view')).toBeTruthy();
    expect(screen.queryByTestId('json-split-editor')).toBeNull();
    expect(screen.queryByTestId('json-sash')).toBeNull();
    mockEditorInstance.setSelection.mockClear();
    fireEvent.click(screen.getByTestId('json-key-$.a'));
    expect(screen.getByText('$.a')).toBeTruthy();
    expect(mockEditorInstance.setSelection).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('json-view-split'));
    expect(screen.getByTestId('json-split-editor')).toBeTruthy();
    fireEvent.click(screen.getByTestId('json-key-$.b'));
    expect(mockEditorInstance.setSelection).toHaveBeenCalledWith({
      startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 7,
    });
    setMockSelection({ startLineNumber: 1, startColumn: 9, endLineNumber: 1, endColumn: 9 }, 0, true);
    act(() => emitCursorSelectionChange());
    expect(screen.getByTestId('json-key-$.a').getAttribute('aria-pressed')).toBe('true');
    const sash = screen.getByLabelText('Resize JSON tree');
    expect(sash.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.keyDown(sash, { key: 'ArrowLeft' });
    const resized = sash.getAttribute('aria-valuenow');
    expect(Number(resized)).toBeLessThan(50);
    fireEvent.click(screen.getByTestId('json-view-tree'));
    fireEvent.click(screen.getByTestId('json-operation-sort'));
    await waitFor(() => expect(screen.getByTestId('json-status').textContent).toBe('Valid JSON.'));
    fireEvent.click(screen.getByTestId('json-view-split'));
    expect(screen.getByTestId('json-sash').getAttribute('aria-valuenow')).toBe(resized);
    fireEvent.click(screen.getByTestId('json-view-text'));
    expect(screen.queryByTestId('json-tree-view')).toBeNull();
    unmount();
  });

  it('updates cursor and selection summaries from Monaco cursor events', async () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );

    await waitFor(() => screen.getByTestId('status-cursor-position'));

    act(() => {
      setMockCursorPosition(3, 7);
      setMockSelection(
        {
          startLineNumber: 2,
          startColumn: 1,
          endLineNumber: 4,
          endColumn: 2,
        },
        18,
        false,
      );
      emitCursorPositionChange();
      emitCursorSelectionChange();
    });

    await waitFor(() => expect(screen.getByTestId('status-cursor-position').textContent).toBe('Ln 3, Col 7'));
    expect(screen.getByTestId('status-selection-summary').textContent).toBe('Sel 3L, 18C');
    expect(screen.getByTestId('status-selection-summary').hidden).toBe(false);
  });

  it('should toggle word wrap title on click', () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    const btn = screen.getByTestId('word-wrap-toggle');
    expect(btn.title).toBe('Disable Word Wrap');
    fireEvent.click(btn);
    expect(btn.title).toBe('Enable Word Wrap');
    fireEvent.click(btn);
    expect(btn.title).toBe('Disable Word Wrap');
  });

  it('should register the onFormat listener on mount', () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    expect((window as any).electronAPI.onFormat).toHaveBeenCalledTimes(1);
  });

  it('should register the onOpenFileFromArgs listener on mount', () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    expect((window as any).electronAPI.onOpenFileFromArgs).toHaveBeenCalledTimes(1);
  });

  it('should open a new tab when onOpenFileFromArgs fires', async () => {
    let capturedCallback: ((filePath: string) => void) | null = null;
    (window as any).electronAPI.onOpenFileFromArgs = vi.fn((cb: (filePath: string) => void) => {
      capturedCallback = cb;
    });
    (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
      filePath: '/tmp/arg-file.txt',
      content: 'hello from args',
      eol: 'LF',
    });
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    // Wait for component to mount and register the listener
    await waitFor(() => expect(capturedCallback).not.toBeNull());
    capturedCallback!('/tmp/arg-file.txt');
    await waitFor(() => expect(screen.getByText('arg-file.txt')).toBeTruthy());
    // Main records OS/CLI opens itself; the renderer must not request tracking again.
    expect((window as any).electronAPI.readFile).toHaveBeenCalledWith('/tmp/arg-file.txt');
  });

  it('only asks main to track recent files for user-initiated drops, not session restore (CR-03)', async () => {
    (window as any).electronAPI.loadSession.mockResolvedValueOnce({
      activeTabId: 'tab-restored',
      tabs: [{
        id: 'tab-restored',
        title: 'restored.txt',
        filePath: '/tmp/restored.txt',
        content: 'restored',
        isDirty: false,
        eol: 'LF',
      }],
    });
    (window as any).electronAPI.readFile = vi.fn().mockImplementation(async (fp: string) => ({
      filePath: fp, content: `content of ${fp}`, eol: 'LF',
    }));
    (window as any).electronAPI.getPathForFile = vi.fn(() => '/tmp/dropped.txt');

    render(<ThemeProvider><App /></ThemeProvider>);
    await waitFor(() => screen.getByText('restored.txt'));

    expect((window as any).electronAPI.readFile).toHaveBeenCalledWith('/tmp/restored.txt');
    expect((window as any).electronAPI.readFile).not.toHaveBeenCalledWith(
      '/tmp/restored.txt',
      expect.objectContaining({ trackRecent: true }),
    );

    const file = new File(['x'], 'dropped.txt', { type: 'text/plain' });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as any;
    dropEvent.dataTransfer = { types: ['Files'], files: [file] };
    await act(async () => {
      window.dispatchEvent(dropEvent);
    });

    await waitFor(() => screen.getByText('dropped.txt'));
    expect((window as any).electronAPI.readFile).toHaveBeenCalledWith('/tmp/dropped.txt', { trackRecent: true });
  });

  it('should switch to existing tab if onOpenFileFromArgs fires with already-open file', async () => {
    const existingSession = {
      activeTabId: 'tab-existing',
      tabs: [{
        id: 'tab-existing',
        title: 'existing.txt',
        filePath: '/tmp/existing.txt',
        content: 'old content',
        isDirty: false,
        eol: 'LF',
      }],
    };
    (window as any).electronAPI.loadSession.mockResolvedValueOnce(existingSession);
    (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
      filePath: '/tmp/existing.txt', content: 'old content', eol: 'LF',
    });
    let capturedCallback: ((filePath: string) => void) | null = null;
    (window as any).electronAPI.onOpenFileFromArgs = vi.fn((cb: (filePath: string) => void) => {
      capturedCallback = cb;
    });
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    await waitFor(() => screen.getByText('existing.txt'));
    await waitFor(() => expect(capturedCallback).not.toBeNull());
    const callsBefore = (window as any).electronAPI.readFile.mock.calls.length;
    capturedCallback!('/tmp/existing.txt');
    // readFile should NOT have been called again for an already-open file
    await waitFor(() => expect((window as any).electronAPI.readFile.mock.calls.length).toBe(callsBefore));
  });

  it('opens the File Explorer sidebar rooted at the given folder when onOpenFolderFromArgs fires', async () => {
    let capturedFolderCb: ((dirPath: string) => void) | null = null;
    (window as any).electronAPI.onOpenFolderFromArgs = vi.fn((cb: (dirPath: string) => void) => {
      capturedFolderCb = cb;
    });
    (window as any).electronAPI.readDirectory = vi.fn().mockResolvedValue({
      ok: true,
      dirPath: 'C:\\Projects\\MyFolder',
      name: 'MyFolder',
      entries: [],
    });

    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );

    await waitFor(() => expect(capturedFolderCb).not.toBeNull());
    await act(async () => {
      capturedFolderCb!('C:\\Projects\\MyFolder');
    });

    await waitFor(() => {
      expect(screen.getByTestId('file-explorer-sidebar')).toBeTruthy();
      expect((window as any).electronAPI.readDirectory).toHaveBeenCalledWith('C:\\Projects\\MyFolder');
    });
  });

  it('closes a tab on middle-click (auxclick button=1)', async () => {
    (window as any).electronAPI.loadSession.mockResolvedValue({
      activeTabId: 'tab-1',
      tabs: [
        { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
        { id: 'tab-2', title: 'beta.txt',  filePath: '/tmp/beta.txt',  content: 'bbb', isDirty: false, eol: 'LF' },
      ],
    });
    render(<ThemeProvider><App /></ThemeProvider>);
    await waitFor(() => screen.getByText('alpha.txt'));
    await waitFor(() => screen.getByText('beta.txt'));

    const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
    fireEvent(tab, new MouseEvent('auxclick', { button: 1, bubbles: true }));

    await waitFor(() => expect(screen.queryByText('alpha.txt')).toBeNull());
    expect(screen.getByText('beta.txt')).toBeTruthy();
  });

  it('does not close a tab on other auxclick buttons', async () => {
    (window as any).electronAPI.loadSession.mockResolvedValue({
      activeTabId: 'tab-1',
      tabs: [
        { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
      ],
    });
    render(<ThemeProvider><App /></ThemeProvider>);
    await waitFor(() => screen.getByText('alpha.txt'));

    const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
    fireEvent(tab, new MouseEvent('auxclick', { button: 2, bubbles: true }));

    expect(screen.getByText('alpha.txt')).toBeTruthy();
  });

  it('should open a new tab when double-clicking the empty tab bar space', async () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>
    );
    const spacer = screen.getByTestId('tab-bar-spacer');
    // Wait for the default "Untitled" tab created on startup
    await waitFor(() => screen.getAllByText('Untitled'));
    const tabsBefore = screen.getAllByText('Untitled').length;
    fireEvent.dblClick(spacer);
    await waitFor(() => expect(screen.getAllByText('Untitled').length).toBe(tabsBefore + 1));
  });

  describe('Source Control diff tabs', () => {
    it('opens a Source Control row as a read-only diff tab in the main editor', async () => {
      const api = (window as any).electronAPI;
      api.loadSettings = vi.fn().mockResolvedValue({ explorerFolderPath: '/repo', explorerVisible: true });
      api.readDirectory = vi.fn().mockResolvedValue({ ok: true, dirPath: '/repo', name: 'repo', entries: [] });
      api.getGitStatus = vi.fn(async () => ({ ok: false, reason: 'not-a-repo' }));
      api.watchGitRepo = vi.fn(async () => {});
      api.onGitRepoChanged = vi.fn(() => () => {});
      api.openGitDialog = vi.fn(async () => null);
      api.getGitDiff = vi.fn(async () => ({ ok: true, original: 'old\n', modified: 'new\n', binary: false }));
      api.getGitSourceControl = vi.fn(async () => ({
        ok: true,
        repoRoot: '/repo',
        mergeInProgress: false,
        branch: 'main',
        upstream: null,
        ahead: 0,
        behind: 0,
        noCommits: false,
        staged: [],
        unstaged: [{ path: 'README.md', kind: 'modified', absPath: '/repo/README.md' }],
        conflicted: [],
      }));
      render(<ThemeProvider><App /></ThemeProvider>);

      fireEvent.click(await screen.findByTestId('source-control-row-unstaged-README.md'));

      expect((await screen.findAllByText('README.md (Working Tree)')).length).toBeGreaterThan(0);
      expect(screen.getByTestId('git-diff-tab-container')).toBeTruthy();
      await waitFor(() => expect(capturedDiffProps?.modified).toBe('new\n'));
      expect(capturedDiffProps.options.readOnly).toBe(true);
      expect(api.getGitDiff).toHaveBeenCalledWith('/repo', '/repo/README.md', undefined);
      expect(api.openGitDialog).not.toHaveBeenCalled();

      // Save on a diff tab is a no-op (no Save As dialog for the virtual tab).
      api.saveFileDialog = vi.fn(async () => null);
      const save = api.onSaveFile.mock.calls[0][0];
      await act(async () => { await save(); });
      expect(api.saveFileDialog).not.toHaveBeenCalled();
    });
  });

  describe('dirty flag / undo-to-clean behaviour', () => {
    const makeCleanSession = () => ({
      activeTabId: 'tab-1',
      tabs: [{
        id: 'tab-1',
        title: 'notes.txt',
        filePath: '/tmp/notes.txt',
        content: 'original',
        isDirty: false,
        eol: 'LF',
      }],
    });

    beforeEach(() => {
      (window as any).electronAPI.loadSession.mockResolvedValue(makeCleanSession());
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/notes.txt',
        content: 'original',
        eol: 'LF',
      });
    });

    it('tab starts clean (no * in title) after opening a saved file', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('notes.txt'));
      expect(screen.queryByText(/\*/)).toBeNull();
    });

    it('shows dirty indicator (*) when editor fires a changed value', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('notes.txt'));

      act(() => { capturedEditorOnChange?.('modified'); });
      await waitFor(() => screen.getByText(/notes\.txt.*\*/));
    });

    it('clears dirty indicator when editor content is reverted to the saved content', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('notes.txt'));

      // Make it dirty
      act(() => { capturedEditorOnChange?.('modified'); });
      await waitFor(() => screen.getByText(/notes\.txt.*\*/));

      // Undo back to original — dirty should clear
      act(() => { capturedEditorOnChange?.('original'); });
      await waitFor(() => expect(screen.queryByText(/notes\.txt.*\*/)).toBeNull());
      expect(screen.getByText('notes.txt')).toBeTruthy();
    });
  });

  describe('closeTab unsaved confirmation', () => {
    const makeDirtySession = () => ({
      activeTabId: 'dirty-1',
      tabs: [
        {
          id: 'dirty-1',
          title: 'dirty.txt',
          filePath: '/tmp/dirty.txt',
          content: 'edited content',
          isDirty: true,
        },
      ],
    });

    const renderWithDirtyTab = async () => {
      (window as any).electronAPI.loadSession.mockResolvedValueOnce(makeDirtySession());
      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>
      );
      await waitFor(() => screen.getByText(/dirty\.txt/));
    };

    const getCloseButton = () => {
      const tab = screen.getByText(/dirty\.txt/).closest('div') as HTMLElement;
      // The close icon <X/> is rendered as an SVG sibling of the title span.
      const svg = tab.querySelector('svg');
      if (!svg) throw new Error('Close icon not found');
      return svg;
    };

    it('closes a clean tab without asking for confirmation', async () => {
      const confirmMock = vi.fn();
      (window as any).electronAPI.confirmUnsavedChanges = confirmMock;
      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>
      );
      await waitFor(() => screen.getByText('Untitled'));
      const tab = screen.getByText('Untitled').closest('div') as HTMLElement;
      const svg = tab.querySelector('svg') as SVGElement;
      fireEvent.click(svg);
      await waitFor(() => expect(screen.queryByText('Untitled')).toBeNull());
      expect(confirmMock).not.toHaveBeenCalled();
    });

    it('cancels close when user chooses Cancel on dirty tab', async () => {
      (window as any).electronAPI.confirmUnsavedChanges = vi.fn().mockResolvedValue('cancel');
      (window as any).electronAPI.saveFileDialog = vi.fn();
      await renderWithDirtyTab();
      fireEvent.click(getCloseButton());
      await waitFor(() => expect((window as any).electronAPI.confirmUnsavedChanges).toHaveBeenCalledWith('dirty.txt'));
      expect(screen.getByText(/dirty\.txt/)).toBeTruthy();
      expect((window as any).electronAPI.saveFileDialog).not.toHaveBeenCalled();
    });

    it("discards changes and closes when user chooses Don't Save", async () => {
      (window as any).electronAPI.confirmUnsavedChanges = vi.fn().mockResolvedValue('dont-save');
      (window as any).electronAPI.saveFileDialog = vi.fn();
      await renderWithDirtyTab();
      fireEvent.click(getCloseButton());
      await waitFor(() => expect(screen.queryByText(/dirty\.txt/)).toBeNull());
      expect((window as any).electronAPI.saveFileDialog).not.toHaveBeenCalled();
    });

    it('saves and closes when user chooses Save', async () => {
      (window as any).electronAPI.confirmUnsavedChanges = vi.fn().mockResolvedValue('save');
      (window as any).electronAPI.saveFileDialog = vi.fn().mockResolvedValue('/tmp/dirty.txt');
      await renderWithDirtyTab();
      fireEvent.click(getCloseButton());
      await waitFor(() => expect((window as any).electronAPI.saveFileDialog).toHaveBeenCalledWith('/tmp/dirty.txt', 'edited content', 'LF'));
      await waitFor(() => expect(screen.queryByText(/dirty\.txt/)).toBeNull());
    });

    it('aborts close when save dialog is cancelled', async () => {
      (window as any).electronAPI.confirmUnsavedChanges = vi.fn().mockResolvedValue('save');
      (window as any).electronAPI.saveFileDialog = vi.fn().mockResolvedValue(null);
      await renderWithDirtyTab();
      fireEvent.click(getCloseButton());
      await waitFor(() => expect((window as any).electronAPI.saveFileDialog).toHaveBeenCalled());
      expect(screen.getByText(/dirty\.txt/)).toBeTruthy();
    });
  });

  describe('Save As dialog path hints (UX-03)', () => {
    it('passes the existing document path as defaultPath on Save As for a file-backed tab', async () => {
      let saveAsCb: (() => Promise<void>) | null = null;
      const api = (window as any).electronAPI;
      api.onSaveAsFile = vi.fn((cb: () => Promise<void>) => { saveAsCb = cb; });
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [{
          id: 'tab-1',
          title: 'notes.md',
          filePath: '/projects/docs/notes.md',
          content: '# Hello',
          isDirty: false,
          eol: 'LF',
        }],
      });
      api.readFile = vi.fn().mockResolvedValue({
        filePath: '/projects/docs/notes.md',
        content: '# Hello',
        eol: 'LF',
        encoding: 'utf-8',
      });
      api.saveFileDialog = vi.fn().mockResolvedValue('/projects/docs/notes-copy.md');

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('notes.md'));

      await act(async () => {
        await saveAsCb?.();
      });

      expect(api.saveFileDialog).toHaveBeenCalledWith(
        null,
        '# Hello',
        'LF',
        undefined,
        { defaultPath: '/projects/docs/notes.md', suggestedName: 'notes.md' },
      );
    });

    it('passes only suggestedName on Save and Save As for an untitled tab', async () => {
      let saveCb: (() => Promise<void>) | null = null;
      let saveAsCb: (() => Promise<void>) | null = null;
      const api = (window as any).electronAPI;
      api.onSaveFile = vi.fn((cb: () => Promise<void>) => { saveCb = cb; });
      api.onSaveAsFile = vi.fn((cb: () => Promise<void>) => { saveAsCb = cb; });
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [{
          id: 'tab-1',
          title: 'Untitled',
          filePath: null,
          content: 'draft',
          isDirty: true,
          eol: 'LF',
        }],
      });
      api.saveFileDialog = vi.fn().mockResolvedValue(null);

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/Untitled/));

      await act(async () => {
        await saveCb?.();
      });
      expect(api.saveFileDialog).toHaveBeenLastCalledWith(
        null,
        'draft',
        'LF',
        undefined,
        { suggestedName: 'Untitled' },
      );

      await act(async () => {
        await saveAsCb?.();
      });
      expect(api.saveFileDialog).toHaveBeenLastCalledWith(
        null,
        'draft',
        'LF',
        undefined,
        { suggestedName: 'Untitled' },
      );
    });
  });

  describe('tab tooltip (title attribute)', () => {
    it('shows the full file path as a tooltip on a saved tab', async () => {
      const session = {
        activeTabId: 'tab-1',
        tabs: [{
          id: 'tab-1',
          title: 'notes.txt',
          filePath: '/home/user/documents/notes.txt',
          content: '',
          isDirty: false,
          eol: 'LF',
        }],
      };
      (window as any).electronAPI.loadSession.mockResolvedValueOnce(session);
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/home/user/documents/notes.txt',
        content: '',
        eol: 'LF',
      });
      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>
      );
      await waitFor(() => screen.getByText('notes.txt'));
      const tab = screen.getByText('notes.txt').closest('div[draggable]') as HTMLElement;
      expect(tab).toBeTruthy();
      expect(tab.title).toBe('/home/user/documents/notes.txt');
    });

    it('does not set a tooltip on an Untitled tab', async () => {
      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>
      );
      await waitFor(() => screen.getByText('Untitled'));
      const tab = screen.getByText('Untitled').closest('div[draggable]') as HTMLElement;
      expect(tab).toBeTruthy();
      expect(tab.title).toBeFalsy();
    });
  });

  describe('pop-out to new window', () => {
    const makeSession = () => ({
      activeTabId: 'tab-1',
      tabs: [
        { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
        { id: 'tab-2', title: 'beta.txt',  filePath: '/tmp/beta.txt',  content: 'bbb', isDirty: false, eol: 'LF' },
      ],
    });

    beforeEach(() => {
      (window as any).electronAPI.popoutTab = vi.fn().mockResolvedValue(undefined);
      (window as any).electronAPI.loadSession.mockResolvedValue(makeSession());
      (window as any).electronAPI.readFile = vi.fn().mockImplementation(async (fp: string) => ({
        filePath: fp,
        content: fp.includes('alpha') ? 'aaa' : 'bbb',
        eol: 'LF',
      }));
    });

    it('shows context menu on tab right-click', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);

      expect(screen.getByTestId('tab-context-menu')).toBeTruthy();
      expect(screen.getByTestId('tab-context-popout')).toBeTruthy();
    });

    it('dismisses context menu when clicking the backdrop', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);
      expect(screen.getByTestId('tab-context-menu')).toBeTruthy();

      fireEvent.click(screen.getByTestId('tab-context-menu-backdrop'));
      expect(screen.queryByTestId('tab-context-menu')).toBeNull();
    });

    it('calls popoutTab with tab data and removes tab from list', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));
      await waitFor(() => screen.getByText('beta.txt'));

      const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);
      fireEvent.click(screen.getByTestId('tab-context-popout'));

      await waitFor(() => expect(screen.queryByText('alpha.txt')).toBeNull());
      expect(screen.getByText('beta.txt')).toBeTruthy();
      expect((window as any).electronAPI.popoutTab).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'tab-1', title: 'alpha.txt' })
      );
    });

    it('hides context menu after pop-out action', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);
      fireEvent.click(screen.getByTestId('tab-context-popout'));

      await waitFor(() => expect(screen.queryByTestId('tab-context-menu')).toBeNull());
    });
  });

  describe('tab context menu close actions', () => {
    const makeSession = () => ({
      activeTabId: 'tab-1',
      tabs: [
        { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
        { id: 'tab-2', title: 'beta.txt',  filePath: '/tmp/beta.txt',  content: 'bbb', isDirty: false, eol: 'LF' },
        { id: 'tab-3', title: 'gamma.txt', filePath: '/tmp/gamma.txt', content: 'ccc', isDirty: false, eol: 'LF' },
      ],
    });

    beforeEach(() => {
      (window as any).electronAPI.loadSession.mockResolvedValue(makeSession());
      (window as any).electronAPI.readFile = vi.fn().mockImplementation(async (fp: string) => ({
        filePath: fp,
        content: fp.includes('alpha') ? 'aaa' : fp.includes('beta') ? 'bbb' : 'ccc',
        eol: 'LF',
      }));
    });

    const openContextOn = async (label: string) => {
      await waitFor(() => screen.getByText(label));
      const tab = screen.getByText(label).closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);
    };

    it('renders Close Tab, Close Other Tabs, and Close All Tabs items', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('beta.txt');

      expect(screen.getByTestId('tab-context-close')).toBeTruthy();
      expect(screen.getByTestId('tab-context-close-others')).toBeTruthy();
      expect(screen.getByTestId('tab-context-close-all')).toBeTruthy();
    });

    it('Close Tab removes only the right-clicked tab', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));
      await waitFor(() => screen.getByText('beta.txt'));
      await waitFor(() => screen.getByText('gamma.txt'));

      await openContextOn('beta.txt');
      fireEvent.click(screen.getByTestId('tab-context-close'));

      await waitFor(() => expect(screen.queryByText('beta.txt')).toBeNull());
      expect(screen.getByText('alpha.txt')).toBeTruthy();
      expect(screen.getByText('gamma.txt')).toBeTruthy();
    });

    it('Close Other Tabs keeps the right-clicked tab and closes the rest', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));
      await waitFor(() => screen.getByText('beta.txt'));
      await waitFor(() => screen.getByText('gamma.txt'));

      await openContextOn('beta.txt');
      fireEvent.click(screen.getByTestId('tab-context-close-others'));

      await waitFor(() => expect(screen.queryByText('alpha.txt')).toBeNull());
      await waitFor(() => expect(screen.queryByText('gamma.txt')).toBeNull());
      expect(screen.getByText('beta.txt')).toBeTruthy();
    });

    it('Close All Tabs closes every tab', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-close-all'));

      await waitFor(() => expect(screen.queryByText('alpha.txt')).toBeNull());
      expect(screen.queryByText('beta.txt')).toBeNull();
      expect(screen.queryByText('gamma.txt')).toBeNull();
    });

    it('hides Close Other Tabs when only one tab is open', async () => {
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [{ id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' }],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');

      expect(screen.queryByTestId('tab-context-close-others')).toBeNull();
      expect(screen.getByTestId('tab-context-close')).toBeTruthy();
      expect(screen.getByTestId('tab-context-close-all')).toBeTruthy();
    });

    it('skips dirty tabs when user cancels unsaved-changes prompt during Close All', async () => {
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
          { id: 'tab-2', title: 'beta.txt',  filePath: '/tmp/beta.txt',  content: 'BBB', isDirty: true,  eol: 'LF' },
        ],
      });
      (window as any).electronAPI.confirmUnsavedChanges = vi.fn().mockResolvedValue('cancel');

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));
      await waitFor(() => screen.getByText(/beta\.txt/));

      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-close-all'));

      // alpha (clean) should close; beta (dirty + cancelled) should remain.
      await waitFor(() => expect(screen.queryByText('alpha.txt')).toBeNull());
      expect(screen.getByText(/beta\.txt/)).toBeTruthy();
      expect((window as any).electronAPI.confirmUnsavedChanges).toHaveBeenCalledTimes(1);
    });

    it('hides the context menu after a close action', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-close'));

      await waitFor(() => expect(screen.queryByTestId('tab-context-menu')).toBeNull());
    });
  });

  describe('tab context menu — rename', () => {
    const makeSession = () => ({
      activeTabId: 'tab-1',
      tabs: [
        { id: 'tab-1', title: 'alpha.txt',  filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
        { id: 'tab-2', title: 'Untitled',   filePath: null,             content: '',    isDirty: false, eol: 'LF' },
      ],
    });

    beforeEach(() => {
      (window as any).electronAPI.loadSession.mockResolvedValue(makeSession());
      (window as any).electronAPI.readFile = vi.fn().mockImplementation(async (fp: string) => ({
        filePath: fp, content: 'aaa', eol: 'LF',
      }));
      (window as any).electronAPI.renameFile = vi.fn();
    });

    const openContextOn = async (label: string) => {
      await waitFor(() => screen.getByText(label));
      const tab = screen.getByText(label).closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);
    };

    it('shows the Rename… menu item', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      expect(screen.getByTestId('tab-context-rename')).toBeTruthy();
    });

    it('disables Rename for tabs without a filePath', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('Untitled');
      const item = screen.getByTestId('tab-context-rename');
      expect(item.getAttribute('aria-disabled')).toBe('true');

      fireEvent.click(item);
      expect(screen.queryByTestId('rename-modal')).toBeNull();
      expect((window as any).electronAPI.renameFile).not.toHaveBeenCalled();
    });

    it('opens the rename modal pre-filled with the current name', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      const input = screen.getByTestId('rename-modal-input') as HTMLInputElement;
      expect(input).toBeTruthy();
      expect(input.value).toBe('alpha.txt');
    });

    it('closes the modal on Cancel without calling renameFile', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      fireEvent.click(screen.getByTestId('rename-modal-cancel'));

      await waitFor(() => expect(screen.queryByTestId('rename-modal')).toBeNull());
      expect((window as any).electronAPI.renameFile).not.toHaveBeenCalled();
    });

    it('renames the file, updates the tab title and filePath on success', async () => {
      (window as any).electronAPI.renameFile = vi.fn().mockResolvedValue({ ok: true, newPath: '/tmp/renamed.txt' });

      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      const input = screen.getByTestId('rename-modal-input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'renamed.txt' } });
      fireEvent.click(screen.getByTestId('rename-modal-submit'));

      await waitFor(() => expect(screen.queryByTestId('rename-modal')).toBeNull());
      expect((window as any).electronAPI.renameFile).toHaveBeenCalledWith('/tmp/alpha.txt', 'renamed.txt');
      expect(screen.getByText('renamed.txt')).toBeTruthy();
      expect(screen.queryByText('alpha.txt')).toBeNull();
    });

    it('shows an inline error and keeps the modal open when renameFile fails', async () => {
      (window as any).electronAPI.renameFile = vi.fn().mockResolvedValue({ ok: false, error: 'A file with that name already exists.' });

      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      const input = screen.getByTestId('rename-modal-input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'beta.txt' } });
      fireEvent.click(screen.getByTestId('rename-modal-submit'));

      await waitFor(() =>
        expect(screen.getByTestId('rename-modal-error').textContent).toContain('already exists'),
      );
      expect(screen.getByTestId('rename-modal')).toBeTruthy();
      expect(screen.getByText('alpha.txt')).toBeTruthy();
    });

    it('rejects empty names client-side without calling the IPC', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      const input = screen.getByTestId('rename-modal-input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.click(screen.getByTestId('rename-modal-submit'));

      expect(screen.getByTestId('rename-modal-error').textContent).toContain('empty');
      expect((window as any).electronAPI.renameFile).not.toHaveBeenCalled();
    });

    it('rejects names containing path separators client-side', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      const input = screen.getByTestId('rename-modal-input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '../evil.txt' } });
      fireEvent.click(screen.getByTestId('rename-modal-submit'));

      expect(screen.getByTestId('rename-modal-error').textContent).toContain('path separators');
      expect((window as any).electronAPI.renameFile).not.toHaveBeenCalled();
    });

    it('submits via Enter key', async () => {
      (window as any).electronAPI.renameFile = vi.fn().mockResolvedValue({ ok: true, newPath: '/tmp/notes.md' });

      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      const input = screen.getByTestId('rename-modal-input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'notes.md' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      await waitFor(() => expect((window as any).electronAPI.renameFile).toHaveBeenCalledWith('/tmp/alpha.txt', 'notes.md'));
    });

    it('cancels via Escape key', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await openContextOn('alpha.txt');
      fireEvent.click(screen.getByTestId('tab-context-rename'));

      const input = screen.getByTestId('rename-modal-input') as HTMLInputElement;
      fireEvent.keyDown(input, { key: 'Escape' });

      await waitFor(() => expect(screen.queryByTestId('rename-modal')).toBeNull());
      expect((window as any).electronAPI.renameFile).not.toHaveBeenCalled();
    });
  });

  describe('move to main window (onAddTab)', () => {
    it('adds a new tab when onAddTab fires', async () => {
      let addTabCallback: ((tabData: unknown) => void) | null = null;
      (window as any).electronAPI.onAddTab = vi.fn((cb: (tabData: unknown) => void) => {
        addTabCallback = cb;
      });
      (window as any).electronAPI.loadSession.mockResolvedValue(null);

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('status-bar'));

      const incomingTab = {
        id: 'popout-tab-1',
        title: 'popped.txt',
        filePath: '/tmp/popped.txt',
        content: 'hello',
        isDirty: false,
        eol: 'LF' as const,
      };
      await waitFor(() => expect(addTabCallback).not.toBeNull());
      addTabCallback!(incomingTab);

      await waitFor(() => expect(screen.getByText('popped.txt')).toBeTruthy());
    });

    it('does not duplicate a tab already present when onAddTab fires', async () => {
      let addTabCallback: ((tabData: unknown) => void) | null = null;
      (window as any).electronAPI.onAddTab = vi.fn((cb: (tabData: unknown) => void) => {
        addTabCallback = cb;
      });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [{ id: 'tab-1', title: 'existing.txt', filePath: '/tmp/existing.txt', content: 'x', isDirty: false, eol: 'LF' }],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/existing.txt', content: 'x', eol: 'LF',
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('existing.txt'));

      await waitFor(() => expect(addTabCallback).not.toBeNull());
      addTabCallback!({ id: 'tab-1', title: 'existing.txt', filePath: '/tmp/existing.txt', content: 'x', isDirty: false, eol: 'LF' });

      // Only one tab with this title
      expect(screen.getAllByText('existing.txt').length).toBe(1);
    });
  });

  describe('per-tab theme override (context menu)', () => {
    beforeEach(() => {
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/alpha.txt', content: 'aaa', eol: 'LF',
      });
    });

    it('renders Light, Dark, and Use Default items with "Use Default" checked initially', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);

      const lightItem = screen.getByTestId('tab-context-theme-light');
      const darkItem = screen.getByTestId('tab-context-theme-dark');
      const defaultItem = screen.getByTestId('tab-context-theme-default');

      expect(lightItem).toBeTruthy();
      expect(darkItem).toBeTruthy();
      expect(defaultItem).toBeTruthy();

      expect(lightItem.getAttribute('aria-checked')).toBe('false');
      expect(darkItem.getAttribute('aria-checked')).toBe('false');
      expect(defaultItem.getAttribute('aria-checked')).toBe('true');
    });

    it('checkmark moves to Light after selecting it', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(tab);
      fireEvent.click(screen.getByTestId('tab-context-theme-light'));

      // Menu closes after selection
      await waitFor(() => expect(screen.queryByTestId('tab-context-menu')).toBeNull());

      // Re-open and verify state
      fireEvent.contextMenu(tab);
      expect(screen.getByTestId('tab-context-theme-light').getAttribute('aria-checked')).toBe('true');
      expect(screen.getByTestId('tab-context-theme-dark').getAttribute('aria-checked')).toBe('false');
      expect(screen.getByTestId('tab-context-theme-default').getAttribute('aria-checked')).toBe('false');
    });

    it('"Use Default" clears a previously set override', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      const tab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;

      fireEvent.contextMenu(tab);
      fireEvent.click(screen.getByTestId('tab-context-theme-dark'));

      fireEvent.contextMenu(tab);
      expect(screen.getByTestId('tab-context-theme-dark').getAttribute('aria-checked')).toBe('true');

      fireEvent.click(screen.getByTestId('tab-context-theme-default'));

      fireEvent.contextMenu(tab);
      expect(screen.getByTestId('tab-context-theme-default').getAttribute('aria-checked')).toBe('true');
      expect(screen.getByTestId('tab-context-theme-dark').getAttribute('aria-checked')).toBe('false');
    });
  });

  describe('close active tab (Cmd/Ctrl+W) & reopen closed tab (Cmd/Ctrl+Shift+T)', () => {
    const makeSession = () => ({
      activeTabId: 'tab-2',
      tabs: [
        { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
        { id: 'tab-2', title: 'beta.txt',  filePath: '/tmp/beta.txt',  content: 'bbb', isDirty: false, eol: 'LF' },
        { id: 'tab-3', title: 'gamma.txt', filePath: '/tmp/gamma.txt', content: 'ccc', isDirty: false, eol: 'LF' },
      ],
    });

    beforeEach(() => {
      (window as any).electronAPI.loadSession.mockResolvedValue(makeSession());
      (window as any).electronAPI.readFile = vi.fn().mockImplementation(async (fp: string) => ({
        filePath: fp,
        content: fp.includes('alpha') ? 'aaa' : fp.includes('beta') ? 'bbb' : 'ccc',
        eol: 'LF',
      }));
    });

    it('closes the active tab when onCloseTab fires', async () => {
      let closeTabCb: (() => void) | null = null;
      (window as any).electronAPI.onCloseTab = vi.fn((cb: () => void) => {
        closeTabCb = cb;
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('beta.txt'));
      await waitFor(() => expect(closeTabCb).not.toBeNull());

      act(() => {
        closeTabCb!();
      });

      await waitFor(() => expect(screen.queryByText('beta.txt')).toBeNull());
      expect(screen.getByText('alpha.txt')).toBeTruthy();
      expect(screen.getByText('gamma.txt')).toBeTruthy();
    });

    it('reopens recently closed tabs in LIFO order when onReopenClosedTab fires', async () => {
      let closeTabCb: (() => void) | null = null;
      let reopenTabCb: (() => void) | null = null;
      (window as any).electronAPI.onCloseTab = vi.fn((cb: () => void) => {
        closeTabCb = cb;
      });
      (window as any).electronAPI.onReopenClosedTab = vi.fn((cb: () => void) => {
        reopenTabCb = cb;
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('beta.txt'));
      await waitFor(() => screen.getByText('gamma.txt'));
      await waitFor(() => expect(closeTabCb).not.toBeNull());
      await waitFor(() => expect(reopenTabCb).not.toBeNull());

      // Close active tab (beta.txt), then close new active tab (gamma.txt)
      act(() => { closeTabCb!(); });
      await waitFor(() => expect(screen.queryByText('beta.txt')).toBeNull());

      act(() => { closeTabCb!(); });
      await waitFor(() => expect(screen.queryByText('gamma.txt')).toBeNull());

      // First reopen should restore gamma.txt (last closed)
      act(() => { reopenTabCb!(); });
      await waitFor(() => expect(screen.getByText('gamma.txt')).toBeTruthy());
      expect(screen.queryByText('beta.txt')).toBeNull();

      // Second reopen should restore beta.txt
      act(() => { reopenTabCb!(); });
      await waitFor(() => expect(screen.getByText('beta.txt')).toBeTruthy());
    });

    it('enables Reopen Closed Tab in the tab context menu after closing a tab and restores it on click', async () => {
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));
      await waitFor(() => screen.getByText('beta.txt'));

      const alphaTab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(alphaTab);

      // Initially no closed tabs -> disabled
      const reopenItemInitial = screen.getByTestId('tab-context-reopen-closed');
      expect(reopenItemInitial.getAttribute('aria-disabled')).toBe('true');

      // Close beta.txt via context menu
      const betaTab = screen.getByText('beta.txt').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(betaTab);
      fireEvent.click(screen.getByTestId('tab-context-close'));
      await waitFor(() => expect(screen.queryByText('beta.txt')).toBeNull());

      // Open context menu on alpha.txt -> Reopen Closed Tab is now enabled
      fireEvent.contextMenu(alphaTab);
      const reopenItemAfter = screen.getByTestId('tab-context-reopen-closed');
      expect(reopenItemAfter.getAttribute('aria-disabled')).toBe('false');

      fireEvent.click(reopenItemAfter);
      await waitFor(() => expect(screen.getByText('beta.txt')).toBeTruthy());
    });

    it('shows shortcut tooltips on tab bar buttons and opens Keyboard Shortcuts modal on onOpenShortcuts', async () => {
      let openShortcutsCb: (() => void) | null = null;
      (window as any).electronAPI.onOpenShortcuts = vi.fn((cb: () => void) => {
        openShortcutsCb = cb;
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      expect(screen.getByTestId('add-tab-button').title).toBe('New Tab (Ctrl+N)');
      expect(screen.getByTestId('close-tab-btn-tab-1').title).toBe('Close Tab (Ctrl+W)');

      await waitFor(() => expect(openShortcutsCb).not.toBeNull());
      act(() => {
        openShortcutsCb!();
      });

      await waitFor(() => expect(screen.getByTestId('shortcuts-modal')).toBeTruthy());
    });

    it('opens Getting Started & Help modal via onOpenHelp IPC and does not render the tab-bar ? button', async () => {
      let openHelpCb: (() => void) | null = null;
      (window as any).electronAPI.onOpenHelp = vi.fn((cb: () => void) => {
        openHelpCb = cb;
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      expect(screen.queryByTestId('help-toggle')).toBeNull();

      await waitFor(() => expect(openHelpCb).not.toBeNull());
      act(() => {
        openHelpCb!();
      });
      await waitFor(() => expect(screen.getByTestId('help-modal')).toBeTruthy());

      fireEvent.click(screen.getByTestId('help-close-btn'));
      await waitFor(() => expect(screen.queryByTestId('help-modal')).toBeNull());
    });
  });

  describe('Phase 1 — File & Tab Workflow (Multi-file Open, Save All, Path Utilities, External Watch)', () => {
    it('opens multiple files at once when openFileDialog returns multiple files', async () => {
      let openFileCb: (() => void) | null = null;
      (window as any).electronAPI.onOpenFile = vi.fn((cb: () => void) => {
        openFileCb = cb;
      });
      (window as any).electronAPI.openFileDialog = vi.fn().mockResolvedValue([
        { filePath: '/tmp/one.txt', content: 'one', eol: 'LF' },
        { filePath: '/tmp/two.txt', content: 'two', eol: 'CRLF' },
      ]);

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(openFileCb).not.toBeNull());

      await act(async () => {
        await openFileCb!();
      });

      await waitFor(() => expect(screen.getByText('one.txt')).toBeTruthy());
      expect(screen.getByText('two.txt')).toBeTruthy();
    });

    it('opens each file in a new tab when multiple files are dragged and dropped, even when dataTransfer.files is cleared after the synchronous drop handler', async () => {
      (window as any).electronAPI.getPathForFile = vi.fn((file: File) => `/tmp/${file.name}`);
      (window as any).electronAPI.readFile = vi.fn().mockImplementation(async (fp: string) => {
        // Yield a macrotask to simulate async IPC and ensure dataTransfer.files
        // has already been cleared by the browser after synchronous dispatch.
        await new Promise(resolve => setTimeout(resolve, 0));
        return {
          filePath: fp,
          content: `content of ${fp}`,
          eol: 'LF',
        };
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/Untitled/));

      const file1 = new File(['a'], 'drop-one.txt', { type: 'text/plain' });
      const file2 = new File(['b'], 'drop-two.txt', { type: 'text/plain' });
      const file3 = new File(['c'], 'drop-three.txt', { type: 'text/plain' });

      const liveFiles = [file1, file2, file3];
      const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as any;
      dropEvent.dataTransfer = {
        types: ['Files'],
        files: liveFiles,
      };

      await act(async () => {
        window.dispatchEvent(dropEvent);
        // Simulate Chromium clearing DataTransfer.files once the drop event finishes dispatching
        liveFiles.length = 0;
      });

      await waitFor(() => expect(screen.getByText('drop-one.txt')).toBeTruthy());
      await waitFor(() => expect(screen.getByText('drop-two.txt')).toBeTruthy());
      await waitFor(() => expect(screen.getByText('drop-three.txt')).toBeTruthy());

      expect((window as any).electronAPI.readFile).toHaveBeenCalledTimes(3);
      expect((window as any).electronAPI.readFile).toHaveBeenCalledWith('/tmp/drop-one.txt', { trackRecent: true });
      expect((window as any).electronAPI.readFile).toHaveBeenCalledWith('/tmp/drop-two.txt', { trackRecent: true });
      expect((window as any).electronAPI.readFile).toHaveBeenCalledWith('/tmp/drop-three.txt', { trackRecent: true });
    });

    it('deduplicates already-open or duplicate files when dropping multiple files', async () => {
      (window as any).electronAPI.loadSession.mockResolvedValueOnce({
        activeTabId: 'tab-existing',
        tabs: [
          {
            id: 'tab-existing',
            title: 'existing.txt',
            filePath: '/tmp/existing.txt',
            content: 'existing content',
            isDirty: false,
            eol: 'LF',
          },
        ],
      });
      (window as any).electronAPI.getPathForFile = vi.fn((file: File) => `/tmp/${file.name}`);
      (window as any).electronAPI.readFile = vi.fn().mockImplementation(async (fp: string) => ({
        filePath: fp,
        content: `content of ${fp}`,
        eol: 'LF',
      }));

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('existing.txt'));
      (window as any).electronAPI.readFile.mockClear();

      const existingFile = new File(['e'], 'existing.txt', { type: 'text/plain' });
      const newFile = new File(['n'], 'fresh.txt', { type: 'text/plain' });
      const dupNewFile = new File(['n'], 'fresh.txt', { type: 'text/plain' });

      const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as any;
      dropEvent.dataTransfer = {
        types: ['Files'],
        files: [existingFile, newFile, dupNewFile],
      };

      await act(async () => {
        window.dispatchEvent(dropEvent);
      });

      await waitFor(() => expect(screen.getByText('fresh.txt')).toBeTruthy());
      expect(screen.getAllByText('existing.txt')).toHaveLength(1);
      expect(screen.getAllByText('fresh.txt')).toHaveLength(1);
      expect((window as any).electronAPI.readFile).toHaveBeenCalledTimes(1);
      expect((window as any).electronAPI.readFile).toHaveBeenCalledWith('/tmp/fresh.txt', { trackRecent: true });
    });

    it('does nothing when openFileDialog resolves null or an empty list (CR-13)', async () => {
      let openFileCb: (() => void) | null = null;
      (window as any).electronAPI.onOpenFile = vi.fn((cb: () => void) => {
        openFileCb = cb;
      });
      (window as any).electronAPI.openFileDialog = vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce([]);

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(openFileCb).not.toBeNull());
      await waitFor(() => screen.getByText(/Untitled/));
      const tabCount = screen.getAllByTestId(/^close-tab-btn-/).length;

      await act(async () => {
        await openFileCb!();
        await openFileCb!();
      });

      expect((window as any).electronAPI.openFileDialog).toHaveBeenCalledTimes(2);
      expect(screen.getAllByTestId(/^close-tab-btn-/).length).toBe(tabCount);
    });

    it('Save All saves all dirty tabs and leaves clean tabs untouched', async () => {
      let saveAllCb: (() => void) | null = null;
      (window as any).electronAPI.onSaveAllFiles = vi.fn((cb: () => void) => {
        saveAllCb = cb;
      });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'dirty1.txt', filePath: '/tmp/dirty1.txt', content: 'new1', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'clean.txt',  filePath: '/tmp/clean.txt',  content: 'clean', isDirty: false, eol: 'LF' },
          { id: 'tab-3', title: 'dirty2.txt', filePath: '/tmp/dirty2.txt', content: 'new2', isDirty: true, eol: 'CRLF' },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/clean.txt',
        content: 'clean',
        eol: 'LF',
      });
      (window as any).electronAPI.saveFileDialog = vi.fn().mockImplementation(async (fp: string) => fp);

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/dirty1\.txt.*\*/));
      await waitFor(() => screen.getByText(/dirty2\.txt.*\*/));
      await waitFor(() => expect(saveAllCb).not.toBeNull());

      await act(async () => {
        await saveAllCb!();
      });

      expect((window as any).electronAPI.saveFileDialog).toHaveBeenCalledTimes(2);
      expect((window as any).electronAPI.saveFileDialog).toHaveBeenCalledWith('/tmp/dirty1.txt', 'new1', 'LF');
      expect((window as any).electronAPI.saveFileDialog).toHaveBeenCalledWith('/tmp/dirty2.txt', 'new2', 'CRLF');
      await waitFor(() => expect(screen.queryByText(/\*/)).toBeNull());
    });

    it('supports Copy Full Path, Copy Filename, Reveal in Finder / Explorer, and Open in Integrated / External Terminal in tab context menu', async () => {
      (window as any).electronAPI.ptyCreate
        .mockResolvedValueOnce({ ok: true, id: 1, cwd: '/tmp', shell: 'zsh' })
        .mockResolvedValueOnce({ ok: true, id: 2, cwd: '/Users/me', shell: 'zsh' });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'alpha.txt', filePath: '/tmp/alpha.txt', content: 'aaa', isDirty: false, eol: 'LF' },
          { id: 'tab-2', title: 'Untitled',  filePath: null,             content: '',    isDirty: false, eol: 'LF' },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/alpha.txt',
        content: 'aaa',
        eol: 'LF',
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('alpha.txt'));

      const alphaTab = screen.getByText('alpha.txt').closest('div[draggable]') as HTMLElement;

      fireEvent.contextMenu(alphaTab);
      fireEvent.click(screen.getByTestId('tab-context-copy-path'));
      await waitFor(() => expect((window as any).electronAPI.copyToClipboard).toHaveBeenCalledWith('/tmp/alpha.txt'));

      fireEvent.contextMenu(alphaTab);
      fireEvent.click(screen.getByTestId('tab-context-copy-filename'));
      await waitFor(() => expect((window as any).electronAPI.copyToClipboard).toHaveBeenCalledWith('alpha.txt'));

      fireEvent.contextMenu(alphaTab);
      fireEvent.click(screen.getByTestId('tab-context-reveal-in-folder'));
      await waitFor(() => expect((window as any).electronAPI.showItemInFolder).toHaveBeenCalledWith('/tmp/alpha.txt'));

      fireEvent.contextMenu(alphaTab);
      fireEvent.click(screen.getByTestId('tab-context-open-in-external-terminal'));
      await waitFor(() => expect((window as any).electronAPI.openInTerminal).toHaveBeenCalledWith('/tmp/alpha.txt'));
      expect(screen.queryByTestId('tab-context-open-in-external-terminal')).toBeNull();

      fireEvent.contextMenu(alphaTab);
      fireEvent.click(screen.getByTestId('tab-context-open-in-integrated-terminal'));
      await waitFor(() => expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledWith({ cwd: '/tmp/alpha.txt', cols: 80, rows: 24 }));
      await waitFor(() => expect(screen.getByTestId('terminal-panel')).toBeTruthy());

      // For Untitled tab, Copy Full Path and Reveal in Folder are disabled, but both
      // terminal items stay enabled and open in the home folder (null path).
      const untitledTab = screen.getByText('Untitled').closest('div[draggable]') as HTMLElement;
      fireEvent.contextMenu(untitledTab);
      expect(screen.getByTestId('tab-context-copy-path').getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByTestId('tab-context-reveal-in-folder').getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByTestId('tab-context-copy-filename').getAttribute('aria-disabled')).toBeNull();
      expect(screen.getByTestId('tab-context-open-in-external-terminal').getAttribute('aria-disabled')).toBeNull();
      expect(screen.getByTestId('tab-context-open-in-integrated-terminal').getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(screen.getByTestId('tab-context-open-in-external-terminal'));
      await waitFor(() => expect((window as any).electronAPI.openInTerminal).toHaveBeenLastCalledWith(null));

      fireEvent.contextMenu(untitledTab);
      fireEvent.click(screen.getByTestId('tab-context-open-in-integrated-terminal'));
      await waitFor(() => expect((window as any).electronAPI.ptyCreate).toHaveBeenLastCalledWith({ cwd: null, cols: 80, rows: 24 }));
      expect((window as any).electronAPI.openInTerminal).toHaveBeenCalledTimes(2);
      expect((window as any).electronAPI.ptyCreate).toHaveBeenCalledTimes(2);
    });

    it('auto-reloads clean tabs on external change, prompts on dirty tabs, and marks deleted files dirty', async () => {
      let extChangeCb: ((data: { filePath: string; content: string; eol: 'LF' | 'CRLF' }) => void) | null = null;
      let extDeleteCb: ((data: { filePath: string }) => void) | null = null;
      (window as any).electronAPI.onExternalFileChange = vi.fn((cb) => { extChangeCb = cb; });
      (window as any).electronAPI.onExternalFileDelete = vi.fn((cb) => { extDeleteCb = cb; });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'clean.txt', filePath: '/tmp/clean.txt', content: 'old', isDirty: false, eol: 'LF' },
          { id: 'tab-2', title: 'dirty.txt', filePath: '/tmp/dirty.txt', content: 'my edits', isDirty: true, eol: 'LF' },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/clean.txt',
        content: 'old',
        eol: 'LF',
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('clean.txt'));
      await waitFor(() => expect(extChangeCb).not.toBeNull());
      await waitFor(() => expect(extDeleteCb).not.toBeNull());

      // Sync watched files should have been called with both file paths
      expect((window as any).electronAPI.syncWatchedFiles).toHaveBeenCalledWith([
        { filePath: '/tmp/clean.txt', encoding: 'utf-8' },
        { filePath: '/tmp/dirty.txt', encoding: 'utf-8' },
      ]);

      // 1. Clean tab auto-reloads without prompting
      await act(async () => {
        await extChangeCb!({ filePath: '/tmp/clean.txt', content: 'externally updated!', eol: 'LF' });
      });
      expect((window as any).electronAPI.confirmReloadExternalChange).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 19'));

      // 2. Dirty tab prompts user; when user chooses 'reload', dirty flag clears
      (window as any).electronAPI.confirmReloadExternalChange = vi.fn().mockResolvedValue('reload');
      await act(async () => {
        await extChangeCb!({ filePath: '/tmp/dirty.txt', content: 'disk version', eol: 'LF' });
      });
      expect((window as any).electronAPI.confirmReloadExternalChange).toHaveBeenCalledWith('dirty.txt');
      await waitFor(() => expect(screen.queryByText(/dirty\.txt.*\*/)).toBeNull());

      // 3. External file deletion marks clean.txt as dirty
      act(() => {
        extDeleteCb!({ filePath: '/tmp/clean.txt' });
      });
      await waitFor(() => expect(screen.getByText(/clean\.txt.*\*/)).toBeTruthy());
    });

    it('shows one reload prompt per dirty file and applies the latest disk content (CR-16)', async () => {
      let extChangeCb: ((data: { filePath: string; content: string; eol: 'LF' | 'CRLF' }) => Promise<void>) | null = null;
      (window as any).electronAPI.onExternalFileChange = vi.fn((cb) => { extChangeCb = cb; });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'dirty.txt', filePath: '/tmp/dirty.txt', content: 'my edits', isDirty: true, eol: 'LF' },
        ],
      });
      let resolvePrompt: (decision: 'reload' | 'keep') => void = () => {};
      const confirmReload = vi.fn(
        () => new Promise<'reload' | 'keep'>(resolve => { resolvePrompt = resolve; }),
      );
      (window as any).electronAPI.confirmReloadExternalChange = confirmReload;

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/dirty\.txt/));
      await waitFor(() => expect(extChangeCb).not.toBeNull());

      let first: Promise<void> | undefined;
      await act(async () => {
        first = extChangeCb!({ filePath: '/tmp/dirty.txt', content: 'disk v1', eol: 'LF' });
        await extChangeCb!({ filePath: '/tmp/dirty.txt', content: 'disk v2', eol: 'LF' });
        await extChangeCb!({ filePath: '/tmp/dirty.txt', content: 'disk version 3', eol: 'LF' });
      });
      expect(confirmReload).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolvePrompt('reload');
        await first;
      });
      await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 14'));
      expect(screen.queryByText(/dirty\.txt.*\*/)).toBeNull();

      // Once the prompt is resolved, a later change on a dirty tab prompts again.
      act(() => {
        capturedEditorOnChange!('new local edits');
      });
      await waitFor(() => expect(screen.getByText(/dirty\.txt.*\*/)).toBeTruthy());
      let second: Promise<void> | undefined;
      await act(async () => {
        second = extChangeCb!({ filePath: '/tmp/dirty.txt', content: 'disk v4', eol: 'LF' });
      });
      expect(confirmReload).toHaveBeenCalledTimes(2);
      await act(async () => {
        resolvePrompt('keep');
        await second;
      });
      expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 15');
      expect(screen.getByText(/dirty\.txt.*\*/)).toBeTruthy();
    });
  });

  describe('Phase 2 — Search, Navigation & Text Manipulation', () => {
    it('opens Go to Line modal when clicking status bar cursor position or via menu IPC and jumps to line', async () => {
      let goToLineCb: (() => void) | null = null;
      (window as any).electronAPI.onGoToLine = vi.fn((cb) => { goToLineCb = cb; });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          {
            id: 'tab-1',
            title: 'lines.txt',
            filePath: null,
            content: 'l1\nl2\nl3\nl4\nl5',
            isDirty: true,
            eol: 'LF',
          },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('status-cursor-position'));

      // Click status bar Ln X, Col Y
      fireEvent.click(screen.getByTestId('status-cursor-position'));
      expect(screen.getByTestId('goto-line-modal')).toBeTruthy();

      const input = screen.getByTestId('goto-line-input');
      fireEvent.change(input, { target: { value: '4:2' } });
      fireEvent.click(screen.getByTestId('goto-line-submit'));

      expect(mockEditorInstance.setPosition).toHaveBeenCalledWith({ lineNumber: 4, column: 2 });
      expect(mockEditorInstance.revealLineInCenter).toHaveBeenCalledWith(4);
      expect(screen.getByTestId('status-cursor-position').textContent).toBe('Ln 4, Col 2');

      // Also opens via menu:goToLine IPC
      act(() => {
        goToLineCb?.();
      });
      expect(screen.getByTestId('goto-line-modal')).toBeTruthy();
    });

    it('toggles Show Whitespace & EOL from status bar button and menu IPC', async () => {
      let toggleWsCb: (() => void) | null = null;
      (window as any).electronAPI.onToggleWhitespace = vi.fn((cb) => { toggleWsCb = cb; });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('whitespace-toggle'));

      const statusBar = screen.getByTestId('status-bar');
      const wsBtn = screen.getByTestId('whitespace-toggle');
      expect(statusBar.contains(wsBtn)).toBe(true);
      expect(wsBtn.getAttribute('aria-pressed')).toBe('false');
      expect(screen.queryByTestId('status-whitespace-indicator')).toBeNull();

      fireEvent.click(wsBtn);
      expect(wsBtn.getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByTestId('status-whitespace-indicator').textContent).toContain('WS+EOL (LF)');

      act(() => {
        toggleWsCb?.();
      });
      expect(wsBtn.getAttribute('aria-pressed')).toBe('false');
    });

    it.each([
      { startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 3 },
      { startLineNumber: 1, startColumn: 2, endLineNumber: 2, endColumn: 4 },
    ])('inserts a UUID v4 as one isolated edit at $startColumn through $endLineNumber:$endColumn', async range => {
      let run: ((operation: string) => void) | undefined;
      window.electronAPI.onTextOperation = vi.fn(cb => { run = cb; });
      window.electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'uuid',
        tabs: [{ id: 'uuid', title: 'uuid.txt', filePath: null, content: 'abc\ndef', isDirty: true, eol: 'LF' }],
      });
      render(<ThemeProvider><App /></ThemeProvider>);
      await screen.findByTestId('tab-title-uuid');
      setMockSelection(range, range.endLineNumber === 1 ? 0 : 6, range.endLineNumber === 1);
      const { executeEdits, pushUndoStop, setPosition } = mockEditorInstance;
      executeEdits.mockClear();
      pushUndoStop.mockClear();
      act(() => run?.('insertUUID'));
      expect(executeEdits).toHaveBeenCalledTimes(1);
      expect(executeEdits).toHaveBeenCalledWith('insertUUID', [expect.objectContaining({
        range: expect.objectContaining(range),
        text: expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i),
      })]);
      expect(pushUndoStop).toHaveBeenCalledTimes(2);
      expect(pushUndoStop.mock.invocationCallOrder[0]).toBeLessThan(executeEdits.mock.invocationCallOrder[0]);
      expect(pushUndoStop.mock.invocationCallOrder[1]).toBeGreaterThan(executeEdits.mock.invocationCallOrder[0]);
      expect(setPosition).toHaveBeenLastCalledWith({ lineNumber: 1, column: range.startColumn + 36 });
      fireEvent.click(screen.getByTestId('status-readonly-toggle'));
      act(() => run?.('insertUUID'));
      expect(executeEdits).toHaveBeenCalledTimes(1);
      expect(pushUndoStop).toHaveBeenCalledTimes(2);
    });

    it('runs Line & Text Operations via menu:textOperation IPC', async () => {
      let textOpCb: ((op: string) => void) | null = null;
      (window as any).electronAPI.onTextOperation = vi.fn((cb) => { textOpCb = cb; });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          {
            id: 'tab-1',
            title: 'ops.txt',
            filePath: '/tmp/ops.txt',
            content: 'c  \na\nb\na',
            isDirty: false,
            eol: 'LF',
          },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/ops.txt',
        content: 'c  \na\nb\na',
        eol: 'LF',
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText('ops.txt'));

      act(() => {
        textOpCb?.('trimTrailingWhitespace');
      });
      await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 7'));

      act(() => {
        textOpCb?.('removeDuplicateLines');
      });
      await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 5'));
    });

    it('opens an unopened folder search result in a real document tab', async () => {
      const api = window.electronAPI;
      let showSearch: (() => void) | undefined;
      api.onFindInTabs = vi.fn(cb => { showSearch = cb; });
      api.loadSettings = vi.fn().mockResolvedValue({ explorerFolderPath: '/repo' });
      api.listQuickOpenFiles = vi.fn().mockResolvedValue({ ok: true, files: ['/repo/target.txt'] });
      api.readFile = vi.fn().mockResolvedValue({ filePath: '/repo/target.txt', content: 'first\nneedle', encoding: 'utf-8', eol: 'LF' });
      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(showSearch).toBeDefined());
      act(() => showSearch?.());
      fireEvent.change(screen.getByLabelText('Search scope'), { target: { value: 'current-folder' } });
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'needle' } });
      fireEvent.click(await screen.findByTestId('find-in-tabs-match-folder:/repo/target.txt-0'));
      await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 12'));
      await waitFor(() => expect(screen.getByTestId('status-cursor-position').textContent).toBe('Ln 2, Col 1'));
    });

    it('searches and replaces across all open tabs using FindInTabsPanel via onFindInTabs IPC and does not render the tab-bar search button', async () => {
      let findInTabsCb: (() => void) | null = null;
      (window as any).electronAPI.onFindInTabs = vi.fn((cb: () => void) => {
        findInTabsCb = cb;
      });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'first.txt',  filePath: null, content: 'apple pie',  isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'second.txt', filePath: null, content: 'apple tart', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/first\.txt/));

      expect(screen.queryByTestId('find-in-tabs-toggle')).toBeNull();

      // Open panel via Edit -> Find in Open Tabs menu IPC
      await waitFor(() => expect(findInTabsCb).not.toBeNull());
      act(() => {
        findInTabsCb!();
      });
      expect(screen.getByTestId('find-in-tabs-panel')).toBeTruthy();

      fireEvent.change(screen.getByTestId('find-in-tabs-query'), { target: { value: 'apple' } });
      await waitFor(() =>
        expect(screen.getByTestId('find-in-tabs-summary').textContent).toContain('2 matches in 2 tabs'),
      );

      // Click match in second.txt to switch active tab and jump to match
      fireEvent.click(screen.getByTestId('find-in-tabs-match-tab-2-0'));
      await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 10'));

      // Replace all across tabs
      fireEvent.change(screen.getByTestId('find-in-tabs-replace'), { target: { value: 'pear' } });
      fireEvent.click(screen.getByTestId('find-in-tabs-replace-all-btn'));

      await waitFor(() => expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 9'));
    });
  });

  describe('Phase 3: View & Encoding', () => {
    it('responds to Always on Top menu IPC updates and does not render the tab-bar pin button', async () => {
      let alwaysOnTopChangedCb: ((flag: boolean) => void) | undefined;
      (window as any).electronAPI.onAlwaysOnTopChanged = vi.fn((cb: (flag: boolean) => void) => {
        alwaysOnTopChangedCb = cb;
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('split-view-toggle'));

      expect(screen.queryByTestId('always-on-top-toggle')).toBeNull();
      expect(screen.queryByTestId('status-always-on-top')).toBeNull();

      // Menu event enables Always on Top
      act(() => {
        alwaysOnTopChangedCb?.(true);
      });
      await waitFor(() => expect(screen.getByTestId('status-always-on-top').textContent).toContain('Pinned'));

      // Menu event disables Always on Top
      act(() => {
        alwaysOnTopChangedCb?.(false);
      });
      await waitFor(() => expect(screen.queryByTestId('status-always-on-top')).toBeNull());
    });

    it('compares the active document with clipboard text without persisting the transient tab', async () => {
      let compareClipboardCb: (() => void) | undefined;
      (window as any).electronAPI.onCompareWithClipboard = vi.fn((cb: () => void) => {
        compareClipboardCb = cb;
        return () => {};
      });
      (window as any).electronAPI.readClipboardText = vi.fn().mockResolvedValue('clipboard text');
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'notes.txt', filePath: null, content: 'document text', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/notes\.txt/));

      act(() => compareClipboardCb?.());
      await waitFor(() => expect(screen.getByTestId('clipboard-diff-tab-container')).toBeTruthy());
      expect(screen.getByText(/Clipboard vs notes\.txt/)).toBeTruthy();

      await waitFor(() => expect((window as any).electronAPI.saveSession).toHaveBeenCalled());
      const savedSession = (window as any).electronAPI.saveSession.mock.calls.at(-1)?.[0];
      expect(savedSession.tabs).toHaveLength(1);
      expect(savedSession.tabs[0].title).toBe('notes.txt');
    });

    it('shows an empty clipboard state without changing the active document', async () => {
      let compareClipboardCb: (() => void) | undefined;
      (window as any).electronAPI.onCompareWithClipboard = vi.fn((cb: () => void) => {
        compareClipboardCb = cb;
        return () => {};
      });
      (window as any).electronAPI.readClipboardText = vi.fn().mockResolvedValue('');
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'notes.txt', filePath: null, content: 'document text', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/notes\.txt/));
      act(() => compareClipboardCb?.());

      await waitFor(() => expect(screen.getByTestId('clipboard-diff-status').textContent).toBe('The clipboard is empty.'));
      fireEvent.click(screen.getByLabelText('Dismiss clipboard message'));
      expect(screen.queryByTestId('clipboard-diff-status')).toBeNull();
      expect(screen.queryByTestId('clipboard-diff-tab-container')).toBeNull();
      expect(screen.getByTestId('tab-title-tab-1').textContent).toContain('notes.txt');
    });

    it('toggles Side-by-Side Split View and Diff View across two open tabs', async () => {
      let toggleSplitCb: (() => void) | undefined;
      let toggleDiffCb: (() => void) | undefined;
      (window as any).electronAPI.onToggleSplitView = vi.fn((cb: () => void) => {
        toggleSplitCb = cb;
      });
      (window as any).electronAPI.onToggleDiffView = vi.fn((cb: () => void) => {
        toggleDiffCb = cb;
      });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'left.ts',  filePath: null, content: 'const a = 1;', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'right.ts', filePath: null, content: 'const a = 2;', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/left\.ts/));

      // Top-right toolbar has split-view-toggle only (no separate diff-view-toggle)
      expect(screen.queryByTestId('diff-view-toggle')).toBeNull();

      // Enter Split View via toolbar toggle
      fireEvent.click(screen.getByTestId('split-view-toggle'));
      expect(screen.getByTestId('split-view-toggle').getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByTestId('split-diff-toolbar')).toBeTruthy();
      expect(screen.getByTestId('split-view-container')).toBeTruthy();
      expect(screen.getByTestId('split-left-pane')).toBeTruthy();
      expect(screen.getByTestId('split-right-pane')).toBeTruthy();
      expect((screen.getByTestId('secondary-tab-select') as HTMLSelectElement).value).toBe('tab-2');

      // Swap left and right tabs
      fireEvent.click(screen.getByTestId('swap-split-tabs-button'));
      expect(screen.getByTestId('split-primary-tab-label').textContent).toBe('right.ts');
      expect((screen.getByTestId('secondary-tab-select') as HTMLSelectElement).value).toBe('tab-1');

      // Switch to Diff View via Diff mode button; split-view-toggle stays active
      fireEvent.click(screen.getByTestId('diff-mode-button'));
      expect(screen.getByTestId('split-view-toggle').getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByTestId('diff-view-container')).toBeTruthy();
      expect(screen.getByTestId('mock-monaco-diff-editor')).toBeTruthy();
      expect(capturedDiffProps?.original).toBe('const a = 2;');
      expect(capturedDiffProps?.modified).toBe('const a = 1;');

      // Toggle Diff View off via menu IPC callback
      act(() => {
        toggleDiffCb?.();
      });
      expect(screen.queryByTestId('diff-view-container')).toBeNull();
      expect(screen.queryByTestId('split-diff-toolbar')).toBeNull();

      // Re-open Split View via menu IPC and close via Close button
      act(() => {
        toggleSplitCb?.();
      });
      expect(screen.getByTestId('split-view-container')).toBeTruthy();
      fireEvent.click(screen.getByTestId('close-split-diff-button'));
      expect(screen.queryByTestId('split-view-container')).toBeNull();
    });

    it('opens Split View and Diff View from the tab context menu', async () => {
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'one.txt', filePath: null, content: 'one', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'two.txt', filePath: null, content: 'two', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/two\.txt/));

      // Right-click two.txt -> Open in Split View
      fireEvent.contextMenu(screen.getByText(/two\.txt/));
      fireEvent.click(screen.getByTestId('tab-context-split-view'));
      expect(screen.getByTestId('split-view-container')).toBeTruthy();

      // Right-click two.txt -> Compare with Active Tab
      fireEvent.contextMenu(screen.getAllByText(/two\.txt/)[0]);
      fireEvent.click(screen.getByTestId('tab-context-compare-active'));
      expect(screen.getByTestId('diff-view-container')).toBeTruthy();
    });

    it('syncs edits from the Diff View modified side back to the compared tab (CR-01)', async () => {
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'one.txt', filePath: null, content: 'one', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'two.txt', filePath: '/tmp/two.txt', content: 'two', isDirty: false, eol: 'LF' },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/two.txt',
        content: 'two',
        eol: 'LF',
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/two\.txt/));

      fireEvent.click(screen.getByTestId('split-view-toggle'));
      fireEvent.click(screen.getByTestId('diff-mode-button'));
      expect(screen.getByTestId('diff-readonly-hint')).toBeTruthy();
      expect(capturedDiffProps?.options?.originalEditable).toBe(false);
      expect(typeof capturedDiffProps?.onMount).toBe('function');

      let contentListener: (() => void) | undefined;
      let modifiedValue = 'two';
      const dispose = vi.fn();
      const mockDiffEditor = {
        getModifiedEditor: () => ({
          getValue: () => modifiedValue,
          onDidChangeModelContent: (cb: () => void) => {
            contentListener = cb;
            return { dispose };
          },
        }),
      };

      act(() => {
        capturedDiffProps.onMount(mockDiffEditor);
      });
      expect(contentListener).toBeDefined();

      modifiedValue = 'two edited';
      act(() => {
        contentListener?.();
      });

      await waitFor(() => expect(capturedDiffProps?.modified).toBe('two edited'));
      // The compared tab is now dirty; the primary tab is untouched.
      expect(screen.getAllByText(/two\.txt \*/).length).toBeGreaterThan(0);
      expect(capturedDiffProps?.original).toBe('one');

      // Remounting disposes the previous listener.
      act(() => {
        capturedDiffProps.onMount(mockDiffEditor);
      });
      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it('keeps the status bar cursor in sync with the split view left editor (CR-17)', async () => {
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'one.txt', filePath: null, content: 'a\nb\nc\nd', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'two.txt', filePath: null, content: 'two', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/two\.txt/));

      fireEvent.click(screen.getByTestId('split-view-toggle'));
      expect(screen.getByTestId('split-left-pane')).toBeTruthy();
      await waitFor(() => expect(cursorPositionListener).toBeDefined());
      await waitFor(() => expect(cursorSelectionListener).toBeDefined());

      setMockCursorPosition(3, 2);
      act(() => {
        emitCursorPositionChange();
      });
      expect(screen.getByTestId('status-cursor-position').textContent).toBe('Ln 3, Col 2');
    });

    it('points Find, Go to Line and the status bar at the diff view original editor (CR-17)', async () => {
      let findCb: (() => void) | null = null;
      let goToLineCb: (() => void) | null = null;
      (window as any).electronAPI.onFind = vi.fn((cb: () => void) => { findCb = cb; });
      (window as any).electronAPI.onGoToLine = vi.fn((cb: () => void) => { goToLineCb = cb; });
      (window as any).electronAPI.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'one.txt', filePath: null, content: 'a\nb\nc\nd', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'two.txt', filePath: null, content: 'two', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/two\.txt/));
      fireEvent.click(screen.getByTestId('split-view-toggle'));
      fireEvent.click(screen.getByTestId('diff-mode-button'));
      expect(screen.getByTestId('diff-view-container')).toBeTruthy();

      let originalCursorListener: ((e: { position: { lineNumber: number; column: number } }) => void) | undefined;
      const findRun = vi.fn();
      const originalEditor = {
        getAction: vi.fn(() => ({ run: findRun })),
        getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })),
        getSelection: vi.fn(() => null),
        getModel: vi.fn(() => null),
        setPosition: vi.fn(),
        revealLineInCenter: vi.fn(),
        focus: vi.fn(),
        onDidChangeCursorPosition: vi.fn((cb: typeof originalCursorListener) => {
          originalCursorListener = cb;
          return { dispose: vi.fn() };
        }),
        onDidChangeCursorSelection: vi.fn(() => ({ dispose: vi.fn() })),
      };
      const mockDiffEditor = {
        getOriginalEditor: () => originalEditor,
        getModifiedEditor: () => ({
          getValue: () => 'two',
          onDidChangeModelContent: () => ({ dispose: vi.fn() }),
        }),
      };
      act(() => {
        capturedDiffProps.onMount(mockDiffEditor);
      });

      // Find targets the mounted diff editor, not the disposed single-view editor.
      mockEditorInstance.getAction.mockClear();
      act(() => {
        findCb!();
      });
      expect(originalEditor.getAction).toHaveBeenCalledWith('actions.find');
      expect(findRun).toHaveBeenCalled();
      expect(mockEditorInstance.getAction).not.toHaveBeenCalled();

      // Go to Line jumps in the original editor.
      act(() => {
        goToLineCb!();
      });
      fireEvent.change(screen.getByTestId('goto-line-input'), { target: { value: '3' } });
      fireEvent.click(screen.getByTestId('goto-line-submit'));
      expect(originalEditor.setPosition).toHaveBeenCalledWith({ lineNumber: 3, column: 1 });

      // Cursor moves in the original editor update the status bar.
      act(() => {
        originalCursorListener!({ position: { lineNumber: 2, column: 5 } });
      });
      expect(screen.getByTestId('status-cursor-position').textContent).toBe('Ln 2, Col 5');
    });

    const latinSession = (overrides: Record<string, unknown> = {}) => ({
      activeTabId: 'tab-1',
      tabs: [
        {
          id: 'tab-1',
          title: 'latin.txt',
          filePath: '/tmp/latin.txt',
          content: 'Price €100',
          isDirty: false,
          eol: 'LF',
          encoding: 'utf-8-bom',
          ...overrides,
        },
      ],
    });

    const chooseEncoding = async (action: 'reopen' | 'save', encoding: string) => {
      fireEvent.click(screen.getByTestId('encoding-selector-button'));
      fireEvent.click(screen.getByTestId(`encoding-action-${action}`));
      // The handlers are async (dialogs, IPC); let them settle.
      await act(async () => {
        fireEvent.click(screen.getByTestId(`encoding-option-${encoding}`));
      });
    };

    it('Save with Encoding does not touch the buffer until the save succeeds (CR-08)', async () => {
      const api = (window as any).electronAPI;
      api.loadSession.mockResolvedValue(latinSession({ content: 'Price 100' }));
      api.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/latin.txt',
        content: 'Price 100',
        eol: 'LF',
        encoding: 'utf-8-bom',
      });
      api.saveFileDialog = vi.fn().mockResolvedValue(null);
      api.confirmLossyEncoding = vi.fn();

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-8 with BOM'));

      // Cancelled save: encoding unchanged.
      await chooseEncoding('save', 'iso-8859-1');
      expect(api.saveFileDialog).toHaveBeenCalledWith('/tmp/latin.txt', 'Price 100', 'LF', 'iso-8859-1');
      expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-8 with BOM');
      // Nothing to lose, so no warning.
      expect(api.confirmLossyEncoding).not.toHaveBeenCalled();

      // Successful save: encoding switches, tab stays clean.
      api.saveFileDialog.mockResolvedValue('/tmp/latin.txt');
      await chooseEncoding('save', 'iso-8859-1');
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('ISO-8859-1'));
      expect(screen.queryByText(/latin\.txt \*/)).toBeNull();
    });

    it('warns before saving characters the encoding cannot represent (CR-08)', async () => {
      let saveFileCb: (() => Promise<void>) | undefined;
      const api = (window as any).electronAPI;
      api.onSaveFile = vi.fn((cb: () => Promise<void>) => {
        saveFileCb = cb;
      });
      api.loadSession.mockResolvedValue(latinSession());
      api.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/latin.txt',
        content: 'Price €100',
        eol: 'LF',
        encoding: 'utf-8-bom',
      });
      api.saveFileDialog = vi.fn().mockResolvedValue('/tmp/latin.txt');
      api.confirmLossyEncoding = vi.fn().mockResolvedValue(false);

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('encoding-selector-button'));

      // User cancels the warning: nothing is written, buffer and encoding unchanged.
      await chooseEncoding('save', 'iso-8859-1');
      expect(api.confirmLossyEncoding).toHaveBeenCalledWith('latin.txt', 'ISO-8859-1', 1);
      expect(api.saveFileDialog).not.toHaveBeenCalled();
      expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-8 with BOM');
      expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 10');

      // User accepts: the file is saved and the buffer reflects what was written.
      api.confirmLossyEncoding.mockResolvedValue(true);
      await chooseEncoding('save', 'iso-8859-1');
      expect(api.saveFileDialog).toHaveBeenCalledWith('/tmp/latin.txt', 'Price €100', 'LF', 'iso-8859-1');
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('ISO-8859-1'));
      expect(screen.queryByText(/latin\.txt \*/)).toBeNull();

      // A later plain save of new unrepresentable text also warns.
      api.confirmLossyEncoding.mockClear().mockResolvedValue(false);
      api.saveFileDialog.mockClear();
      act(() => {
        capturedEditorOnChange?.('Price ?100 ✓');
      });
      await act(async () => {
        await saveFileCb?.();
      });
      expect(api.confirmLossyEncoding).toHaveBeenCalledWith('latin.txt', 'ISO-8859-1', 1);
      expect(api.saveFileDialog).not.toHaveBeenCalled();
      expect(screen.getByText(/latin\.txt \*/)).toBeTruthy();
    });

    it('Reopen with Encoding re-reads the file with the chosen encoding (CR-08)', async () => {
      const api = (window as any).electronAPI;
      api.loadSession.mockResolvedValue(latinSession({ content: 'cafÃ©', encoding: 'iso-8859-1' }));
      api.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/latin.txt',
        content: 'cafÃ©',
        eol: 'LF',
        encoding: 'iso-8859-1',
      });
      api.saveFileDialog = vi.fn();

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('ISO-8859-1'));

      api.readFile.mockResolvedValue({ filePath: '/tmp/latin.txt', content: 'café', eol: 'LF', encoding: 'utf-8' });
      await chooseEncoding('reopen', 'utf-8');

      expect(api.readFile).toHaveBeenLastCalledWith('/tmp/latin.txt', { encoding: 'utf-8' });
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-8'));
      expect(screen.getByTestId('status-total-characters').textContent).toBe('Chars 4');
      expect(screen.queryByText(/latin\.txt \*/)).toBeNull();
      expect(api.saveFileDialog).not.toHaveBeenCalled();
    });

    it('Reopen with Encoding asks before discarding unsaved changes (CR-08)', async () => {
      const api = (window as any).electronAPI;
      api.loadSession.mockResolvedValue(latinSession({ content: 'my edits', isDirty: true, encoding: 'utf-8' }));
      api.readFile = vi.fn().mockResolvedValue({ filePath: '/tmp/latin.txt', content: 'disk', eol: 'LF', encoding: 'utf-16le' });
      api.confirmReopenWithEncoding = vi.fn().mockResolvedValue(false);

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('encoding-selector-button'));

      await chooseEncoding('reopen', 'utf-16le');
      expect(api.confirmReopenWithEncoding).toHaveBeenCalledWith('latin.txt', 'UTF-16 LE');
      expect(api.readFile).not.toHaveBeenCalled();
      expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-8');

      api.confirmReopenWithEncoding.mockResolvedValue(true);
      await chooseEncoding('reopen', 'utf-16le');
      expect(api.readFile).toHaveBeenCalledWith('/tmp/latin.txt', { encoding: 'utf-16le' });
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-16 LE'));
      expect(screen.queryByText(/latin\.txt \*/)).toBeNull();
    });

    it('applies the encoding reported with an external change and re-syncs the watcher (CR-09)', async () => {
      let extChangeCb: ((data: unknown) => Promise<void>) | null = null;
      const api = (window as any).electronAPI;
      api.onExternalFileChange = vi.fn((cb) => { extChangeCb = cb; });
      api.loadSession.mockResolvedValue(latinSession({ content: 'same', encoding: 'utf-8' }));
      api.readFile = vi.fn().mockResolvedValue({ filePath: '/tmp/latin.txt', content: 'same', eol: 'LF', encoding: 'utf-8' });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-8'));
      await waitFor(() => expect(extChangeCb).not.toBeNull());
      expect(api.syncWatchedFiles).toHaveBeenLastCalledWith([{ filePath: '/tmp/latin.txt', encoding: 'utf-8' }]);

      // Same text, but the file was re-saved as UTF-16 LE by another program.
      await act(async () => {
        await extChangeCb!({ filePath: '/tmp/latin.txt', content: 'same', eol: 'LF', encoding: 'utf-16le' });
      });
      await waitFor(() => expect(screen.getByTestId('encoding-selector-button').textContent).toBe('UTF-16 LE'));
      expect(api.confirmReloadExternalChange).not.toHaveBeenCalled();
      expect(screen.queryByText(/latin\.txt \*/)).toBeNull();
      await waitFor(() =>
        expect(api.syncWatchedFiles).toHaveBeenLastCalledWith([{ filePath: '/tmp/latin.txt', encoding: 'utf-16le' }]),
      );
    });
  });

  describe('close active tab from the menu in split view (CR-10)', () => {
    it('reassigns the secondary pane when Cmd/Ctrl+W closes it', async () => {
      let closeTabCb: (() => void) | undefined;
      let reopenCb: (() => void) | undefined;
      const api = (window as any).electronAPI;
      api.onCloseTab = vi.fn((cb: () => void) => { closeTabCb = cb; });
      api.onReopenClosedTab = vi.fn((cb: () => void) => { reopenCb = cb; });
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'one.txt', filePath: null, content: 'one', isDirty: false, eol: 'LF' },
          { id: 'tab-2', title: 'two.txt', filePath: null, content: 'two', isDirty: false, eol: 'LF' },
          { id: 'tab-3', title: 'three.txt', filePath: null, content: 'three', isDirty: false, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/three\.txt/));

      fireEvent.click(screen.getByTestId('split-view-toggle'));
      const select = () => screen.getByTestId('secondary-tab-select') as HTMLSelectElement;
      fireEvent.change(select(), { target: { value: 'tab-3' } });
      expect(select().value).toBe('tab-3');

      // Activate the secondary tab, then close it with the menu shortcut.
      const tabThree = screen.getAllByText(/three\.txt/)
        .map(el => el.closest('div[draggable]'))
        .find(Boolean) as HTMLElement;
      fireEvent.click(tabThree);
      await act(async () => {
        closeTabCb?.();
      });
      await waitFor(() => expect(screen.queryAllByText(/three\.txt/).length).toBe(0));
      expect(select().value).toBe('tab-1');

      // Reopening the closed tab must not pull it back into the secondary pane.
      await act(async () => {
        reopenCb?.();
      });
      await waitFor(() => expect(screen.getAllByText(/three\.txt/).length).toBeGreaterThan(0));
      expect(select().value).toBe('tab-1');
    });
  });

  describe('CSV Grid Editor integration', () => {
    it('opens .csv tabs in the interactive grid editor and toggles between Grid View and Raw Text', async () => {
      const api = (window as any).electronAPI;
      api.loadSession.mockResolvedValue({
        activeTabId: 'csv-1',
        tabs: [
          {
            id: 'csv-1',
            title: 'users.csv',
            filePath: '/tmp/users.csv',
            content: 'Name,Role\nAlice,Admin\nBob,User',
            isDirty: false,
            eol: 'LF',
          },
        ],
      });
      api.readFile = vi.fn().mockResolvedValue({
        filePath: '/tmp/users.csv',
        content: 'Name,Role\nAlice,Admin\nBob,User',
        eol: 'LF',
        encoding: 'utf-8',
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(screen.getByTestId('csv-grid-editor')).toBeTruthy());

      // Edit cell in grid and verify tab becomes dirty
      fireEvent.change(screen.getByTestId('csv-cell-1-1'), { target: { value: 'Owner' } });
      expect(screen.getByText(/users\.csv \*/)).toBeTruthy();

      // Switch to Raw Text view and back to Grid View
      fireEvent.click(screen.getByTestId('csv-switch-to-text-button'));
      expect(screen.getByTestId('csv-raw-text-banner')).toBeTruthy();

      fireEvent.click(screen.getByTestId('csv-switch-to-grid-button'));
      expect(screen.getByTestId('csv-grid-editor')).toBeTruthy();
      expect((screen.getByTestId('csv-cell-1-1') as HTMLInputElement).value).toBe('Owner');
    });
  });

  describe('File Explorer Sidebar integration', () => {
    describe('sidebar panel visibility (View → Panels)', () => {
      const ALL_VISIBLE = { openEditors: true, favorites: true, sourceControl: true, folderTree: true };
      let togglePanelCb: ((id: unknown) => void) | undefined;
      let showAllCb: (() => void) | undefined;

      const setupApi = (settings: Record<string, unknown>) => {
        const api = (window as any).electronAPI;
        togglePanelCb = undefined;
        showAllCb = undefined;
        api.loadSettings = vi.fn().mockResolvedValue(settings);
        api.saveSettings = vi.fn().mockResolvedValue(true);
        api.setSidebarPanelVisibility = vi.fn().mockResolvedValue(undefined);
        api.readDirectory = vi.fn(async (dirPath: string) => ({ ok: true, dirPath, name: 'proj', entries: [] }));
        api.onToggleSidebarPanel = vi.fn((cb: (id: unknown) => void) => {
          togglePanelCb = cb;
        });
        api.onShowAllSidebarPanels = vi.fn((cb: () => void) => {
          showAllCb = cb;
        });
        return api;
      };

      it('restores persisted visibility, reports it to main, and hides/shows panels from the menu', async () => {
        const api = setupApi({
          explorerVisible: true,
          explorerFolderPath: '/workspace/proj',
          sidebarPanels: { favorites: false },
        });
        render(<ThemeProvider><App /></ThemeProvider>);

        await waitFor(() => screen.getByTestId('explorer-folder-section'));
        expect(screen.queryByTestId('explorer-favorites-section')).toBeNull();
        expect(screen.getByTestId('explorer-open-editors-section')).toBeTruthy();
        // Main only ever hears the persisted state (never the defaults first).
        await waitFor(() => expect(api.setSidebarPanelVisibility).toHaveBeenCalled());
        expect(api.setSidebarPanelVisibility.mock.calls[0][0]).toEqual({ ...ALL_VISIBLE, favorites: false });

        act(() => togglePanelCb!('openEditors'));
        await waitFor(() => expect(screen.queryByTestId('explorer-open-editors-section')).toBeNull());
        const hiddenTwo = { ...ALL_VISIBLE, favorites: false, openEditors: false };
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith(hiddenTwo);
        expect(api.saveSettings).toHaveBeenCalledWith({ sidebarPanels: hiddenTwo });

        // Unknown ids from the menu are ignored.
        const callsBefore = api.setSidebarPanelVisibility.mock.calls.length;
        act(() => togglePanelCb!('bogus'));
        expect(api.setSidebarPanelVisibility.mock.calls.length).toBe(callsBefore);

        // Hiding every remaining panel hides the whole sidebar area.
        act(() => togglePanelCb!('sourceControl'));
        act(() => togglePanelCb!('folderTree'));
        await waitFor(() => expect(screen.queryByTestId('file-explorer-sidebar')).toBeNull());
        expect(screen.getByTestId('explorer-toggle').getAttribute('aria-pressed')).toBe('false');
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith({
          openEditors: false,
          favorites: false,
          sourceControl: false,
          folderTree: false,
        });

        // Show All Panels brings everything back.
        act(() => showAllCb!());
        await waitFor(() => screen.getByTestId('explorer-favorites-section'));
        expect(screen.getByTestId('explorer-open-editors-section')).toBeTruthy();
        expect(screen.getByTestId('explorer-folder-section')).toBeTruthy();
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith(ALL_VISIBLE);
      });

      it('restores every panel when the File Explorer is toggled on while all panels are hidden', async () => {
        const api = setupApi({
          explorerVisible: true,
          sidebarPanels: { openEditors: false, favorites: false, sourceControl: false, folderTree: false },
        });
        render(<ThemeProvider><App /></ThemeProvider>);
        await waitFor(() => expect(api.setSidebarPanelVisibility).toHaveBeenCalled());
        expect(screen.queryByTestId('file-explorer-sidebar')).toBeNull();

        fireEvent.click(screen.getByTestId('explorer-toggle'));
        await waitFor(() => screen.getByTestId('file-explorer-sidebar'));
        expect(screen.getByTestId('explorer-open-editors-section')).toBeTruthy();
        expect(screen.getByTestId('explorer-favorites-section')).toBeTruthy();
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith(ALL_VISIBLE);

        // Toggling again simply closes it, keeping the panels visible.
        fireEvent.click(screen.getByTestId('explorer-toggle'));
        await waitFor(() => expect(screen.queryByTestId('file-explorer-sidebar')).toBeNull());
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith(ALL_VISIBLE);
      });

      it('opens a closed sidebar when a panel is shown from the menu', async () => {
        setupApi({ explorerVisible: false, sidebarPanels: { favorites: false } });
        render(<ThemeProvider><App /></ThemeProvider>);
        await waitFor(() => expect(togglePanelCb).toBeDefined());
        await waitFor(() => expect((window as any).electronAPI.setSidebarPanelVisibility).toHaveBeenCalled());
        expect(screen.queryByTestId('file-explorer-sidebar')).toBeNull();

        act(() => togglePanelCb!('favorites'));
        await waitFor(() => screen.getByTestId('explorer-favorites-section'));
      });

      it('hides a panel from its header context menu through the same state as View → Panels', async () => {
        const api = setupApi({ explorerVisible: true, explorerFolderPath: '/workspace/proj' });
        render(<ThemeProvider><App /></ThemeProvider>);
        await waitFor(() => screen.getByTestId('explorer-folder-section'));
        await waitFor(() => expect(api.setSidebarPanelVisibility).toHaveBeenCalled());

        fireEvent.contextMenu(screen.getByTestId('explorer-open-editors-header'));
        fireEvent.click(screen.getByTestId('explorer-context-hide-panel'));
        await waitFor(() => expect(screen.queryByTestId('explorer-open-editors-section')).toBeNull());
        const hidden = { ...ALL_VISIBLE, openEditors: false };
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith(hidden);
        expect(api.saveSettings).toHaveBeenCalledWith({ sidebarPanels: hidden });

        // The Folder Tree header keeps its folder menu and gains "Hide Folder Tree".
        fireEvent.contextMenu(screen.getByTestId('explorer-root-folder-header'));
        expect(screen.getByTestId('explorer-context-new-file')).toBeTruthy();
        fireEvent.click(screen.getByTestId('explorer-context-hide-panel'));
        await waitFor(() => expect(screen.queryByTestId('explorer-folder-section')).toBeNull());
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith({ ...hidden, folderTree: false });

        // View → Panels can show it again.
        act(() => togglePanelCb!('openEditors'));
        await waitFor(() => screen.getByTestId('explorer-open-editors-section'));
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith({ ...ALL_VISIBLE, folderTree: false });
      });

      it('makes a hidden folder tree visible when a folder is opened', async () => {
        let folderCb: ((dirPath: string) => void) | undefined;
        const api = setupApi({ explorerVisible: true, sidebarPanels: { folderTree: false } });
        api.onOpenFolderFromArgs = vi.fn((cb: (dirPath: string) => void) => {
          folderCb = cb;
        });
        render(<ThemeProvider><App /></ThemeProvider>);
        await waitFor(() => expect(api.setSidebarPanelVisibility).toHaveBeenCalled());
        expect(screen.queryByTestId('explorer-no-folder')).toBeNull();

        await act(async () => {
          folderCb!('/workspace/proj');
        });
        await waitFor(() => screen.getByTestId('explorer-folder-section'));
        expect(api.setSidebarPanelVisibility).toHaveBeenLastCalledWith(ALL_VISIBLE);
      });

      it('records recent folders on favorite clicks, but not on startup restore or go-up navigation', async () => {
        const api = setupApi({
          explorerVisible: true,
          explorerFolderPath: '/workspace/proj',
          favoriteFolders: ['/workspace/fav-dir'],
        });
        api.addRecentFolder = vi.fn().mockResolvedValue(undefined);

        render(<ThemeProvider><App /></ThemeProvider>);
        await waitFor(() => screen.getByTestId('explorer-favorite-item-fav-dir'));

        // Restoring explorerFolderPath at startup must not record a recent folder.
        expect(api.addRecentFolder).not.toHaveBeenCalled();

        // Clicking Go Up changes root without recording a recent folder.
        fireEvent.click(screen.getByTestId('explorer-parent-folder-btn'));
        expect(api.addRecentFolder).not.toHaveBeenCalled();

        // Clicking a favorite folder explicitly records it in recent folders.
        fireEvent.click(screen.getByTestId('explorer-favorite-item-fav-dir'));
        expect(api.addRecentFolder).toHaveBeenCalledTimes(1);
        expect(api.addRecentFolder).toHaveBeenCalledWith('/workspace/fav-dir');
      });
    });

    it('toggles File Explorer from the toolbar and View menu, opens a tab folder from the tab context menu, and opens files on click', async () => {
      let toggleExplorerCb: (() => void) | undefined;
      const api = (window as any).electronAPI;
      api.onToggleExplorer = vi.fn((cb: () => void) => {
        toggleExplorerCb = cb;
      });
      api.readDirectory = vi.fn(async (dirPath: string) => ({
        ok: true,
        dirPath,
        name: 'samples',
        entries: [
          { name: 'sample.cs', path: '/workspace/samples/sample.cs', isDirectory: false },
          { name: 'sample.py', path: '/workspace/samples/sample.py', isDirectory: false },
          { name: 'sample.sql', path: '/workspace/samples/sample.sql', isDirectory: false },
        ],
      }));
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: filePath.endsWith('.py')
          ? 'print("hi")'
          : filePath.endsWith('.sql')
          ? 'SELECT 1;'
          : 'class Program {}',
        eol: 'LF',
        encoding: 'utf-8',
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          {
            id: 'tab-1',
            title: 'sample.cs',
            filePath: '/workspace/samples/sample.cs',
            content: 'class Program {}',
            isDirty: false,
            eol: 'LF',
          },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/sample\.cs/));

      // Initially hidden
      expect(screen.queryByTestId('file-explorer-sidebar')).toBeNull();

      // Toggle on via View -> Toggle File Explorer menu IPC
      act(() => {
        toggleExplorerCb?.();
      });
      const explorerSidebar = screen.getByTestId('file-explorer-sidebar');
      const workspaceRow = screen.getByTestId('workspace-row');
      const editorColumn = screen.getByTestId('editor-column');
      const tabBar = screen.getByTestId('tab-bar');
      expect(explorerSidebar).toBeTruthy();
      // VS Code layout: Explorer sidebar is a sibling of the editor column (not below the tab bar),
      // and the tab bar lives inside the editor column to the right of the Explorer.
      expect(workspaceRow.firstElementChild).toBe(explorerSidebar);
      expect(workspaceRow.contains(editorColumn)).toBe(true);
      expect(editorColumn.contains(tabBar)).toBe(true);
      expect(explorerSidebar.contains(tabBar)).toBe(false);

      // Toggle off via toolbar button
      fireEvent.click(screen.getByTestId('explorer-toggle'));
      expect(screen.queryByTestId('file-explorer-sidebar')).toBeNull();

      // Right-click tab -> "Open Folder in File Explorer"
      fireEvent.contextMenu(screen.getByText(/sample\.cs/));
      fireEvent.click(screen.getByTestId('tab-context-open-folder-in-explorer'));

      await waitFor(() => {
        expect(screen.getByTestId('file-explorer-sidebar')).toBeTruthy();
        expect(screen.getByTestId('explorer-file-sample.py')).toBeTruthy();
      });

      // Single-clicking sample.py opens it as an italic preview tab
      fireEvent.click(screen.getByTestId('explorer-file-sample.py'));
      await waitFor(() => {
        expect(screen.getAllByText(/sample\.py/).length).toBeGreaterThan(0);
      });
      const previewTitle = screen.getAllByText(/sample\.py/).find(
        el => el.getAttribute('data-testid')?.startsWith('tab-title-'),
      ) as HTMLElement;
      expect(previewTitle.style.fontStyle).toBe('italic');

      // Single-clicking sample.sql replaces the unpinned sample.py preview tab
      fireEvent.click(screen.getByTestId('explorer-file-sample.sql'));
      await waitFor(() => {
        const sqlTitle = screen.getAllByText(/sample\.sql/).find(
          el => el.getAttribute('data-testid')?.startsWith('tab-title-'),
        ) as HTMLElement;
        expect(sqlTitle).toBeTruthy();
        expect(sqlTitle.style.fontStyle).toBe('italic');
      });
      expect(
        screen.queryAllByText(/sample\.py/).filter(el => el.getAttribute('data-testid')?.startsWith('tab-title-')).length,
      ).toBe(0);

      // Double-clicking the preview tab pins it (title becomes non-italic)
      const sqlTabTitle = screen.getAllByText(/sample\.sql/).find(
        el => el.getAttribute('data-testid')?.startsWith('tab-title-'),
      ) as HTMLElement;
      fireEvent.doubleClick(sqlTabTitle);
      expect(sqlTabTitle.style.fontStyle).toBe('normal');

      // Now single-clicking sample.py keeps sample.sql open and adds sample.py as a new preview tab
      fireEvent.click(screen.getByTestId('explorer-file-sample.py'));
      await waitFor(() => {
        expect(
          screen.getAllByText(/sample\.py/).some(el => el.getAttribute('data-testid')?.startsWith('tab-title-')),
        ).toBe(true);
      });
      expect(
        screen.getAllByText(/sample\.sql/).some(el => el.getAttribute('data-testid')?.startsWith('tab-title-')),
      ).toBe(true);
    });

    it('opens a Markdown file as a pinned tab and shows its preview popup from the Explorer context menu', async () => {
      const api = (window as any).electronAPI;
      api.openMarkdownPreview = vi.fn().mockResolvedValue(true);
      api.updateMarkdownPreview = vi.fn().mockResolvedValue(undefined);
      api.closeMarkdownPreview = vi.fn().mockResolvedValue(undefined);
      api.readDirectory = vi.fn(async (dirPath: string) => ({
        ok: true,
        dirPath,
        name: 'docs',
        entries: [{ name: 'notes.md', path: '/workspace/docs/notes.md', isDirectory: false }],
      }));
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: '# Notes',
        eol: 'LF',
        encoding: 'utf-8',
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'a.txt', filePath: '/workspace/docs/a.txt', content: '', isDirty: false, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/a\.txt/));
      fireEvent.contextMenu(screen.getByText(/a\.txt/));
      fireEvent.click(screen.getByTestId('tab-context-open-folder-in-explorer'));
      await waitFor(() => expect(screen.getByTestId('explorer-file-notes.md')).toBeTruthy());

      fireEvent.contextMenu(screen.getByTestId('explorer-file-notes.md'));
      fireEvent.click(screen.getByTestId('explorer-context-open-preview'));

      await waitFor(() => expect(api.openMarkdownPreview).toHaveBeenCalledTimes(1));
      expect(api.openMarkdownPreview).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'notes.md', filePath: '/workspace/docs/notes.md', content: '# Notes' }),
      );
      const notesTitle = screen.getAllByText(/notes\.md/).find(
        el => el.getAttribute('data-testid')?.startsWith('tab-title-'),
      ) as HTMLElement;
      expect(notesTitle.style.fontStyle).toBe('normal');
    });
  });

  describe('Markdown Preview popup integration', () => {
    it('shows the Preview button and context menu option for Markdown tabs and syncs live updates', async () => {
      const api = (window as any).electronAPI;
      let markdownMenuCb: (() => void) | undefined;
      let previewVisibilityCb: ((openTabIds: string[]) => void) | undefined;
      api.onMarkdownPreview = vi.fn((cb: () => void) => {
        markdownMenuCb = cb;
      });
      api.onMarkdownPreviewVisibilityChanged = vi.fn((cb: (openTabIds: string[]) => void) => {
        previewVisibilityCb = cb;
      });
      api.openMarkdownPreview = vi.fn().mockResolvedValue(true);
      api.closeMarkdownPreview = vi.fn().mockResolvedValue(undefined);
      api.updateMarkdownPreview = vi.fn().mockResolvedValue(undefined);
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: filePath.endsWith('.md') ? '# Initial Doc' : 'console.log(1);',
        eol: 'LF',
        encoding: 'utf-8',
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-md',
        tabs: [
          {
            id: 'tab-md',
            title: 'README.md',
            filePath: '/workspace/README.md',
            content: '# Initial Doc',
            isDirty: false,
            eol: 'LF',
          },
          {
            id: 'tab-js',
            title: 'index.js',
            filePath: '/workspace/index.js',
            content: 'console.log(1);',
            isDirty: false,
            eol: 'LF',
          },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/README\.md/));

      // Preview button is a plain "open" action with no on/off state
      const previewBtn = screen.getByTestId('markdown-preview-button');
      expect(previewBtn.getAttribute('aria-pressed')).toBeNull();
      expect(previewBtn.getAttribute('aria-label')).toBe('Open Markdown Preview');

      fireEvent.click(previewBtn);
      expect(api.openMarkdownPreview).toHaveBeenCalledWith({
        tabId: 'tab-md',
        title: 'README.md',
        filePath: '/workspace/README.md',
        content: '# Initial Doc',
        theme: 'dark',
      });

      // Clicking again only asks main to open/focus this tab's preview; it never closes it
      fireEvent.click(previewBtn);
      await waitFor(() => expect(api.openMarkdownPreview).toHaveBeenCalledTimes(2));
      expect(api.closeMarkdownPreview).not.toHaveBeenCalled();
      expect(previewBtn.getAttribute('aria-label')).toBe('Open Markdown Preview');

      // Editing the markdown content sends a live update to that tab's preview popup
      act(() => {
        capturedEditorOnChange?.('# Updated Live Content');
      });
      await waitFor(() => {
        expect(api.updateMarkdownPreview).toHaveBeenCalledWith({
          tabId: 'tab-md',
          title: 'README.md',
          filePath: '/workspace/README.md',
          content: '# Updated Live Content',
          theme: 'dark',
        });
      });

      // Right-clicking README.md shows "Open Markdown Preview" in the tab context menu
      fireEvent.contextMenu(screen.getByText(/README\.md/));
      const contextItem = screen.getByTestId('tab-context-markdown-preview');
      expect(contextItem).toBeTruthy();
      fireEvent.click(contextItem);
      expect(api.openMarkdownPreview).toHaveBeenLastCalledWith({
        tabId: 'tab-md',
        title: 'README.md',
        filePath: '/workspace/README.md',
        content: '# Updated Live Content',
        theme: 'dark',
      });

      // Triggering via View -> Open Markdown Preview menu IPC also opens/focuses the preview
      act(() => {
        markdownMenuCb?.();
      });
      expect(api.openMarkdownPreview).toHaveBeenCalledTimes(4);

      // Switching to a non-Markdown tab hides the toolbar Preview button and does
      // not retarget README.md's preview to the newly active tab
      act(() => {
        previewVisibilityCb?.(['tab-md']);
      });
      fireEvent.click(screen.getByText(/index\.js/));
      expect(screen.queryByTestId('markdown-preview-button')).toBeNull();
      await new Promise(resolve => setTimeout(resolve, 120));
      expect(api.updateMarkdownPreview).not.toHaveBeenCalledWith(
        expect.objectContaining({ tabId: 'tab-js' }),
      );
    });

    it('opens a separate preview per tab, updates each independently, and closes a preview with its tab', async () => {
      const api = (window as any).electronAPI;
      let closeTabCb: (() => void) | undefined;
      api.onCloseTab = vi.fn((cb: () => void) => {
        closeTabCb = cb;
      });
      api.openMarkdownPreview = vi.fn().mockResolvedValue(true);
      api.updateMarkdownPreview = vi.fn().mockResolvedValue(undefined);
      api.closeMarkdownPreview = vi.fn().mockResolvedValue(undefined);
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-a',
        tabs: [
          { id: 'tab-a', title: 'a.md', filePath: null, content: '# A', isDirty: true, eol: 'LF' },
          { id: 'tab-b', title: 'b.md', filePath: null, content: '# B', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/a\.md/));

      fireEvent.click(screen.getByTestId('markdown-preview-button'));
      await waitFor(() => expect(api.openMarkdownPreview).toHaveBeenCalledTimes(1));

      // Switching to b.md and clicking Preview opens a second preview for b.md
      fireEvent.click(screen.getByText(/b\.md/));
      await waitFor(() => expect(screen.getByTestId('markdown-preview-button')).toBeTruthy());
      fireEvent.click(screen.getByTestId('markdown-preview-button'));
      await waitFor(() => expect(api.openMarkdownPreview).toHaveBeenCalledTimes(2));
      expect(api.openMarkdownPreview).toHaveBeenNthCalledWith(1, expect.objectContaining({ tabId: 'tab-a', content: '# A' }));
      expect(api.openMarkdownPreview).toHaveBeenNthCalledWith(2, expect.objectContaining({ tabId: 'tab-b', content: '# B' }));

      // Editing b.md updates only b.md's preview
      act(() => {
        capturedEditorOnChange?.('# B edited');
      });
      await waitFor(() =>
        expect(api.updateMarkdownPreview).toHaveBeenCalledWith(
          expect.objectContaining({ tabId: 'tab-b', content: '# B edited' }),
        ),
      );
      expect(api.updateMarkdownPreview).not.toHaveBeenCalledWith(expect.objectContaining({ tabId: 'tab-a' }));

      // Closing b.md closes its preview; a.md's preview stays open
      api.confirmUnsavedChanges = vi.fn().mockResolvedValue('dont-save');
      await act(async () => {
        closeTabCb?.();
      });
      await waitFor(() => expect(api.closeMarkdownPreview).toHaveBeenCalledWith('tab-b'));
      expect(api.closeMarkdownPreview).not.toHaveBeenCalledWith('tab-a');
    });
    it('shows the Preview button and context menu option for .html and .htm tabs and syncs live updates', async () => {
      const api = (window as any).electronAPI;
      api.openMarkdownPreview = vi.fn().mockResolvedValue(true);
      api.updateMarkdownPreview = vi.fn().mockResolvedValue(undefined);
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: '<h1>Hello HTM</h1>',
        eol: 'LF',
        encoding: 'utf-8',
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-htm',
        tabs: [
          {
            id: 'tab-htm',
            title: 'page.htm',
            filePath: '/workspace/page.htm',
            content: '<h1>Hello HTM</h1>',
            isDirty: false,
            eol: 'LF',
          },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/page\.htm/));

      const previewBtn = screen.getByTestId('markdown-preview-button');
      expect(previewBtn.getAttribute('aria-label')).toBe('Open HTML Preview');

      fireEvent.click(previewBtn);
      expect(api.openMarkdownPreview).toHaveBeenCalledWith({
        tabId: 'tab-htm',
        title: 'page.htm',
        filePath: '/workspace/page.htm',
        content: '<h1>Hello HTM</h1>',
        theme: 'dark',
        mode: 'html',
      });

      // Editing the HTML content sends a live update with mode: 'html'
      act(() => {
        capturedEditorOnChange?.('<h1>Updated HTM</h1>');
      });
      await waitFor(() => {
        expect(api.updateMarkdownPreview).toHaveBeenCalledWith({
          tabId: 'tab-htm',
          title: 'page.htm',
          filePath: '/workspace/page.htm',
          content: '<h1>Updated HTM</h1>',
          theme: 'dark',
          mode: 'html',
        });
      });

      // Right-clicking page.htm shows "Open HTML Preview" in the tab context menu
      fireEvent.contextMenu(screen.getByText(/page\.htm/));
      const contextItem = screen.getByTestId('tab-context-markdown-preview');
      expect(contextItem.textContent).toContain('Open HTML Preview');
    });

    it('"Preview only" shows the rendered preview instead of the text editor for all Markdown/HTML tabs', async () => {
      const api = (window as any).electronAPI;
      let findCb: (() => void) | undefined;
      api.onFind = vi.fn((cb: () => void) => {
        findCb = cb;
      });
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: filePath.endsWith('README.md')
          ? '# Hello Preview'
          : filePath.endsWith('guide.md')
            ? '# Guide'
            : 'console.log(1);',
        eol: 'LF',
        encoding: 'utf-8',
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-md',
        tabs: [
          { id: 'tab-md', title: 'README.md', filePath: '/workspace/README.md', content: '# Hello Preview', isDirty: false, eol: 'LF' },
          { id: 'tab-js', title: 'index.js', filePath: '/workspace/index.js', content: 'console.log(1);', isDirty: false, eol: 'LF' },
          { id: 'tab-guide', title: 'guide.md', filePath: '/workspace/guide.md', content: '# Guide', isDirty: false, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByText(/README\.md/));

      expect(screen.queryByTestId('inline-markdown-preview')).toBeNull();
      const checkbox = screen.getByTestId('preview-only-checkbox') as HTMLInputElement;
      expect(checkbox.checked).toBe(false);

      fireEvent.click(checkbox);
      expect((screen.getByTestId('preview-only-checkbox') as HTMLInputElement).checked).toBe(true);
      const inline = screen.getByTestId('inline-markdown-preview');
      expect(inline.querySelector('h1')?.textContent).toBe('Hello Preview');
      // Popup-only controls are not shown inline
      expect(screen.queryByTestId('markdown-preview-pin-toggle')).toBeNull();
      // The popup Preview button is redundant while the inline preview is shown
      expect(screen.queryByTestId('markdown-preview-button')).toBeNull();

      // Menu Find searches the preview instead of the hidden Monaco editor
      act(() => {
        findCb?.();
      });
      await waitFor(() => expect(screen.getByTestId('preview-find-input')).toBeTruthy());
      expect(mockEditorInstance.getAction).not.toHaveBeenCalledWith('actions.find');

      // The setting applies to every Markdown/HTML tab; other tabs show no toggle and the normal editor
      fireEvent.click(screen.getByText(/index\.js/));
      expect(screen.queryByTestId('preview-only-toggle')).toBeNull();
      expect(screen.queryByTestId('inline-markdown-preview')).toBeNull();

      fireEvent.click(screen.getByText(/guide\.md/));
      expect((screen.getByTestId('preview-only-checkbox') as HTMLInputElement).checked).toBe(true);
      expect(screen.getByTestId('inline-markdown-preview').querySelector('h1')?.textContent).toBe('Guide');

      fireEvent.click(screen.getByText(/README\.md/));
      expect(screen.getByTestId('inline-markdown-preview').querySelector('h1')?.textContent).toBe('Hello Preview');
      fireEvent.click(screen.getByTestId('preview-only-checkbox'));
      expect(screen.queryByTestId('inline-markdown-preview')).toBeNull();
      expect(screen.getByTestId('markdown-preview-button')).toBeTruthy();
      fireEvent.click(screen.getByText(/guide\.md/));
      expect(screen.queryByTestId('inline-markdown-preview')).toBeNull();
    });
  });

  describe('Image Viewer and SVG Preview / Code View', () => {
    it('renders raster images in ImageViewer with zoom controls and status bar metadata', async () => {
      const api = (window as any).electronAPI;
      let externalChangeCb: ((data: any) => void) | null = null;
      api.onExternalFileChange = vi.fn((cb: (data: any) => void) => {
        externalChangeCb = cb;
      });
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: '',
        eol: 'LF',
        encoding: 'utf-8',
        byteSize: 4096,
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-png',
        tabs: [
          {
            id: 'tab-png',
            title: 'screenshot.png',
            filePath: '/workspace/screenshot.png',
            content: '',
            isDirty: false,
            eol: 'LF',
          },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(screen.getByTestId('image-viewer')).toBeTruthy());

      expect(screen.getByTestId('image-format-badge').textContent).toBe('PNG');
      expect(screen.getByTestId('status-image-format').textContent).toBe('PNG Image');
      expect(screen.getByTestId('status-image-zoom').textContent).toBe('Zoom: Fit');
      expect(screen.queryByTestId('monaco-editor-mock')).toBeNull();

      // Zoom in updates both toolbar and status bar zoom indicator
      fireEvent.click(screen.getByTestId('image-zoom-in'));
      expect(screen.getByTestId('image-zoom-level').textContent).toBe('125%');
      await waitFor(() => {
        expect(screen.getByTestId('status-image-zoom').textContent).toBe('Zoom: 125%');
      });

      // External file change increments reloadToken (appends ?v=1 to asset URL)
      const img = screen.getByTestId('image-viewer-img') as HTMLImageElement;
      expect(img.getAttribute('src')).toBe('awapi-asset://local/workspace/screenshot.png');
      act(() => {
        externalChangeCb?.({
          filePath: '/workspace/screenshot.png',
          content: '',
          eol: 'LF',
          encoding: 'utf-8',
        });
      });
      expect(img.getAttribute('src')).toBe('awapi-asset://local/workspace/screenshot.png?v=1');
    });

    it('opens SVG files in Image Preview by default and toggles to XML Code View and back', async () => {
      const api = (window as any).electronAPI;
      const svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="24"/></svg>';
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: svgMarkup,
        eol: 'LF',
        encoding: 'utf-8',
        byteSize: svgMarkup.length,
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-svg',
        tabs: [
          {
            id: 'tab-svg',
            title: 'logo.svg',
            filePath: '/workspace/logo.svg',
            content: svgMarkup,
            isDirty: false,
            eol: 'LF',
          },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(screen.getByTestId('image-viewer')).toBeTruthy());
      expect(screen.getByTestId('image-format-badge').textContent).toBe('SVG');

      // Switch to XML Code View
      fireEvent.click(screen.getByTestId('svg-switch-to-code-button'));
      expect(screen.getByTestId('svg-code-view-banner')).toBeTruthy();
      expect(screen.queryByTestId('image-viewer')).toBeNull();
      expect(typeof capturedEditorOnChange).toBe('function');

      // Edit SVG XML in Code View and switch back to Image Preview
      const updatedSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128"/></svg>';
      act(() => {
        capturedEditorOnChange?.(updatedSvg);
      });
      fireEvent.click(screen.getByTestId('svg-switch-to-preview-button'));
      expect(screen.getByTestId('image-viewer')).toBeTruthy();
      const img = screen.getByTestId('image-viewer-img') as HTMLImageElement;
      expect(decodeURIComponent(img.getAttribute('src')!.replace('data:image/svg+xml;utf8,', ''))).toBe(updatedSvg);
    });
  });

  describe('Editor preferences (UX-01)', () => {
    it('applies loaded preferences and live broadcasts to single, split, and diff editors and persists toolbar toggles', async () => {
      let broadcastCb: ((prefs: any) => void) | undefined;
      const api = (window as any).electronAPI;
      const loadedPrefs = {
        fontFamily: 'JetBrains Mono',
        fontSize: 17,
        tabSize: 2,
        insertSpaces: false,
        wordWrap: false,
        minimap: false,
        lineNumbers: 'relative',
        renderWhitespace: 'boundary',
      };
      api.loadSettings.mockResolvedValue({
        sessionDir: null,
        editorPreferences: loadedPrefs,
      });
      api.setEditorPreferences = vi.fn().mockImplementation(async (patch: Record<string, unknown>) => ({
        ...loadedPrefs,
        ...patch,
      }));
      api.onEditorPreferencesChanged = vi.fn((cb: (prefs: any) => void) => {
        broadcastCb = cb;
        return () => {};
      });
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'one.ts', filePath: null, content: 'const a = 1;', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'two.ts', filePath: null, content: 'const b = 2;', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(capturedEditorPropsList.at(-1)?.options?.fontSize).toBe(17));

      // Single editor reflects all loaded preferences.
      expect(capturedEditorPropsList.at(-1)?.options).toMatchObject({
        fontFamily: 'JetBrains Mono',
        fontSize: 17,
        tabSize: 2,
        insertSpaces: false,
        wordWrap: 'off',
        minimap: { enabled: false },
        lineNumbers: 'relative',
        renderWhitespace: 'boundary',
        renderControlCharacters: true,
      });
      await waitFor(() =>
        expect(mockModelUpdateOptions).toHaveBeenCalledWith({ tabSize: 2, insertSpaces: false }),
      );

      // Toolbar wrap toggle persists via setEditorPreferences.
      fireEvent.click(screen.getByTestId('word-wrap-toggle'));
      expect(api.setEditorPreferences).toHaveBeenCalledWith({ wordWrap: true });

      // Switch to Split View and verify both panes reflect initial minimap: false,
      // then receive live broadcast updates including minimap: true.
      capturedEditorPropsList = [];
      fireEvent.click(screen.getByTestId('split-view-toggle'));
      await waitFor(() => expect(screen.getByTestId('split-view-container')).toBeTruthy());

      const initialTwoSplit = capturedEditorPropsList.slice(-2);
      expect(initialTwoSplit).toHaveLength(2);
      for (const pane of initialTwoSplit) {
        expect(pane.options).toMatchObject({
          minimap: { enabled: false },
        });
      }

      act(() => {
        broadcastCb?.({
          fontFamily: 'Fira Code',
          fontSize: 19,
          tabSize: 8,
          insertSpaces: true,
          wordWrap: false,
          minimap: true,
          lineNumbers: 'off',
          renderWhitespace: 'all',
        });
      });

      const lastTwoSplit = capturedEditorPropsList.slice(-2);
      expect(lastTwoSplit).toHaveLength(2);
      for (const pane of lastTwoSplit) {
        expect(pane.options).toMatchObject({
          fontFamily: 'Fira Code',
          fontSize: 19,
          tabSize: 8,
          insertSpaces: true,
          wordWrap: 'off',
          minimap: { enabled: true },
          lineNumbers: 'off',
          renderWhitespace: 'all',
        });
      }

      // Switch to Diff View and verify DiffEditor receives the same live preferences.
      fireEvent.click(screen.getByTestId('diff-mode-button'));
      await waitFor(() => expect(screen.getByTestId('diff-view-container')).toBeTruthy());
      expect(capturedDiffProps?.options).toMatchObject({
        fontFamily: 'Fira Code',
        fontSize: 19,
        tabSize: 8,
        insertSpaces: true,
        wordWrap: 'off',
        minimap: { enabled: false },
        lineNumbers: 'off',
        renderWhitespace: 'all',
      });
    });

    it('preserves legacy minimap defaults without settings (on in single, off in split panes)', async () => {
      const api = (window as any).electronAPI;
      api.loadSettings.mockResolvedValue({ sessionDir: null });
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'one.ts', filePath: null, content: 'const a = 1;', isDirty: true, eol: 'LF' },
          { id: 'tab-2', title: 'two.ts', filePath: null, content: 'const b = 2;', isDirty: true, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => expect(capturedEditorPropsList.at(-1)?.options?.minimap).toEqual({ enabled: true }));

      capturedEditorPropsList = [];
      fireEvent.click(screen.getByTestId('split-view-toggle'));
      await waitFor(() => expect(screen.getByTestId('split-view-container')).toBeTruthy());

      const splitPanes = capturedEditorPropsList.slice(-2);
      expect(splitPanes).toHaveLength(2);
      for (const pane of splitPanes) {
        expect(pane.options).toMatchObject({
          minimap: { enabled: false },
        });
      }
    });

    it('reapplies indentation preferences when switching tabs without remounting Monaco, including after reset', async () => {
      let broadcastCb: ((prefs: any) => void) | undefined;
      const api = (window as any).electronAPI;
      api.loadSettings.mockResolvedValue({ sessionDir: null });
      api.onEditorPreferencesChanged = vi.fn((cb: (prefs: any) => void) => {
        broadcastCb = cb;
        return () => {};
      });
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-a',
        tabs: [
          { id: 'tab-a', title: 'alpha.ts', filePath: null, content: 'const a = 1;', isDirty: true, eol: 'LF' },
          { id: 'tab-b', title: 'beta.ts', filePath: null, content: 'const b = 2;', isDirty: true, eol: 'LF' },
          { id: 'tab-c', title: 'gamma.ts', filePath: null, content: '\tconst c = 3;', isDirty: true, eol: 'LF' },
        ],
      });

      // Simulate Monaco having detected 8-wide tabs on alpha.ts and gamma.ts.
      const alphaModel = getOrCreateMockModel('alpha.ts');
      alphaModel.tabSize = 8;
      alphaModel.insertSpaces = false;
      const gammaModel = getOrCreateMockModel('gamma.ts');
      gammaModel.tabSize = 8;
      gammaModel.insertSpaces = false;

      render(
        <React.StrictMode>
          <ThemeProvider><App /></ThemeProvider>
        </React.StrictMode>,
      );
      await waitFor(() => screen.getByText(/beta\.ts/));

      // Without custom settings (even under React.StrictMode), Monaco-detected indentation is preserved.
      expect(getOrCreateMockModel('alpha.ts')).toMatchObject({ tabSize: 8, insertSpaces: false });
      fireEvent.click(screen.getByText(/beta\.ts/));
      fireEvent.click(screen.getByText(/alpha\.ts/));
      expect(mockModelUpdateOptions).not.toHaveBeenCalled();
      expect(getOrCreateMockModel('alpha.ts')).toMatchObject({ tabSize: 8, insertSpaces: false });

      // Update indentation to 2 / tabs while viewing tab A.
      act(() => {
        broadcastCb?.({
          fontFamily: null,
          fontSize: 14,
          tabSize: 2,
          insertSpaces: false,
          wordWrap: true,
          minimap: null,
          lineNumbers: 'on',
          renderWhitespace: 'none',
        });
      });
      expect(getOrCreateMockModel('alpha.ts')).toMatchObject({ tabSize: 2, insertSpaces: false });

      // Switch to tab B without remounting Monaco — tab B's model must pick up width 2 / tabs.
      fireEvent.click(screen.getByText(/beta\.ts/));
      await waitFor(() => {
        expect(getOrCreateMockModel('beta.ts')).toMatchObject({ tabSize: 2, insertSpaces: false });
      });

      // Switch back to tab A and reset to defaults (4 / spaces), then switch to tab B again.
      fireEvent.click(screen.getByText(/alpha\.ts/));
      act(() => {
        broadcastCb?.({
          fontFamily: null,
          fontSize: 14,
          tabSize: 4,
          insertSpaces: true,
          wordWrap: true,
          minimap: null,
          lineNumbers: 'on',
          renderWhitespace: 'none',
        });
      });
      expect(getOrCreateMockModel('alpha.ts')).toMatchObject({ tabSize: 4, insertSpaces: true });

      fireEvent.click(screen.getByText(/beta\.ts/));
      await waitFor(() => {
        expect(getOrCreateMockModel('beta.ts')).toMatchObject({ tabSize: 4, insertSpaces: true });
      });

      // Switching to a never-overridden model (gamma.ts) after reset preserves its detected 8 / tabs.
      fireEvent.click(screen.getByText(/gamma\.ts/));
      await waitFor(() => {
        expect(capturedEditorPropsList.at(-1)?.path).toBe('gamma.ts');
      });
      expect(getOrCreateMockModel('gamma.ts')).toMatchObject({ tabSize: 8, insertSpaces: false });
      expect(capturedEditorPropsList.at(-1)?.options).toMatchObject({ detectIndentation: true });
    });

    it('restores previously overridden models via model.detectIndentation when resetting to defaults', async () => {
      let broadcastCb: ((prefs: any) => void) | undefined;
      const api = (window as any).electronAPI;
      api.loadSettings.mockResolvedValue({ sessionDir: null });
      api.onEditorPreferencesChanged = vi.fn((cb: (prefs: any) => void) => {
        broadcastCb = cb;
        return () => {};
      });
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-a',
        tabs: [
          { id: 'tab-a', title: 'alpha.ts', filePath: null, content: '\tconst a = 1;', isDirty: true, eol: 'LF' },
        ],
      });

      const detectIndentation = vi.fn((defaultInsertSpaces: boolean, defaultTabSize: number) => {
        // Simulate Monaco re-detecting 8-wide tabs from file content.
        void defaultInsertSpaces;
        void defaultTabSize;
        alphaModel.tabSize = 8;
        alphaModel.insertSpaces = false;
      });
      const alphaModel = getOrCreateMockModel('alpha.ts') as ReturnType<typeof getOrCreateMockModel> & {
        detectIndentation?: typeof detectIndentation;
      };
      alphaModel.tabSize = 8;
      alphaModel.insertSpaces = false;
      alphaModel.detectIndentation = detectIndentation;

      render(
        <React.StrictMode>
          <ThemeProvider><App /></ThemeProvider>
        </React.StrictMode>,
      );
      await waitFor(() => screen.getByText(/alpha\.ts/));
      expect(detectIndentation).not.toHaveBeenCalled();
      expect(alphaModel).toMatchObject({ tabSize: 8, insertSpaces: false });

      // Override to 2 / spaces.
      act(() => {
        broadcastCb?.({
          fontFamily: null,
          fontSize: 14,
          tabSize: 2,
          insertSpaces: true,
          detectIndentation: false,
          wordWrap: true,
          minimap: null,
          lineNumbers: 'on',
          renderWhitespace: 'none',
        });
      });
      expect(alphaModel).toMatchObject({ tabSize: 2, insertSpaces: true });

      // Explicitly selecting 4 spaces (detectIndentation: false) applies 4 spaces
      // and must NOT trigger auto-detection back to tabs.
      act(() => {
        broadcastCb?.({
          fontFamily: null,
          fontSize: 14,
          tabSize: 4,
          insertSpaces: true,
          detectIndentation: false,
          wordWrap: true,
          minimap: null,
          lineNumbers: 'on',
          renderWhitespace: 'none',
        });
      });
      expect(detectIndentation).not.toHaveBeenCalled();
      expect(alphaModel).toMatchObject({ tabSize: 4, insertSpaces: true });
      expect(capturedEditorPropsList.at(-1)?.options).toMatchObject({
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
      });

      // Reset to defaults (detectIndentation: true): re-runs Monaco's detectIndentation(true, 4) on the overridden model.
      act(() => {
        broadcastCb?.({
          fontFamily: null,
          fontSize: 14,
          tabSize: 4,
          insertSpaces: true,
          detectIndentation: true,
          wordWrap: true,
          minimap: null,
          lineNumbers: 'on',
          renderWhitespace: 'none',
        });
      });
      expect(detectIndentation).toHaveBeenCalledWith(true, 4);
      expect(alphaModel).toMatchObject({ tabSize: 8, insertSpaces: false });
      expect(capturedEditorPropsList.at(-1)?.options).toMatchObject({
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: true,
      });
    });
  });

  describe('layout and reading position restoration', () => {
    it('restores split mode, secondary tab, and split ratio from settings and persists sash drags', async () => {
      const saveSettings = vi.fn().mockResolvedValue(true);
      (window as any).electronAPI.saveSettings = saveSettings;
      (window as any).electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-a',
        tabs: [
          { id: 'tab-a', title: 'alpha.ts', filePath: '/alpha.ts', content: 'const a = 1;', isDirty: true },
          { id: 'tab-b', title: 'beta.ts', filePath: '/beta.ts', content: 'const b = 2;', isDirty: true },
        ],
      });
      (window as any).electronAPI.loadSettings = vi.fn().mockResolvedValue({
        sessionDir: null,
        editorLayout: { viewMode: 'split', secondaryTabId: 'tab-b', splitRatio: 0.65 },
      });

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      const splitContainer = await screen.findByTestId('split-view-container');
      expect(splitContainer.getAttribute('data-split-ratio')).toBe('0.6500');
      expect(screen.getByTestId('split-left-pane').style.flex).toContain('65%');

      vi.spyOn(splitContainer, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1000,
        bottom: 600,
        width: 1000,
        height: 600,
        toJSON: () => ({}),
      });

      const sash = screen.getByTestId('split-pane-sash');
      fireEvent.mouseDown(sash, { button: 0, clientX: 650 });
      fireEvent.mouseMove(window, { clientX: 400 });
      fireEvent.mouseUp(window);

      await waitFor(() => {
        expect(splitContainer.getAttribute('data-split-ratio')).toBe('0.4000');
        expect(saveSettings).toHaveBeenCalledWith(
          expect.objectContaining({
            editorLayout: {
              viewMode: 'split',
              secondaryTabId: 'tab-b',
              splitRatio: 0.4,
            },
          }),
        );
      });
    });

    it('falls back to single view when the persisted secondary tab is missing', async () => {
      (window as any).electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-a',
        tabs: [
          { id: 'tab-a', title: 'alpha.ts', filePath: '/alpha.ts', content: 'const a = 1;', isDirty: true },
        ],
      });
      (window as any).electronAPI.loadSettings = vi.fn().mockResolvedValue({
        sessionDir: null,
        editorLayout: { viewMode: 'split', secondaryTabId: 'removed-tab', splitRatio: 0.6 },
      });

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      await waitFor(() => screen.getByText(/alpha\.ts/));
      expect(screen.queryByTestId('split-view-container')).toBeNull();
    });

    it('restores and clamps cursor and scroll position on mount after a file was shortened on disk', async () => {
      const shortModel = getOrCreateMockModel('short.txt') as any;
      shortModel.getLineCount = vi.fn(() => 3);
      shortModel.getLineMaxColumn = vi.fn((line: number) => (line === 3 ? 6 : 12));
      (mockEditorInstance as any).getScrollHeight = vi.fn(() => 60);
      (mockEditorInstance as any).getScrollWidth = vi.fn(() => 120);
      (mockEditorInstance as any).getLayoutInfo = vi.fn(() => ({ height: 400, width: 800, contentWidth: 740 }));

      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/short.txt',
        content: 'line1\nline2\n12345',
        eol: 'LF',
        encoding: 'utf-8',
      });
      (window as any).electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-short',
        tabs: [
          {
            id: 'tab-short',
            title: 'short.txt',
            filePath: '/short.txt',
            content: '',
            isDirty: false,
            viewState: { line: 45, column: 30, scrollTop: 900, scrollLeft: 500 },
          },
        ],
      });

      try {
        render(
          <ThemeProvider>
            <App />
          </ThemeProvider>,
        );

        await waitFor(() => {
          expect(mockEditorInstance.setPosition).toHaveBeenCalledWith({ lineNumber: 3, column: 6 });
          expect(mockEditorInstance.setScrollTop).toHaveBeenCalledWith(0);
          expect(mockEditorInstance.setScrollLeft).toHaveBeenCalledWith(0);
        });
        expect(screen.getByTestId('status-cursor-position').textContent).toContain('Ln 3, Col 6');
      } finally {
        delete (mockEditorInstance as any).getScrollHeight;
        delete (mockEditorInstance as any).getScrollWidth;
        delete (mockEditorInstance as any).getLayoutInfo;
      }
    });

    it('flushes cursor and scroll position immediately on close before debounce elapses', async () => {
      let cursorListener: ((event: { position: { lineNumber: number; column: number } }) => void) | undefined;
      let scrollListener: ((event: { scrollTop: number; scrollLeft: number }) => void) | undefined;
      const cursorSpy = vi.spyOn(mockEditorInstance, 'onDidChangeCursorPosition').mockImplementation(
        (cb: (event: { position: { lineNumber: number; column: number } }) => void) => {
          cursorListener = cb;
          return { dispose: vi.fn() };
        },
      );
      const scrollSpy = vi.spyOn(mockEditorInstance, 'onDidScrollChange').mockImplementation(
        (cb: (event: { scrollTop: number; scrollLeft: number }) => void) => {
          scrollListener = cb;
          return { dispose: vi.fn() };
        },
      );

      const mockSaveSession = vi.fn().mockResolvedValue(true);
      (window as any).electronAPI.saveSession = mockSaveSession;
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/long.txt',
        content: Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n'),
        eol: 'LF',
        encoding: 'utf-8',
      });
      (window as any).electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-long',
        tabs: [
          {
            id: 'tab-long',
            title: 'long.txt',
            filePath: '/long.txt',
            content: '',
            isDirty: false,
            viewState: { line: 1, column: 1, scrollTop: 0, scrollLeft: 0 },
          },
        ],
      });

      try {
        const { unmount } = render(
          <ThemeProvider>
            <App />
          </ThemeProvider>,
        );

        await waitFor(() => expect(cursorListener).toBeDefined());

        // Move cursor to line 42 and scroll, then immediately close before any debounce fires.
        act(() => {
          cursorListener?.({ position: { lineNumber: 42, column: 5 } });
          scrollListener?.({ scrollTop: 720, scrollLeft: 14 });
          window.dispatchEvent(new Event('beforeunload'));
        });

        expect(mockSaveSession).toHaveBeenCalled();
        const lastSaved = mockSaveSession.mock.calls[mockSaveSession.mock.calls.length - 1][0];
        expect(lastSaved.tabs[0].viewState).toEqual({
          line: 42,
          column: 5,
          scrollTop: 720,
          scrollLeft: 14,
        });

        unmount();
      } finally {
        cursorSpy.mockRestore();
        scrollSpy.mockRestore();
      }
    });
  });

  describe('Quick Open (UX-05)', () => {
    it('opens via menu:quickOpen, activates an existing tab without duplicating, opens a file via readFile, and reveals a selected folder', async () => {
      let quickOpenCb: (() => void) | undefined;
      const api = (window as any).electronAPI;
      api.onQuickOpen = vi.fn((cb: () => void) => {
        quickOpenCb = cb;
        return () => {};
      });
      api.getRecentEntries = vi.fn().mockResolvedValue({
        recentFiles: ['/workspace/recent-note.md'],
        recentFolders: ['/workspace/recent-proj'],
      });
      api.listQuickOpenFiles = vi.fn().mockResolvedValue({
        ok: true,
        files: ['/workspace/alpha.ts', '/workspace/extra.ts'],
        truncated: false,
        cancelled: false,
      });
      api.readDirectory = vi.fn(async (dirPath: string) => ({
        ok: true,
        dirPath,
        name: dirPath.split('/').pop() || dirPath,
        entries: [],
      }));
      api.readFile = vi.fn(async (filePath: string) => ({
        filePath,
        content: `content of ${filePath}`,
        eol: 'LF',
        encoding: 'utf-8',
      }));
      api.loadSession.mockResolvedValue({
        activeTabId: 'tab-a',
        tabs: [
          { id: 'tab-a', title: 'alpha.ts', filePath: '/workspace/alpha.ts', content: 'a', isDirty: false, eol: 'LF' },
          { id: 'tab-b', title: 'beta.ts', filePath: '/workspace/beta.ts', content: 'b', isDirty: false, eol: 'LF' },
        ],
      });

      render(<ThemeProvider><App /></ThemeProvider>);
      await waitFor(() => screen.getByTestId('tab-title-tab-a'));

      // Open Quick Open via menu:quickOpen.
      act(() => {
        quickOpenCb?.();
      });
      const input = await screen.findByTestId('quick-open-input');

      // Select an already-open tab (beta.ts) -> activates tab-b without creating a duplicate.
      fireEvent.change(input, { target: { value: 'beta' } });
      await waitFor(() => {
        const opts = screen.getAllByTestId('quick-open-option');
        expect(opts[0].textContent).toContain('beta.ts');
      });
      fireEvent.keyDown(input, { key: 'Enter' });

      await waitFor(() => {
        expect(screen.queryByTestId('quick-open-modal')).toBeNull();
      });
      expect(screen.getAllByTestId(/^tab-title-/)).toHaveLength(2);

      // Reopen Quick Open and select a recent file -> opens via readFile.
      act(() => {
        quickOpenCb?.();
      });
      const input2 = await screen.findByTestId('quick-open-input');
      fireEvent.change(input2, { target: { value: 'recent-note' } });
      await waitFor(() => {
        const opts = screen.getAllByTestId('quick-open-option');
        expect(opts[0].textContent).toContain('recent-note.md');
      });
      fireEvent.keyDown(input2, { key: 'Enter' });

      await waitFor(() => {
        expect(api.readFile).toHaveBeenCalledWith('/workspace/recent-note.md', { trackRecent: true });
      });
      expect(screen.getAllByTestId(/^tab-title-/)).toHaveLength(3);

      // Reopen Quick Open and select a recent folder -> reveals Explorer and records recent folder.
      act(() => {
        quickOpenCb?.();
      });
      const input3 = await screen.findByTestId('quick-open-input');
      fireEvent.change(input3, { target: { value: 'recent-proj' } });
      await waitFor(() => {
        const opts = screen.getAllByTestId('quick-open-option');
        expect(opts[0].textContent).toContain('recent-proj');
      });
      fireEvent.keyDown(input3, { key: 'Enter' });

      await waitFor(() => {
        expect(screen.getByTestId('file-explorer-sidebar')).toBeTruthy();
        expect(api.addRecentFolder).toHaveBeenCalledWith('/workspace/recent-proj');
      });
    });
  });

  describe('Duplicate Tab (UX-06)', () => {
    it('copies unsaved edits, language, eol, and encoding into an independent untitled tab and prompts on Save', async () => {
      let saveFileCb: (() => Promise<void> | void) | undefined;
      const api = (window as any).electronAPI;
      api.onSaveFile = vi.fn((cb: () => Promise<void> | void) => {
        saveFileCb = cb;
      });
      api.saveFileDialog = vi.fn().mockResolvedValue('/tmp/notes-saved-copy.md');
      api.readFile = vi.fn().mockResolvedValue({
        filePath: '/work/notes.md',
        content: 'original on disk',
        eol: 'CRLF',
        encoding: 'utf-16le',
      });
      api.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          {
            id: 'tab-1',
            title: 'notes.md',
            filePath: '/work/notes.md',
            content: 'unsaved live edits',
            isDirty: true,
            language: 'markdown',
            eol: 'CRLF',
            encoding: 'utf-16le',
          },
          {
            id: 'tab-2',
            title: 'other.txt',
            filePath: '/work/other.txt',
            content: 'other content',
            isDirty: true,
            eol: 'LF',
            encoding: 'utf-8',
          },
        ],
      });

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      await waitFor(() => screen.getByText(/notes\.md/));

      // Right-click notes.md and click Duplicate Tab
      const origTabTitle = screen.getByText(/notes\.md/);
      fireEvent.contextMenu(origTabTitle.closest('div')!);
      const duplicateItem = screen.getByTestId('tab-context-duplicate');
      expect(duplicateItem.getAttribute('aria-disabled')).toBe('false');
      fireEvent.click(duplicateItem);

      await waitFor(() => {
        expect(screen.getByText(/notes \(copy\)\.md/)).toBeTruthy();
      });

      // Inserted right after notes.md (before other.txt) and activated, with dirty marker (*)
      const tabTitles = screen.getAllByTestId(/^tab-title-/).map(el => el.textContent?.trim());
      expect(tabTitles).toEqual(['notes.md *', 'notes (copy).md *', 'other.txt *']);

      // Editor props for the active duplicate have copied content, language, and distinct path
      const latestProps = capturedEditorPropsList.at(-1);
      expect(latestProps?.path).toBe('notes (copy).md');
      expect(latestProps?.value).toBe('unsaved live edits');
      expect(latestProps?.language).toBe('markdown');

      // Status bar reflects copied EOL and encoding
      expect(screen.getByText('CRLF')).toBeTruthy();
      expect(screen.getByText('UTF-16 LE')).toBeTruthy();

      // Editing the copy does not mutate the original
      act(() => {
        capturedEditorOnChange?.('copy-only edit');
      });
      await waitFor(() => {
        expect(capturedEditorPropsList.at(-1)?.value).toBe('copy-only edit');
      });

      // Switch to original: still has its own unsaved edits and separate model path
      fireEvent.click(screen.getByText(/notes\.md/));
      await waitFor(() => {
        expect(capturedEditorPropsList.at(-1)?.path).toBe('notes.md');
        expect(capturedEditorPropsList.at(-1)?.value).toBe('unsaved live edits');
      });

      // Switch back to copy and trigger Save (Ctrl+S): must prompt with null path & suggestedName
      fireEvent.click(screen.getByText(/notes \(copy\)\.md/));
      await waitFor(() => {
        expect(capturedEditorPropsList.at(-1)?.path).toBe('notes (copy).md');
      });

      await act(async () => {
        await saveFileCb?.();
      });

      expect(api.saveFileDialog).toHaveBeenCalledTimes(1);
      expect(api.saveFileDialog).toHaveBeenCalledWith(
        null,
        'copy-only edit',
        'CRLF',
        'utf-16le',
        { suggestedName: 'notes (copy).md' },
      );

      // Only the copy's title updates; original remains untouched
      await waitFor(() => {
        expect(screen.getByText(/notes-saved-copy\.md/)).toBeTruthy();
      });
      fireEvent.click(screen.getByText(/notes\.md/));
      await waitFor(() => {
        expect(capturedEditorPropsList.at(-1)?.value).toBe('unsaved live edits');
      });
    });

    it('increments copy titles on repeated duplicates and supports File menu IPC', async () => {
      let duplicateTabCb: (() => void) | undefined;
      const api = (window as any).electronAPI;
      api.onDuplicateTab = vi.fn((cb: () => void) => {
        duplicateTabCb = cb;
      });
      api.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          {
            id: 'tab-1',
            title: 'Untitled',
            filePath: null,
            content: 'scratch',
            isDirty: true,
            eol: 'LF',
            encoding: 'utf-8',
          },
        ],
      });

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      await waitFor(() => screen.getByTestId('tab-title-tab-1'));

      act(() => {
        duplicateTabCb?.();
      });
      await waitFor(() => {
        expect(screen.getByText(/Untitled \(copy\)/)).toBeTruthy();
      });

      act(() => {
        duplicateTabCb?.();
      });
      await waitFor(() => {
        expect(screen.getByText(/Untitled \(copy 2\)/)).toBeTruthy();
      });
    });

    it('disables Duplicate Tab for raster image tabs and allows SVG tabs', async () => {
      const api = (window as any).electronAPI;
      api.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-png',
        tabs: [
          {
            id: 'tab-png',
            title: 'photo.png',
            filePath: '/img/photo.png',
            content: '',
            isDirty: false,
          },
          {
            id: 'tab-svg',
            title: 'icon.svg',
            filePath: '/img/icon.svg',
            content: '<svg></svg>',
            isDirty: true,
            eol: 'LF',
            encoding: 'utf-8',
          },
        ],
      });

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      await waitFor(() => screen.getByText('photo.png'));

      fireEvent.contextMenu(screen.getByText('photo.png').closest('div')!);
      const pngDupItem = screen.getByTestId('tab-context-duplicate');
      expect(pngDupItem.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(pngDupItem);
      expect(screen.queryByText('photo (copy).png')).toBeNull();
      fireEvent.click(screen.getByTestId('tab-context-menu-backdrop'));

      fireEvent.contextMenu(screen.getByTestId('tab-title-tab-svg').closest('div')!);
      const svgDupItem = screen.getByTestId('tab-context-duplicate');
      expect(svgDupItem.getAttribute('aria-disabled')).toBe('false');
      fireEvent.click(svgDupItem);

      await waitFor(() => {
        expect(screen.getByText(/icon \(copy\)\.svg/)).toBeTruthy();
      });
    });
  });

  describe('Read-only mode (UX-10)', () => {
    it('toggles read-only per tab via status bar, context menu, and Edit menu with visible indicators', async () => {
      let toggleReadOnlyCb: (() => void) | undefined;
      (window as any).electronAPI.onToggleReadOnly = vi.fn((cb: () => void) => {
        toggleReadOnlyCb = cb;
      });
      (window as any).electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-a',
        tabs: [
          { id: 'tab-a', title: 'alpha.txt', filePath: '/work/alpha.txt', content: 'alpha', isDirty: false },
          { id: 'tab-b', title: 'beta.txt', filePath: '/work/beta.txt', content: 'beta', isDirty: false },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockImplementation((fp: string) =>
        Promise.resolve({ filePath: fp, content: fp.includes('alpha') ? 'alpha' : 'beta', eol: 'LF', encoding: 'utf-8' }),
      );

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      await waitFor(() => expect(screen.getByTestId('tab-title-tab-a')).toBeTruthy());

      const statusToggle = screen.getByTestId('status-readonly-toggle');
      expect(statusToggle.getAttribute('aria-pressed')).toBe('false');
      expect(screen.queryByTestId('tab-readonly-indicator-tab-a')).toBeNull();

      // Lock tab-a via status bar
      fireEvent.click(statusToggle);
      expect(statusToggle.getAttribute('aria-pressed')).toBe('true');
      expect(statusToggle.textContent).toContain('Read-only');
      expect(screen.getByTestId('tab-readonly-indicator-tab-a')).toBeTruthy();
      expect(screen.queryByTestId('tab-readonly-indicator-tab-b')).toBeNull();
      expect(capturedEditorPropsList[capturedEditorPropsList.length - 1]?.options).toMatchObject({
        readOnly: true,
        domReadOnly: false,
      });

      // Switch to tab-b: must remain unlocked (per-tab state)
      fireEvent.click(screen.getByTestId('tab-title-tab-b'));
      expect(screen.getByTestId('status-readonly-toggle').getAttribute('aria-pressed')).toBe('false');
      expect(capturedEditorPropsList[capturedEditorPropsList.length - 1]?.options).toMatchObject({
        readOnly: false,
      });

      // Lock tab-b via tab context menu
      fireEvent.contextMenu(screen.getByTestId('tab-title-tab-b').closest('div')!);
      fireEvent.click(screen.getByTestId('tab-context-readonly'));
      expect(screen.getByTestId('tab-readonly-indicator-tab-b')).toBeTruthy();

      // Unlock tab-b via Edit menu IPC
      act(() => {
        toggleReadOnlyCb?.();
      });
      expect(screen.queryByTestId('tab-readonly-indicator-tab-b')).toBeNull();
    });

    it('blocks edits, formatting, text operations, replace, EOL, and overwriting original while locked, and preserves pending edits on unlock', async () => {
      let saveCb: (() => Promise<void>) | undefined;
      let saveAsCb: (() => Promise<void>) | undefined;
      let saveAllCb: (() => Promise<void>) | undefined;
      let formatCb: (() => void) | undefined;
      let textOpCb: ((op: string) => void) | undefined;
      let findCb: (() => void) | undefined;
      let replaceCb: (() => void) | undefined;

      const actionRuns: Record<string, ReturnType<typeof vi.fn>> = {
        'actions.find': vi.fn(),
        'editor.action.startFindReplaceAction': vi.fn(),
        'editor.action.formatDocument': vi.fn(),
      };
      const origGetAction = mockEditorInstance.getAction;
      (mockEditorInstance as any).getAction = vi.fn((id: string) => ({
        run: actionRuns[id] ?? vi.fn(),
      }));
      try {

      (window as any).electronAPI.onSaveFile = vi.fn((cb: () => Promise<void>) => { saveCb = cb; });
      (window as any).electronAPI.onSaveAsFile = vi.fn((cb: () => Promise<void>) => { saveAsCb = cb; });
      (window as any).electronAPI.onSaveAllFiles = vi.fn((cb: () => Promise<void>) => { saveAllCb = cb; });
      (window as any).electronAPI.onFormat = vi.fn((cb: () => void) => { formatCb = cb; });
      (window as any).electronAPI.onTextOperation = vi.fn((cb: (op: string) => void) => { textOpCb = cb; });
      (window as any).electronAPI.onFind = vi.fn((cb: () => void) => { findCb = cb; return () => {}; });
      (window as any).electronAPI.onReplace = vi.fn((cb: () => void) => { replaceCb = cb; });
      (window as any).electronAPI.saveFileDialog = vi.fn().mockResolvedValue('/work/copy.txt');
      (window as any).electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-1',
        tabs: [
          { id: 'tab-1', title: 'doc.txt', filePath: '/work/doc.txt', content: 'original', isDirty: false, eol: 'LF' },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockResolvedValue({
        filePath: '/work/doc.txt',
        content: 'original',
        eol: 'LF',
        encoding: 'utf-8',
      });

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      await waitFor(() => expect(screen.getByTestId('tab-title-tab-1')).toBeTruthy());

      // Make a pending edit while unlocked
      act(() => {
        capturedEditorOnChange?.('pending edit');
      });
      expect(screen.getByTestId('tab-title-tab-1').textContent).toContain('*');
      expect(capturedEditorPropsList[capturedEditorPropsList.length - 1]?.value).toBe('pending edit');

      // Lock the tab
      fireEvent.click(screen.getByTestId('status-readonly-toggle'));
      expect(screen.getByTestId('tab-readonly-indicator-tab-1')).toBeTruthy();

      // Search still works; Replace falls back to Find
      act(() => { findCb?.(); });
      expect(actionRuns['actions.find']).toHaveBeenCalledTimes(1);
      act(() => { replaceCb?.(); });
      expect(actionRuns['actions.find']).toHaveBeenCalledTimes(2);
      expect(actionRuns['editor.action.startFindReplaceAction']).not.toHaveBeenCalled();

      // Typing/paste (onChange), formatting, and text operations are blocked
      act(() => {
        capturedEditorOnChange?.('blocked mutation');
        formatCb?.();
        textOpCb?.('uppercase');
      });
      expect(capturedEditorPropsList[capturedEditorPropsList.length - 1]?.value).toBe('pending edit');
      expect(actionRuns['editor.action.formatDocument']).not.toHaveBeenCalled();

      // EOL selector is disabled while locked
      expect((screen.getByTestId('line-ending-selector-button') as HTMLButtonElement).disabled).toBe(true);

      // Save and Save All must not overwrite the original file
      await act(async () => {
        await saveCb?.();
        await saveAllCb?.();
      });
      expect((window as any).electronAPI.saveFileDialog).not.toHaveBeenCalled();

      // Save As passes disallowOverwritePath so the original cannot be overwritten
      await act(async () => {
        await saveAsCb?.();
      });
      expect((window as any).electronAPI.saveFileDialog).toHaveBeenCalledWith(
        null,
        'pending edit',
        'LF',
        undefined,
        expect.objectContaining({
          defaultPath: '/work/doc.txt',
          disallowOverwritePath: '/work/doc.txt',
        }),
      );

      // Re-create a dirty locked state and verify unlocking preserves pending edits
      fireEvent.click(screen.getByTestId('status-readonly-toggle')); // unlock
      act(() => {
        capturedEditorOnChange?.('kept after unlock');
      });
      expect(screen.getByTestId('tab-title-tab-1').textContent).toContain('*');

      fireEvent.click(screen.getByTestId('status-readonly-toggle')); // lock
      fireEvent.click(screen.getByTestId('status-readonly-toggle')); // unlock again
      expect(capturedEditorPropsList[capturedEditorPropsList.length - 1]?.value).toBe('kept after unlock');
      expect(screen.getByTestId('tab-title-tab-1').textContent).toContain('*');
      } finally {
        mockEditorInstance.getAction = origGetAction;
      }
    });

    it('passes readOnly to DiffEditor when the modified tab is locked', async () => {
      (window as any).electronAPI.loadSession = vi.fn().mockResolvedValue({
        activeTabId: 'tab-orig',
        tabs: [
          { id: 'tab-orig', title: 'orig.txt', filePath: '/work/orig.txt', content: 'left', isDirty: false },
          { id: 'tab-mod', title: 'mod.txt', filePath: '/work/mod.txt', content: 'right', isDirty: false, readOnly: true },
        ],
      });
      (window as any).electronAPI.readFile = vi.fn().mockImplementation((fp: string) =>
        Promise.resolve({ filePath: fp, content: fp.includes('orig') ? 'left' : 'right', eol: 'LF', encoding: 'utf-8' }),
      );

      render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );

      await waitFor(() => expect(screen.getByTestId('tab-title-tab-mod')).toBeTruthy());

      // Open diff comparing tab-orig with locked tab-mod
      fireEvent.contextMenu(screen.getByTestId('tab-title-tab-mod').closest('div')!);
      fireEvent.click(screen.getByTestId('tab-context-compare-active'));

      await waitFor(() => expect(capturedDiffProps).toBeDefined());
      expect(capturedDiffProps.options).toMatchObject({
        readOnly: true,
        originalEditable: false,
      });
    });
  });
});