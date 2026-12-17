import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { EncodingKind } from '../shared/encodings';
import type { WorkspaceList, WorkspaceRequest } from '../shared/workspaces';
import type { FilePage, PagedFile } from '../shared/largeFile';
import type { LogChunk, LogCursor } from '../shared/log';
import type { OpenedFile } from './globals';
import type { PtyCreateOptions, PtyCreateResult, PtyDataEvent, PtyExitEvent, TerminalChoices } from '../shared/terminal';
import type { DiagramOpenRequest, DiagramRef, DiagramSyncRequest, DiagramWindowData } from '../shared/diagram';
import type {
  GitBranchesResult,
  GitChangesResult,
  GitCommandResult,
  GitCommitDetailsResult,
  GitDiffResult,
  GitLogResult,
  GitOperation,
  GitSourceControlResult,
  GitStatusResult,
} from '../shared/git';
import type { GitDialogRequest, GitDialogResult } from '../shared/gitDialog';
import type { SidebarPanelId, SidebarPanelVisibility } from '../shared/sidebarPanels';
import type { EditorPreferences } from '../shared/editorPreferences';

/** Payload describing one editor tab rendered in a Markdown / HTML preview window. */
interface MarkdownPreviewPayload {
  /** Editor tab the preview belongs to; each tab gets its own preview window. */
  tabId?: string;
  title: string;
  filePath: string | null;
  content: string;
  theme?: 'light' | 'dark';
  mode?: 'markdown' | 'html' | 'unsupported';
}

