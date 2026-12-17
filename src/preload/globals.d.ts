import type { EncodingKind } from '../shared/encodings';
import type { SessionData } from '../shared/session';
import type { LogChunk, LogCursor } from '../shared/log';
import type { WorkspaceList, WorkspaceRequest } from '../shared/workspaces';
import type { EditorPreferences } from '../shared/editorPreferences';
import type { EditorLayoutState, ExpandedFoldersByRoot, TabViewState } from '../shared/layout';
import type { SidebarPanelId, SidebarPanelVisibility } from '../shared/sidebarPanels';
import type {
  PtyCreateOptions,
  PtyCreateResult,
  PtyDataEvent,
  PtyExitEvent,
  TerminalChoices,
  TerminalPreference,
} from '../shared/terminal';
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
import type { FilePage, PagedFile } from '../shared/largeFile';

export type { EncodingKind };

/** A file read from disk, with content normalized to LF line endings. */
export interface OpenedFile {
  paged?: PagedFile;
  filePath: string;
  content: string;
  eol: 'LF' | 'CRLF';
  encoding?: EncodingKind;
  byteSize?: number;
}

declare global {
  interface Window {
    electronAPI: {
      /** Resolves with every file that could be read, or null if canceled / none could be read. */
      openFileDialog: () => Promise<OpenedFile[] | null>;
      /** Reads one bounded page of an unchanged large file. */
      readLargePage: (filePath: string, file: PagedFile, index: number) => Promise<FilePage>;
      /** Read the newest bounded log tail, or continue from a previously returned byte cursor. */
      readLogChunk: (filePath: string, cursor?: LogCursor) => Promise<LogChunk>;
      saveFileDialog: (
        filePath: string | null,
        content: string,
        eol?: 'LF' | 'CRLF',
        encoding?: EncodingKind,
        options?: { defaultPath?: string; suggestedName?: string; disallowOverwritePath?: string }
      ) => Promise<string | null>;
      confirmUnsavedChanges: (tabTitle: string) => Promise<'save' | 'dont-save' | 'cancel'>;
      confirmReloadExternalChange: (tabTitle: string) => Promise<'reload' | 'keep'>;
      /** Warn that `count` characters can't be saved in `encodingLabel`; resolves true to save anyway. */
      confirmLossyEncoding: (tabTitle: string, encodingLabel: string, count: number) => Promise<boolean>;
      /** Confirm discarding unsaved changes to reopen a file with another encoding. */
      confirmReopenWithEncoding: (tabTitle: string, encodingLabel: string) => Promise<boolean>;
      readFile: (
        filePath: string,
        options?: { encoding?: EncodingKind; trackRecent?: boolean }
      ) => Promise<OpenedFile | null>;
      renameFile: (
        oldPath: string,
        newName: string
      ) => Promise<{ ok: true; newPath: string } | { ok: false; error: string }>;
      getPathForFile: (file: File) => string;
      showItemInFolder: (filePath: string) => Promise<void>;
      /** null = home folder (e.g. for unsaved tabs). */
      openInTerminal: (filePath: string | null) => Promise<boolean>;
      getTerminalChoices: () => Promise<TerminalChoices>;
      ptyCreate: (options: PtyCreateOptions) => Promise<PtyCreateResult>;
      ptyWrite: (id: number, data: string) => void;
      ptyResize: (id: number, cols: number, rows: number) => void;
      ptyKill: (id: number) => Promise<void>;
      onPtyData: (callback: (event: PtyDataEvent) => void) => () => void;
      onPtyExit: (callback: (event: PtyExitEvent) => void) => () => void;
      copyToClipboard: (text: string) => Promise<void>;
      readClipboardText: () => Promise<string>;
      /** Report this window's open files (and their encodings) for external-change detection. */
      syncWatchedFiles: (files: Array<{ filePath: string; encoding?: EncodingKind }>) => Promise<void>;
      onExternalFileChange: (
        callback: (data: OpenedFile) => void
      ) => void;
      onExternalFileDelete: (callback: (data: { filePath: string }) => void) => void;

      /** Manage named sessions. Switching commits the outgoing snapshot before changing the active workspace. */
      manageWorkspaces: (request: WorkspaceRequest) => Promise<WorkspaceList>;
      saveSession: (session: {
        activeTabId: string | null;
        tabs: Array<{
          id: string;
          title: string;
          filePath: string | null;
          content: string;
          isDirty: boolean;
          eol?: 'LF' | 'CRLF';
          encoding?: EncodingKind;
          readOnly?: boolean;
          viewState?: TabViewState;
        }>;
      }) => Promise<boolean>;
      /** Synchronous session flush used during window close (`beforeunload`/`pagehide`). */
      saveSessionSync?: (session: {
        activeTabId: string | null;
        tabs: Array<{
          id: string;
          title: string;
          filePath: string | null;
          content: string;
          isDirty: boolean;
          eol?: 'LF' | 'CRLF';
          encoding?: EncodingKind;
          readOnly?: boolean;
          viewState?: TabViewState;
        }>;
      }) => boolean;
      /** Recovery warnings indicate a partial restore; do not overwrite the original session. */
      loadSession: () => Promise<SessionData | null>;

      loadSettings: () => Promise<{
        sessionDir: string | null;
        theme?: string | null;
        externalTerminal?: TerminalPreference;
        integratedShell?: TerminalPreference;
        terminalFont?: string | null;
        explorerFolderPath?: string | null;
        explorerVisible?: boolean;
        explorerWidth?: number;
        explorerExpandedFolders?: ExpandedFoldersByRoot;
        editorLayout?: EditorLayoutState;
        favoriteFolders?: string[];
        /** Left sidebar panel visibility (View → Panels). Missing entries = visible. */
        sidebarPanels?: Partial<SidebarPanelVisibility>;
        /** Editor preferences (font, indentation, wrap, minimap, line numbers, whitespace). */
        editorPreferences?: EditorPreferences;
      }>;
      /** Merges the given fields into the stored settings. */
      saveSettings: (settings: {
        sessionDir?: string | null;
        theme?: string | null;
        externalTerminal?: TerminalPreference;
        integratedShell?: TerminalPreference;
        terminalFont?: string | null;
        explorerFolderPath?: string | null;
        explorerVisible?: boolean;
        explorerWidth?: number;
        explorerExpandedFolders?: ExpandedFoldersByRoot;
        editorLayout?: EditorLayoutState;
        favoriteFolders?: string[];
        /** Left sidebar panel visibility (View → Panels). Missing entries = visible. */
        sidebarPanels?: Partial<SidebarPanelVisibility>;
        /** Editor preferences (font, indentation, wrap, minimap, line numbers, whitespace). */
        editorPreferences?: Partial<EditorPreferences>;
      }) => Promise<boolean>;
      /** Validates, persists, and broadcasts a partial editor preferences update to all windows. */
      setEditorPreferences: (patch: Partial<EditorPreferences>) => Promise<EditorPreferences>;
      /** Resets editor preferences to defaults, persists, and broadcasts to all windows. */
      resetEditorPreferences: () => Promise<EditorPreferences>;
      /** Subscribes to live editor preference broadcasts from main. Returns an unsubscribe function. */
      onEditorPreferencesChanged: (callback: (prefs: EditorPreferences) => void) => () => void;
      applyNativeTheme: (theme: string) => Promise<void>;
      getDefaultSessionDir: () => Promise<string>;
      openDirDialog: () => Promise<string | null>;
      openInExplorer: (dirPath: string) => Promise<void>;
      openExplorerFolderDialog: () => Promise<string | null>;
      /** Record a user-initiated folder open in File -> Open Recent. */
      addRecentFolder: (dirPath: string) => Promise<void>;
      readDirectory: (
        dirPath: string
      ) => Promise<
        | { ok: true; dirPath: string; name: string; entries: Array<{ name: string; path: string; isDirectory: boolean }> }
        | { ok: false; error: string }
      >;
      deletePath: (targetPath: string) => Promise<{ ok: true } | { ok: false; error: string }>;
      createFile: (
        parentDirPath: string,
        name: string
      ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
      createFolder: (
        parentDirPath: string,
        name: string
      ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
      syncWatchedDirs: (dirPaths: string[]) => Promise<void>;
      onExplorerDirChanged: (callback: (dirPath: string) => void) => () => void;
      /** Runs `git status` for the repository containing `dirPath` (File Explorer overlays). */
      getGitStatus: (dirPath: string) => Promise<GitStatusResult>;
      /** Watches the `.git` folder of the repository containing `dirPath`; null stops watching. */
      watchGitRepo: (dirPath: string | null) => Promise<void>;
      /** Fires when the watched repository's `.git` folder changes (commit, stage, checkout, ...). */
      onGitRepoChanged: (callback: (repoRoot: string) => void) => () => void;
      /** Runs one whitelisted Git operation (pull, push, commit, add, revert, ...). */
      runGitOperation: (op: GitOperation) => Promise<GitCommandResult>;
      /** Changed files under `scopePath`, or the whole repository when omitted (Commit / Revert dialogs). */
      getGitChanges: (cwd: string, scopePath?: string) => Promise<GitChangesResult>;
      /** HEAD vs working-tree contents of `filePath`, HEAD vs index with `options.staged`, or parent vs commit when `options.revision` is set. */
      getGitDiff: (cwd: string, filePath: string, options?: { revision?: string; oldPath?: string; staged?: boolean }) => Promise<GitDiffResult>;
      /**
       * Source Control panel: staged, unstaged (incl. untracked) and conflicted changes of the
       * repository containing `cwd`, plus branch, upstream and ahead/behind counts.
       */
      getGitSourceControl: (cwd: string) => Promise<GitSourceControlResult>;
      /** Recent commits touching `targetPath` (`allBranches` = `git log --all`). */
      getGitLog: (cwd: string, targetPath: string, isDirectory: boolean, allBranches?: boolean) => Promise<GitLogResult>;
      /** Message and changed files of commit `hash`. */
      getGitCommitDetails: (cwd: string, hash: string) => Promise<GitCommitDetailsResult>;
      /** Local and remote-tracking branches of the repository containing `cwd`. */
      getGitBranches: (cwd: string) => Promise<GitBranchesResult>;
      /** Opens a Git dialog in a native modal window; resolves with its result, or null when canceled. */
      openGitDialog: (request: GitDialogRequest) => Promise<GitDialogResult | null>;
      /** In a Git dialog window: the request it was opened with. */
      getGitDialogRequest: () => Promise<GitDialogRequest | null>;
      /** In a Git dialog window: report success to the opener and close. */
      completeGitDialog: (result: GitDialogResult) => Promise<void>;
      /** In a Git dialog window: close without a result. */
      closeGitDialog: () => Promise<void>;
      getContextMenuStatus: () => Promise<{ supported: boolean; enabled: boolean }>;
      setContextMenuEnabled: (
        enable: boolean
      ) => Promise<{ ok: true; enabled: boolean } | { ok: false; enabled: boolean; error: string }>;
      getCliCommandStatus: () => Promise<{
        supported: boolean;
        enabled: boolean;
        commandPath: string | null;
      }>;
      setCliCommandEnabled: (
        enable: boolean
      ) => Promise<
        | { ok: true; enabled: boolean; commandPath: string | null }
        | { ok: false; enabled: boolean; commandPath: string | null; error: string }
      >;

      onNewFile: (callback: () => void) => void;
      onOpenFile: (callback: () => void) => void;
      onOpenFolder: (callback: () => void) => void;
      /** Quick Open modal trigger (main window only). Returns an unsubscribe function. */
      onQuickOpen: (callback: () => void) => () => void;
      /** Lists files under `rootDir` asynchronously for Quick Open. */
      listQuickOpenFiles: (
        rootDir: string,
        requestId: number
      ) => Promise<
        | { ok: true; files: string[]; truncated: boolean; cancelled: boolean }
        | { ok: false; error: string; cancelled: boolean }
      >;
      /** Cancels an in-flight Quick Open directory scan. */
      cancelQuickOpen: (requestId?: number) => Promise<void>;
      /** Fetches the persisted recent files and recent folders lists. */
      getRecentEntries: () => Promise<{ recentFiles: string[]; recentFolders: string[] }>;
      onSaveFile: (callback: () => void) => void;
      onSaveAsFile: (callback: () => void) => void;
      onSaveAllFiles: (callback: () => void) => void;
      onCloseTab: (callback: () => void) => void;
      onReopenClosedTab: (callback: () => void) => void;
      onDuplicateTab: (callback: () => void) => void;
      /** Returns an unsubscribe function. */
      onFind: (callback: () => void) => () => void;
      onReplace: (callback: () => void) => void;
      onFindInTabs: (callback: () => void) => void;
      onGoToLine: (callback: () => void) => void;
      onToggleWhitespace: (callback: () => void) => void;
      onToggleExplorer: (callback: () => void) => void;
      /** View → Panels → <panel> clicked: flip that left sidebar panel's visibility (main window only). */
      onToggleSidebarPanel: (callback: (id: SidebarPanelId) => void) => void;
      /** View → Panels → Show All Panels clicked. */
      onShowAllSidebarPanels: (callback: () => void) => void;
      /** Reports the main window's sidebar panel visibility so the View → Panels checkmarks stay in sync. */
      setSidebarPanelVisibility: (visibility: SidebarPanelVisibility) => Promise<void>;
      onToggleSplitView: (callback: () => void) => void;
      onToggleTerminal: (callback: () => void) => void;
      onNewTerminal: (callback: () => void) => void;
      onToggleDiffView: (callback: () => void) => void;
      onCompareWithClipboard: (callback: () => void) => () => void;
      getAlwaysOnTop: () => Promise<boolean>;
      setAlwaysOnTop: (flag: boolean) => Promise<boolean>;
      toggleAlwaysOnTop: () => Promise<boolean>;
      onAlwaysOnTopChanged: (callback: (alwaysOnTop: boolean) => void) => void;
      /** Pop-out only: report whether the tab has unsaved changes (guards window close). */
      setWindowDirty: (dirty: boolean) => Promise<void>;
      /** Pop-out only: close the window after unsaved changes were resolved. */
      confirmWindowClose: () => Promise<void>;
      /** Pop-out only: the user cancelled the close prompt (also aborts a pending main-window close). */
      cancelWindowClose: () => Promise<void>;
      /** Pop-out only: main asks the renderer to confirm closing a dirty window. */
      onWindowCloseRequested: (callback: () => void) => void;
      onTextOperation: (callback: (operation: string) => void) => void;
      onFormat: (callback: () => void) => void;
      /** Edit → Toggle Read-only Mode menu item (`menu:toggleReadOnly`). */
      onToggleReadOnly: (callback: () => void) => void;
      onThemeChange: (callback: (theme: string) => void) => void;
      onPrintPreview: (callback: () => void) => void;
      onOpenSettings: (callback: () => void) => void;
      onOpenShortcuts: (callback: () => void) => void;
      onOpenHelp: (callback: () => void) => void;
      onShowAllCommands: (callback: () => void) => void;
      onOpenFileFromArgs: (callback: (filePath: string) => void) => void;
      onOpenFolderFromArgs: (callback: (dirPath: string) => void) => void;
      printPreview: (content: string, language: string, title: string) => Promise<void>;

      onPopoutActiveTab: (callback: () => void) => void;
      popoutTab: (tabData: {
        paged?: PagedFile;
        byteSize?: number;
        id: string;
        title: string;
        filePath: string | null;
        content: string;
        isDirty?: boolean;
        language?: string;
        eol?: 'LF' | 'CRLF';
        encoding?: EncodingKind;
        readOnly?: boolean;
      }) => Promise<void>;
      getPopoutData: () => Promise<{
        paged?: PagedFile;
        byteSize?: number;
        id: string;
        title: string;
        filePath: string | null;
        content: string;
        isDirty?: boolean;
        language?: string;
        eol?: 'LF' | 'CRLF';
        encoding?: EncodingKind;
        readOnly?: boolean;
      } | null>;
      moveToMain: (tabData: {
        paged?: PagedFile;
        byteSize?: number;
        id: string;
        title: string;
        filePath: string | null;
        content: string;
        isDirty?: boolean;
        language?: string;
        eol?: 'LF' | 'CRLF';
        encoding?: EncodingKind;
        readOnly?: boolean;
      }) => Promise<void>;
      onMoveToMain: (callback: () => void) => void;
      onAddTab: (callback: (tabData: {
        paged?: PagedFile;
        byteSize?: number;
        id: string;
        title: string;
        filePath: string | null;
        content: string;
        isDirty?: boolean;
        language?: string;
        eol?: 'LF' | 'CRLF';
        encoding?: EncodingKind;
        readOnly?: boolean;
      }) => void) => void;

      openMarkdownPreview: (data: {
        tabId?: string;
        title: string;
        filePath: string | null;
        content: string;
        theme?: 'light' | 'dark';
        mode?: 'markdown' | 'html' | 'unsupported';
      }) => Promise<boolean | void>;
      updateMarkdownPreview: (data: {
        tabId?: string;
        title: string;
        filePath: string | null;
        content: string;
        theme?: 'light' | 'dark';
        mode?: 'markdown' | 'html' | 'unsupported';
      }) => Promise<void>;
      closeMarkdownPreview: (tabId: string) => Promise<void>;
      getMarkdownPreviewData: () => Promise<{
        tabId?: string;
        title: string;
        filePath: string | null;
        content: string;
        theme?: 'light' | 'dark';
        mode?: 'markdown' | 'html' | 'unsupported';
      } | null>;
      onMarkdownPreviewUpdate: (
        callback: (data: {
          title: string;
          filePath: string | null;
          content: string;
          theme?: 'light' | 'dark';
          mode?: 'markdown' | 'html' | 'unsupported';
        }) => void
      ) => () => void;
      onMarkdownPreview: (callback: () => void) => void;
      getOpenMarkdownPreviewTabIds: () => Promise<string[]>;
      /** Opens a file linked from a preview in the main editor window; resolves false if it is not a readable file. */
      openPreviewLinkInEditor: (filePath: string) => Promise<boolean>;
      onMarkdownPreviewVisibilityChanged: (callback: (openTabIds: string[]) => void) => void;

      /** Markdown previews (popup or inline): opens or focuses the pop-out window for one rendered Mermaid diagram. */
      openDiagramPopout: (request: DiagramOpenRequest) => Promise<boolean>;
      /** Markdown previews (popup or inline): pushes re-rendered diagrams to open pop-outs and closes ones whose diagram is gone. */
      syncDiagramPopouts: (request: DiagramSyncRequest) => Promise<void>;
      /** Markdown previews (popup or inline): diagrams that currently have a pop-out open. */
      getOpenDiagramPopouts: () => Promise<DiagramRef[]>;
      /** Markdown previews (popup or inline): notified when its open diagram pop-outs change. Returns an unsubscribe function. */
      onDiagramPopoutsChanged: (callback: (refs: DiagramRef[]) => void) => () => void;
      /** Diagram pop-out only: fetches the diagram to display. */
      getDiagramPopoutData: () => Promise<DiagramWindowData | null>;
      /** Diagram pop-out only: live diagram updates. Returns an unsubscribe function. */
      onDiagramPopoutUpdate: (callback: (data: DiagramWindowData) => void) => () => void;

      removeListeners: () => void;
    };
  }
}

export {};
