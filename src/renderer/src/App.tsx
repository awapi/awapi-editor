import React, { useState, useEffect } from 'react';
import Editor, * as MonacoReact from '@monaco-editor/react';
import { AlignLeft, Braces, Clipboard, Columns2, ListTree, Lock, LockOpen, Minimize2, Quote, RemoveFormatting, ArrowDownAZ, SquareTerminal, X } from 'lucide-react';
import './WorkspaceTools.css';
import WorkspacePicker from './WorkspacePicker';
import { useTheme } from './theme/ThemeContext';
import { useSessionPersistence, loadSession, SessionTab } from './useSessionPersistence';
import LanguageSelector from './LanguageSelector';
import LineEndingSelector from './LineEndingSelector';
import EncodingSelector from './EncodingSelector';
import SettingsModal from './SettingsModal';
import ShortcutsModal from './ShortcutsModal';
import HelpModal from './HelpModal';
import GoToLineModal from './GoToLineModal';
import QuickOpenModal from './QuickOpenModal';
import FindInTabsPanel, { type TabSearchMatch } from './FindInTabsPanel';
import { normalizeQuickOpenPathKey } from '../../shared/quickOpen';
import { applyTextOperation, type TextOperationKind } from './textOperations';
import type { EolKind } from './lineEndings';
import {
  type EncodingKind,
  DEFAULT_ENCODING,
  ENCODING_LABEL,
  countUnrepresentableCharacters,
  toEncodableContent,
  encodeString,
} from '../../shared/encodings';
import { inferLanguageFromFilename } from './languages';
import { buildDuplicateTab, canDuplicateTab } from './duplicateTab';
import { canMutateTab, canToggleReadOnly, isTabReadOnly, toggleReadOnlyFlag } from './readOnly';
import { isCsvTab } from './csv';
import { isHtmlTab, isMarkdownTab, isPreviewableTab } from './markdown';
import {
  isRasterImagePath,
  isSvgPath,
  getImageFormatLabel,
} from '../../shared/images';
import {
  DEFAULT_SIDEBAR_PANEL_VISIBILITY,
  isSidebarPanelId,
  normalizeSidebarPanelVisibility,
  type SidebarPanelId,
  type SidebarPanelVisibility,
} from '../../shared/sidebarPanels';
import {
  hasCustomIndentation,
  toMonacoEditorOptions,
} from '../../shared/editorPreferences';
import { useEditorPreferences } from './useEditorPreferences';
import {
  hidePanel,
  isSidebarShown,
  revealFolderTree,
  showAllPanels,
  toggleExplorer,
  togglePanel,
  type ExplorerVisibilityState,
} from './explorerVisibility';
import CsvGridEditor from './CsvGridEditor';
import ImageViewer, { type ImageViewerMetadata } from './ImageViewer';
import TerminalPanel from './TerminalPanel';
import { useTerminalSessions } from './useTerminalSessions';
import { isNewTerminalShortcut, isToggleTerminalShortcut } from './terminalKeys';
import FileExplorer, { getParentDirPath, normalizePathForCompare } from './FileExplorer';
import { SplitSash } from './SplitSash';
import MarkdownPreviewWindow from './MarkdownPreviewWindow';
import GitDiffView from './GitDiffView';
import { openGitDiffTab } from './gitDiffTabs';
import type { GitTarget } from './gitMenu';
import { clearPreviewScroll } from './usePreviewScrollRestore';
import JsonView, { type JsonViewMode } from './JsonView';
import LargeFileView from './LargeFileView';
import LogViewer from './LogViewer';
import { buttonStyle } from './buttonStyle';
import { REDUCED_FILE_BYTES, type PagedFile } from '../../shared/largeFile';
import type { OpenedFile } from '../../preload/globals';
import {
  countUnicodeCharacters,
  countWords,
  formatStatusFileSize,
  getEncodedTextByteSize,
} from '../../shared/statusMetrics';
import type { FolderReplacePreview } from '../../shared/folderSearch';
import { formatJson, minifyJson, sortJsonKeys, escapeJsonString, unescapeJsonString, type JsonNode } from '../../shared/jsonTools';
import {
  DEFAULT_EXPLORER_WIDTH,
  DEFAULT_SPLIT_RATIO,
  clampExplorerWidth,
  clampScrollOffset,
  clampTabViewState,
  normalizeExpandedFoldersByRoot,
  pruneExpandedFoldersForRoot,
  resolveRestoredEditorLayout,
  sanitizeTabViewState,
  type EditorViewMode,
  type ExpandedFoldersByRoot,
  type TabViewState,
} from '../../shared/layout';

/** True when this window was opened via "Pop out to new window" (single-file view). */
const isPopoutMode = typeof window !== 'undefined' && window.location.hash === '#popout';

const DiffEditorComponent: React.ComponentType<any> | undefined = (MonacoReact as any).DiffEditor;

interface Tab {
  id: string;
  title: string;
  filePath: string | null;
  content: string;
  isDirty?: boolean;
  /** The content as it existed on disk at the last open or save. Used to
   *  auto-clear the dirty flag when the user undoes all edits back to the
   *  saved state. Undefined means the saved state is unknown (e.g. a dirty
   *  tab restored from a previous session), so the tab stays dirty. */
  savedContent?: string;
  /** User-selected Monaco language id. When undefined, the language is
   *  inferred from the filename extension (or "plaintext" if none). */
  language?: string;
  /** Line-ending sequence used when saving the tab's content. Defaults to LF. */
  eol?: EolKind;
  /** Character encoding used when saving the tab's content. Defaults to utf-8. */
  encoding?: EncodingKind;
  /** Per-tab editor theme override. When undefined, the global theme is used.
   *  Only affects the Monaco editor surface, not the surrounding chrome. */
  themeOverride?: 'light' | 'dark';
  /** For CSV/TSV tabs: whether to render the spreadsheet grid ('grid', default) or raw text ('text'). */
  csvViewMode?: 'grid' | 'text';
  /** JSON tabs: text, tree, or split view. */
  jsonViewMode?: JsonViewMode;
  /** For SVG tabs: whether to render the image viewer ('preview', default) or XML code editor ('code'). */
  imageViewMode?: 'preview' | 'code';
  /** Optional file size in bytes as reported when opened from disk. */
  byteSize?: number;
  /** Both disk-backed viewers exclude partial content from edits, saves and full-file watches. */
  paged?: PagedFile | { kind: 'log' };
  /** Incremented when the file is updated on disk so image views reload fresh. */
  reloadToken?: number;
  /** True when opened via a single-click in the File Explorer (italic title; replaced by the next single-clicked file until pinned). */
  isPreview?: boolean;
  /** Per-tab read-only lock. Blocks mutations and overwriting the original file while keeping search/selection/copy enabled. */
  readOnly?: boolean;
  /** When set, the tab is a read-only Git diff of this target (opened from Source Control), not a document. */
  gitDiff?: GitTarget;
  /** A transient, read-only diff opened from clipboard text. Never persisted in session history. */
  clipboardDiff?: {
    original: string;
    modified: string;
    originalLabel: string;
    modifiedLabel: string;
    language: string;
  };
  /** Per-document cursor and scroll reading position. */
  viewState?: TabViewState;
}

const App: React.FC = () => {
  const terminals = useTerminalSessions(isPopoutMode ? null : undefined);
  const [workspaceKey, setWorkspaceKey] = useState(0);
  return <WorkspaceEditor key={workspaceKey} terminals={terminals} onSwitch={() => setWorkspaceKey(key => key + 1)} />;
};