export const electronAPI = {
  /** Resolves with every file that could be read, or null if canceled / none could be read. */
  openFileDialog: () => ipcRenderer.invoke('dialog:openFile') as Promise<OpenedFile[] | null>,
  /** The main process validates size, timestamp and page bounds before reading. */
  readLargePage: (filePath: string, file: PagedFile, index: number) =>
    ipcRenderer.invoke('file:readLargePage', filePath, file, index) as Promise<FilePage>,
  readLogChunk: (filePath: string, cursor?: LogCursor): Promise<LogChunk> =>
    ipcRenderer.invoke('file:readLogChunk', filePath, cursor),
  saveFileDialog: (
    filePath: string | null,
    content: string,
    eol?: 'LF' | 'CRLF',
    encoding?: EncodingKind,
    options?: { defaultPath?: string; suggestedName?: string; disallowOverwritePath?: string },
  ) => ipcRenderer.invoke('dialog:saveFile', filePath, content, eol, encoding, options),
  confirmUnsavedChanges: (tabTitle: string) => ipcRenderer.invoke('dialog:confirmUnsavedChanges', tabTitle) as Promise<'save' | 'dont-save' | 'cancel'>,
  readFile: (
    filePath: string,
    options?: {
      encoding?: EncodingKind;
      /** Record in "Open Recent" (user-initiated opens only). */
      trackRecent?: boolean;
    },
  ) => ipcRenderer.invoke('file:read', filePath, options),
  renameFile: (oldPath: string, newName: string) =>
    ipcRenderer.invoke('file:rename', oldPath, newName) as Promise<{ ok: true; newPath: string } | { ok: false; error: string }>,
  getPathForFile: (file: File) => webUtils.getPathForFile(file),

  saveSession: (session: unknown) => ipcRenderer.invoke('session:save', session),
  manageWorkspaces: (request: WorkspaceRequest): Promise<WorkspaceList> => ipcRenderer.invoke('workspace:manage', request),
  saveSessionSync: (session: unknown): boolean => ipcRenderer.sendSync('session:saveSync', session),
  loadSession: (): Promise<import('../shared/session').SessionData | null> => ipcRenderer.invoke('session:load'),

  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings: unknown) => ipcRenderer.invoke('settings:save', settings),
  /** Validates, persists, and broadcasts a partial editor preferences update across all windows. */
  setEditorPreferences: (patch: Partial<EditorPreferences>) =>
    ipcRenderer.invoke('settings:setEditorPreferences', patch) as Promise<EditorPreferences>,
  /** Resets editor preferences to defaults, persists, and broadcasts across all windows. */
  resetEditorPreferences: () =>
    ipcRenderer.invoke('settings:resetEditorPreferences') as Promise<EditorPreferences>,
  /** Subscribes to live editor preference updates broadcast from main. Returns an unsubscribe function. */
  onEditorPreferencesChanged: (callback: (prefs: EditorPreferences) => void) => {
    const listener = (_: unknown, prefs: EditorPreferences) => callback(prefs);
    ipcRenderer.on('settings:editorPreferencesChanged', listener);
    return () => {
      ipcRenderer.removeListener('settings:editorPreferencesChanged', listener);
    };
  },
  applyNativeTheme: (theme: string) => ipcRenderer.invoke('theme:applyNative', theme),
  getDefaultSessionDir: () => ipcRenderer.invoke('settings:getDefaultDir'),
  openDirDialog: () => ipcRenderer.invoke('settings:openDirDialog'),
  openInExplorer: (dirPath: string) => ipcRenderer.invoke('settings:openInExplorer', dirPath),
  openExplorerFolderDialog: () => ipcRenderer.invoke('explorer:openFolderDialog') as Promise<string | null>,
  /** Record a user-initiated folder open in File -> Open Recent. */
  addRecentFolder: (dirPath: string) => ipcRenderer.invoke('recentFolders:add', dirPath) as Promise<void>,
  readDirectory: (dirPath: string) =>
    ipcRenderer.invoke('explorer:readDir', dirPath) as Promise<
      | { ok: true; dirPath: string; name: string; entries: Array<{ name: string; path: string; isDirectory: boolean }> }
      | { ok: false; error: string }
    >,
  deletePath: (targetPath: string) =>
    ipcRenderer.invoke('explorer:deletePath', targetPath) as Promise<{ ok: true } | { ok: false; error: string }>,
  createFile: (parentDirPath: string, name: string) =>
    ipcRenderer.invoke('explorer:createFile', parentDirPath, name) as Promise<
      { ok: true; path: string } | { ok: false; error: string }
    >,
  createFolder: (parentDirPath: string, name: string) =>
    ipcRenderer.invoke('explorer:createFolder', parentDirPath, name) as Promise<
      { ok: true; path: string } | { ok: false; error: string }
    >,
  syncWatchedDirs: (dirPaths: string[]) => ipcRenderer.invoke('explorer:watchDirs', dirPaths) as Promise<void>,
  onExplorerDirChanged: (callback: (dirPath: string) => void) => {
    const listener = (_: unknown, dirPath: string) => callback(dirPath);
    ipcRenderer.on('explorer:dirChanged', listener);
    return () => {
      ipcRenderer.removeListener('explorer:dirChanged', listener);
    };
  },
  getGitStatus: (dirPath: string) => ipcRenderer.invoke('git:getStatus', dirPath) as Promise<GitStatusResult>,
  watchGitRepo: (dirPath: string | null) => ipcRenderer.invoke('git:watchRepo', dirPath) as Promise<void>,
  onGitRepoChanged: (callback: (repoRoot: string) => void) => {
    const listener = (_: unknown, repoRoot: string) => callback(repoRoot);
    ipcRenderer.on('git:repoChanged', listener);
    return () => {
      ipcRenderer.removeListener('git:repoChanged', listener);
    };
  },
  runGitOperation: (op: GitOperation) => ipcRenderer.invoke('git:run', op) as Promise<GitCommandResult>,
  getGitChanges: (cwd: string, scopePath?: string) =>
    ipcRenderer.invoke('git:getChanges', cwd, scopePath) as Promise<GitChangesResult>,
  getGitDiff: (cwd: string, filePath: string, options?: { revision?: string; oldPath?: string; staged?: boolean }) =>
    ipcRenderer.invoke('git:diff', cwd, filePath, options) as Promise<GitDiffResult>,
  /** Source Control panel: staged/unstaged/conflicted changes + branch info (main: `git:sourceControl`). */
  getGitSourceControl: (cwd: string) =>
    ipcRenderer.invoke('git:sourceControl', cwd) as Promise<GitSourceControlResult>,
  getGitLog: (cwd: string, targetPath: string, isDirectory: boolean, allBranches?: boolean) =>
    ipcRenderer.invoke('git:log', cwd, targetPath, isDirectory, allBranches) as Promise<GitLogResult>,
  getGitCommitDetails: (cwd: string, hash: string) =>
    ipcRenderer.invoke('git:commitDetails', cwd, hash) as Promise<GitCommitDetailsResult>,
  getGitBranches: (cwd: string) => ipcRenderer.invoke('git:branches', cwd) as Promise<GitBranchesResult>,
  /** Opens a Git dialog in a native modal window; resolves with its result, or null when canceled. */
  openGitDialog: (request: GitDialogRequest) =>
    ipcRenderer.invoke('gitDialog:open', request) as Promise<GitDialogResult | null>,
  getGitDialogRequest: () => ipcRenderer.invoke('gitDialog:getRequest') as Promise<GitDialogRequest | null>,
  completeGitDialog: (result: GitDialogResult) => ipcRenderer.invoke('gitDialog:complete', result) as Promise<void>,
  closeGitDialog: () => ipcRenderer.invoke('gitDialog:close') as Promise<void>,
  getContextMenuStatus: () =>
    ipcRenderer.invoke('contextMenu:getStatus') as Promise<{ supported: boolean; enabled: boolean }>,
  setContextMenuEnabled: (enable: boolean) =>
    ipcRenderer.invoke('contextMenu:setEnabled', enable) as Promise<
      { ok: true; enabled: boolean } | { ok: false; enabled: boolean; error: string }
    >,
  getCliCommandStatus: () =>
    ipcRenderer.invoke('cliCommand:getStatus') as Promise<{
      supported: boolean;
      enabled: boolean;
      commandPath: string | null;
    }>,
  setCliCommandEnabled: (enable: boolean) =>
    ipcRenderer.invoke('cliCommand:setEnabled', enable) as Promise<
      | { ok: true; enabled: boolean; commandPath: string | null }
      | { ok: false; enabled: boolean; commandPath: string | null; error: string }
    >,
  showItemInFolder: (filePath: string) => ipcRenderer.invoke('file:showInFolder', filePath),
  /** Opens the configured external terminal in the folder containing `filePath` (null = home folder). Resolves false on failure. */
  openInTerminal: (filePath: string | null) => ipcRenderer.invoke('file:openInTerminal', filePath) as Promise<boolean>,
  /** Terminal apps and shells available on this machine (for Preferences). */
  getTerminalChoices: () => ipcRenderer.invoke('terminal:getChoices') as Promise<TerminalChoices>,
  /** Integrated terminal: start a shell. `cwd` may be a file (its folder is used) or null (home). */
  ptyCreate: (options: PtyCreateOptions) => ipcRenderer.invoke('pty:create', options) as Promise<PtyCreateResult>,
  ptyWrite: (id: number, data: string) => ipcRenderer.send('pty:write', id, data),
  ptyResize: (id: number, cols: number, rows: number) => ipcRenderer.send('pty:resize', id, cols, rows),
  ptyKill: (id: number) => ipcRenderer.invoke('pty:kill', id) as Promise<void>,
  /** Subscribes to shell output for this window's sessions. Returns an unsubscribe function. */
  onPtyData: (callback: (event: PtyDataEvent) => void) => {
    const listener = (_: unknown, event: PtyDataEvent) => callback(event);
    ipcRenderer.on('pty:data', listener);
    return () => { ipcRenderer.removeListener('pty:data', listener); };
  },
  /** Subscribes to shell exits for this window's sessions. Returns an unsubscribe function. */
  onPtyExit: (callback: (event: PtyExitEvent) => void) => {
    const listener = (_: unknown, event: PtyExitEvent) => callback(event);
    ipcRenderer.on('pty:exit', listener);
    return () => { ipcRenderer.removeListener('pty:exit', listener); };
  },
  copyToClipboard: (text: string) => ipcRenderer.invoke('clipboard:writeText', text),
  readClipboardText: () => ipcRenderer.invoke('clipboard:readText') as Promise<string>,
  /** Report this window's open files (and their encodings) for external-change detection. */
  syncWatchedFiles: (
    files: Array<{ filePath: string; encoding?: EncodingKind }>,
  ) => ipcRenderer.invoke('file:watchSync', files),
  confirmReloadExternalChange: (tabTitle: string) =>
    ipcRenderer.invoke('dialog:confirmReloadExternalChange', tabTitle) as Promise<'reload' | 'keep'>,
  /** Warn that `count` characters can't be saved in `encodingLabel`; resolves true to save anyway. */
  confirmLossyEncoding: (tabTitle: string, encodingLabel: string, count: number) =>
    ipcRenderer.invoke('dialog:confirmLossyEncoding', tabTitle, encodingLabel, count) as Promise<boolean>,
  /** Confirm discarding unsaved changes to reopen a file with another encoding. */
  confirmReopenWithEncoding: (tabTitle: string, encodingLabel: string) =>
    ipcRenderer.invoke('dialog:confirmReopenWithEncoding', tabTitle, encodingLabel) as Promise<boolean>,
  onExternalFileChange: (
    callback: (data: OpenedFile) => void,
  ) => ipcRenderer.on('file:externalChange', (_, data) => callback(data)),
  onExternalFileDelete: (callback: (data: { filePath: string }) => void) =>
    ipcRenderer.on('file:externalDelete', (_, data) => callback(data)),
  onNewFile: (callback: () => void) => ipcRenderer.on('menu:new', () => callback()),
  onOpenFile: (callback: () => void) => ipcRenderer.on('menu:open', () => callback()),
  onOpenFolder: (callback: () => void) => ipcRenderer.on('menu:openFolder', () => callback()),
  /** Quick Open modal trigger (main window only, `menu:quickOpen`). Returns an unsubscribe function. */
  onQuickOpen: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('menu:quickOpen', listener);
    return () => {
      ipcRenderer.removeListener('menu:quickOpen', listener);
    };
  },
  /** Lists files under `rootDir` asynchronously for Quick Open, cancelling any prior scan for this window. */
  listQuickOpenFiles: (rootDir: string, requestId: number) =>
    ipcRenderer.invoke('quickOpen:listFiles', rootDir, requestId) as Promise<
      | { ok: true; files: string[]; truncated: boolean; cancelled: boolean }
      | { ok: false; error: string; cancelled: boolean }
    >,
  /** Cancels an in-flight Quick Open directory scan for this window. */
  cancelQuickOpen: (requestId?: number) =>
    ipcRenderer.invoke('quickOpen:cancel', requestId) as Promise<void>,
  /** Fetches the persisted recent files and recent folders lists. */
  getRecentEntries: () =>
    ipcRenderer.invoke('recent:list') as Promise<{ recentFiles: string[]; recentFolders: string[] }>,
  onSaveFile: (callback: () => void) => ipcRenderer.on('menu:save', () => callback()),
  onSaveAsFile: (callback: () => void) => ipcRenderer.on('menu:saveAs', () => callback()),
  onSaveAllFiles: (callback: () => void) => ipcRenderer.on('menu:saveAll', () => callback()),
  onCloseTab: (callback: () => void) => ipcRenderer.on('menu:closeTab', () => callback()),
  onReopenClosedTab: (callback: () => void) => ipcRenderer.on('menu:reopenClosedTab', () => callback()),
  onDuplicateTab: (callback: () => void) => ipcRenderer.on('menu:duplicateTab', () => callback()),
  onFind: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('menu:find', listener);
    return () => {
      ipcRenderer.removeListener('menu:find', listener);
    };
  },
  onReplace: (callback: () => void) => ipcRenderer.on('menu:replace', () => callback()),
  onFindInTabs: (callback: () => void) => ipcRenderer.on('menu:findInTabs', () => callback()),
  onGoToLine: (callback: () => void) => ipcRenderer.on('menu:goToLine', () => callback()),
  onToggleWhitespace: (callback: () => void) => ipcRenderer.on('menu:toggleWhitespace', () => callback()),
  onToggleExplorer: (callback: () => void) => ipcRenderer.on('menu:toggleExplorer', () => callback()),
  /** View → Panels → <panel> clicked (main: `menu:toggleSidebarPanel`). */
  onToggleSidebarPanel: (callback: (id: SidebarPanelId) => void) =>
    ipcRenderer.on('menu:toggleSidebarPanel', (_: unknown, id: SidebarPanelId) => callback(id)),
  /** View → Panels → Show All Panels clicked (main: `menu:showAllSidebarPanels`). */
  onShowAllSidebarPanels: (callback: () => void) => ipcRenderer.on('menu:showAllSidebarPanels', () => callback()),
  /** Reports the main window's panel visibility so main can update the View → Panels checkmarks. */
  setSidebarPanelVisibility: (visibility: SidebarPanelVisibility) =>
    ipcRenderer.invoke('view:setSidebarPanelVisibility', visibility) as Promise<void>,
  onToggleSplitView: (callback: () => void) => ipcRenderer.on('menu:toggleSplitView', () => callback()),
  onToggleTerminal: (callback: () => void) => ipcRenderer.on('menu:toggleTerminal', () => callback()),
  onNewTerminal: (callback: () => void) => ipcRenderer.on('menu:newTerminal', () => callback()),
  onToggleDiffView: (callback: () => void) => ipcRenderer.on('menu:toggleDiffView', () => callback()),
  onCompareWithClipboard: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('menu:compareClipboard', listener);
    return () => ipcRenderer.removeListener('menu:compareClipboard', listener);
  },
  getAlwaysOnTop: () => ipcRenderer.invoke('window:getAlwaysOnTop') as Promise<boolean>,
  setAlwaysOnTop: (flag: boolean) => ipcRenderer.invoke('window:setAlwaysOnTop', flag) as Promise<boolean>,
  toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggleAlwaysOnTop') as Promise<boolean>,
  onAlwaysOnTopChanged: (callback: (alwaysOnTop: boolean) => void) =>
    ipcRenderer.on('window:alwaysOnTopChanged', (_, flag: boolean) => callback(flag)),
  setWindowDirty: (dirty: boolean) => ipcRenderer.invoke('window:setDirty', dirty) as Promise<void>,
  confirmWindowClose: () => ipcRenderer.invoke('window:confirmClose') as Promise<void>,
  /** Pop-out only: the user cancelled the close prompt (also aborts a pending main-window close). */
  cancelWindowClose: () => ipcRenderer.invoke('window:cancelClose') as Promise<void>,
  onWindowCloseRequested: (callback: () => void) =>
    ipcRenderer.on('window:closeRequested', () => callback()),
  onTextOperation: (callback: (operation: string) => void) =>
    ipcRenderer.on('menu:textOperation', (_, operation: string) => callback(operation)),
  onFormat: (callback: () => void) => ipcRenderer.on('menu:format', () => callback()),
  onToggleReadOnly: (callback: () => void) => ipcRenderer.on('menu:toggleReadOnly', () => callback()),
  onThemeChange: (callback: (theme: string) => void) => ipcRenderer.on('menu:themeChange', (_, theme) => callback(theme)),
  onPrintPreview: (callback: () => void) => ipcRenderer.on('menu:printPreview', () => callback()),
  onOpenSettings: (callback: () => void) => ipcRenderer.on('menu:openSettings', () => callback()),
  onOpenShortcuts: (callback: () => void) => ipcRenderer.on('menu:openShortcuts', () => callback()),
  onOpenHelp: (callback: () => void) => ipcRenderer.on('menu:openHelp', () => callback()),
  onShowAllCommands: (callback: () => void) => ipcRenderer.on('menu:showAllCommands', () => callback()),
  onOpenFileFromArgs: (callback: (filePath: string) => void) => ipcRenderer.on('file:openFromArgs', (_, filePath) => callback(filePath)),
  onOpenFolderFromArgs: (callback: (dirPath: string) => void) =>
    ipcRenderer.on('folder:openFromArgs', (_, dirPath: string) => callback(dirPath)),
  printPreview: (content: string, language: string, title: string) =>
    ipcRenderer.invoke('print:preview', content, language, title),

  // Pop-out: move a tab to a new standalone window
  popoutTab: (tabData: unknown) => ipcRenderer.invoke('window:popout', tabData),
  onPopoutActiveTab: (callback: () => void) => ipcRenderer.on('menu:popoutActiveTab', () => callback()),
  // Pull model: renderer calls this from useEffect to avoid the race condition
  // where a push ('popout:init') could arrive before the listener was registered.
  getPopoutData: () => ipcRenderer.invoke('popout:get-data'),
  // Move tab back from popout to main window
  moveToMain: (tabData: unknown) => ipcRenderer.invoke('window:moveToMain', tabData),
  onMoveToMain: (callback: () => void) => ipcRenderer.on('menu:moveToMain', () => callback()),
  onAddTab: (callback: (tabData: unknown) => void) => ipcRenderer.on('menu:addTab', (_, tabData) => callback(tabData)),

  // Markdown / HTML preview popup windows (one per editor tab, keyed by `tabId`)
  openMarkdownPreview: (data: MarkdownPreviewPayload) =>
    ipcRenderer.invoke('markdown:openPreview', data) as Promise<boolean>,
  updateMarkdownPreview: (data: MarkdownPreviewPayload) =>
    ipcRenderer.invoke('markdown:updatePreview', data),
  closeMarkdownPreview: (tabId: string) => ipcRenderer.invoke('markdown:closePreview', tabId),
  getMarkdownPreviewData: () => ipcRenderer.invoke('markdown:getPreviewData'),
  onMarkdownPreviewUpdate: (callback: (data: MarkdownPreviewPayload) => void) => {
    const listener = (_: unknown, data: MarkdownPreviewPayload) => callback(data);
    ipcRenderer.on('markdown:previewUpdate', listener);
    return () => {
      ipcRenderer.removeListener('markdown:previewUpdate', listener);
    };
  },
  onMarkdownPreview: (callback: () => void) => ipcRenderer.on('menu:markdownPreview', () => callback()),
  getOpenMarkdownPreviewTabIds: () =>
    ipcRenderer.invoke('markdown:getOpenPreviewTabIds') as Promise<string[]>,
  /** Opens a file linked from a preview in the main editor window; resolves false if it is not a readable file. */
  openPreviewLinkInEditor: (filePath: string) =>
    ipcRenderer.invoke('markdown:openFileInEditor', filePath) as Promise<boolean>,
  onMarkdownPreviewVisibilityChanged: (callback: (openTabIds: string[]) => void) =>
    ipcRenderer.on('markdown:previewVisibilityChanged', (_, openTabIds: string[]) => callback(openTabIds)),

  // Mermaid diagram pop-outs (opened from and owned by a Markdown preview: a preview popup or an editor window's inline "Preview only" view)
  /** Markdown previews (popup or inline): opens or focuses the pop-out for one rendered diagram. */
  openDiagramPopout: (request: DiagramOpenRequest) =>
    ipcRenderer.invoke('diagram:open', request) as Promise<boolean>,
  /** Markdown previews (popup or inline): pushes re-rendered diagrams to open pop-outs and closes stale ones. */
  syncDiagramPopouts: (request: DiagramSyncRequest) =>
    ipcRenderer.invoke('diagram:sync', request) as Promise<void>,
  /** Markdown previews (popup or inline): diagrams that currently have a pop-out open. */
  getOpenDiagramPopouts: () => ipcRenderer.invoke('diagram:getOpenPopouts') as Promise<DiagramRef[]>,
  /** Markdown previews (popup or inline): notified when its set of open diagram pop-outs changes. Returns an unsubscribe function. */
  onDiagramPopoutsChanged: (callback: (refs: DiagramRef[]) => void) => {
    const listener = (_: unknown, refs: DiagramRef[]) => callback(refs);
    ipcRenderer.on('diagram:popoutsChanged', listener);
    return () => {
      ipcRenderer.removeListener('diagram:popoutsChanged', listener);
    };
  },
  /** Diagram pop-out only: fetches the diagram to display. */
  getDiagramPopoutData: () => ipcRenderer.invoke('diagram:getData') as Promise<DiagramWindowData | null>,
  /** Diagram pop-out only: live diagram updates. Returns an unsubscribe function. */
  onDiagramPopoutUpdate: (callback: (data: DiagramWindowData) => void) => {
    const listener = (_: unknown, data: DiagramWindowData) => callback(data);
    ipcRenderer.on('diagram:update', listener);
    return () => {
      ipcRenderer.removeListener('diagram:update', listener);
    };
  },
  // Cleanup listeners
  removeListeners: () => {
    ipcRenderer.removeAllListeners('menu:new');
    ipcRenderer.removeAllListeners('menu:open');
    ipcRenderer.removeAllListeners('menu:openFolder');
    ipcRenderer.removeAllListeners('menu:quickOpen');
    ipcRenderer.removeAllListeners('menu:save');
    ipcRenderer.removeAllListeners('menu:saveAs');
    ipcRenderer.removeAllListeners('menu:saveAll');
    ipcRenderer.removeAllListeners('menu:closeTab');
    ipcRenderer.removeAllListeners('menu:reopenClosedTab');
    ipcRenderer.removeAllListeners('menu:duplicateTab');
    ipcRenderer.removeAllListeners('file:externalChange');
    ipcRenderer.removeAllListeners('file:externalDelete');
    ipcRenderer.removeAllListeners('menu:find');
    ipcRenderer.removeAllListeners('menu:replace');
    ipcRenderer.removeAllListeners('menu:findInTabs');
    ipcRenderer.removeAllListeners('menu:goToLine');
    ipcRenderer.removeAllListeners('menu:toggleWhitespace');
    ipcRenderer.removeAllListeners('menu:toggleExplorer');
    ipcRenderer.removeAllListeners('menu:toggleSidebarPanel');
    ipcRenderer.removeAllListeners('menu:showAllSidebarPanels');
    ipcRenderer.removeAllListeners('menu:toggleSplitView');
    ipcRenderer.removeAllListeners('menu:toggleDiffView');
    ipcRenderer.removeAllListeners('menu:compareClipboard');
    ipcRenderer.removeAllListeners('window:alwaysOnTopChanged');
    ipcRenderer.removeAllListeners('window:closeRequested');
    ipcRenderer.removeAllListeners('menu:textOperation');
    ipcRenderer.removeAllListeners('menu:format');
    ipcRenderer.removeAllListeners('menu:toggleReadOnly');
    ipcRenderer.removeAllListeners('menu:themeChange');
    ipcRenderer.removeAllListeners('menu:printPreview');
    ipcRenderer.removeAllListeners('menu:openSettings');
    ipcRenderer.removeAllListeners('menu:openShortcuts');
    ipcRenderer.removeAllListeners('menu:openHelp');
    ipcRenderer.removeAllListeners('menu:showAllCommands');
    ipcRenderer.removeAllListeners('file:openFromArgs');
    ipcRenderer.removeAllListeners('folder:openFromArgs');
    ipcRenderer.removeAllListeners('menu:popoutActiveTab');
    ipcRenderer.removeAllListeners('menu:moveToMain');
    ipcRenderer.removeAllListeners('menu:addTab');
    ipcRenderer.removeAllListeners('menu:markdownPreview');
    ipcRenderer.removeAllListeners('markdown:previewVisibilityChanged');
  }
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