const WorkspaceEditor: React.FC<{
  terminals: ReturnType<typeof useTerminalSessions>;
  onSwitch: () => void;
}> = ({ terminals, onSwitch }) => {
  const { currentTheme, colors, importThemeFromMain } = useTheme();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [clipboardDiffStatus, setClipboardDiffStatus] = useState<string | null>(null);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [secondaryTabId, setSecondaryTabId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<EditorViewMode>('single');
  const [splitRatio, setSplitRatio] = useState<number>(DEFAULT_SPLIT_RATIO);
  const [committedSplitRatio, setCommittedSplitRatio] = useState<number>(DEFAULT_SPLIT_RATIO);
  const splitContainerRef = React.useRef<HTMLDivElement | null>(null);
  const [explorerWidth, setExplorerWidth] = useState<number>(DEFAULT_EXPLORER_WIDTH);
  const [explorerExpandedFolders, setExplorerExpandedFolders] = useState<ExpandedFoldersByRoot | undefined>(undefined);
  const layoutSettingsReadyRef = React.useRef(false);
  const tabViewStatesRef = React.useRef<Map<string, TabViewState>>(new Map());
  const [viewStateVersion, setViewStateVersion] = useState<number>(0);
  const viewStateSaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const isRestoringPrimaryViewStateRef = React.useRef(false);
  const isRestoringSecondaryViewStateRef = React.useRef(false);
  const secondaryEditorDisposablesRef = React.useRef<Array<{ dispose: () => void }>>([]);
  const effectiveSecondaryTabIdRef = React.useRef<string | null>(null);
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(false);
  const { preferences: editorPrefs, updatePreferences: updateEditorPrefs } = useEditorPreferences();
  const wordWrap = editorPrefs.wordWrap;
  const showWhitespace = editorPrefs.renderWhitespace !== 'none';
  const toggleWordWrap = React.useCallback(() => {
    updateEditorPrefs({ wordWrap: !editorPrefs.wordWrap });
  }, [editorPrefs.wordWrap, updateEditorPrefs]);
  const toggleWhitespace = React.useCallback(() => {
    updateEditorPrefs({
      renderWhitespace: editorPrefs.renderWhitespace === 'none' ? 'all' : 'none',
    });
  }, [editorPrefs.renderWhitespace, updateEditorPrefs]);
  const toggleWhitespaceRef = React.useRef(toggleWhitespace);
  toggleWhitespaceRef.current = toggleWhitespace;
  const editorPrefsRef = React.useRef(editorPrefs);
  editorPrefsRef.current = editorPrefs;
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isGoToLineOpen, setIsGoToLineOpen] = useState(false);
  const [isQuickOpenOpen, setIsQuickOpenOpen] = useState(false);
  const [isFindInTabsOpen, setIsFindInTabsOpen] = useState(false);
  const [isExplorerOpen, setIsExplorerOpen] = useState(false);
  // Tabs of this window that currently have their own preview popup open.
  const [openPreviewTabIds, setOpenPreviewTabIds] = useState<string[]>([]);
  // "Preview only": every Markdown/HTML tab shows its rendered preview instead of the text editor.
  const [previewOnlyMode, setPreviewOnlyMode] = useState(false);
  // Bumped by the Find menu while the active tab is shown in "Preview only" mode.
  const [previewFindRequest, setPreviewFindRequest] = useState(0);
  const isActiveTabPreviewOnlyRef = React.useRef(false);
  const [explorerFolderPath, setExplorerFolderPath] = useState<string | null>(null);
  const [selectedExplorerFolderPath, setSelectedExplorerFolderPath] = useState<string | null>(null);
  const [favoriteFolders, setFavoriteFolders] = useState<string[]>([]);
  const [explorerRefreshToken, setExplorerRefreshToken] = useState(0);
  const explorerSettingsReadyRef = React.useRef(false);
  const explorerOverriddenByArgsRef = React.useRef(false);
  /** Which left sidebar panels are shown (View → Panels); persisted as settings.sidebarPanels. */
  const [sidebarPanelVisibility, setSidebarPanelVisibility] = useState<SidebarPanelVisibility>(
    () => ({ ...DEFAULT_SIDEBAR_PANEL_VISIBILITY }),
  );
  /** Set once persisted panel visibility has been applied, so defaults are never reported/saved first. */
  const [sidebarPanelsReady, setSidebarPanelsReady] = useState(false);
  const explorerVisibility: ExplorerVisibilityState = { explorerOpen: isExplorerOpen, panels: sidebarPanelVisibility };
  const explorerVisibilityRef = React.useRef(explorerVisibility);
  explorerVisibilityRef.current = explorerVisibility;
  const sidebarShown = isSidebarShown(explorerVisibility);
  const [tabContextMenu, setTabContextMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  const [closedTabs, setClosedTabs] = useState<Tab[]>([]);
  const [renameTarget, setRenameTarget] = useState<{ tabId: string; currentName: string } | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const editorRef = React.useRef<any>(null);
  const secondaryEditorRef = React.useRef<any>(null);
  const diffModifiedEditorRef = React.useRef<any>(null);
  const editorDisposablesRef = React.useRef<Array<{ dispose: () => void }>>([]);
  const secondaryEditorDisposableRef = React.useRef<{ dispose: () => void } | null>(null);
  const pendingJumpRef = React.useRef<{ lineNumber: number; column: number; matchLength?: number } | null>(null);
  const diffEditorDisposableRef = React.useRef<{ dispose: () => void } | null>(null);
  const diffEditorModelDisposableRef = React.useRef<{ dispose: () => void } | null>(null);
  const diffModifiedTabIdRef = React.useRef<string | null>(null);
  const popoutCloseInFlightRef = React.useRef(false);
  /**
   * File paths with an open "changed on disk" prompt, mapped to the latest disk
   * content reported while it is open. Further change events only update the
   * entry, so one prompt is shown and the user's choice applies to the newest content.
   */
  const reloadPromptsInFlightRef = React.useRef(
    new Map<string, OpenedFile>()
  );
  const [cursorPosition, setCursorPosition] = useState<{ line: number; column: number }>({ line: 1, column: 1 });
  const [selectionSummary, setSelectionSummary] = useState<{ lines: number; chars: number }>({ lines: 0, chars: 0 });
  const [imageMetadata, setImageMetadata] = useState<ImageViewerMetadata | null>(null);
  const [jsonStatus, setJsonStatus] = useState<string | null>(null);
  const jsonContainerRef = React.useRef<HTMLDivElement>(null);
  const [jsonRatio, setJsonRatio] = useState(DEFAULT_SPLIT_RATIO);
  const [jsonSelection, setJsonSelection] = useState<{ tabId: string; start: number; end: number }>();

  const updateSelectionSummary = React.useCallback((editor: any) => {
    const selection = editor?.getSelection?.();
    if (!selection || selection.isEmpty()) {
      setSelectionSummary({ lines: 0, chars: 0 });
      return;
    }

    const lines = Math.abs(selection.endLineNumber - selection.startLineNumber) + 1;

    let chars = 0;
    const model = editor?.getModel?.();
    if (model?.getValueLengthInRange) {
      chars = model.getValueLengthInRange(selection);
    } else if (model?.getValueInRange) {
      chars = model.getValueInRange(selection).length;
    }

    setSelectionSummary({ lines, chars });
  }, []);

  const resetStatusMetrics = React.useCallback(() => {
    setCursorPosition({ line: 1, column: 1 });
    setSelectionSummary({ lines: 0, chars: 0 });
  }, []);

  const addNewTab = (content = '', title = 'Untitled') => {
    const id = `tab-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const newTab: Tab = {
      id,
      title,
      filePath: null,
      content,
      isDirty: content !== '',
      savedContent: '',
      eol: 'LF',
      encoding: DEFAULT_ENCODING,
    };
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(id);
  };

  const handleDuplicateTab = (tabId: string) => {
    setTabContextMenu(null);
    if (isPopoutMode) return;
    const currentTabs = tabsRef.current;
    const source = currentTabs.find(t => t.id === tabId);
    if (!source || !canDuplicateTab(source)) return;

    const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const duplicated = buildDuplicateTab(
      source,
      currentTabs.map(t => t.title),
      id,
    );
    setTabs(prev => {
      const idx = prev.findIndex(t => t.id === tabId);
      if (idx === -1) return [...prev, duplicated];
      return [...prev.slice(0, idx + 1), duplicated, ...prev.slice(idx + 1)];
    });
    setActiveTabId(id);
  };

  /**
   * Warns before saving content that the tab's encoding can't represent
   * (those characters would be written as `?`). Resolves true to proceed.
   */
  const confirmLossySave = async (w: any, tab: Tab): Promise<boolean> => {
    const encoding = tab.encoding ?? DEFAULT_ENCODING;
    const count = countUnrepresentableCharacters(tab.content, encoding);
    if (count === 0) return true;
    const label = ENCODING_LABEL[encoding];
    if (w.electronAPI?.confirmLossyEncoding) {
      return w.electronAPI.confirmLossyEncoding(tab.title, label, count);
    }
    return typeof window.confirm === 'function'
      ? window.confirm(`${count} character(s) in "${tab.title}" cannot be represented in ${label} and will be saved as "?". Save anyway?`)
      : false;
  };

  /** Saves `tab` (in its encoding/EOL). Resolves to the saved path, or null if cancelled. */
  const invokeSaveFileDialog = async (
    w: any,
    tab: Tab,
    filePathOverride: string | null = tab.filePath,
  ): Promise<string | null> => {
    if (tab.paged || !(await confirmLossySave(w, tab))) return null;
    const eol = tab.eol ?? 'LF';
    const encoding = tab.encoding && tab.encoding !== DEFAULT_ENCODING ? tab.encoding : undefined;
    if (filePathOverride === null) {
      const saveOptions = tab.filePath
        ? {
            defaultPath: tab.filePath,
            suggestedName: tab.title,
            ...(isTabReadOnly(tab) ? { disallowOverwritePath: tab.filePath } : {}),
          }
        : { suggestedName: tab.title };
      return w.electronAPI.saveFileDialog(null, tab.content, eol, encoding, saveOptions);
    }
    if (encoding) {
      return w.electronAPI.saveFileDialog(filePathOverride, tab.content, eol, encoding);
    }
    return w.electronAPI.saveFileDialog(filePathOverride, tab.content, eol);
  };

  /** The tab's content as it reads back from disk after saving it in its encoding. */
  const contentAsSaved = (tab: Tab): string =>
    toEncodableContent(tab.content, tab.encoding ?? DEFAULT_ENCODING);

  /**
   * After a lossy save the buffer is replaced with what was written; otherwise
   * the current buffer is kept (it may contain edits made during the save dialog).
   */
  const savedContentPatch = (tab: Tab, savedContent: string): Partial<Tab> => {
    const contentPatch = savedContent !== tab.content ? { content: savedContent } : {};
    const normalized = savedContent.replace(/\r\n?/g, '\n');
    const onDiskContent = (tab.eol ?? 'LF') === 'CRLF'
      ? normalized.replace(/\n/g, '\r\n')
      : normalized;
    return {
      ...contentPatch,
      byteSize: encodeString(onDiskContent, tab.encoding ?? DEFAULT_ENCODING).byteLength,
    };
  };

  const tabsRef = React.useRef(tabs);
  const activeTabIdRef = React.useRef(activeTabId);
  // Read by closeTabsByIds, which also runs from IPC listeners registered once on mount.
  const secondaryTabIdRef = React.useRef(secondaryTabId);
  const closedTabsRef = React.useRef<Tab[]>(closedTabs);
  // Prevents the async init from running twice in React StrictMode
  const initDoneRef = React.useRef(false);

  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  secondaryTabIdRef.current = secondaryTabId;

  // Integrated terminal (main window only; pop-outs are single-file views).
  const activeFilePath = tabs.find(t => t.id === activeTabId)?.filePath ?? null;
  const terminalCwdForNew = explorerFolderPath ?? activeFilePath;
  const terminalCwdForNewRef = React.useRef<string | null>(terminalCwdForNew);
  terminalCwdForNewRef.current = terminalCwdForNew;
  const toggleTerminalRef = React.useRef(() => {});
  const lastTerminalToggleRef = React.useRef(0);
  toggleTerminalRef.current = () => {
    if (!terminals.isAvailable) return;
    // On macOS one Ctrl+` press can reach both the menu accelerator and the
    // keydown listener; collapse them into a single toggle.
    const now = Date.now();
    if (now - lastTerminalToggleRef.current < 150) return;
    lastTerminalToggleRef.current = now;
    terminals.togglePanel(terminalCwdForNewRef.current);
  };
  const newTerminalRef = React.useRef(() => {});
  const lastNewTerminalRef = React.useRef(0);
  newTerminalRef.current = () => {
    if (!terminals.isAvailable) return;
    // Same double-trigger guard as the toggle (menu accelerator + keydown on macOS).
    const now = Date.now();
    if (now - lastNewTerminalRef.current < 150) return;
    lastNewTerminalRef.current = now;
    void terminals.createSession(terminalCwdForNewRef.current);
  };

  useEffect(() => {
    if (isPopoutMode) return;
    // Capture phase so Ctrl+` works even while Monaco or xterm has focus.
    const onKeyDown = (e: KeyboardEvent) => {
      const toggle = isToggleTerminalShortcut(e);
      if (!toggle && !isNewTerminalShortcut(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (toggle) toggleTerminalRef.current();
      else newTerminalRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    tabsRef.current = tabs;
    activeTabIdRef.current = activeTabId;
  }, [tabs, activeTabId]);

  useEffect(() => {
    if (!activeTabId) {
      resetStatusMetrics();
    }
  }, [activeTabId, resetStatusMetrics]);

  useEffect(() => {
    return () => {
      if (viewStateSaveTimerRef.current !== null) {
        clearTimeout(viewStateSaveTimerRef.current);
        viewStateSaveTimerRef.current = null;
      }
      editorDisposablesRef.current.forEach(d => d.dispose());
      editorDisposablesRef.current = [];
      secondaryEditorDisposableRef.current?.dispose();
      secondaryEditorDisposableRef.current = null;
      secondaryEditorDisposablesRef.current.forEach(d => d.dispose());
      secondaryEditorDisposablesRef.current = [];
      diffEditorDisposableRef.current?.dispose();
      diffEditorDisposableRef.current = null;
      diffEditorModelDisposableRef.current?.dispose();
      diffEditorModelDisposableRef.current = null;
    };
  }, []);

  const getTabViewState = React.useCallback((tabId: string): TabViewState | undefined => {
    const cached = tabViewStatesRef.current.get(tabId);
    if (cached) return cached;
    const editor =
      tabId === activeTabIdRef.current && !isRestoringPrimaryViewStateRef.current
        ? editorRef.current
        : tabId === effectiveSecondaryTabIdRef.current && !isRestoringSecondaryViewStateRef.current
          ? secondaryEditorRef.current
          : null;
    if (!editor) return undefined;
    const position = editor.getPosition?.();
    if (!position || !Number.isFinite(position.lineNumber) || !Number.isFinite(position.column)) {
      return undefined;
    }
    const scrollTop = typeof editor.getScrollTop === 'function' ? editor.getScrollTop() : 0;
    const scrollLeft = typeof editor.getScrollLeft === 'function' ? editor.getScrollLeft() : 0;
    return sanitizeTabViewState({
      line: position.lineNumber,
      column: position.column,
      scrollTop,
      scrollLeft,
    });
  }, []);

  // Auto-save session whenever tabs, active tab, or reading position changes (disabled in popout windows)
  // Git and clipboard diff tabs are transient views and are not restored on the next launch.
  const persistedTabs = React.useMemo(() => tabs.filter(t => !t.gitDiff && !t.clipboardDiff), [tabs]);
  const persistedActiveTabId = persistedTabs.some(t => t.id === activeTabId) ? activeTabId : (persistedTabs[0]?.id ?? null);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionWarning, setSessionWarning] = useState<string | null>(null);
  const { failed: backupFailed, switchWorkspace } = useSessionPersistence(persistedTabs, persistedActiveTabId, sessionReady, {
    getTabViewState,
    viewStateVersion,
  });

  // Open files and their encodings, serialized so the watch-sync effect only
  // re-runs when a path or encoding actually changes (not on every keystroke).
  const watchedFilesKey = JSON.stringify(
    tabs
      .filter(t => !!t.filePath && !t.paged)
      .map(t => ({ filePath: t.filePath as string, encoding: t.encoding ?? DEFAULT_ENCODING })),
  );

  // Runs in pop-outs too: main routes external changes to every window that has the file open.
  useEffect(() => {
    const w = window as any;
    w.electronAPI?.syncWatchedFiles?.(JSON.parse(watchedFilesKey));
  }, [watchedFilesKey]);

  // Pop-outs report unsaved changes so main can guard closing the window.
  const popoutIsDirty = isPopoutMode && tabs.some(t => t.isDirty);
  useEffect(() => {
    if (!isPopoutMode) return;
    (window as any).electronAPI?.setWindowDirty?.(popoutIsDirty);
  }, [popoutIsDirty]);

  // Persist File Explorer visibility, folder path, and favorite folders once initial settings have loaded
  useEffect(() => {
    if (isPopoutMode || !explorerSettingsReadyRef.current) return;
    const w = window as any;
    w.electronAPI?.saveSettings?.({
      explorerVisible: isExplorerOpen,
      explorerFolderPath,
      favoriteFolders,
    });
  }, [isExplorerOpen, explorerFolderPath, favoriteFolders]);

  // Persist sidebar panel visibility and mirror it to main for the View → Panels checkmarks
  // (also re-sent after a renderer reload, since this runs once the settings are applied).
  useEffect(() => {
    if (isPopoutMode || !sidebarPanelsReady) return;
    const w = window as any;
    w.electronAPI?.saveSettings?.({ sidebarPanels: sidebarPanelVisibility });
    void w.electronAPI?.setSidebarPanelVisibility?.(sidebarPanelVisibility);
  }, [sidebarPanelVisibility, sidebarPanelsReady]);

  // Persist split/diff pane layout (view mode, secondary tab, and committed split proportion)
  useEffect(() => {
    if (isPopoutMode || !layoutSettingsReadyRef.current) return;
    const w = window as any;
    w.electronAPI?.saveSettings?.({
      editorLayout: {
        viewMode,
        secondaryTabId: viewMode === 'single' ? null : (secondaryTabId ?? null),
        splitRatio: committedSplitRatio,
      },
    });
  }, [viewMode, secondaryTabId, committedSplitRatio]);

  const handleExplorerWidthChange = React.useCallback((nextWidth: number) => {
    const clamped = clampExplorerWidth(nextWidth);
    setExplorerWidth(clamped);
    if (!isPopoutMode) {
      (window as any).electronAPI?.saveSettings?.({ explorerWidth: clamped });
    }
  }, []);

  const handleExpandedFoldersChange = React.useCallback((rootPath: string, expandedPaths: string[]) => {
    const normRoot = normalizePathForCompare(rootPath);
    if (!normRoot) return;
    setExplorerExpandedFolders(prev => {
      const next: ExpandedFoldersByRoot = { ...(prev ?? {}) };
      const pruned = pruneExpandedFoldersForRoot(expandedPaths, rootPath);
      if (pruned.length === 0) {
        delete next[normRoot];
      } else {
        next[normRoot] = pruned;
      }
      if (!isPopoutMode) {
        (window as any).electronAPI?.saveSettings?.({ explorerExpandedFolders: next });
      }
      return next;
    });
  }, []);

  /** Applies a sidebar open/panel-visibility transition (see explorerVisibility.ts). */
  const applyExplorerVisibility = React.useCallback((next: ExplorerVisibilityState) => {
    setIsExplorerOpen(next.explorerOpen);
    setSidebarPanelVisibility(next.panels);
  }, []);

  /** Panel header context menu → "Hide <Panel>" (same state path as View → Panels). */
  const handleHideSidebarPanel = React.useCallback((id: SidebarPanelId) => {
    applyExplorerVisibility(hidePanel(explorerVisibilityRef.current, id));
  }, [applyExplorerVisibility]);

  const handleToggleExplorer = React.useCallback(() => {
    applyExplorerVisibility(toggleExplorer(explorerVisibilityRef.current));
  }, [applyExplorerVisibility]);

  /** Opens the sidebar on a newly chosen folder, making sure the folder tree is visible. */
  const revealExplorerFolder = React.useCallback((dirPath: string) => {
    setExplorerFolderPath(dirPath);
    setIsExplorerOpen(true);
    setSidebarPanelVisibility(revealFolderTree);
  }, []);

  const handleRecordRecentFolder = React.useCallback((dirPath: string) => {
    if (!dirPath) return;
    const w = window as any;
    Promise.resolve(w.electronAPI?.addRecentFolder?.(dirPath)).catch((err: unknown) => {
      console.error('Failed to record recent folder:', err);
    });
  }, []);

  const handleToggleFavoriteFolder = React.useCallback((dirPath: string) => {
    if (!dirPath) return;
    const normTarget = normalizePathForCompare(dirPath);
    setFavoriteFolders(prev => {
      const exists = prev.some(f => normalizePathForCompare(f) === normTarget);
      if (exists) {
        return prev.filter(f => normalizePathForCompare(f) !== normTarget);
      }
      return [...prev, dirPath];
    });
  }, []);

  const handlePickExplorerFolder = React.useCallback(async () => {
    const w = window as any;
    if (!w.electronAPI?.openExplorerFolderDialog) return;
    try {
      const selected = await w.electronAPI.openExplorerFolderDialog();
      if (selected) {
        revealExplorerFolder(selected);
      }
    } catch (err) {
      console.error('Failed to open folder in Explorer:', err);
    }
  }, [revealExplorerFolder]);

  /**
   * Opens a file path in a tab, activating an existing tab if already open.
   * Returns `null` on success or an error message if the file could not be read.
   */
  const openFileByPath = React.useCallback(
    async (
      filePath: string,
      options?: { trackRecent?: boolean },
    ): Promise<string | null> => {
      const w = window as any;
      if (!filePath || !w.electronAPI?.readFile) {
        return 'Could not open file.';
      }
      const targetKey = normalizeQuickOpenPathKey(filePath);
      const existingTab = tabsRef.current.find(
        (t: Tab) => t.filePath && normalizeQuickOpenPathKey(t.filePath) === targetKey,
      );
      if (existingTab) {
        setActiveTabId(existingTab.id);
        return null;
      }
      try {
        const result = options
          ? await w.electronAPI.readFile(filePath, options)
          : await w.electronAPI.readFile(filePath);
        if (!result) {
          return 'Could not open file. It may have been moved, deleted, or is unreadable.';
        }
        const postAwaitKey = normalizeQuickOpenPathKey(result.filePath);
        const postAwaitExisting = tabsRef.current.find(
          (t: Tab) => t.filePath && normalizeQuickOpenPathKey(t.filePath) === postAwaitKey,
        );
        if (postAwaitExisting) {
          setActiveTabId(postAwaitExisting.id);
          return null;
        }
        const fileName = result.filePath.split(/[\\/]/).pop() || result.filePath;
        const id = `tab-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        setTabs(prev => [
          ...prev,
          {
            id,
            title: fileName,
            filePath: result.filePath,
            content: result.content,
            isDirty: false,
            savedContent: result.content,
            eol: result.eol,
            encoding: result.encoding ?? DEFAULT_ENCODING,
            byteSize: result.byteSize,
            paged: result.paged,
          },
        ]);
        setActiveTabId(id);
        return null;
      } catch (e) {
        console.error('Error opening file by path', e);
        return 'Could not open file. It may have been moved, deleted, or is unreadable.';
      }
    },
    [],
  );
  const openFileByPathRef = React.useRef(openFileByPath);
  openFileByPathRef.current = openFileByPath;

  const pinTab = React.useCallback((tabId: string) => {
    setTabs(prev =>
      prev.map(t => (t.id === tabId && t.isPreview ? { ...t, isPreview: false } : t)),
    );
  }, []);

  /** Opens (or focuses) a read-only Git diff tab for a Source Control row. */
  const handleOpenGitDiff = React.useCallback((target: GitTarget) => {
    const newId = `gitdiff-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const result = openGitDiffTab(tabsRef.current, target, newId);
    tabsRef.current = result.tabs;
    setTabs(result.tabs);
    setActiveTabId(result.activeId);
  }, []);

  const handleCompareWithClipboard = React.useCallback(async () => {
    setClipboardDiffStatus(null);
    const active = tabsRef.current.find(t => t.id === activeTabIdRef.current);
    if (!active || active.gitDiff || active.clipboardDiff || active.paged) {
      setClipboardDiffStatus('Open a document tab before comparing with the clipboard.');
      return;
    }

    try {
      const clipboardText = await window.electronAPI.readClipboardText();
      if (typeof clipboardText !== 'string') {
        setClipboardDiffStatus('Clipboard text is unavailable.');
        return;
      }
      if (clipboardText.length === 0) {
        setClipboardDiffStatus('The clipboard is empty.');
        return;
      }

      const id = `clipboarddiff-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const language = active.language ?? inferLanguageFromFilename(active.filePath ?? active.title);
      const tab: Tab = {
        id,
        title: `Clipboard vs ${active.title}`,
        filePath: null,
        content: '',
        isDirty: false,
        isPreview: false,
        readOnly: true,
        clipboardDiff: {
          original: clipboardText,
          modified: active.content,
          originalLabel: 'Clipboard',
          modifiedLabel: active.title,
          language,
        },
      };
      setTabs(prev => [...prev, tab]);
      setActiveTabId(id);
    } catch {
      setClipboardDiffStatus('Clipboard text is unavailable.');
    }
  }, []);

  const handleOpenFileFromExplorer = React.useCallback(
    async (filePath: string, options?: { preview?: boolean }) => {
      const wantPreview = options?.preview ?? true;
      const normTarget = normalizePathForCompare(filePath);
      const existingTab = tabsRef.current.find(
        t => t.filePath && normalizePathForCompare(t.filePath) === normTarget,
      );
      if (existingTab) {
        if (!wantPreview && existingTab.isPreview) {
          pinTab(existingTab.id);
        }
        setActiveTabId(existingTab.id);
        return;
      }

      const w = window as any;
      if (!w.electronAPI?.readFile) return;
      try {
        const result = await w.electronAPI.readFile(filePath, { trackRecent: true });
        if (!result) return;
        const normResultPath = normalizePathForCompare(result.filePath);
        const postAwaitExisting = tabsRef.current.find(
          t => t.filePath && normalizePathForCompare(t.filePath) === normResultPath,
        );
        if (postAwaitExisting) {
          if (!wantPreview && postAwaitExisting.isPreview) {
            pinTab(postAwaitExisting.id);
          }
          setActiveTabId(postAwaitExisting.id);
          return;
        }
        const fileName = result.filePath.split(/[\\/]/).pop() || result.filePath;
        const existingPreview = wantPreview
          ? tabsRef.current.find(t => t.isPreview && !t.isDirty)
          : undefined;

        if (existingPreview) {
          const targetId = existingPreview.id;
          setTabs(prev =>
            prev.map(t =>
              t.id === targetId
                ? {
                    id: targetId,
                    title: fileName,
                    filePath: result.filePath,
                    content: result.content,
                    isDirty: false,
                    savedContent: result.content,
                    eol: result.eol ?? 'LF',
                    encoding: result.encoding ?? DEFAULT_ENCODING,
                    byteSize: result.byteSize,
                    paged: result.paged,
                    isPreview: true,
                  }
                : t,
            ),
          );
          setActiveTabId(targetId);
          return;
        }

        const id = `tab-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        setTabs(prev => [
          ...prev,
          {
            id,
            title: fileName,
            filePath: result.filePath,
            content: result.content,
            isDirty: false,
            savedContent: result.content,
            eol: result.eol ?? 'LF',
            encoding: result.encoding ?? DEFAULT_ENCODING,
            byteSize: result.byteSize,
            paged: result.paged,
            isPreview: wantPreview,
          },
        ]);
        setActiveTabId(id);
      } catch (err) {
        console.error('Failed to open file from Explorer:', err);
      }
    },
    [pinTab],
  );

  const handleExplorerItemRenamed = React.useCallback(
    (oldPath: string, newPath: string, newName: string, isDirectory: boolean) => {
      const normOld = normalizePathForCompare(oldPath);
      setTabs(prev =>
        prev.map(t => {
          if (!t.filePath) return t;
          const normTab = normalizePathForCompare(t.filePath);
          if (!isDirectory && normTab === normOld) {
            return { ...t, title: newName, filePath: newPath };
          }
          if (isDirectory && normTab.startsWith(normOld + '/')) {
            const sep = newPath.includes('\\') ? '\\' : '/';
            const suffix = normTab.slice(normOld.length).replace(/\//g, sep);
            return { ...t, filePath: newPath + suffix };
          }
          return t;
        }),
      );
      if (isDirectory) {
        setFavoriteFolders(prev =>
          prev.map(fav => {
            const normFav = normalizePathForCompare(fav);
            if (normFav === normOld) return newPath;
            if (normFav.startsWith(normOld + '/')) {
              const sep = newPath.includes('\\') ? '\\' : '/';
              const suffix = normFav.slice(normOld.length).replace(/\//g, sep);
              return newPath + suffix;
            }
            return fav;
          }),
        );
      }
    },
    [],
  );

  const handleExplorerItemDeleted = React.useCallback(
    (deletedPath: string, isDirectory: boolean) => {
      const normDeleted = normalizePathForCompare(deletedPath);
      setTabs(prev =>
        prev.map(t => {
          if (!t.filePath) return t;
          const normTab = normalizePathForCompare(t.filePath);
          if (
            (!isDirectory && normTab === normDeleted) ||
            (isDirectory && normTab.startsWith(normDeleted + '/'))
          ) {
            return t.paged ? t : { ...t, isDirty: true, savedContent: undefined };
          }
          return t;
        }),
      );
      if (isDirectory) {
        setFavoriteFolders(prev =>
          prev.filter(fav => {
            const normFav = normalizePathForCompare(fav);
            return normFav !== normDeleted && !normFav.startsWith(normDeleted + '/');
          }),
        );
      }
    },
    [],
  );

  useEffect(() => {
    // Session restore is a one-shot operation: guard it so React StrictMode's
    // double-invoke in development doesn't create duplicate tabs. Listener
    // wiring, on the other hand, MUST run on every effect mount (and clean up
    // on unmount) – otherwise StrictMode's mount → cleanup → mount sequence
    // leaves the app with no IPC or drag listeners attached in dev builds.
    if (!initDoneRef.current) {
      initDoneRef.current = true;

      if (isPopoutMode) {
        // Pull tab data from the main process now that the component is mounted.
        // Using invoke (pull) instead of a push event avoids the race condition
        // where the renderer wasn't ready to receive when the window first loaded.
        (async () => {
          const w = window as any;
          const tabData: Tab | null = await w.electronAPI?.getPopoutData?.();
          if (tabData) {
            setTabs([tabData]);
            setActiveTabId(tabData.id);
          }
        })();
      } else {
      // Restore previous session, or open a blank tab if none exists
      (async () => {
        const w = window as any;
        let sessionRestored = false;
        const warnings: string[] = [];
        let restoredTabIds: string[] = [];
        let restoredActiveId: string | null = null;

        if (w.electronAPI) {
          try {
            const session = await loadSession();
            if (session?.recoveryWarning) warnings.push(session.recoveryWarning);
            if (session && session.tabs.length > 0) {
              // Re-read clean saved files from disk so we always get fresh content
              const results = await Promise.all(
                session.tabs.map(async (saved: SessionTab) => {
                  const savedViewState = sanitizeTabViewState(saved.viewState);
                  if (savedViewState) {
                    tabViewStatesRef.current.set(saved.id, savedViewState);
                  }
                  if (saved.filePath && !saved.isDirty) {
                    try {
                      const fileData = await w.electronAPI.readFile(saved.filePath);
                      if (fileData) {
                        return {
                          ...saved,
                          content: fileData.content,
                          eol: fileData.eol,
                          encoding: fileData.encoding ?? saved.encoding ?? DEFAULT_ENCODING,
                          savedContent: fileData.content,
                          byteSize: fileData.byteSize,
                          paged: fileData.paged,
                          ...(savedViewState ? { viewState: savedViewState } : {}),
                        };
                      }
                    } catch (error) {
                      console.error('Failed to reopen file:', error);
                    }
                    warnings.push(`Could not reopen ${saved.filePath}.`);
                    if (!saved.content) return null;
                    return { ...saved, filePath: null, isDirty: true };
                  }
                  return {
                    ...saved,
                    eol: saved.eol ?? 'LF',
                    encoding: saved.encoding ?? DEFAULT_ENCODING,
                    ...(savedViewState ? { viewState: savedViewState } : {}),
                  };
                })
              );
              const restoredTabs = results.filter(tab => tab !== null);
              setTabs(restoredTabs);
              const validActiveId = session.activeTabId && restoredTabs.some((t: SessionTab) => t.id === session.activeTabId)
                ? session.activeTabId
                : restoredTabs[0]?.id ?? null;
              setActiveTabId(validActiveId);
              restoredTabIds = restoredTabs.map((t: SessionTab) => t.id);
              restoredActiveId = validActiveId;
              sessionRestored = restoredTabs.length > 0;
            }
          } catch (e) {
            console.error('Failed to restore session:', e);
            warnings.push('Could not load the previous session.');
          }
        }

        if (!sessionRestored) {
          addNewTab();
        }
        if (warnings.length) setSessionWarning(warnings.join(' '));
        else setSessionReady(true);

        // Restore persisted File Explorer folder, visibility, width, expanded folders, favorite folders, and split layout
        if (w.electronAPI?.loadSettings) {
          try {
            const settings = await w.electronAPI.loadSettings();
            if (settings) {
              if (Array.isArray(settings.favoriteFolders)) {
                setFavoriteFolders(
                  settings.favoriteFolders.filter((p: unknown): p is string => typeof p === 'string' && p.length > 0),
                );
              }
              if (settings.explorerWidth !== undefined) {
                setExplorerWidth(clampExplorerWidth(settings.explorerWidth));
              }
              setExplorerExpandedFolders(normalizeExpandedFoldersByRoot(settings.explorerExpandedFolders));
              if (settings.editorLayout !== undefined) {
                const resolvedLayout = resolveRestoredEditorLayout(
                  settings.editorLayout,
                  restoredTabIds,
                  restoredActiveId,
                  { diffSupported: !!DiffEditorComponent },
                );
                setSplitRatio(resolvedLayout.splitRatio);
                setCommittedSplitRatio(resolvedLayout.splitRatio);
                setSecondaryTabId(resolvedLayout.secondaryTabId);
                setViewMode(resolvedLayout.viewMode);
              }
              if (!explorerOverriddenByArgsRef.current) {
                if (typeof settings.explorerFolderPath === 'string' && settings.explorerFolderPath) {
                  setExplorerFolderPath(settings.explorerFolderPath);
                }
                if (typeof settings.explorerVisible === 'boolean') {
                  setIsExplorerOpen(settings.explorerVisible);
                }
              }
              if (settings.sidebarPanels !== undefined) {
                const panels = normalizeSidebarPanelVisibility(settings.sidebarPanels);
                // A folder passed on the command line must be visible.
                setSidebarPanelVisibility(explorerOverriddenByArgsRef.current ? revealFolderTree(panels) : panels);
              }
            }
          } catch {
            // ignore settings load error
          }
        }
        setExplorerExpandedFolders(prev => prev ?? {});
        layoutSettingsReadyRef.current = true;
        explorerSettingsReadyRef.current = true;
        setSidebarPanelsReady(true);
      })();
      } // end else (non-popout)
    }

    // Listen to IPC
    const w = window as any;
    if (w.electronAPI) {
      w.electronAPI.onNewFile(() => {
        addNewTab();
      });

      w.electronAPI.onOpenFile(async () => {
        try {
          const openedFiles: OpenedFile[] | null =
            await w.electronAPI.openFileDialog();
          if (!Array.isArray(openedFiles) || openedFiles.length === 0) return;

          const newTabsToAdd: Tab[] = [];
          let lastTargetId: string | null = null;
          const now = Date.now();

          openedFiles.forEach((item, idx) => {
            if (!item?.filePath) return;
            const existingTab =
              tabsRef.current.find((t: Tab) => t.filePath === item.filePath) ??
              newTabsToAdd.find((t: Tab) => t.filePath === item.filePath);
            if (existingTab) {
              lastTargetId = existingTab.id;
              return;
            }

            const fileName = item.filePath.split(/[\\/]/).pop() || item.filePath;
            const id = openedFiles.length === 1 ? `${now}` : `tab-${now}-${idx}`;
            newTabsToAdd.push({
              id,
              title: fileName,
              filePath: item.filePath,
              content: item.content,
              isDirty: false,
              savedContent: item.content,
              eol: item.eol ?? 'LF',
              encoding: item.encoding ?? DEFAULT_ENCODING,
              byteSize: item.byteSize,
              paged: item.paged,
            });
            lastTargetId = id;
          });

          if (newTabsToAdd.length > 0) {
            setTabs(prev => [...prev, ...newTabsToAdd]);
          }
          if (lastTargetId) {
            setActiveTabId(lastTargetId);
          }
        } catch(e) { console.error('Error opening file', e); }
      });

      w.electronAPI.onSaveFile(async () => {
        const active = activeTabIdRef.current;
        if (!active) return;
        const currentTab = tabsRef.current.find((t: Tab) => t.id === active);
        if (!currentTab || !canMutateTab(currentTab) || isRasterImagePath(currentTab.filePath ?? currentTab.title)) return;

        try {
          const savedPath = await invokeSaveFileDialog(w, currentTab, currentTab.filePath);
          if (savedPath) {
            const fileName = savedPath.split(/[\\/]/).pop() || savedPath;
            const savedContent = contentAsSaved(currentTab);
            setTabs(prev => prev.map(t => 
              t.id === active 
                ? { ...t, ...savedContentPatch(currentTab, savedContent), filePath: savedPath, title: fileName, isDirty: false, savedContent }
                : t
            ));
            setExplorerRefreshToken(n => n + 1);
          }
        } catch(e) { console.error('Error saving file', e); }
      });

      w.electronAPI.onSaveAsFile(async () => {
        const active = activeTabIdRef.current;
        if (!active) return;
        const currentTab = tabsRef.current.find((t: Tab) => t.id === active);
        if (!currentTab || currentTab.paged || currentTab.gitDiff || currentTab.clipboardDiff || isRasterImagePath(currentTab.filePath ?? currentTab.title)) return;

        try {
          const savedPath = await invokeSaveFileDialog(w, currentTab, null);
          if (savedPath) {
            const fileName = savedPath.split(/[\\/]/).pop() || savedPath;
            const savedContent = contentAsSaved(currentTab);
            setTabs(prev => prev.map(t => 
              t.id === active 
                ? { ...t, ...savedContentPatch(currentTab, savedContent), filePath: savedPath, title: fileName, isDirty: false, savedContent }
                : t
            ));
            setExplorerRefreshToken(n => n + 1);
          }
        } catch(e) { console.error('Error saving file', e); }
      });

      w.electronAPI.onSaveAllFiles?.(async () => {
        const dirtyTabs = tabsRef.current.filter((t: Tab) => t.isDirty && canMutateTab(t));
        for (const tab of dirtyTabs) {
          try {
            // eslint-disable-next-line no-await-in-loop
            const savedPath = await invokeSaveFileDialog(w, tab, tab.filePath);
            if (savedPath) {
              const fileName = savedPath.split(/[\\/]/).pop() || savedPath;
              const savedContent = contentAsSaved(tab);
              setTabs(prev => prev.map(t =>
                t.id === tab.id
                  ? { ...t, ...savedContentPatch(tab, savedContent), filePath: savedPath, title: fileName, isDirty: false, savedContent }
                  : t
              ));
              setExplorerRefreshToken(n => n + 1);
            }
          } catch (e) {
            console.error('Error saving file during Save All', e);
          }
        }
      });

      w.electronAPI.onExternalFileChange?.(async (data: OpenedFile) => {
        const target = tabsRef.current.find((t: Tab) => t.filePath === data.filePath);
        if (!target || target.paged) return;
        if (isRasterImagePath(target.filePath ?? target.title)) {
          setTabs(prev =>
            prev.map(t =>
              t.id === target.id
                ? { ...t, reloadToken: (t.reloadToken ?? 0) + 1, isDirty: false }
                : t,
            ),
          );
          return;
        }
        const nextEol = data.eol ?? target.eol ?? 'LF';
        const nextEncoding = data.encoding ?? target.encoding ?? DEFAULT_ENCODING;
        if (
          !data.paged && target.content === data.content &&
          (target.eol ?? 'LF') === nextEol &&
          (target.encoding ?? DEFAULT_ENCODING) === nextEncoding &&
          !target.isDirty
        ) {
          return;
        }
        const reloadedFrom = (latest: typeof data) => ({
          paged: latest.paged,
          byteSize: latest.byteSize,
          content: latest.content,
          savedContent: latest.content,
          eol: latest.eol ?? target.eol ?? 'LF',
          encoding: latest.encoding ?? target.encoding ?? DEFAULT_ENCODING,
          reloadToken: (target.reloadToken ?? 0) + 1,
          isDirty: false,
        });
        if (!target.isDirty) {
          setTabs(prev => prev.map(t => (t.id === target.id ? { ...t, ...reloadedFrom(data) } : t)));
          return;
        }

        const promptsInFlight = reloadPromptsInFlightRef.current;
        if (promptsInFlight.has(data.filePath)) {
          promptsInFlight.set(data.filePath, data);
          return;
        }
        promptsInFlight.set(data.filePath, data);

        let decision: 'reload' | 'keep' = 'keep';
        try {
          if (w.electronAPI?.confirmReloadExternalChange) {
            decision = await w.electronAPI.confirmReloadExternalChange(target.title);
          } else if (typeof window.confirm === 'function') {
            decision = window.confirm(`"${target.title}" changed on disk. Reload and discard your edits?`)
              ? 'reload'
              : 'keep';
          }
        } catch (e) {
          console.error('Failed to confirm reload of externally changed file', e);
        }
        const latest = promptsInFlight.get(data.filePath) ?? data;
        promptsInFlight.delete(data.filePath);

        if (decision === 'reload') {
          setTabs(prev => prev.map(t => (t.id === target.id ? { ...t, ...reloadedFrom(latest) } : t)));
        } else {
          setTabs(prev => prev.map(t =>
            t.id === target.id
              ? { ...t, savedContent: latest.content, isDirty: t.content !== latest.content }
              : t
          ));
        }
      });

      w.electronAPI.onExternalFileDelete?.((data: { filePath: string }) => {
        setTabs(prev => prev.map(t =>
          t.filePath === data.filePath && !t.paged
            ? { ...t, isDirty: true, savedContent: undefined }
            : t
        ));
      });

      w.electronAPI.onCloseTab?.(() => {
        const active = activeTabIdRef.current;
        if (active) {
          closeTabsByIds([active]);
        }
      });

      w.electronAPI.onReopenClosedTab?.(() => {
        reopenClosedTab();
      });

      w.electronAPI.onDuplicateTab?.(() => {
        const active = activeTabIdRef.current;
        if (active) {
          handleDuplicateTab(active);
        }
      });

      w.electronAPI.onFind(() => {
        if (isActiveTabPreviewOnlyRef.current || tabsRef.current.find(t => t.id === activeTabIdRef.current)?.paged) {
          setPreviewFindRequest(n => n + 1);
          return;
        }
        if (editorRef.current) {
          editorRef.current.getAction('actions.find').run();
        }
      });

      w.electronAPI.onReplace(() => {
        if (!editorRef.current) return;
        const active = activeTabIdRef.current;
        const currentTab = active ? tabsRef.current.find((t: Tab) => t.id === active) : undefined;
        if (isTabReadOnly(currentTab)) {
          editorRef.current.getAction('actions.find')?.run();
          return;
        }
        editorRef.current.getAction('editor.action.startFindReplaceAction').run();
      });

      w.electronAPI.onFindInTabs?.(() => {
        if (!isPopoutMode) {
          setIsFindInTabsOpen(true);
        }
      });

      w.electronAPI.onGoToLine?.(() => {
        if (activeTabIdRef.current && !tabsRef.current.find(t => t.id === activeTabIdRef.current)?.paged) {
          setIsGoToLineOpen(true);
        }
      });

      w.electronAPI.onToggleWhitespace?.(() => {
        toggleWhitespaceRef.current();
      });

      w.electronAPI.onToggleExplorer?.(() => {
        if (!isPopoutMode) {
          handleToggleExplorer();
        }
      });

      // View → Panels (main window only: pop-outs have no sidebar).
      w.electronAPI.onToggleSidebarPanel?.((id: unknown) => {
        if (isPopoutMode || !isSidebarPanelId(id)) return;
        applyExplorerVisibility(togglePanel(explorerVisibilityRef.current, id));
      });

      w.electronAPI.onShowAllSidebarPanels?.(() => {
        if (!isPopoutMode) applyExplorerVisibility(showAllPanels());
      });

      w.electronAPI.onOpenFolder?.(() => {
        if (!isPopoutMode) {
          void handlePickExplorerFolder();
        }
      });

      w.electronAPI.onQuickOpen?.(() => {
        if (!isPopoutMode) {
          setIsQuickOpenOpen(true);
        }
      });

      w.electronAPI.onToggleTerminal?.(() => {
        toggleTerminalRef.current();
      });

      w.electronAPI.onNewTerminal?.(() => {
        newTerminalRef.current();
      });

      w.electronAPI.onToggleSplitView?.(() => {
        if (!isPopoutMode) {
          setViewMode(prev => (prev === 'split' ? 'single' : 'split'));
        }
      });

      w.electronAPI.onToggleDiffView?.(() => {
        if (!isPopoutMode) {
          setViewMode(prev => (prev === 'diff' ? 'single' : 'diff'));
        }
      });

      w.electronAPI.onCompareWithClipboard?.(() => {
        if (!isPopoutMode) {
          void handleCompareWithClipboard();
        }
      });

      w.electronAPI.onAlwaysOnTopChanged?.((flag: boolean) => {
        setAlwaysOnTop(Boolean(flag));
      });

      if (w.electronAPI.getAlwaysOnTop) {
        Promise.resolve(w.electronAPI.getAlwaysOnTop())
          .then((flag: boolean) => setAlwaysOnTop(Boolean(flag)))
          .catch(() => {});
      }

      w.electronAPI.onTextOperation?.((operation: string) => {
        if (operation === 'insertUUID') {
          const secondary = secondaryEditorRef.current?.hasTextFocus?.() ? secondaryEditorRef.current
            : diffModifiedEditorRef.current?.hasTextFocus?.() ? diffModifiedEditorRef.current : null;
          const targetId = secondary ? effectiveSecondaryTabIdRef.current : activeTabIdRef.current;
          if (!canMutateTab(tabsRef.current.find(tab => tab.id === targetId))) return;
          const editor = secondary ?? editorRef.current;
          if (!editor?.getModel()) return;
          const range = editor.getSelection();
          if (!range) return;
          const text = crypto.randomUUID();
          editor.pushUndoStop();
          editor.executeEdits('insertUUID', [{ range, text, forceMoveMarkers: true }]);
          editor.pushUndoStop();
          editor.setPosition({ lineNumber: range.startLineNumber, column: range.startColumn + text.length });
          editor.focus();
          return;
        }
        const activeId = activeTabIdRef.current;
        if (!activeId) return;
        const currentTab = tabsRef.current.find((t: Tab) => t.id === activeId);
        if (!canMutateTab(currentTab) || !currentTab) return;

        const selection = editorRef.current?.getSelection?.();
        const nextContent = applyTextOperation(
          currentTab.content,
          operation as TextOperationKind,
          selection && typeof selection.isEmpty === 'function' && !selection.isEmpty()
            ? {
                startLineNumber: selection.startLineNumber,
                startColumn: selection.startColumn,
                endLineNumber: selection.endLineNumber,
                endColumn: selection.endColumn,
              }
            : null,
        );
        if (nextContent === currentTab.content) return;
        setTabs(prev =>
          prev.map(t => {
            if (t.id !== activeId) return t;
            const isDirty = t.savedContent === undefined ? true : nextContent !== t.savedContent;
            return { ...t, content: nextContent, isDirty };
          }),
        );
      });

      w.electronAPI.onFormat(() => {
        const active = activeTabIdRef.current;
        const currentTab = active ? tabsRef.current.find((t: Tab) => t.id === active) : undefined;
        if (!canMutateTab(currentTab)) return;
        if (editorRef.current) {
          editorRef.current.getAction('editor.action.formatDocument').run();
        }
      });

      w.electronAPI.onToggleReadOnly?.(() => {
        const active = activeTabIdRef.current;
        if (active) toggleTabReadOnly(active);
      });

      w.electronAPI.onPrintPreview(() => {
        const active = activeTabIdRef.current;
        if (!active) return;
        const currentTab = tabsRef.current.find((t: Tab) => t.id === active);
        if (!currentTab || currentTab.paged) return;
        const language = currentTab.language ?? inferLanguageFromFilename(currentTab.filePath ?? currentTab.title);
        w.electronAPI.printPreview(currentTab.content, language, currentTab.title).catch((err: Error) =>
          console.error('Print preview failed:', err)
        );
      });

      w.electronAPI.onOpenSettings(() => {
        setIsSettingsOpen(true);
      });

      w.electronAPI.onOpenShortcuts?.(() => {
        setIsShortcutsOpen(true);
      });

      w.electronAPI.onOpenHelp?.(() => {
        setIsHelpOpen(true);
      });

      w.electronAPI.onShowAllCommands(() => {
        if (editorRef.current) {
          editorRef.current.trigger('keyboard', 'editor.action.quickCommand', {});
        }
      });

      w.electronAPI.onPopoutActiveTab(() => {
        const id = activeTabIdRef.current;
        if (id) handlePopout(id);
      });

      w.electronAPI.onMarkdownPreview?.(() => {
        const id = activeTabIdRef.current;
        if (id) openMarkdownPreviewForTab(id);
      });

      w.electronAPI.onMarkdownPreviewVisibilityChanged?.((openTabIds: string[]) => {
        setOpenPreviewTabIds(Array.isArray(openTabIds) ? openTabIds : []);
      });

      const syncPreviewOpenOnFocus = () => {
        if (w.electronAPI?.getOpenMarkdownPreviewTabIds) {
          Promise.resolve(w.electronAPI.getOpenMarkdownPreviewTabIds())
            .then((ids: unknown) => setOpenPreviewTabIds(Array.isArray(ids) ? ids : []))
            .catch(() => {});
        }
      };
      syncPreviewOpenOnFocus();
      window.addEventListener('focus', syncPreviewOpenOnFocus);

      if (isPopoutMode) {
        // Main intercepted a close of this (dirty) pop-out window: run the same
        // Save / Don't Save / Cancel flow used when closing a tab.
        w.electronAPI.onWindowCloseRequested?.(async () => {
          if (popoutCloseInFlightRef.current) return;
          popoutCloseInFlightRef.current = true;
          try {
            const tab = tabsRef.current[0];
            const { proceed } = tab ? await confirmCloseTab(tab) : { proceed: true };
            if (proceed) await w.electronAPI.confirmWindowClose?.();
            else await w.electronAPI.cancelWindowClose?.();
          } finally {
            popoutCloseInFlightRef.current = false;
          }
        });

        // Popout: move this tab back to the main window
        w.electronAPI.onMoveToMain(() => {
          const tab = tabsRef.current[0];
          if (!tab) return;
          const content = tab.paged ? '' : editorRef.current?.getValue() ?? tab.content;
          w.electronAPI.moveToMain({ ...tab, content });
        });
      } else {
        // Main: receive a tab being moved back from a popout
        w.electronAPI.onAddTab((tabData: Tab) => {
          setTabs(prev => {
            const exists = prev.some(t => t.id === tabData.id);
            if (exists) return prev;
            return [...prev, tabData];
          });
          setActiveTabId(tabData.id);
        });
      }

      w.electronAPI.onOpenFileFromArgs(async (filePath: string) => {
        await openFileByPathRef.current(filePath);
      });

      w.electronAPI.onOpenFolderFromArgs?.((dirPath: string) => {
        if (isPopoutMode || typeof dirPath !== 'string' || !dirPath.trim()) return;
        explorerOverriddenByArgsRef.current = true;
        revealExplorerFolder(dirPath);
      });

      // Handle global drag and drop
      // Use capture:true so events are intercepted BEFORE Monaco can stopPropagation()
      const preventDefault = (e: DragEvent) => {
        if (e.dataTransfer && e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.stopPropagation();
        }
      };
      
      const handleGlobalDrop = async (e: DragEvent) => {
        if (!e.dataTransfer || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();

        // Snapshot the dropped File objects synchronously before any `await`,
        // because the browser clears `e.dataTransfer.files` once the synchronous
        // drop event dispatch finishes.
        const droppedFiles = Array.from(e.dataTransfer.files);
        if (droppedFiles.length === 0) return;

        const newTabsToAdd: Tab[] = [];
        let lastTargetId: string | null = null;
        const now = Date.now();

        for (let i = 0; i < droppedFiles.length; i++) {
          const file = droppedFiles[i];
          try {
            const filePath = w.electronAPI.getPathForFile(file);
            if (!filePath) continue;

            const existingTab =
              tabsRef.current.find((t: Tab) => t.filePath === filePath) ??
              newTabsToAdd.find((t: Tab) => t.filePath === filePath);
            if (existingTab) {
              lastTargetId = existingTab.id;
              continue;
            }

            const result = await w.electronAPI.readFile(filePath, { trackRecent: true });
            if (result) {
              const postAwaitExisting =
                tabsRef.current.find((t: Tab) => t.filePath === result.filePath) ??
                newTabsToAdd.find((t: Tab) => t.filePath === result.filePath);
              if (postAwaitExisting) {
                lastTargetId = postAwaitExisting.id;
                continue;
              }

              const fileName = file.name || result.filePath.split(/[\\/]/).pop() || result.filePath;
              const id = `tab-${now}-${i}`;
              newTabsToAdd.push({
                id,
                title: fileName,
                filePath: result.filePath,
                content: result.content,
                isDirty: false,
                savedContent: result.content,
                eol: result.eol,
                encoding: result.encoding ?? DEFAULT_ENCODING,
                byteSize: result.byteSize,
                paged: result.paged,
              });
              lastTargetId = id;
            }
          } catch (err) {
            console.error('Failed to open dropped file', err);
          }
        }

        if (newTabsToAdd.length > 0) {
          setTabs(prev => {
            const existingPaths = new Set(prev.map(t => t.filePath).filter(Boolean));
            const uniqueNewTabs = newTabsToAdd.filter(t => !t.filePath || !existingPaths.has(t.filePath));
            return uniqueNewTabs.length > 0 ? [...prev, ...uniqueNewTabs] : prev;
          });
        }
        if (lastTargetId) {
          setActiveTabId(lastTargetId);
        }
      };

      window.addEventListener('dragover', preventDefault, true);
      window.addEventListener('dragenter', preventDefault, true);
      window.addEventListener('drop', handleGlobalDrop, true);

      // Cleanup on unmount
      return () => {
        w.electronAPI.removeListeners();
        window.removeEventListener('focus', syncPreviewOpenOnFocus);
        window.removeEventListener('dragover', preventDefault, true);
        window.removeEventListener('dragenter', preventDefault, true);
        window.removeEventListener('drop', handleGlobalDrop, true);
      };
    }
  }, []); // Run ONCE


  const toggleTabReadOnly = (tabId: string) => {
    setTabContextMenu(null);
    setTabs(prev => prev.map(t => (t.id === tabId ? toggleReadOnlyFlag(t) : t)));
  };

  const handleEditorChange = (value: string | undefined) => {
    if(!activeTabId || typeof value === 'undefined') return;
    
    setTabs(prev => prev.map(t => {
      if (t.id !== activeTabId || !canMutateTab(t)) return t;
      const isDirty = t.savedContent === undefined ? true : value !== t.savedContent;
      return { ...t, content: value, isDirty, isPreview: false };
    }));
  };

  /**
   * Prompts the user for unsaved-change resolution on a single tab.
   * Returns `{ proceed: true, snapshot }` if the tab is safe to close, or
   * `{ proceed: false }` if the user cancelled (or saving failed).
   */
  const confirmCloseTab = async (tab: Tab): Promise<{ proceed: boolean; snapshot?: Tab }> => {
    if (!tab.isDirty) return { proceed: true, snapshot: { ...tab } };

    const w = window as any;
    // Fallback to window.confirm if native dialog IPC is unavailable (e.g. tests).
    let choice: 'save' | 'dont-save' | 'cancel';
    if (w.electronAPI?.confirmUnsavedChanges) {
      choice = await w.electronAPI.confirmUnsavedChanges(tab.title);
    } else {
      const ok = typeof window.confirm === 'function'
        ? window.confirm(`Discard unsaved changes to ${tab.title}?`)
        : true;
      choice = ok ? 'dont-save' : 'cancel';
    }

    if (choice === 'cancel') return { proceed: false };

    if (choice === 'save') {
      if (!w.electronAPI?.saveFileDialog) return { proceed: false };
      try {
        const savedPath = await invokeSaveFileDialog(w, tab, isTabReadOnly(tab) ? null : tab.filePath);
        if (!savedPath) return { proceed: false }; // Save dialog cancelled – abort close
        const fileName = savedPath.split(/[\\/]/).pop() || savedPath;
        const savedContent = contentAsSaved(tab);
        return {
          proceed: true,
          snapshot: {
            ...tab,
            content: savedContent,
            filePath: savedPath,
            title: fileName,
            isDirty: false,
            savedContent,
          },
        };
      } catch (err) {
        console.error('Error saving file during close', err);
        return { proceed: false };
      }
    }

    // choice === 'dont-save'
    if (tab.filePath) {
      const cleanContent = tab.savedContent ?? tab.content;
      return {
        proceed: true,
        snapshot: {
          ...tab,
          content: cleanContent,
          savedContent: cleanContent,
          isDirty: false,
        },
      };
    }

    return { proceed: true, snapshot: { ...tab } };
  };

  const MAX_CLOSED_TABS = 20;

  const pushClosedTabs = (snapshots: Tab[]) => {
    if (snapshots.length === 0) return;
    const next = [...closedTabsRef.current, ...snapshots].slice(-MAX_CLOSED_TABS);
    closedTabsRef.current = next;
    setClosedTabs(next);
  };

  const reopenClosedTab = async () => {
    setTabContextMenu(null);
    const stack = [...closedTabsRef.current];
    const restored = stack.pop();
    if (!restored) return;

    closedTabsRef.current = stack;
    setClosedTabs(stack);

    if (restored.filePath) {
      const existing = tabsRef.current.find(t => t.filePath === restored.filePath);
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }
    }

    let tabToRestore: Tab = { ...restored };
    const w = window as any;
    if (restored.filePath && !restored.isDirty && w.electronAPI?.readFile) {
      try {
        const fileData = await w.electronAPI.readFile(restored.filePath);
        if (fileData) {
          tabToRestore = {
            ...restored,
            byteSize: fileData.byteSize,
            paged: fileData.paged,
            content: fileData.content,
            savedContent: fileData.content,
            eol: fileData.eol ?? restored.eol ?? 'LF',
            encoding: fileData.encoding ?? restored.encoding ?? DEFAULT_ENCODING,
            isDirty: false,
          };
        }
      } catch {
        // Fall back to cached snapshot if reading from disk fails
      }
    }

    setTabs(prev => {
      if (prev.some(t => t.id === tabToRestore.id)) return prev;
      return [...prev, tabToRestore];
    });
    setActiveTabId(tabToRestore.id);
  };

  const closeTab = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    await closeTabsByIds([id]);
  };

  /**
   * Closes a set of tabs, prompting the user about unsaved changes for each
   * one. Tabs the user chooses to keep (via Cancel) remain open. Used by the
   * close button, keyboard shortcut, and context-menu close actions.
   */
  const closeTabsByIds = async (idsToClose: string[]) => {
    const targets = tabsRef.current.filter(t => idsToClose.includes(t.id));
    const closedIds: string[] = [];
    const closedSnapshots: Tab[] = [];

    for (const tab of targets) {
      // eslint-disable-next-line no-await-in-loop
      const { proceed, snapshot } = await confirmCloseTab(tab);
      if (proceed) {
        closedIds.push(tab.id);
        if (snapshot) closedSnapshots.push(snapshot);
      }
    }

    if (closedIds.length === 0) return;

    pushClosedTabs(closedSnapshots);

    closedIds.forEach(clearPreviewScroll);
    closedIds.forEach(id => tabViewStatesRef.current.delete(id));
    const remaining = tabsRef.current.filter(t => !closedIds.includes(t.id));
    setTabs(remaining);

    const currentActive = activeTabIdRef.current;
    if (currentActive && closedIds.includes(currentActive)) {
      setActiveTabId(remaining.length > 0 ? remaining[remaining.length - 1].id : null);
    }
    const currentSecondary = secondaryTabIdRef.current;
    if (remaining.length === 0) {
      setViewMode('single');
      setSecondaryTabId(null);
    } else if (currentSecondary && closedIds.includes(currentSecondary)) {
      const fallback = remaining.find(t => t.id !== currentActive) ?? remaining[0];
      setSecondaryTabId(fallback ? fallback.id : null);
    }
  };

  const handleCloseTabFromMenu = async (id: string) => {
    setTabContextMenu(null);
    await closeTabsByIds([id]);
  };

  const handleCloseOtherTabs = async (keepId: string) => {
    setTabContextMenu(null);
    const others = tabsRef.current.filter(t => t.id !== keepId).map(t => t.id);
    await closeTabsByIds(others);
  };

  const handleCloseAllTabs = async () => {
    setTabContextMenu(null);
    const all = tabsRef.current.map(t => t.id);
    await closeTabsByIds(all);
  };

  /**
   * Opens the inline rename modal for the given tab. The tab must already be
   * backed by a real file on disk — untitled / unsaved tabs cannot be renamed
   * (use Save As instead).
   */
  const handleRenameTab = (tabId: string) => {
    setTabContextMenu(null);
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab || !tab.filePath) return;
    setRenameTarget({ tabId, currentName: tab.title });
    setRenameInput(tab.title);
    setRenameError(null);
  };

  const copyTextToClipboard = async (text: string) => {
    const w = window as any;
    if (w.electronAPI?.copyToClipboard) {
      await w.electronAPI.copyToClipboard(text);
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
  };

  const handleCopyFullPath = async (tabId: string) => {
    setTabContextMenu(null);
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab?.filePath) return;
    await copyTextToClipboard(tab.filePath);
  };

  const handleCopyFilename = async (tabId: string) => {
    setTabContextMenu(null);
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab) return;
    await copyTextToClipboard(tab.title);
  };

  const handleRevealInFolder = async (tabId: string) => {
    setTabContextMenu(null);
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab?.filePath) return;
    const w = window as any;
    await w.electronAPI?.showItemInFolder?.(tab.filePath);
  };

  const handleOpenTabFolderInExplorer = (tabId: string) => {
    setTabContextMenu(null);
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab?.filePath) return;
    const dir = getParentDirPath(tab.filePath);
    if (!dir) return;
    revealExplorerFolder(dir);
    handleRecordRecentFolder(dir);
  };

  // Terminals open in the file's folder, or the home folder for unsaved tabs.
  const handleOpenInExternalTerminal = async (tabId: string) => {
    setTabContextMenu(null);
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab) return;
    const w = window as any;
    await w.electronAPI?.openInTerminal?.(tab.filePath ?? null);
  };

  const handleOpenInIntegratedTerminal = async (tabId: string) => {
    setTabContextMenu(null);
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab) return;
    await terminals.createSession(tab.filePath ?? null);
  };

  const closeRenameModal = () => {
    setRenameTarget(null);
    setRenameInput('');
    setRenameError(null);
  };

  const submitRename = async () => {
    if (!renameTarget) return;
    const tab = tabsRef.current.find(t => t.id === renameTarget.tabId);
    if (!tab || !tab.filePath) {
      setRenameError('This tab is not backed by a file on disk.');
      return;
    }

    const newName = renameInput.trim();
    if (!newName) {
      setRenameError('Name cannot be empty.');
      return;
    }
    if (/[\\/]/.test(newName)) {
      setRenameError('Name cannot contain path separators.');
      return;
    }
    if (newName === tab.title) {
      closeRenameModal();
      return;
    }

    const w = window as any;
    if (!w.electronAPI?.renameFile) {
      setRenameError('Rename is not available in this environment.');
      return;
    }

    const result = await w.electronAPI.renameFile(tab.filePath, newName);
    if (!result?.ok) {
      setRenameError(result?.error ?? 'Failed to rename file.');
      return;
    }

    setTabs(prev =>
      prev.map(t =>
        t.id === renameTarget.tabId
          ? { ...t, title: newName, filePath: result.newPath }
          : t
      )
    );
    setExplorerRefreshToken(n => n + 1);
    closeRenameModal();
  };

  /**
   * Sets (or clears) a per-tab theme override. Pass null to clear the override
   * and let the tab follow the global theme again.
   */
  const handleSetTabTheme = (tabId: string, theme: 'light' | 'dark' | null) => {
    setTabContextMenu(null);
    setTabs(prev => prev.map(t =>
      t.id === tabId ? { ...t, themeOverride: theme ?? undefined } : t
    ));
  };

  const handlePopout = (tabId: string) => {
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab) return;
    const w = window as any;
    if (w.electronAPI?.popoutTab) {
      w.electronAPI.popoutTab(tab);
    }
    const newTabs = tabsRef.current.filter(t => t.id !== tabId);
    setTabs(newTabs);
    if (activeTabIdRef.current === tabId) {
      const idx = tabsRef.current.findIndex(t => t.id === tabId);
      const next = newTabs[idx] ?? newTabs[idx - 1] ?? newTabs[0] ?? null;
      setActiveTabId(next?.id ?? null);
    }
    setTabContextMenu(null);
  };

  const activeTab = tabs.find(t => t.id === activeTabId);
  const logMode = !!activeTab?.paged && 'kind' in activeTab.paged;
  const reduced = logMode || (activeTab?.byteSize ?? 0) >= REDUCED_FILE_BYTES &&
    !isRasterImagePath(activeTab?.filePath ?? activeTab?.title ?? '');
  const reducedPreferences = { ...editorPrefs, minimap: false, wordWrap: false };
  const activeTextMetrics = React.useMemo(() => {
    if (!activeTab || reduced || activeTab.gitDiff || activeTab.clipboardDiff || isRasterImagePath(activeTab.filePath ?? activeTab.title)) {
      return null;
    }
    const content = activeTab.content;
    const encoding = activeTab.encoding ?? DEFAULT_ENCODING;
    const eol = activeTab.eol ?? 'LF';
    const contentBytes = getEncodedTextByteSize(content, eol, encoding);
    return {
      wordCount: countWords(content),
      characterCount: countUnicodeCharacters(content),
      fileSize: formatStatusFileSize(
        contentBytes,
        activeTab.byteSize,
        activeTab.isDirty ?? false,
        !activeTab.filePath,
      ),
    };
  }, [activeTab?.content, activeTab?.encoding, activeTab?.eol, activeTab?.byteSize, activeTab?.isDirty, activeTab?.filePath, activeTab?.gitDiff, activeTab?.clipboardDiff, activeTab?.title]);
  const effectiveSecondaryTabId =
    secondaryTabId && tabs.some(t => t.id === secondaryTabId && !t.paged)
      ? secondaryTabId
      : (tabs.find(t => t.id !== activeTabId && !t.paged)?.id ?? activeTabId ?? null);
  effectiveSecondaryTabIdRef.current = effectiveSecondaryTabId;
  const secondaryTab = tabs.find(t => t.id === effectiveSecondaryTabId);
  diffModifiedTabIdRef.current = secondaryTab?.id ?? null;

  const inferredLanguage = activeTab ? inferLanguageFromFilename(activeTab.filePath ?? activeTab.title) : 'plaintext';
  const effectiveLanguage = reduced ? 'plaintext' : activeTab?.language ?? inferredLanguage;
  const isActiveTabJson = effectiveLanguage === 'json';
  const isLanguageInferred = !activeTab?.language;
  const isActiveTabCsv = activeTab && !reduced ? isCsvTab(activeTab.filePath ?? activeTab.title, effectiveLanguage) : false;
  const isActiveTabMarkdown = activeTab
    ? isMarkdownTab(activeTab.filePath ?? activeTab.title, effectiveLanguage)
    : false;
  const isActiveTabHtml = activeTab
    ? isHtmlTab(activeTab.filePath ?? activeTab.title, effectiveLanguage)
    : false;
  const isActiveTabPreviewable = !reduced && (isActiveTabMarkdown || isActiveTabHtml);
  // Preview-only replaces the single editor view; split and diff views always show text.
  const isActiveTabPreviewOnly =
    previewOnlyMode && isActiveTabPreviewable && (isPopoutMode || viewMode === 'single');
  isActiveTabPreviewOnlyRef.current = isActiveTabPreviewOnly;
  const isActiveTabRasterImage = activeTab
    ? isRasterImagePath(activeTab.filePath ?? activeTab.title)
    : false;
  const isActiveTabSvg = activeTab && !reduced
    ? isSvgPath(activeTab.filePath ?? activeTab.title)
    : false;
  const activeCsvViewMode = activeTab?.csvViewMode ?? 'grid';
  const activeJsonViewMode = activeTab?.jsonViewMode ?? 'text';
  const activeImageViewMode = activeTab?.imageViewMode ?? 'preview';
  const isActiveTabImagePreview =
    isActiveTabRasterImage || (isActiveTabSvg && activeImageViewMode === 'preview');

  const isSecondaryTabRasterImage = secondaryTab
    ? isRasterImagePath(secondaryTab.filePath ?? secondaryTab.title)
    : false;
  const secondaryReduced = (secondaryTab?.byteSize ?? 0) >= REDUCED_FILE_BYTES;
  const isSecondaryTabSvg = secondaryTab && !secondaryReduced
    ? isSvgPath(secondaryTab.filePath ?? secondaryTab.title)
    : false;
  const isSecondaryTabImagePreview =
    isSecondaryTabRasterImage ||
    (isSecondaryTabSvg && (secondaryTab?.imageViewMode ?? 'preview') === 'preview');

  const currentThemeRef = React.useRef(currentTheme);
  currentThemeRef.current = currentTheme;

  const buildMarkdownPreviewPayload = React.useCallback((tab: Tab) => {
    const resolvedTheme: 'light' | 'dark' =
      tab.themeOverride ?? (currentThemeRef.current === 'light' ? 'light' : 'dark');
    const tabLang = tab.language ?? inferLanguageFromFilename(tab.filePath ?? tab.title);
    const allowPreview = (tab.byteSize ?? 0) < REDUCED_FILE_BYTES;
    const isMarkdown = allowPreview && isMarkdownTab(tab.filePath ?? tab.title, tabLang);
    const isHtml = allowPreview && isHtmlTab(tab.filePath ?? tab.title, tabLang);
    const mode = isHtml ? ('html' as const) : !isMarkdown ? ('unsupported' as const) : undefined;
    return {
      tabId: tab.id,
      title: tab.title,
      filePath: tab.filePath,
      content: isMarkdown || isHtml ? tab.content : '',
      theme: resolvedTheme,
      ...(mode ? { mode } : {}),
    };
  }, []);

  // Last payload sent to each open preview, so live updates only go out when something changed.
  const lastPreviewPayloadRef = React.useRef(new Map<string, string>());

  // Opens a separate preview popup for the tab, or focuses it when that tab
  // already has one. Never closes a preview; other tabs' previews are left untouched.
  const openMarkdownPreviewForTab = React.useCallback(
    (tabId: string) => {
      const tab = tabsRef.current.find(t => t.id === tabId);
      if (!tab || (tab.byteSize ?? 0) >= REDUCED_FILE_BYTES) return;
      if (tabId !== activeTabIdRef.current) {
        setActiveTabId(tabId);
      }
      setTabContextMenu(null);
      const w = window as any;
      const payload = buildMarkdownPreviewPayload(tab);
      Promise.resolve(w.electronAPI?.openMarkdownPreview?.(payload))
        .then(() => {
          lastPreviewPayloadRef.current.set(tabId, JSON.stringify(payload));
          setOpenPreviewTabIds(prev => (prev.includes(tabId) ? prev : [...prev, tabId]));
        })
        .catch(() => {});
    },
    [buildMarkdownPreviewPayload],
  );

  // File path whose preview popup should open once its (pinned) tab is in state.
  const [pendingExplorerPreviewPath, setPendingExplorerPreviewPath] = useState<string | null>(null);

  const handleOpenPreviewFromExplorer = React.useCallback(
    async (filePath: string) => {
      // Pin the tab so a later single-click in the Explorer can't reuse it for another file.
      await handleOpenFileFromExplorer(filePath, { preview: false });
      setPendingExplorerPreviewPath(filePath);
    },
    [handleOpenFileFromExplorer],
  );

  useEffect(() => {
    if (!pendingExplorerPreviewPath) return;
    setPendingExplorerPreviewPath(null);
    const norm = normalizePathForCompare(pendingExplorerPreviewPath);
    const tab = tabs.find(t => t.filePath && normalizePathForCompare(t.filePath) === norm);
    if (tab) openMarkdownPreviewForTab(tab.id);
  }, [pendingExplorerPreviewPath, tabs, openMarkdownPreviewForTab]);

  // Live-refresh every open preview popup with its own tab's content, title,
  // filePath, theme, and preview support. Previews whose tab was closed are closed too.
  useEffect(() => {
    const w = window as any;
    if (!w.electronAPI?.updateMarkdownPreview || openPreviewTabIds.length === 0) return;
    const timer = setTimeout(() => {
      const lastSent = lastPreviewPayloadRef.current;
      for (const tabId of openPreviewTabIds) {
        const tab = tabs.find(t => t.id === tabId);
        if (!tab) {
          // Only close previews of tabs this window has seen, not ones whose tabs are still loading.
          if (lastSent.has(tabId)) {
            lastSent.delete(tabId);
            void w.electronAPI?.closeMarkdownPreview?.(tabId);
          }
          continue;
        }
        const payload = buildMarkdownPreviewPayload(tab);
        const serialized = JSON.stringify(payload);
        if (lastSent.get(tabId) === serialized) continue;
        lastSent.set(tabId, serialized);
        void w.electronAPI?.updateMarkdownPreview?.(payload);
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [tabs, openPreviewTabIds, currentTheme, buildMarkdownPreviewPayload]);
  const setActiveTabCsvViewMode = (mode: 'grid' | 'text') => {
    if (!activeTabId) return;
    setTabs(prev => prev.map(t => (t.id === activeTabId ? { ...t, csvViewMode: mode } : t)));
  };

  const setActiveTabImageViewMode = (mode: 'preview' | 'code') => {
    if (!activeTabId) return;
    setTabs(prev => prev.map(t => (t.id === activeTabId ? { ...t, imageViewMode: mode } : t)));
  };
  const setActiveTabJsonViewMode = (mode: JsonViewMode) => {
    if (!activeTabId) return;
    setJsonSelection(undefined);
    setTabs(prev => prev.map(t => (t.id === activeTabId ? { ...t, jsonViewMode: mode } : t)));
  };
  const selectJsonNodeInEditor = (node: JsonNode) => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!model) return;
    const from = model.getPositionAt(node.start);
    const to = model.getPositionAt(node.end);
    editor.setSelection({
      startLineNumber: from.lineNumber,
      startColumn: from.column,
      endLineNumber: to.lineNumber,
      endColumn: to.column,
    });
    editor.revealLineInCenter(from.lineNumber);
    editor.focus();
  };
  const applyJsonOperation = (operation: 'format' | 'minify' | 'sort' | 'escape' | 'unescape') => {
    const tab = tabsRef.current.find(t => t.id === activeTabIdRef.current);
    if (!tab || !canMutateTab(tab)) return;
    let result;
    if (operation === 'format') result = formatJson(tab.content);
    else if (operation === 'minify') result = minifyJson(tab.content);
    else if (operation === 'sort') result = sortJsonKeys(tab.content);
    else if (operation === 'escape') result = { ok: true, text: escapeJsonString(tab.content) };
    else result = unescapeJsonString(tab.content);
    if (!result.ok || result.text === undefined) {
      setJsonStatus(result.error
        ? `Invalid JSON at line ${result.error.line}, column ${result.error.column}: ${result.error.message}`
        : 'JSON operation failed.');
      return;
    }
    updateTabContent(tab.id, result.text);
    setJsonStatus(operation === 'escape' ? 'Escaped JSON string.' : operation === 'unescape' ? 'Unescaped JSON string.' : 'Valid JSON.');
  };

  const togglePreviewOnlyMode = () => setPreviewOnlyMode(prev => !prev);

  const renderPreviewOnlyToggle = (height: string) => (
    <label
      data-testid="preview-only-toggle"
      title={
        viewMode !== 'single' && !isPopoutMode
          ? 'Preview only applies to the single editor view'
          : 'Show the rendered preview instead of the text editor for all Markdown and HTML files'
      }
      style={{
        height,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: '0 8px',
        cursor: 'pointer',
        borderRadius: '4px',
        border: `1px solid ${colors.tabHover}`,
        backgroundColor: previewOnlyMode ? colors.tabActiveBackground : colors.tabBackground,
        color: colors.foreground,
        opacity: previewOnlyMode ? 1 : 0.85,
        fontSize: '11px',
        fontWeight: 600,
        flexShrink: 0,
        userSelect: 'none',
      }}
    >
      <input
        type="checkbox"
        data-testid="preview-only-checkbox"
        checked={previewOnlyMode}
        onChange={togglePreviewOnlyMode}
        style={{ margin: 0, cursor: 'pointer' }}
      />
      <span>Preview only</span>
    </label>
  );

  const secondaryInferredLanguage = secondaryTab
    ? inferLanguageFromFilename(secondaryTab.filePath ?? secondaryTab.title)
    : 'plaintext';
  const secondaryEffectiveLanguage = secondaryReduced ? 'plaintext' : secondaryTab?.language ?? secondaryInferredLanguage;

  const handleLanguageChange = (languageId: string) => {
    if (!activeTabId) return;
    setTabs(prev => prev.map(t => t.id === activeTabId ? { ...t, language: languageId } : t));
  };

  const handleEolChange = (eol: EolKind) => {
    if (!activeTabId) return;
    setTabs(prev => prev.map(t => (t.id === activeTabId && canMutateTab(t) ? { ...t, eol, isDirty: true } : t)));
  };

  /**
   * "Save with Encoding": saves the active tab in `encoding` and only switches
   * the tab's encoding once the save succeeds. The buffer is left untouched
   * unless the user accepted the lossy-save warning, in which case it is
   * updated to match what was written (unrepresentable characters -> `?`).
   */
  const handleSaveWithEncoding = async (encoding: EncodingKind) => {
    const w = window as any;
    const tab = tabsRef.current.find(t => t.id === activeTabIdRef.current);
    if (!tab || !canMutateTab(tab) || !w.electronAPI?.saveFileDialog) return;
    const candidate: Tab = { ...tab, encoding };
    try {
      const savedPath = await invokeSaveFileDialog(w, candidate, tab.filePath);
      if (!savedPath) return;
      const fileName = savedPath.split(/[\\/]/).pop() || savedPath;
      const savedContent = contentAsSaved(candidate);
      setTabs(prev => prev.map(t =>
        t.id === tab.id
          ? { ...t, ...savedContentPatch(tab, savedContent), encoding, filePath: savedPath, title: fileName, isDirty: false, savedContent }
          : t
      ));
    } catch (e) {
      console.error('Error saving file with encoding', e);
    }
  };

  /**
   * "Reopen with Encoding": re-reads the active tab's file from disk, decoding
   * it as `encoding` (e.g. to fix a mis-detected file). Unsaved changes are
   * discarded after confirmation.
   */
  const handleReopenWithEncoding = async (encoding: EncodingKind) => {
    const w = window as any;
    const tab = tabsRef.current.find(t => t.id === activeTabIdRef.current);
    if (!tab?.filePath || !w.electronAPI?.readFile) return;

    if (tab.isDirty) {
      const label = ENCODING_LABEL[encoding];
      const ok = w.electronAPI.confirmReopenWithEncoding
        ? await w.electronAPI.confirmReopenWithEncoding(tab.title, label)
        : typeof window.confirm === 'function' &&
          window.confirm(`Reopen "${tab.title}" as ${label}? Unsaved changes will be lost.`);
      if (!ok) return;
    }

    try {
      const result = await w.electronAPI.readFile(tab.filePath, { encoding });
      if (!result) return;
      setTabs(prev => prev.map(t =>
        t.id === tab.id
          ? {
              ...t,
              paged: result.paged,
              byteSize: result.byteSize,
              content: result.content,
              savedContent: result.content,
              eol: result.eol ?? t.eol ?? 'LF',
              encoding: result.encoding ?? encoding,
              isDirty: false,
            }
          : t
      ));
    } catch (e) {
      console.error('Error reopening file with encoding', e);
    }
  };

  const toggleSplitView = () => {
    setViewMode(prev => {
      const next = prev !== 'single' ? 'single' : 'split';
      if (next === 'split' && (!secondaryTabId || !tabsRef.current.some(t => t.id === secondaryTabId))) {
        const candidate = tabsRef.current.find(t => t.id !== activeTabIdRef.current) ?? tabsRef.current[0];
        if (candidate) setSecondaryTabId(candidate.id);
      }
      return next;
    });
  };

  const handleOpenInSplitView = (tabId: string) => {
    setTabContextMenu(null);
    setSecondaryTabId(tabId);
    setViewMode('split');
  };

  const handleCompareWithActiveTab = (tabId: string) => {
    setTabContextMenu(null);
    setSecondaryTabId(tabId);
    setViewMode('diff');
  };

  const handleSwapSplitTabs = () => {
    if (!activeTabId || !effectiveSecondaryTabId) return;
    const prevActive = activeTabId;
    setActiveTabId(effectiveSecondaryTabId);
    setSecondaryTabId(prevActive);
  };

  const updateTabContent = (tabId: string, value: string) => {
    setTabs(prev =>
      prev.map(t => {
        if (t.id !== tabId || t.content === value || !canMutateTab(t)) return t;
        const isDirty = t.savedContent === undefined ? true : value !== t.savedContent;
        return { ...t, content: value, isDirty, isPreview: false };
      }),
    );
  };

  const handleSecondaryEditorChange = (value: string | undefined) => {
    if (!effectiveSecondaryTabId || typeof value === 'undefined') return;
    updateTabContent(effectiveSecondaryTabId, value);
  };

  const overriddenIndentationModelsRef = React.useRef<WeakSet<object>>(new WeakSet());

  const syncEditorIndentationIfNeeded = React.useCallback((editor: any) => {
    const model = editor?.getModel?.();
    if (!model || typeof model !== 'object') return;
    const prefs = editorPrefsRef.current;

    if (hasCustomIndentation(prefs)) {
      if (typeof model.updateOptions === 'function') {
        model.updateOptions({ tabSize: prefs.tabSize, insertSpaces: prefs.insertSpaces });
        overriddenIndentationModelsRef.current.add(model);
      }
      return;
    }

    if (overriddenIndentationModelsRef.current.has(model)) {
      overriddenIndentationModelsRef.current.delete(model);
      if (typeof model.detectIndentation === 'function') {
        model.detectIndentation(prefs.insertSpaces, prefs.tabSize);
      } else if (typeof model.updateOptions === 'function') {
        model.updateOptions({ tabSize: prefs.tabSize, insertSpaces: prefs.insertSpaces });
      }
    }
  }, []);

  useEffect(() => {
    syncEditorIndentationIfNeeded(editorRef.current);
    syncEditorIndentationIfNeeded(secondaryEditorRef.current);
    syncEditorIndentationIfNeeded(diffModifiedEditorRef.current);
  }, [
    editorPrefs.tabSize,
    editorPrefs.insertSpaces,
    editorPrefs.detectIndentation,
    activeTabId,
    activeTab?.title,
    effectiveSecondaryTabId,
    secondaryTab?.title,
    viewMode,
    syncEditorIndentationIfNeeded,
  ]);

  const scheduleViewStatePersistence = React.useCallback(() => {
    if (isPopoutMode) return;
    if (viewStateSaveTimerRef.current !== null) {
      clearTimeout(viewStateSaveTimerRef.current);
    }
    viewStateSaveTimerRef.current = setTimeout(() => {
      viewStateSaveTimerRef.current = null;
      setViewStateVersion(v => v + 1);
    }, 300);
  }, []);

  const captureEditorViewState = React.useCallback((
    editor: any,
    tabId: string | null,
    overrides?: {
      position?: { lineNumber: number; column: number };
      scrollTop?: number;
      scrollLeft?: number;
    },
  ) => {
    if (!editor || !tabId || isPopoutMode) return;
    const prev = tabViewStatesRef.current.get(tabId);
    const hasScrollOverride = overrides?.scrollTop !== undefined || overrides?.scrollLeft !== undefined;
    const position =
      overrides?.position ??
      (hasScrollOverride && prev
        ? { lineNumber: prev.line, column: prev.column }
        : editor.getPosition?.());
    if (!position || !Number.isFinite(position.lineNumber) || !Number.isFinite(position.column)) return;
    const scrollTop =
      overrides?.scrollTop !== undefined
        ? overrides.scrollTop
        : (overrides?.position && prev
            ? prev.scrollTop
            : (typeof editor.getScrollTop === 'function' ? editor.getScrollTop() : 0));
    const scrollLeft =
      overrides?.scrollLeft !== undefined
        ? overrides.scrollLeft
        : (overrides?.position && prev
            ? prev.scrollLeft
            : (typeof editor.getScrollLeft === 'function' ? editor.getScrollLeft() : 0));
    const next = sanitizeTabViewState({
      line: position.lineNumber,
      column: position.column,
      scrollTop,
      scrollLeft,
    });
    if (!next) return;
    if (
      prev &&
      prev.line === next.line &&
      prev.column === next.column &&
      prev.scrollTop === next.scrollTop &&
      prev.scrollLeft === next.scrollLeft
    ) {
      return;
    }
    tabViewStatesRef.current.set(tabId, next);
    scheduleViewStatePersistence();
  }, [scheduleViewStatePersistence]);

  const restoreEditorViewState = React.useCallback((editor: any, tabId: string | null, isPrimary: boolean): boolean => {
    if (!editor || !tabId || isPopoutMode) return false;
    if (isPrimary && pendingJumpRef.current) return false;
    const saved = tabViewStatesRef.current.get(tabId);
    if (!saved) return false;

    const model = editor.getModel?.();
    const lineCount = typeof model?.getLineCount === 'function' ? model.getLineCount() : undefined;
    const clamped =
      lineCount !== undefined
        ? clampTabViewState(saved, lineCount, (line) =>
            typeof model?.getLineMaxColumn === 'function'
              ? model.getLineMaxColumn(line)
              : Number.MAX_SAFE_INTEGER,
          )
        : {
            lineNumber: saved.line,
            column: saved.column,
            scrollTop: saved.scrollTop,
            scrollLeft: saved.scrollLeft,
          };

    const clampScrollTopForEditor = (targetScrollTop: number): number => {
      if (typeof editor.getScrollHeight !== 'function' || typeof editor.getLayoutInfo !== 'function') {
        return targetScrollTop;
      }
      return clampScrollOffset(targetScrollTop, editor.getScrollHeight(), editor.getLayoutInfo()?.height);
    };

    const clampScrollLeftForEditor = (targetScrollLeft: number): number => {
      if (typeof editor.getScrollWidth !== 'function' || typeof editor.getLayoutInfo !== 'function') {
        return targetScrollLeft;
      }
      const layoutInfo = editor.getLayoutInfo();
      const viewportWidth =
        typeof layoutInfo?.contentWidth === 'number' &&
        Number.isFinite(layoutInfo.contentWidth) &&
        layoutInfo.contentWidth > 0
          ? layoutInfo.contentWidth
          : layoutInfo?.width;
      return clampScrollOffset(targetScrollLeft, editor.getScrollWidth(), viewportWidth);
    };

    const initialScrollTop = clampScrollTopForEditor(clamped.scrollTop);
    const initialScrollLeft = clampScrollLeftForEditor(clamped.scrollLeft);
    const guardRef = isPrimary ? isRestoringPrimaryViewStateRef : isRestoringSecondaryViewStateRef;
    guardRef.current = true;
    try {
      if (typeof editor.setPosition === 'function') {
        editor.setPosition({ lineNumber: clamped.lineNumber, column: clamped.column });
      }
      if (typeof editor.setScrollTop === 'function') {
        editor.setScrollTop(initialScrollTop);
      }
      if (typeof editor.setScrollLeft === 'function') {
        editor.setScrollLeft(initialScrollLeft);
      }
    } finally {
      guardRef.current = false;
    }

    const recordRestoredViewState = (scrollTop: number, scrollLeft: number) => {
      tabViewStatesRef.current.set(tabId, {
        line: clamped.lineNumber,
        column: clamped.column,
        scrollTop,
        scrollLeft,
      });
      if (
        clamped.lineNumber !== saved.line ||
        clamped.column !== saved.column ||
        scrollTop !== saved.scrollTop ||
        scrollLeft !== saved.scrollLeft
      ) {
        scheduleViewStatePersistence();
      }
    };

    // Re-apply scroll offsets after Monaco layout so tall/shortened files settle cleanly.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        const currentTabId = isPrimary ? activeTabIdRef.current : effectiveSecondaryTabIdRef.current;
        if (currentTabId !== tabId) return;
        const settledScrollTop = clampScrollTopForEditor(clamped.scrollTop);
        const settledScrollLeft = clampScrollLeftForEditor(clamped.scrollLeft);
        guardRef.current = true;
        try {
          if (typeof editor.setScrollTop === 'function') editor.setScrollTop(settledScrollTop);
          if (typeof editor.setScrollLeft === 'function') editor.setScrollLeft(settledScrollLeft);
        } finally {
          guardRef.current = false;
        }
        recordRestoredViewState(settledScrollTop, settledScrollLeft);
      });
    }

    recordRestoredViewState(initialScrollTop, initialScrollLeft);
    if (isPrimary) {
      setCursorPosition({ line: clamped.lineNumber, column: clamped.column });
    }
    return true;
  }, [scheduleViewStatePersistence]);

  const handleSecondaryEditorMount = (editor: any) => {
    secondaryEditorDisposableRef.current?.dispose();
    secondaryEditorDisposableRef.current = null;
    secondaryEditorDisposablesRef.current.forEach(d => d.dispose());
    secondaryEditorDisposablesRef.current = [];
    secondaryEditorRef.current = editor;
    syncEditorIndentationIfNeeded(editor);
    restoreEditorViewState(editor, effectiveSecondaryTabIdRef.current, false);

    const modelDisposable = editor?.onDidChangeModel?.(() => {
      syncEditorIndentationIfNeeded(editor);
      restoreEditorViewState(editor, effectiveSecondaryTabIdRef.current, false);
    });
    if (modelDisposable) {
      secondaryEditorDisposableRef.current = modelDisposable;
    }
    const cursorDisposable = editor?.onDidChangeCursorPosition?.((event: any) => {
      if (!isRestoringSecondaryViewStateRef.current) {
        captureEditorViewState(editor, effectiveSecondaryTabIdRef.current, { position: event?.position });
      }
    });
    if (cursorDisposable) {
      secondaryEditorDisposablesRef.current.push(cursorDisposable);
    }
    const scrollDisposable = editor?.onDidScrollChange?.((event: any) => {
      if (!isRestoringSecondaryViewStateRef.current) {
        captureEditorViewState(editor, effectiveSecondaryTabIdRef.current, {
          scrollTop: event?.scrollTop,
          scrollLeft: event?.scrollLeft,
        });
      }
    });
    if (scrollDisposable) {
      secondaryEditorDisposablesRef.current.push(scrollDisposable);
    }
  };

  /**
   * Wires the diff editor's modified (right-hand) side back into tab state.
   * The listener is registered once per mount, so it reads the target tab id
   * from a ref that is refreshed on every render (the tab may be swapped).
   *
   * The original (left-hand) side shows the active tab, so it becomes the
   * primary editor: Find, Go to Line, text operations and the status bar
   * follow it instead of the unmounted single-view editor.
   */
  const handleDiffEditorMount = (diffEditor: any) => {
    diffEditorDisposableRef.current?.dispose();
    diffEditorDisposableRef.current = null;
    diffEditorModelDisposableRef.current?.dispose();
    diffEditorModelDisposableRef.current = null;
    const originalEditor = diffEditor?.getOriginalEditor?.();
    if (originalEditor) handlePrimaryEditorMount(originalEditor);
    const modifiedEditor = diffEditor?.getModifiedEditor?.();
    diffModifiedEditorRef.current = modifiedEditor ?? null;
    if (modifiedEditor) {
      syncEditorIndentationIfNeeded(modifiedEditor);
      const modelDisposable = modifiedEditor.onDidChangeModel?.(() => {
        syncEditorIndentationIfNeeded(modifiedEditor);
      });
      if (modelDisposable) {
        diffEditorModelDisposableRef.current = modelDisposable;
      }
    }
    if (!modifiedEditor?.onDidChangeModelContent) return;
    diffEditorDisposableRef.current = modifiedEditor.onDidChangeModelContent(() => {
      const targetId = diffModifiedTabIdRef.current;
      if (!targetId) return;
      const targetTab = tabsRef.current.find(t => t.id === targetId);
      if (!canMutateTab(targetTab)) return;
      updateTabContent(targetId, modifiedEditor.getValue());
    });
  };

  const applyJumpOnEditor = React.useCallback((
    editor: any,
    lineNumber: number,
    column = 1,
    matchLength?: number,
  ) => {
    if (!editor) return;
    if (matchLength && matchLength > 0 && typeof editor.setSelection === 'function') {
      editor.setSelection({
        startLineNumber: lineNumber,
        startColumn: column,
        endLineNumber: lineNumber,
        endColumn: column + matchLength,
      });
    } else if (typeof editor.setPosition === 'function') {
      editor.setPosition({ lineNumber, column });
    }
    editor.revealLineInCenter?.(lineNumber);
    editor.focus?.();
    setCursorPosition({ line: lineNumber, column });
    captureEditorViewState(editor, activeTabIdRef.current, { position: { lineNumber, column } });
  }, [captureEditorViewState]);

  /**
   * Mount handler for the editor that shows the active tab (single view, the
   * split view's left pane, or the diff view's original side). Points
   * `editorRef` at it and keeps the status bar cursor/selection in sync.
   */
  const handlePrimaryEditorMount = (editor: any) => {
    editorDisposablesRef.current.forEach(d => d.dispose());
    editorDisposablesRef.current = [];
    editorRef.current = editor;
    const disposeListener = editor.onDidDispose?.(() => {
      if (editorRef.current === editor) editorRef.current = null;
    });
    if (disposeListener) editorDisposablesRef.current.push(disposeListener);
    syncEditorIndentationIfNeeded(editor);

    const modelDisposable = editor.onDidChangeModel?.(() => {
      syncEditorIndentationIfNeeded(editor);
      restoreEditorViewState(editor, activeTabIdRef.current, true);
    });
    if (modelDisposable) {
      editorDisposablesRef.current.push(modelDisposable);
    }

    const restored = restoreEditorViewState(editor, activeTabIdRef.current, true);
    if (!restored) {
      const position = editor.getPosition?.();
      if (position) {
        setCursorPosition({ line: position.lineNumber, column: position.column });
      }
    }
    updateSelectionSummary(editor);

    const cursorDisposable = editor.onDidChangeCursorPosition?.((event: any) => {
      setCursorPosition({ line: event.position.lineNumber, column: event.position.column });
      if (!isRestoringPrimaryViewStateRef.current) {
        captureEditorViewState(editor, activeTabIdRef.current, { position: event?.position });
      }
    });
    if (cursorDisposable) {
      editorDisposablesRef.current.push(cursorDisposable);
    }

    const scrollDisposable = editor.onDidScrollChange?.((event: any) => {
      if (!isRestoringPrimaryViewStateRef.current) {
        captureEditorViewState(editor, activeTabIdRef.current, {
          scrollTop: event?.scrollTop,
          scrollLeft: event?.scrollLeft,
        });
      }
    });
    if (scrollDisposable) {
      editorDisposablesRef.current.push(scrollDisposable);
    }

    const selectionDisposable = editor.onDidChangeCursorSelection?.(() => {
      updateSelectionSummary(editor);
      const tab = tabsRef.current.find(t => t.id === activeTabIdRef.current);
      if (tab?.jsonViewMode !== 'split') return;
      const model = editor.getModel();
      const range = editor.getSelection();
      if (!model || !range) return;
      setJsonSelection({
        tabId: tab.id,
        start: model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }),
        end: model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn }),
      });
    });
    if (selectionDisposable) {
      editorDisposablesRef.current.push(selectionDisposable);
    }

    if (pendingJumpRef.current) {
      const jump = pendingJumpRef.current;
      pendingJumpRef.current = null;
      applyJumpOnEditor(editor, jump.lineNumber, jump.column, jump.matchLength);
    }
  };

  React.useEffect(() => {
    if (viewMode !== 'split' || !secondaryTab || !editorRef.current) return;
    const timer = setTimeout(() => {
      if (viewMode === 'split' && editorRef.current) {
        handlePrimaryEditorMount(editorRef.current);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [viewMode, activeTabId, secondaryTab?.id]);

  const handleGoToLine = (lineNumber: number, column = 1) => {
    applyJumpOnEditor(editorRef.current, lineNumber, column);
  };

  const handleSelectFindMatch = async (match: TabSearchMatch) => {
    const matchedTab = tabsRef.current.find(t => t.id === match.tabId);
    if (!matchedTab) {
      if (!match.filePath) return 'This tab is no longer open.';
      const error = await openFileByPath(match.filePath);
      if (error) return error;
    }
    const needsSvgCodeSwitch =
      matchedTab &&
      isSvgPath(matchedTab.filePath ?? matchedTab.title) &&
      (matchedTab.imageViewMode ?? 'preview') === 'preview';
    if (needsSvgCodeSwitch) {
      setTabs(prev =>
        prev.map(t => (t.id === match.tabId ? { ...t, imageViewMode: 'code' } : t)),
      );
    }
    if (match.tabId !== activeTabId || needsSvgCodeSwitch) {
      pendingJumpRef.current = {
        lineNumber: match.lineNumber,
        column: match.column,
        matchLength: match.matchLength,
      };
      if (matchedTab) setActiveTabId(match.tabId);
      setTimeout(() => {
        if (pendingJumpRef.current && editorRef.current) {
          const jump = pendingJumpRef.current;
          pendingJumpRef.current = null;
          applyJumpOnEditor(editorRef.current, jump.lineNumber, jump.column, jump.matchLength);
        }
      }, 0);
    } else {
      applyJumpOnEditor(editorRef.current, match.lineNumber, match.column, match.matchLength);
    }
    return null;
  };

  const handleReplaceInFolder = async (previews: FolderReplacePreview[]) => {
    const w = window as any;
    let successes = 0;
    let skips = 0;
    let failures = 0;
    for (const preview of previews) {
      if (!preview.selected) continue;
      const openTab = tabsRef.current.find(tab =>
        tab.filePath && normalizePathForCompare(tab.filePath) === normalizePathForCompare(preview.filePath),
      );
      if (openTab && (openTab.isDirty || !canMutateTab(openTab))) {
        skips++;
        continue;
      }
      try {
        const latest = w.electronAPI?.readFile
          ? await w.electronAPI.readFile(preview.filePath, { trackRecent: false })
          : null;
        if (!latest || latest.paged) {
          skips++;
          continue;
        }
        if (latest.content.replace(/\r\n?/g, '\n') !== preview.original.replace(/\r\n?/g, '\n')) {
          skips++;
          continue;
        }
        const encoding = (preview.encoding ?? openTab?.encoding ?? latest.encoding ?? DEFAULT_ENCODING) as EncodingKind;
        const eol = preview.eol ?? openTab?.eol ?? latest.eol ?? 'LF';
        if (w.electronAPI?.saveFileDialog) {
          const savedPath = await w.electronAPI.saveFileDialog(
            preview.filePath,
            preview.replacement,
            eol,
            encoding,
            { disallowOverwritePath: undefined },
          );
          if (savedPath) {
            if (openTab) {
              setTabs(prev => prev.map(tab => tab.id === openTab.id
                ? {
                    ...tab,
                    content: preview.replacement,
                    eol,
                    encoding,
                    isDirty: false,
                    savedContent: preview.replacement,
                    byteSize: encodeString(preview.replacement, encoding).byteLength,
                  }
                : tab));
            }
            successes++;
          } else {
            skips++;
          }
        } else {
          failures++;
        }
      } catch {
        failures++;
      }
    }
    return `Folder replacement complete: ${successes} succeeded, ${skips} skipped, ${failures} failed.`;
  };

  const handleReplaceAllInTabs = (
    updatedByTabId: Record<string, { content: string; replacements: number }>,
  ) => {
    setTabs(prev =>
      prev.map(t => {
        const update = updatedByTabId[t.id];
        if (!update || !canMutateTab(t)) return t;
        const isDirty = t.savedContent === undefined ? true : update.content !== t.savedContent;
        return { ...t, content: update.content, isDirty };
      }),
    );
  };

  const activeTabContent = activeTab?.content;
  const activeTabLineCount = React.useMemo(() => {
    if (!activeTabContent || !isGoToLineOpen) return 1;
    let lines = 1;
    for (let i = 0; i < activeTabContent.length; i++) {
      if (activeTabContent.charCodeAt(i) === 10) lines++;
    }
    return lines;
  }, [activeTabContent, isGoToLineOpen]);

  const handleDragStart = (e: React.DragEvent, index: number) => {
    e.dataTransfer.setData('text/plain', index.toString());
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();
    const dragIndexStr = e.dataTransfer.getData('text/plain');
    if (!dragIndexStr) return;
    const dragIndex = parseInt(dragIndexStr, 10);
    
    if (dragIndex === dropIndex) return;

    setTabs(prev => {
      const newTabs = [...prev];
      const [draggedTab] = newTabs.splice(dragIndex, 1);
      newTabs.splice(dropIndex, 0, draggedTab);
      return newTabs;
    });
  };

  // Horizontally scroll the tab strip with the mouse wheel so users without a
  // trackpad can reach overflowed tabs.
  const handleTabStripWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    // Only translate vertical wheel motion into horizontal scroll. If the user
    // is already scrolling horizontally (shift+wheel or a trackpad), let the
    // browser handle it natively.
    if (e.deltaY !== 0 && e.deltaX === 0) {
      e.currentTarget.scrollLeft += e.deltaY;
    }
  };

  // Keep the active tab visible when it changes or when tabs are added/removed.
  const tabStripRef = React.useRef<HTMLDivElement>(null);
  const activeTabElRef = React.useRef<HTMLDivElement | null>(null);

  /** Background colour for a tab/editor surface, honouring per-tab theme override. */
  const surfaceBgFor = (override: 'light' | 'dark' | undefined) =>
    override === 'light' ? '#fffffe'
    : override === 'dark' ? '#1e1e1e'
    : colors.tabActiveBackground;

  /** Slightly dimmed variant of `surfaceBgFor`, used for inactive themed tabs
   *  so the override is still visible but distinguishable from the active tab. */
  const surfaceBgInactiveFor = (override: 'light' | 'dark' | undefined) =>
    override === 'light' ? '#e8e8e8'
    : override === 'dark' ? '#2a2a2a'
    : colors.tabBackground;

  /** Foreground (text) colour to pair with `surfaceBgFor`. */
  const surfaceFgFor = (override: 'light' | 'dark' | undefined) =>
    override === 'light' ? '#333333'
    : override === 'dark' ? '#d4d4d4'
    : colors.foreground;

  /** Colour used for tabs with unsaved changes. Adapts to light/dark theme so
   *  the indicator is legible in both modes. */
  const dirtyColor = currentTheme === 'light' ? '#b45309' : '#e2c08d';

  useEffect(() => {
    // jsdom (used in tests) doesn't implement scrollIntoView; guard it so the
    // renderer doesn't crash during unit tests.
    const el = activeTabElRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
  }, [activeTabId, tabs.length]);

  const searchableTabs = React.useMemo(() => tabs.filter(t => !t.paged && !isRasterImagePath(t.filePath ?? t.title)), [tabs]);
  const jsonToolbar = isActiveTabJson && activeTab && (
    <div className="json-ui json-toolbar" data-testid="json-view-toolbar"
      style={{ background: colors.tabBackground, color: colors.foreground, borderColor: colors.tabHover }}>
      <div className="json-modes" role="group" aria-label="JSON view">
        {([['text', 'Text', Braces], ['tree', 'Tree', ListTree], ['split', 'Split', Columns2]] as const).map(([mode, label, Icon]) => (
          <button key={mode} type="button" data-testid={`json-view-${mode}`} title={label}
            aria-pressed={activeJsonViewMode === mode} aria-label={label}
            style={activeJsonViewMode === mode ? { background: colors.tabActiveBackground, borderColor: colors.tabBorder } : undefined}
            onClick={() => setActiveTabJsonViewMode(mode)}>
            <Icon size={14} /><span>{label}</span>
          </button>
        ))}
      </div>
      <div className="json-tools" role="group" aria-label="JSON operations">
        {([
          ['format', 'Format', AlignLeft], ['minify', 'Minify', Minimize2], ['sort', 'Sort keys', ArrowDownAZ],
          ['escape', 'Escape', Quote], ['unescape', 'Unescape', RemoveFormatting],
        ] as const).map(([operation, label, Icon]) => (
          <button key={operation} type="button" data-testid={`json-operation-${operation}`}
            title={label} aria-label={label} disabled={isTabReadOnly(activeTab)} onClick={() => applyJsonOperation(operation)}>
            <Icon size={14} /><span>{label}</span>
          </button>
        ))}
      </div>
      {jsonStatus && <span role="status" data-testid="json-status">{jsonStatus}</span>}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', backgroundColor: colors.background, color: colors.foreground }}>
      {/* Workspace Row: File Explorer Sidebar + Editor Column (Tab Bar + Editor Area) */}
      <div
        data-testid="workspace-row"
        style={{ display: 'flex', flexGrow: 1, minHeight: 0, overflow: 'hidden' }}
      >
      {!isPopoutMode && (
        <FileExplorer
          isOpen={sidebarShown}
          panelVisibility={sidebarPanelVisibility}
          onHidePanel={handleHideSidebarPanel}
          rootFolderPath={explorerFolderPath}
          onSelectedFolderChange={setSelectedExplorerFolderPath}
          tabs={tabs}
          activeTabId={activeTabId}
          onSelectTab={setActiveTabId}
          onPinTab={pinTab}
          onCloseTab={closeTab}
          onOpenFileFromTree={handleOpenFileFromExplorer}
          onOpenGitDiff={handleOpenGitDiff}
          onOpenPreviewFromTree={filePath => { void handleOpenPreviewFromExplorer(filePath); }}
          onOpenInIntegratedTerminal={dirPath => { void terminals.createSession(dirPath); }}
          onPickFolder={() => { void handlePickExplorerFolder(); }}
          onCloseExplorer={() => setIsExplorerOpen(false)}
          onChangeRootFolder={setExplorerFolderPath}
          onRecordRecentFolder={handleRecordRecentFolder}
          favoriteFolders={favoriteFolders}
          onToggleFavoriteFolder={handleToggleFavoriteFolder}
          onItemRenamed={handleExplorerItemRenamed}
          onItemDeleted={handleExplorerItemDeleted}
          refreshToken={explorerRefreshToken}
          initialWidth={explorerWidth}
          onWidthChange={handleExplorerWidthChange}
          expandedFoldersByRoot={explorerExpandedFolders}
          onExpandedFoldersChange={handleExpandedFoldersChange}
        />
      )}

      {/* Editor Column: Tab Bar + Toolbars + Editor Area */}
      <div
        data-testid="editor-column"
        style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0, minHeight: 0, overflow: 'hidden' }}
      >
      {/* Tab Bar: hidden in popout (single-file) mode */}
      {!isPopoutMode && (
      <div
        data-testid="tab-bar"
        style={{ display: 'flex', backgroundColor: colors.tabBackground, flexShrink: 0 }}
      >
        {typeof window.electronAPI?.manageWorkspaces === 'function' && (
          <WorkspacePicker ready={sessionReady && sidebarPanelsReady} onSwitch={async (from, id) => {
            await switchWorkspace(from, id);
            onSwitch();
          }} />
        )}
        {/* Scrollable tab strip. minWidth:0 is required so this flex child can
            shrink below its content width instead of pushing siblings off-screen. */}
        <div
          ref={tabStripRef}
          onWheel={handleTabStripWheel}
          style={{ display: 'flex', flex: '1 1 auto', minWidth: 0, overflowX: 'auto' }}
        >
          {tabs.map((tab, index) => (
            <div
              key={tab.id}
              ref={el => {
                if (tab.id === activeTabId) activeTabElRef.current = el;
              }}
              draggable
              title={tab.filePath ?? undefined}
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, index)}
              onClick={() => setActiveTabId(tab.id)}
              onDoubleClick={() => pinTab(tab.id)}
              onAuxClick={(e) => { if (e.button === 1) closeTab(e, tab.id); }}
              onContextMenu={(e) => { e.preventDefault(); setTabContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY }); }}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '8px 16px',
                backgroundColor: activeTabId === tab.id ? surfaceBgFor(tab.themeOverride) : surfaceBgInactiveFor(tab.themeOverride),
                borderTop: activeTabId === tab.id ? `2px solid ${colors.tabBorder}` : '2px solid transparent',
                cursor: 'pointer',
                borderRight: `1px solid ${colors.tabHover}`,
                minWidth: '120px',
                flexShrink: 0,
                userSelect: 'none',
                color: tab.isDirty ? dirtyColor : surfaceFgFor(tab.themeOverride)
              }}
            >
              {(tab.readOnly || tab.paged) && (
                <span
                  data-testid={`tab-readonly-indicator-${tab.id}`}
                  title="Read-only"
                  aria-label="Read-only"
                  style={{ display: 'inline-flex', alignItems: 'center', marginRight: 5, opacity: 0.85, flexShrink: 0 }}
                >
                  <Lock size={12} aria-hidden="true" />
                </span>
              )}
              <span
                data-testid={`tab-title-${tab.id}`}
                style={{
                  flexGrow: 1,
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                  overflow: 'hidden',
                  fontSize: '13px',
                  fontStyle: tab.isPreview ? 'italic' : 'normal',
                }}
              >
                {tab.title} {tab.isDirty && '*'}
              </span>
              <span
                title="Close Tab (Ctrl+W)"
                data-testid={`close-tab-btn-${tab.id}`}
                style={{ display: 'inline-flex', alignItems: 'center' }}
              >
                <X
                  size={14}
                  aria-label={`Close ${tab.title}`}
                  style={{ marginLeft: 8, opacity: 0.6, flexShrink: 0 }}
                  onClick={(e) => closeTab(e, tab.id)}
                  onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
                  onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.6')}
                />
              </span>
            </div>
          ))}
          {/* Add Tab Button */}
          <div
            data-testid="add-tab-button"
            title="New Tab (Ctrl+N)"
            aria-label="New Tab"
            onClick={() => addNewTab()}
            style={{ padding: '8px', cursor: 'pointer', color: colors.foreground, display: 'flex', alignItems: 'center', flexShrink: 0 }}
          >
            +
          </div>
          {/* Empty space – double-click to open a new tab */}
          <div
            data-testid="tab-bar-spacer"
            title="Double-click to create a new tab"
            style={{ flexGrow: 1, minWidth: '24px' }}
            onDoubleClick={() => addNewTab()}
          />
        </div>
        {/* Action group: pinned to the right, never scrolls with tabs. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', paddingRight: '8px', flexShrink: 0 }}>
          {activeTab?.filePath && !logMode && !activeTab.gitDiff && !isRasterImagePath(activeTab.filePath) && (
            <button style={{ ...buttonStyle(colors), padding: '4px 8px', fontSize: '12px' }}
              disabled={activeTab.isDirty}
              title={activeTab.isDirty ? 'Save changes before following this file' : 'Follow this file in a read-only log viewer'}
              onClick={() => setTabs(prev => prev.map(tab => tab.id === activeTab.id && !tab.isDirty
                ? { ...tab, paged: { kind: 'log' }, content: '', savedContent: undefined, isPreview: false }
                : tab))}>Log viewer</button>
          )}
          <button
            data-testid="explorer-toggle"
            aria-label={sidebarShown ? 'Hide File Explorer' : 'Show File Explorer'}
            aria-pressed={sidebarShown}
            onClick={handleToggleExplorer}
            title={sidebarShown ? 'Hide File Explorer (Cmd/Ctrl+B)' : 'Show File Explorer (Cmd/Ctrl+B)'}
            style={{
              width: '28px',
              height: '24px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 0,
              cursor: 'pointer',
              borderRadius: '4px',
              border: `1px solid ${colors.tabHover}`,
              backgroundColor: sidebarShown ? colors.tabActiveBackground : colors.tabBackground,
              color: colors.foreground,
              opacity: sidebarShown ? 1 : 0.55,
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
              <line x1="6" y1="2.5" x2="6" y2="13.5" />
            </svg>
          </button>
          <button
            data-testid="split-view-toggle"
            disabled={!!activeTab?.paged}
            aria-label={viewMode !== 'single' ? 'Close Split View' : 'Side-by-Side Split View'}
            aria-pressed={viewMode !== 'single'}
            onClick={toggleSplitView}
            title={viewMode !== 'single' ? 'Close Split View' : 'Toggle Side-by-Side Split View'}
            style={{
              width: '28px',
              height: '24px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 0,
              cursor: 'pointer',
              borderRadius: '4px',
              border: `1px solid ${colors.tabHover}`,
              backgroundColor: viewMode !== 'single' ? colors.tabActiveBackground : colors.tabBackground,
              color: colors.foreground,
              opacity: viewMode !== 'single' ? 1 : 0.55,
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
              <line x1="8" y1="2.5" x2="8" y2="13.5" />
            </svg>
          </button>
          {activeTab && isActiveTabPreviewable && !isActiveTabPreviewOnly && (
            <button
              data-testid="markdown-preview-button"
              aria-label={isActiveTabHtml ? 'Open HTML Preview' : 'Open Markdown Preview'}
              onClick={() => openMarkdownPreviewForTab(activeTab.id)}
              title={isActiveTabHtml ? 'Open HTML Preview in Popup Window (Cmd/Ctrl+Shift+V)' : 'Open Markdown Preview in Popup Window (Cmd/Ctrl+Shift+V)'}
              style={{
                height: '24px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px',
                padding: '0 8px',
                cursor: 'pointer',
                borderRadius: '4px',
                border: `1px solid ${colors.tabHover}`,
                backgroundColor: colors.tabBackground,
                color: colors.foreground,
                opacity: 0.85,
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
                <circle cx="8" cy="8" r="2" />
              </svg>
              <span>Preview</span>
            </button>
          )}
          {activeTab && isActiveTabPreviewable && renderPreviewOnlyToggle('24px')}
        </div>
      </div>
      )} {/* end !isPopoutMode tab bar */}

      {/* Popout title strip — shown instead of the tab bar in single-file windows */}
      {isPopoutMode && activeTab && (
        <div
          data-testid="popout-title-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '6px 14px',
            backgroundColor: colors.tabBackground,
            borderBottom: `1px solid ${colors.tabHover}`,
            flexShrink: 0,
            fontSize: '13px',
            color: activeTab.isDirty ? dirtyColor : colors.foreground,
            userSelect: 'none',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', minWidth: 0, overflow: 'hidden' }}>
            {(activeTab.readOnly || activeTab.paged) && (
              <span
                data-testid={`tab-readonly-indicator-${activeTab.id}`}
                title="Read-only"
                aria-label="Read-only"
                style={{ display: 'inline-flex', alignItems: 'center', marginRight: 6, opacity: 0.85, flexShrink: 0 }}
              >
                <Lock size={12} aria-hidden="true" />
              </span>
            )}
            <span>{activeTab.title}{activeTab.isDirty && ' *'}</span>
            {activeTab.filePath && (
              <span
                style={{ marginLeft: 10, opacity: 0.5, fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={activeTab.filePath}
              >
                {activeTab.filePath}
              </span>
            )}
          </div>
          {isActiveTabPreviewable && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            {!isActiveTabPreviewOnly && (
            <button
              data-testid="markdown-preview-button"
              aria-label={isActiveTabHtml ? 'Open HTML Preview' : 'Open Markdown Preview'}
              onClick={() => openMarkdownPreviewForTab(activeTab.id)}
              title={isActiveTabHtml ? 'Open HTML Preview in Popup Window (Cmd/Ctrl+Shift+V)' : 'Open Markdown Preview in Popup Window (Cmd/Ctrl+Shift+V)'}
              style={{
                height: '22px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '0 8px',
                cursor: 'pointer',
                borderRadius: '4px',
                border: `1px solid ${colors.tabHover}`,
                backgroundColor: colors.tabBackground,
                color: colors.foreground,
                opacity: 0.85,
                fontSize: '11px',
                fontWeight: 600,
                flexShrink: 0,
              }}
            >
              Preview
            </button>
            )}
            {renderPreviewOnlyToggle('22px')}
            </div>
          )}
        </div>
      )}

      {/* Split / Diff control strip */}
      {!isPopoutMode && activeTab && !activeTab.paged && !activeTab.gitDiff && !activeTab.clipboardDiff && viewMode !== 'single' && (
        <div
          data-testid="split-diff-toolbar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            padding: '4px 10px',
            backgroundColor: colors.tabBackground,
            borderTop: `1px solid ${colors.tabHover}`,
            borderBottom: `1px solid ${colors.tabHover}`,
            fontSize: '12px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <span style={{ fontWeight: 600 }}>
              {viewMode === 'diff' ? 'Diff View:' : 'Split View:'}
            </span>
            <span data-testid="split-primary-tab-label" style={{ opacity: 0.9 }}>
              {activeTab.title}
            </span>
            {viewMode === 'diff' && (
              <span
                data-testid="diff-readonly-hint"
                title="In Diff View the left (original) side is read-only; edit the right side or use Split View."
                style={{ opacity: 0.6, fontSize: '11px' }}
              >
                (read-only)
              </span>
            )}
            <button
              data-testid="swap-split-tabs-button"
              onClick={handleSwapSplitTabs}
              title="Swap Left and Right Tabs"
              style={{
                padding: '1px 6px',
                fontSize: '11px',
                cursor: 'pointer',
                borderRadius: '3px',
                border: `1px solid ${colors.tabHover}`,
                backgroundColor: colors.background,
                color: colors.foreground,
              }}
            >
              ⇄
            </button>
            <label htmlFor="secondary-tab-select" style={{ opacity: 0.75 }}>
              {viewMode === 'diff' ? 'Compare with:' : 'Right pane:'}
            </label>
            <select
              id="secondary-tab-select"
              data-testid="secondary-tab-select"
              value={effectiveSecondaryTabId ?? ''}
              onChange={e => setSecondaryTabId(e.target.value)}
              style={{
                padding: '2px 6px',
                fontSize: '12px',
                borderRadius: '3px',
                border: `1px solid ${colors.tabHover}`,
                backgroundColor: colors.background,
                color: colors.foreground,
              }}
            >
              {tabs.filter(t => !t.paged).map(t => (
                <option key={t.id} value={t.id}>
                  {t.title}{t.isDirty ? ' *' : ''}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              data-testid="split-mode-button"
              aria-pressed={viewMode === 'split'}
              onClick={() => setViewMode('split')}
              style={{
                padding: '2px 8px',
                fontSize: '11px',
                cursor: 'pointer',
                borderRadius: '3px',
                border: `1px solid ${colors.tabHover}`,
                backgroundColor: viewMode === 'split' ? colors.tabActiveBackground : 'transparent',
                color: colors.foreground,
              }}
            >
              Split
            </button>
            <button
              data-testid="diff-mode-button"
              aria-pressed={viewMode === 'diff'}
              onClick={() => setViewMode('diff')}
              style={{
                padding: '2px 8px',
                fontSize: '11px',
                cursor: 'pointer',
                borderRadius: '3px',
                border: `1px solid ${colors.tabHover}`,
                backgroundColor: viewMode === 'diff' ? colors.tabActiveBackground : 'transparent',
                color: colors.foreground,
              }}
            >
              Diff
            </button>
            <button
              data-testid="close-split-diff-button"
              onClick={() => setViewMode('single')}
              title="Return to Single Editor View"
              style={{
                padding: '2px 8px',
                fontSize: '11px',
                cursor: 'pointer',
                borderRadius: '3px',
                border: `1px solid ${colors.tabHover}`,
                backgroundColor: 'transparent',
                color: colors.foreground,
              }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Editor Area */}
      {(sessionWarning || backupFailed) && (
        <div role="alert" style={{ padding: '6px 8px', color: colors.foreground, overflowWrap: 'anywhere' }}>
          {sessionWarning
            ? `${sessionWarning} Session backups paused to protect the originals. Save your work separately and check the backup folder before restarting.`
            : 'Session backup failed. Save your work separately and check the backup folder and available space.'}
        </div>
      )}
      {clipboardDiffStatus && (
        <div
          data-testid="clipboard-diff-status"
          role="status"
          style={{
            display: 'flex', alignItems: 'center', gap: '8px',
            margin: '6px 8px 0',
            padding: '6px 8px',
            borderRadius: '4px',
            border: `1px solid ${colors.tabHover}`,
            color: colors.foreground,
            backgroundColor: colors.background,
            fontSize: '12px',
          }}
        >
          <Clipboard size={14} />
          <span style={{ flex: 1 }}>{clipboardDiffStatus}</span>
          <button type="button" className="workspace-action" aria-label="Dismiss clipboard message"
            onClick={() => setClipboardDiffStatus(null)}><X size={14} /></button>
        </div>
      )}
      <div style={{ flexGrow: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', backgroundColor: activeTab ? surfaceBgFor(activeTab.themeOverride) : undefined }}>
        {activeTab ? (
          activeTab.paged && 'kind' in activeTab.paged && activeTab.filePath ? (
            <LogViewer key={activeTab.id + activeTab.filePath} path={activeTab.filePath}
              encoding={activeTab.encoding ?? DEFAULT_ENCODING} findRequest={previewFindRequest}
              onExtract={isPopoutMode ? undefined : text => addNewTab(text, `Matches - ${activeTab.title}.txt`)}
              onExit={async () => {
                if (!activeTab.filePath) throw new Error('Log path unavailable.');
                const file = await window.electronAPI.readFile(activeTab.filePath, { encoding: activeTab.encoding });
                if (!file) throw new Error('Could not reopen the file. Check that it is available.');
                setTabs(prev => prev.map(tab => tab.id === activeTab.id && tab.filePath === activeTab.filePath && tab.paged === activeTab.paged ? {
                  ...tab, paged: file.paged, byteSize: file.byteSize, content: file.content,
                  savedContent: file.content, encoding: file.encoding, eol: file.eol,
                } : tab));
              }} />
          ) : activeTab.paged && !('kind' in activeTab.paged) && activeTab.filePath ? (
            <LargeFileView key={activeTab.filePath} path={activeTab.filePath} file={activeTab.paged} findRequest={previewFindRequest} />
          ) : activeTab.clipboardDiff ? (
            <div
              data-testid="clipboard-diff-tab-container"
              style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '6px 8px', boxSizing: 'border-box', backgroundColor: colors.background }}
            >
              <GitDiffView
                key={activeTab.id}
                directDiff={activeTab.clipboardDiff}
                colors={colors}
                isLightTheme={currentTheme === 'light'}
                fontSize={editorPrefs.fontSize}
                fontFamily={editorPrefs.fontFamily}
              />
            </div>
          ) : activeTab.gitDiff ? (
            <div
              data-testid="git-diff-tab-container"
              style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: '6px 8px', boxSizing: 'border-box', backgroundColor: colors.background }}
            >
              <GitDiffView
                key={activeTab.id}
                target={activeTab.gitDiff}
                colors={colors}
                isLightTheme={currentTheme === 'light'}
                reloadToken={explorerRefreshToken}
                fontSize={editorPrefs.fontSize}
                fontFamily={editorPrefs.fontFamily}
                refreshOnFocus
              />
            </div>
          ) : !isPopoutMode && viewMode === 'split' && secondaryTab ? (
            <div
              ref={splitContainerRef}
              data-testid="split-view-container"
              data-split-ratio={splitRatio.toFixed(4)}
              style={{ display: 'flex', width: '100%', height: '100%' }}
            >
              <div
                data-testid="split-left-pane"
                style={{
                  flex: `0 0 calc(${splitRatio * 100}% - 2px)`,
                  minWidth: 0,
                  height: '100%',
                }}
              >
                {isActiveTabImagePreview ? (
                  <ImageViewer
                    filePath={activeTab.filePath}
                    title={activeTab.title}
                    svgContent={isActiveTabSvg ? activeTab.content : undefined}
                    byteSize={activeTab.byteSize}
                    reloadToken={activeTab.reloadToken}
                    onSwitchToCodeView={isActiveTabSvg ? () => setActiveTabImageViewMode('code') : undefined}
                    onMetadataChange={setImageMetadata}
                    colors={{
                      ...colors,
                      background: surfaceBgFor(activeTab.themeOverride),
                      foreground: surfaceFgFor(activeTab.themeOverride),
                    }}
                    themeMode={(activeTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark'))}
                  />
                ) : (
                  <Editor
                    height="100%"
                    theme={(activeTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark')) === 'light' ? 'light' : 'vs-dark'}
                    path={activeTab.title}
                    language={effectiveLanguage}
                    value={activeTab.content}
                    onChange={handleEditorChange}
                    onMount={handlePrimaryEditorMount}
                    options={toMonacoEditorOptions(reduced ? reducedPreferences : editorPrefs, 'split', { readOnly: isTabReadOnly(activeTab) })}
                  />
                )}
              </div>
              <SplitSash
                ratio={splitRatio}
                containerRef={splitContainerRef}
                onChange={setSplitRatio}
                onCommit={(nextRatio) => {
                  setSplitRatio(nextRatio);
                  setCommittedSplitRatio(nextRatio);
                }}
              />
              <div
                data-testid="split-right-pane"
                style={{ flex: 1, minWidth: 0, height: '100%' }}
              >
                {isSecondaryTabImagePreview ? (
                  <ImageViewer
                    filePath={secondaryTab.filePath}
                    title={secondaryTab.title}
                    svgContent={isSecondaryTabSvg ? secondaryTab.content : undefined}
                    byteSize={secondaryTab.byteSize}
                    reloadToken={secondaryTab.reloadToken}
                    onSwitchToCodeView={
                      isSecondaryTabSvg
                        ? () =>
                            setTabs(prev =>
                              prev.map(t =>
                                t.id === secondaryTab.id ? { ...t, imageViewMode: 'code' } : t,
                              ),
                            )
                        : undefined
                    }
                    colors={{
                      ...colors,
                      background: surfaceBgFor(secondaryTab.themeOverride),
                      foreground: surfaceFgFor(secondaryTab.themeOverride),
                    }}
                    themeMode={(secondaryTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark'))}
                  />
                ) : (
                  <Editor
                    height="100%"
                    theme={(secondaryTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark')) === 'light' ? 'light' : 'vs-dark'}
                    path={`${secondaryTab.title}-split`}
                    language={secondaryEffectiveLanguage}
                    value={secondaryTab.content}
                    onChange={handleSecondaryEditorChange}
                    onMount={handleSecondaryEditorMount}
                    options={toMonacoEditorOptions(secondaryReduced ? reducedPreferences : editorPrefs, 'split', { readOnly: isTabReadOnly(secondaryTab) })}
                  />
                )}
              </div>
            </div>
          ) : !isPopoutMode && viewMode === 'diff' && secondaryTab ? (
            <div
              data-testid="diff-view-container"
              style={{ width: '100%', height: '100%' }}
            >
              {DiffEditorComponent ? (
                <DiffEditorComponent
                  height="100%"
                  theme={(activeTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark')) === 'light' ? 'light' : 'vs-dark'}
                  original={activeTab.content}
                  modified={secondaryTab.content}
                  originalLanguage={effectiveLanguage}
                  modifiedLanguage={secondaryEffectiveLanguage}
                  onMount={handleDiffEditorMount}
                  options={toMonacoEditorOptions(editorPrefs, 'diff', { readOnly: isTabReadOnly(secondaryTab) })}
                />
              ) : null}
            </div>
          ) : isActiveTabPreviewOnly ? (
            <MarkdownPreviewWindow
              key={activeTab.id}
              scrollKey={activeTab.id}
              embedded
              payload={buildMarkdownPreviewPayload(activeTab)}
              findRequest={previewFindRequest}
            />
          ) : isActiveTabImagePreview ? (
            <ImageViewer
              filePath={activeTab.filePath}
              title={activeTab.title}
              svgContent={isActiveTabSvg ? activeTab.content : undefined}
              byteSize={activeTab.byteSize}
              reloadToken={activeTab.reloadToken}
              onSwitchToCodeView={isActiveTabSvg ? () => setActiveTabImageViewMode('code') : undefined}
              onMetadataChange={setImageMetadata}
              colors={{
                ...colors,
                background: surfaceBgFor(activeTab.themeOverride),
                foreground: surfaceFgFor(activeTab.themeOverride),
              }}
              themeMode={(activeTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark'))}
            />
          ) : isActiveTabJson && activeJsonViewMode !== 'text' ? (
            <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%' }}>
              {jsonToolbar}
              <div ref={jsonContainerRef} style={{ display: 'flex', flex: 1, minHeight: 0 }}>
                {activeJsonViewMode === 'split' && (
                  <>
                    <div data-testid="json-split-editor" style={{ flex: `0 0 calc(${jsonRatio * 100}% - 2px)`, minWidth: 0, height: '100%' }}>
                      <Editor
                        height="100%"
                        theme={(activeTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark')) === 'light' ? 'light' : 'vs-dark'}
                        path={activeTab.title}
                        language="json"
                        value={activeTab.content}
                        onChange={handleEditorChange}
                        onMount={handlePrimaryEditorMount}
                        options={toMonacoEditorOptions(editorPrefs, 'single', { readOnly: isTabReadOnly(activeTab) })}
                      />
                    </div>
                    <SplitSash ratio={jsonRatio} containerRef={jsonContainerRef} onChange={setJsonRatio}
                      onCommit={setJsonRatio} testId="json-sash" ariaLabel="Resize JSON tree" />
                  </>
                )}
                <JsonView
                  key={activeTab.id}
                  content={activeTab.content}
                  mode={activeJsonViewMode}
                  readOnly={isTabReadOnly(activeTab)}
                  onChange={value => updateTabContent(activeTab.id, value)}
                  editorRange={activeJsonViewMode === 'split' && jsonSelection?.tabId === activeTab.id ? jsonSelection : undefined}
                  onSelectNode={activeJsonViewMode === 'split' ? selectJsonNodeInEditor : undefined}
                  colors={colors}
                />
              </div>
            </div>
          ) : isActiveTabCsv && activeCsvViewMode === 'grid' ? (
            <CsvGridEditor
              content={activeTab.content}
              filename={activeTab.filePath ?? activeTab.title}
              eol={activeTab.eol ?? 'LF'}
              readOnly={isTabReadOnly(activeTab)}
              onChange={(nextContent) => updateTabContent(activeTab.id, nextContent)}
              onSwitchToTextView={() => setActiveTabCsvViewMode('text')}
              onCursorChange={(row, col) => setCursorPosition({ line: row, column: col })}
              colors={{
                ...colors,
                background: surfaceBgFor(activeTab.themeOverride),
                foreground: surfaceFgFor(activeTab.themeOverride),
              }}
              themeMode={(activeTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark'))}
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%' }}>
              {jsonToolbar}
              {isActiveTabCsv && (
                <div
                  data-testid="csv-raw-text-banner"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '4px 10px',
                    backgroundColor: colors.tabBackground,
                    borderBottom: `1px solid ${colors.tabHover}`,
                    fontSize: '12px',
                    flexShrink: 0,
                  }}
                >
                  <span style={{ opacity: 0.8 }}>Viewing CSV as raw text</span>
                  <button
                    data-testid="csv-switch-to-grid-button"
                    onClick={() => setActiveTabCsvViewMode('grid')}
                    style={{
                      padding: '2px 9px',
                      fontSize: '11px',
                      fontWeight: 600,
                      borderRadius: '4px',
                      border: `1px solid ${colors.tabBorder}`,
                      backgroundColor: colors.background,
                      color: colors.foreground,
                      cursor: 'pointer',
                    }}
                  >
                    Grid View
                  </button>
                </div>
              )}
              {isActiveTabSvg && (
                <div
                  data-testid="svg-code-view-banner"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '4px 10px',
                    backgroundColor: colors.tabBackground,
                    borderBottom: `1px solid ${colors.tabHover}`,
                    fontSize: '12px',
                    flexShrink: 0,
                  }}
                >
                  <span style={{ opacity: 0.8 }}>Editing SVG XML source</span>
                  <button
                    data-testid="svg-switch-to-preview-button"
                    onClick={() => setActiveTabImageViewMode('preview')}
                    style={{
                      padding: '2px 9px',
                      fontSize: '11px',
                      fontWeight: 600,
                      borderRadius: '4px',
                      border: `1px solid ${colors.tabBorder}`,
                      backgroundColor: colors.background,
                      color: colors.foreground,
                      cursor: 'pointer',
                    }}
                  >
                    Image Preview
                  </button>
                </div>
              )}
              <div style={{ flex: 1, minHeight: 0 }}>
                <Editor
                  height="100%"
                  theme={(activeTab.themeOverride ?? (currentTheme === 'light' ? 'light' : 'dark')) === 'light' ? 'light' : 'vs-dark'} /* Per-tab override falls back to global theme */
                  path={activeTab.title} /* Monaco uses path to infer language (e.g. file.json -> json) */
                  language={effectiveLanguage === 'csv' ? 'plaintext' : effectiveLanguage}
                  value={activeTab.content}
                  onChange={handleEditorChange}
                  onMount={handlePrimaryEditorMount}
                  options={toMonacoEditorOptions(reduced ? reducedPreferences : editorPrefs, 'single', { readOnly: isTabReadOnly(activeTab) })}
                />
              </div>
            </div>
          )
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100%', color: '#666', gap: '6px' }}>
            <p style={{ margin: 0 }}>No tabs open. Press Cmd/Ctrl+N to create a new file.</p>
            <p style={{ margin: 0, fontSize: '12px', opacity: 0.8 }} data-testid="empty-state-shortcuts-hint">
              Press Cmd/Ctrl+Shift+T to reopen a closed tab, or Shift+F1 to view all shortcuts.
            </p>
          </div>
        )}
      </div>
      </div>{/* end Editor Column */}
      </div>{/* end Workspace Row */}

      {!isPopoutMode && (
        <FindInTabsPanel
          isOpen={isFindInTabsOpen}
          tabs={searchableTabs}
          folderScopePath={explorerFolderPath}
          selectedFolderPath={selectedExplorerFolderPath}
          onClose={() => setIsFindInTabsOpen(false)}
          onSelectMatch={handleSelectFindMatch}
          onReplaceAllInTabs={handleReplaceAllInTabs}
          onReplaceInFolder={handleReplaceInFolder}
        />
      )}

      {terminals.isAvailable && <TerminalPanel terminals={terminals} cwdForNew={terminalCwdForNew} />}

      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      <ShortcutsModal isOpen={isShortcutsOpen} onClose={() => setIsShortcutsOpen(false)} />
      <HelpModal
        isOpen={isHelpOpen}
        onClose={() => setIsHelpOpen(false)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />
      <GoToLineModal
        isOpen={isGoToLineOpen}
        currentLine={cursorPosition.line}
        maxLine={activeTabLineCount}
        onGoToLine={handleGoToLine}
        onClose={() => setIsGoToLineOpen(false)}
      />
      {!isPopoutMode && (
        <QuickOpenModal
          isOpen={isQuickOpenOpen}
          tabs={tabs.map(t => ({
            id: t.id,
            title: t.title,
            filePath: t.filePath,
            isDirty: t.isDirty,
          }))}
          activeTabId={activeTabId}
          explorerFolderPath={explorerFolderPath}
          favoriteFolders={favoriteFolders}
          onSelectTab={tabId => {
            setActiveTabId(tabId);
            setIsQuickOpenOpen(false);
          }}
          onSelectFile={async filePath => {
            const err = await openFileByPath(filePath, { trackRecent: true });
            if (!err) {
              setIsQuickOpenOpen(false);
            }
            return err;
          }}
          onSelectFolder={dirPath => {
            revealExplorerFolder(dirPath);
            handleRecordRecentFolder(dirPath);
            setIsQuickOpenOpen(false);
          }}
          onClose={() => setIsQuickOpenOpen(false)}
          onRestoreFallbackFocus={() => {
            editorRef.current?.focus?.();
          }}
        />
      )}

      {/* Tab context menu */}
      {tabContextMenu && (
        <>
          {/* Invisible backdrop to close menu on outside click */}
          <div
            data-testid="tab-context-menu-backdrop"
            style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
            onClick={() => setTabContextMenu(null)}
          />
          <div
            data-testid="tab-context-menu"
            role="menu"
            style={{
              position: 'fixed',
              top: tabContextMenu.y,
              left: tabContextMenu.x,
              zIndex: 9999,
              backgroundColor: colors.background,
              border: `1px solid ${colors.tabHover}`,
              borderRadius: '4px',
              boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
              minWidth: '180px',
              padding: '4px 0',
            }}
          >
            <div
              role="menuitem"
              data-testid="tab-context-popout"
              onClick={() => handlePopout(tabContextMenu.tabId)}
              onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
              onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
              style={{
                padding: '7px 16px',
                cursor: 'pointer',
                fontSize: '13px',
                color: colors.foreground,
                backgroundColor: 'transparent',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '24px',
              }}
            >
              <span>Pop out to new window</span>
              <span style={{ opacity: 0.45, fontSize: '11px', flexShrink: 0 }}>Ctrl+Shift+N</span>
            </div>
            {(() => {
              const target = tabs.find(t => t.id === tabContextMenu.tabId);
              const duplicatable = canDuplicateTab(target);
              return (
                <div
                  role="menuitem"
                  aria-disabled={!duplicatable}
                  data-testid="tab-context-duplicate"
                  onClick={() => { if (duplicatable) handleDuplicateTab(tabContextMenu.tabId); }}
                  onMouseEnter={e => { if (duplicatable) (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                  style={{
                    padding: '7px 16px',
                    cursor: duplicatable ? 'pointer' : 'not-allowed',
                    fontSize: '13px',
                    color: colors.foreground,
                    opacity: duplicatable ? 1 : 0.45,
                    backgroundColor: 'transparent',
                  }}
                  title={duplicatable ? undefined : 'Git diff and raster image tabs cannot be duplicated'}
                >
                  Duplicate Tab
                </div>
              );
            })()}
            {(() => {
              const target = tabs.find(t => t.id === tabContextMenu.tabId);
              if (!canToggleReadOnly(target) || !target) return null;
              return (
                <div
                  role="menuitem"
                  data-testid="tab-context-readonly"
                  onClick={() => toggleTabReadOnly(tabContextMenu.tabId)}
                  onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                  style={{
                    padding: '7px 16px',
                    cursor: 'pointer',
                    fontSize: '13px',
                    color: colors.foreground,
                    backgroundColor: 'transparent',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <Lock size={13} aria-hidden="true" style={{ opacity: target.readOnly ? 1 : 0.6 }} />
                  <span>{target.readOnly ? 'Unlock (Disable Read-only)' : 'Read-only'}</span>
                </div>
              );
            })()}
            {(() => {
              const target = tabs.find(t => t.id === tabContextMenu.tabId);
              const targetLang =
                target?.language ??
                inferLanguageFromFilename(target?.filePath ?? target?.title);
              if (!target || (target.byteSize ?? 0) >= REDUCED_FILE_BYTES || !isPreviewableTab(target.filePath ?? target.title, targetLang)) {
                return null;
              }
              const targetIsHtml = isHtmlTab(target.filePath ?? target.title, targetLang);
              return (
                <div
                  role="menuitem"
                  data-testid="tab-context-markdown-preview"
                  onClick={() => openMarkdownPreviewForTab(tabContextMenu.tabId)}
                  onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                  style={{
                    padding: '7px 16px',
                    cursor: 'pointer',
                    fontSize: '13px',
                    color: colors.foreground,
                    backgroundColor: 'transparent',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '24px',
                  }}
                >
                  <span>{targetIsHtml ? 'Open HTML Preview' : 'Open Markdown Preview'}</span>
                  <span style={{ opacity: 0.45, fontSize: '11px', flexShrink: 0 }}>Ctrl+Shift+V</span>
                </div>
              );
            })()}
            {!activeTab?.paged && !tabs.find(t => t.id === tabContextMenu.tabId)?.paged && <>
            <div
              role="menuitem"
              data-testid="tab-context-split-view"
              onClick={() => handleOpenInSplitView(tabContextMenu.tabId)}
              onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
              onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
              style={{
                padding: '7px 16px',
                cursor: 'pointer',
                fontSize: '13px',
                color: colors.foreground,
                backgroundColor: 'transparent',
              }}
            >
              Open in Split View
            </div>
            <div
              role="menuitem"
              data-testid="tab-context-compare-active"
              onClick={() => handleCompareWithActiveTab(tabContextMenu.tabId)}
              onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
              onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
              style={{
                padding: '7px 16px',
                cursor: 'pointer',
                fontSize: '13px',
                color: colors.foreground,
                backgroundColor: 'transparent',
              }}
            >
              Compare with Active Tab
            </div>
            </>}

            {(() => {
              const target = tabs.find(t => t.id === tabContextMenu.tabId);
              const hasFilePath = !!target?.filePath;
              return (
                <>
                  <div
                    role="menuitem"
                    aria-disabled={!hasFilePath}
                    data-testid="tab-context-rename"
                    onClick={() => { if (hasFilePath) handleRenameTab(tabContextMenu.tabId); }}
                    onMouseEnter={e => { if (hasFilePath) (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: hasFilePath ? 'pointer' : 'not-allowed',
                      fontSize: '13px',
                      color: colors.foreground,
                      opacity: hasFilePath ? 1 : 0.45,
                      backgroundColor: 'transparent',
                    }}
                    title={hasFilePath ? undefined : 'Save the file before renaming'}
                  >
                    Rename…
                  </div>
                  <div
                    role="menuitem"
                    aria-disabled={!hasFilePath}
                    data-testid="tab-context-copy-path"
                    onClick={() => { if (hasFilePath) handleCopyFullPath(tabContextMenu.tabId); }}
                    onMouseEnter={e => { if (hasFilePath) (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: hasFilePath ? 'pointer' : 'not-allowed',
                      fontSize: '13px',
                      color: colors.foreground,
                      opacity: hasFilePath ? 1 : 0.45,
                      backgroundColor: 'transparent',
                    }}
                    title={hasFilePath ? undefined : 'Save the file before copying its path'}
                  >
                    Copy Full Path
                  </div>
                  <div
                    role="menuitem"
                    data-testid="tab-context-copy-filename"
                    onClick={() => handleCopyFilename(tabContextMenu.tabId)}
                    onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: colors.foreground,
                      backgroundColor: 'transparent',
                    }}
                  >
                    Copy Filename
                  </div>
                  <div
                    role="menuitem"
                    aria-disabled={!hasFilePath}
                    data-testid="tab-context-open-folder-in-explorer"
                    onClick={() => { if (hasFilePath) handleOpenTabFolderInExplorer(tabContextMenu.tabId); }}
                    onMouseEnter={e => { if (hasFilePath) (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: hasFilePath ? 'pointer' : 'not-allowed',
                      fontSize: '13px',
                      color: colors.foreground,
                      opacity: hasFilePath ? 1 : 0.45,
                      backgroundColor: 'transparent',
                    }}
                    title={hasFilePath ? undefined : 'Save the file before opening its folder in File Explorer'}
                  >
                    Open Folder in File Explorer
                  </div>
                  <div
                    role="menuitem"
                    aria-disabled={!hasFilePath}
                    data-testid="tab-context-reveal-in-folder"
                    onClick={() => { if (hasFilePath) handleRevealInFolder(tabContextMenu.tabId); }}
                    onMouseEnter={e => { if (hasFilePath) (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: hasFilePath ? 'pointer' : 'not-allowed',
                      fontSize: '13px',
                      color: colors.foreground,
                      opacity: hasFilePath ? 1 : 0.45,
                      backgroundColor: 'transparent',
                    }}
                    title={hasFilePath ? undefined : 'Save the file before revealing in folder'}
                  >
                    Reveal in Finder / Explorer
                  </div>
                  {terminals.isAvailable && (
                  <div
                    role="menuitem"
                    data-testid="tab-context-open-in-integrated-terminal"
                    onClick={() => handleOpenInIntegratedTerminal(tabContextMenu.tabId)}
                    onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: colors.foreground,
                      backgroundColor: 'transparent',
                    }}
                    title={hasFilePath ? undefined : 'Opens in your home folder (the file is not saved yet)'}
                  >
                    Open in Integrated Terminal
                  </div>
                  )}
                  <div
                    role="menuitem"
                    data-testid="tab-context-open-in-external-terminal"
                    onClick={() => handleOpenInExternalTerminal(tabContextMenu.tabId)}
                    onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: colors.foreground,
                      backgroundColor: 'transparent',
                    }}
                    title={hasFilePath ? undefined : 'Opens in your home folder (the file is not saved yet)'}
                  >
                    Open in External Terminal
                  </div>
                </>
              );
            })()}

            {/* Separator */}
            <div
              style={{
                height: '1px',
                margin: '4px 0',
                backgroundColor: colors.tabHover,
              }}
            />

            {/* Theme submenu header */}
            <div
              style={{
                padding: '4px 16px 2px',
                fontSize: '11px',
                color: colors.foreground,
                opacity: 0.55,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
              }}
            >
              Editor Theme
            </div>
            {(() => {
              const target = tabs.find(t => t.id === tabContextMenu.tabId);
              const override = target?.themeOverride;
              const renderThemeItem = (
                label: string,
                value: 'light' | 'dark' | null,
                testId: string
              ) => {
                const isActive =
                  value === null ? override === undefined : override === value;
                return (
                  <div
                    role="menuitemradio"
                    aria-checked={isActive}
                    data-testid={testId}
                    onClick={() => handleSetTabTheme(tabContextMenu.tabId, value)}
                    onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                    style={{
                      padding: '7px 16px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: colors.foreground,
                      backgroundColor: 'transparent',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <span style={{ width: '14px', display: 'inline-block', textAlign: 'center', opacity: isActive ? 1 : 0 }}>
                      ✓
                    </span>
                    <span>{label}</span>
                  </div>
                );
              };
              return (
                <>
                  {renderThemeItem('Light', 'light', 'tab-context-theme-light')}
                  {renderThemeItem('Dark', 'dark', 'tab-context-theme-dark')}
                  {renderThemeItem('Use Default', null, 'tab-context-theme-default')}
                </>
              );
            })()}

            {/* Separator */}
            <div
              style={{
                height: '1px',
                margin: '4px 0',
                backgroundColor: colors.tabHover,
              }}
            />

            <div
              role="menuitem"
              data-testid="tab-context-close"
              onClick={() => handleCloseTabFromMenu(tabContextMenu.tabId)}
              onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
              onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
              style={{
                padding: '7px 16px',
                cursor: 'pointer',
                fontSize: '13px',
                color: colors.foreground,
                backgroundColor: 'transparent',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '24px',
              }}
            >
              <span>Close Tab</span>
              <span style={{ opacity: 0.45, fontSize: '11px', flexShrink: 0 }}>Ctrl+W</span>
            </div>

            {tabs.length > 1 && (
              <div
                role="menuitem"
                data-testid="tab-context-close-others"
                onClick={() => handleCloseOtherTabs(tabContextMenu.tabId)}
                onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                style={{
                  padding: '7px 16px',
                  cursor: 'pointer',
                  fontSize: '13px',
                  color: colors.foreground,
                  backgroundColor: 'transparent',
                }}
              >
                Close Other Tabs
              </div>
            )}

            <div
              role="menuitem"
              data-testid="tab-context-close-all"
              onClick={() => handleCloseAllTabs()}
              onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
              onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
              style={{
                padding: '7px 16px',
                cursor: 'pointer',
                fontSize: '13px',
                color: colors.foreground,
                backgroundColor: 'transparent',
              }}
            >
              Close All Tabs
            </div>

            {(() => {
              const canReopen = closedTabs.length > 0;
              return (
                <div
                  role="menuitem"
                  aria-disabled={!canReopen}
                  data-testid="tab-context-reopen-closed"
                  onClick={() => { if (canReopen) reopenClosedTab(); }}
                  onMouseEnter={e => { if (canReopen) (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent'; }}
                  style={{
                    padding: '7px 16px',
                    cursor: canReopen ? 'pointer' : 'not-allowed',
                    fontSize: '13px',
                    color: colors.foreground,
                    opacity: canReopen ? 1 : 0.45,
                    backgroundColor: 'transparent',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '24px',
                  }}
                >
                  <span>Reopen Closed Tab</span>
                  <span style={{ opacity: 0.45, fontSize: '11px', flexShrink: 0 }}>Ctrl+Shift+T</span>
                </div>
              );
            })()}
          </div>
        </>
      )}

      {/* Rename file modal */}
      {renameTarget && (
        <div
          data-testid="rename-modal-backdrop"
          onClick={closeRenameModal}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10000,
            backgroundColor: 'rgba(0,0,0,0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            data-testid="rename-modal"
            role="dialog"
            aria-label="Rename file"
            onClick={e => e.stopPropagation()}
            style={{
              backgroundColor: colors.background,
              border: `1px solid ${colors.tabHover}`,
              borderRadius: '6px',
              padding: '20px 24px',
              minWidth: '360px',
              boxShadow: '0 6px 24px rgba(0,0,0,0.4)',
            }}
          >
            <div style={{ fontSize: '14px', color: colors.foreground, marginBottom: '12px', fontWeight: 600 }}>
              Rename file
            </div>
            <div style={{ fontSize: '12px', color: colors.foreground, opacity: 0.7, marginBottom: '8px' }}>
              Current name: {renameTarget.currentName}
            </div>
            <input
              data-testid="rename-modal-input"
              autoFocus
              value={renameInput}
              onChange={e => { setRenameInput(e.target.value); if (renameError) setRenameError(null); }}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); submitRename(); }
                else if (e.key === 'Escape') { e.preventDefault(); closeRenameModal(); }
              }}
              style={{
                width: '100%',
                padding: '6px 8px',
                fontSize: '13px',
                color: colors.foreground,
                backgroundColor: colors.tabHover,
                border: `1px solid ${colors.tabHover}`,
                borderRadius: '3px',
                boxSizing: 'border-box',
              }}
            />
            {renameError && (
              <div
                data-testid="rename-modal-error"
                style={{ marginTop: '8px', fontSize: '12px', color: '#e06c75' }}
              >
                {renameError}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
              <button
                data-testid="rename-modal-cancel"
                onClick={closeRenameModal}
                style={{
                  padding: '6px 14px',
                  fontSize: '13px',
                  color: colors.foreground,
                  backgroundColor: 'transparent',
                  border: `1px solid ${colors.tabHover}`,
                  borderRadius: '3px',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                data-testid="rename-modal-submit"
                onClick={submitRename}
                style={{
                  padding: '6px 14px',
                  fontSize: '13px',
                  color: colors.background,
                  backgroundColor: colors.foreground,
                  border: `1px solid ${colors.foreground}`,
                  borderRadius: '3px',
                  cursor: 'pointer',
                }}
              >
                Rename
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Status Bar */}
      <div
        data-testid="status-bar"
        className="workspace-status"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '4px 8px',
          borderTop: `1px solid ${colors.tabHover}`,
          backgroundColor: colors.tabBackground,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            fontSize: '12px',
            color: colors.foreground,
            opacity: 0.9,
          }}
        >
          {activeTab?.paged ? (
            <span>{logMode ? 'Log viewer' : 'Large file'} · Read-only</span>
          ) : activeTab && isActiveTabImagePreview ? (
            <>
              <span data-testid="status-image-format">
                {getImageFormatLabel(activeTab.filePath ?? activeTab.title)} Image
              </span>
              {imageMetadata?.width && imageMetadata?.height && (
                <span data-testid="status-image-dimensions">
                  {imageMetadata.width} × {imageMetadata.height} px
                </span>
              )}
              <span data-testid="status-image-zoom">
                Zoom: {imageMetadata?.isFit ?? true ? 'Fit' : `${imageMetadata?.zoomPercent ?? 100}%`}
              </span>
            </>
          ) : (
            <>
              {activeTab && (
                <span
                  data-testid="status-cursor-position"
                  role="button"
                  tabIndex={0}
                  title="Go to Line (Ctrl+G)"
                  onClick={() => setIsGoToLineOpen(true)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setIsGoToLineOpen(true);
                    }
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  Ln {cursorPosition.line}, Col {cursorPosition.column}
                </span>
              )}
              {activeTab && (
                <span data-testid="status-selection-summary" hidden={!selectionSummary.chars && !selectionSummary.lines}>
                  Sel {selectionSummary.lines}L, {selectionSummary.chars}C
                </span>
              )}
              {reduced && <span data-testid="reduced-file-mode" title="Plain text editing with document metrics disabled">Large file · Reduced features</span>}
              {activeTab && activeTextMetrics && (
                <span className="document-count" data-testid="status-total-characters" title="Characters in document">
                  Chars {activeTextMetrics.characterCount}
                </span>
              )}
              {activeTab && activeTextMetrics && (
                <span data-testid="status-word-count" title="Words in document">
                  Words {activeTextMetrics.wordCount}
                </span>
              )}
              {activeTab && activeTextMetrics && (
                <span
                  data-testid="status-file-size"
                  title={activeTab.isDirty && activeTab.filePath ? 'Unsaved content size and on-disk file size' : 'File size'}
                >
                  {activeTextMetrics.fileSize}
                </span>
              )}
              {activeTab && showWhitespace && (
                <span
                  data-testid="status-whitespace-indicator"
                  title="Showing whitespace & EOL"
                >
                  WS+EOL ({activeTab.eol ?? 'LF'})
                </span>
              )}
            </>
          )}
          {alwaysOnTop && (
            <span
              data-testid="status-always-on-top"
              title="Window is pinned Always on Top"
            >
              📌 Pinned
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center' }}>
        {activeTab && canToggleReadOnly(activeTab) && (
        <button
          data-testid="status-readonly-toggle"
          className="workspace-action"
          aria-label={activeTab.readOnly ? 'Unlock tab (disable read-only mode)' : 'Lock tab (enable read-only mode)'}
          aria-pressed={Boolean(activeTab.readOnly)}
          onClick={() => toggleTabReadOnly(activeTab.id)}
          title={activeTab.readOnly ? 'Read-only mode active — click to unlock' : 'Editable — click to lock as read-only'}
          style={{ color: colors.foreground, '--accent': colors.tabBorder } as React.CSSProperties}
        >
          {activeTab.readOnly ? <Lock size={12} /> : <LockOpen size={12} />}
          <span>{activeTab.readOnly ? 'Read-only' : 'Editable'}</span>
        </button>
        )}
        {!isActiveTabImagePreview && !activeTab?.paged && (
        <button
          data-testid="whitespace-toggle"
          aria-label={showWhitespace ? 'Hide Whitespace & EOL' : 'Show Whitespace & EOL'}
          aria-pressed={showWhitespace}
          onClick={toggleWhitespace}
          title={showWhitespace ? 'Hide Whitespace & EOL' : 'Show Whitespace & EOL'}
          style={{
            width: '28px',
            height: '22px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0,
            cursor: 'pointer',
            borderRadius: '4px',
            border: `1px solid ${colors.tabHover}`,
            backgroundColor: showWhitespace ? colors.tabActiveBackground : colors.tabBackground,
            color: colors.foreground,
            opacity: showWhitespace ? 1 : 0.55,
            fontSize: '12px',
            fontWeight: 600,
            fontFamily: 'monospace',
          }}
        >
          ¶
        </button>
        )}
        {!isActiveTabImagePreview && !reduced && (
        <button
          data-testid="word-wrap-toggle"
          aria-label={wordWrap ? 'Disable Word Wrap' : 'Enable Word Wrap'}
          aria-pressed={wordWrap}
          onClick={toggleWordWrap}
          title={wordWrap ? 'Disable Word Wrap' : 'Enable Word Wrap'}
          style={{
            width: '28px',
            height: '22px',
            marginLeft: '4px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0,
            cursor: 'pointer',
            borderRadius: '4px',
            border: `1px solid ${colors.tabHover}`,
            backgroundColor: wordWrap ? colors.tabActiveBackground : colors.tabBackground,
            color: colors.foreground,
            opacity: wordWrap ? 1 : 0.55,
          }}
        >
          {/* Word wrap icon: three lines with a curved arrow indicating wrap on the second line */}
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <line x1="2" y1="3.5" x2="14" y2="3.5" />
            <path d="M2 8h9.5a2 2 0 0 1 0 4H8" />
            <polyline points="9.5,10 8,12 9.5,14" />
            <line x1="2" y1="12.5" x2="5" y2="12.5" />
          </svg>
        </button>
        )}
        {activeTab && !activeTab.paged && !isActiveTabImagePreview && (
          <EncodingSelector
            encoding={activeTab.encoding ?? DEFAULT_ENCODING}
            canReopen={!!activeTab.filePath}
            readOnly={isTabReadOnly(activeTab)}
            onReopenWithEncoding={handleReopenWithEncoding}
            onSaveWithEncoding={handleSaveWithEncoding}
            colors={{
              background: colors.background,
              foreground: colors.foreground,
              tabBackground: colors.tabBackground,
              tabActiveBackground: colors.tabActiveBackground,
              tabHover: colors.tabHover,
            }}
          />
        )}
        {activeTab && !activeTab.paged && !isActiveTabImagePreview && (
          <LineEndingSelector
            eol={activeTab.eol ?? 'LF'}
            disabled={isTabReadOnly(activeTab)}
            onChange={handleEolChange}
            colors={{
              background: colors.background,
              foreground: colors.foreground,
              tabBackground: colors.tabBackground,
              tabActiveBackground: colors.tabActiveBackground,
              tabHover: colors.tabHover,
            }}
          />
        )}
        {activeTab && !reduced && !isActiveTabImagePreview && (
          <LanguageSelector
            languageId={effectiveLanguage}
            inferred={isLanguageInferred}
            onChange={handleLanguageChange}
            colors={{
              background: colors.background,
              foreground: colors.foreground,
              tabBackground: colors.tabBackground,
              tabActiveBackground: colors.tabActiveBackground,
              tabHover: colors.tabHover,
            }}
          />
        )}
        {terminals.isAvailable && (
          <button
            data-testid="status-bar-terminal-toggle"
            aria-label="Toggle terminal"
            aria-pressed={terminals.isOpen}
            title="Toggle terminal (Ctrl+`)"
            onClick={() => toggleTerminalRef.current()}
            style={{
              display: 'flex',
              alignItems: 'center',
              marginLeft: '6px',
              padding: '2px 6px',
              border: 'none',
              borderRadius: '3px',
              background: terminals.isOpen ? colors.tabHover : 'transparent',
              color: colors.foreground,
              cursor: 'pointer',
            }}
          >
            <SquareTerminal size={14} />
          </button>
        )}
        </div>
      </div>
    </div>
  );
};

export default App;
