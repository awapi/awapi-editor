import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, ChevronDown, ChevronRight, FolderOpen, ListFilter, RefreshCw, ChevronsDownUp, Star, X } from 'lucide-react';
import './WorkspaceTools.css';
import { useTheme } from './theme/ThemeContext';
import { FileIcon, FolderIcon } from './FileIcon';
import { GitStatusBadge } from './GitStatusBadge';
import { useGitStatus } from './useGitStatus';
import { getGitStatusForPath } from '../../shared/git';
import { GitSubmenu } from './GitSubmenu';
import { useGitActions } from './useGitActions';
import { useSourceControl } from './useSourceControl';
import {
  SourceControlPanel,
  SOURCE_CONTROL_MAX_HEIGHT,
  isSourceControlVisible,
  loadSourceControlExpanded,
  saveSourceControlExpanded,
} from './SourceControlPanel';
import { PanelSash } from './PanelSash';
import {
  MAX_PANEL_BODY_HEIGHT,
  applySashDrag,
  clearPanelHeights,
  computePanelLayout,
  getPanelBodyStyle,
  getPanelMode,
  getPanelSectionStyle,
  getVisiblePanelStates,
  loadPanelHeights,
  savePanelHeights,
  shouldFillLastPanel,
  type SidebarPanelHeights,
  type SidebarPanelId,
  type SidebarPanelLayout,
  type SidebarPanelVisibility,
  type SidebarSash,
  sidebarRowStyle,
} from './sidebarPanels';
import { DEFAULT_SIDEBAR_PANEL_VISIBILITY, SIDEBAR_PANEL_MENU_LABELS } from '../../shared/sidebarPanels';
import {
  DEFAULT_EXPLORER_WIDTH,
  MIN_EXPLORER_WIDTH,
  MAX_EXPLORER_WIDTH,
  clampExplorerWidth,
  normalizePathForCompare,
  pruneExpandedFoldersForRoot,
  type ExpandedFoldersByRoot,
} from '../../shared/layout';
import type { GitMenuAction, GitTarget } from './gitMenu';
import { isHtmlTab, isPreviewableTab } from './markdown';

export { normalizePathForCompare };

export interface ExplorerEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

export function getExplorerFilterExpandedPaths(
  rootPath: string,
  entriesByDir: Record<string, ExplorerEntry[]>,
  query: string,
): { matchingPaths: Set<string>; expandedPaths: Set<string> } {
  const needle = query.trim().toLowerCase();
  const matchingPaths = new Set<string>();
  const expandedPaths = new Set<string>();
  if (!needle) return { matchingPaths, expandedPaths };

  const visit = (dirPath: string): boolean => {
    const normDir = normalizePathForCompare(dirPath);
    const entries = entriesByDir[normDir] ?? [];
    let dirMatched = false;
    for (const entry of entries) {
      const match = entry.name.toLowerCase().includes(needle);
      if (match) matchingPaths.add(entry.path);
      if (entry.isDirectory) {
        const childMatched = visit(entry.path);
        if (match || childMatched) {
          expandedPaths.add(entry.path);
          dirMatched = true;
        }
      } else if (match) {
        dirMatched = true;
      }
    }
    return dirMatched;
  };
  visit(rootPath);
  return { matchingPaths, expandedPaths };
}

export interface ExplorerTabItem {
  id: string;
  title: string;
  filePath: string | null;
  isDirty?: boolean;
  isPreview?: boolean;
}

interface FileExplorerProps {
  isOpen: boolean;
  rootFolderPath: string | null;
  tabs: ExplorerTabItem[];
  activeTabId: string | null;
  onSelectTab: (tabId: string) => void;
  onPinTab?: (tabId: string) => void;
  onCloseTab: (e: React.MouseEvent, tabId: string) => void;
  onOpenFileFromTree: (filePath: string, options?: { preview?: boolean }) => void;
  /** Opens a Markdown/HTML file and shows its live Preview popup window. */
  onOpenPreviewFromTree?: (filePath: string) => void;
  onOpenInIntegratedTerminal?: (dirPath: string) => void;
  onPickFolder: () => void;
  onCloseExplorer: () => void;
  /** Switches the File Explorer root to `dirPath` on the same instance. */
  onChangeRootFolder?: (dirPath: string) => void;
  /** Called when a folder or file is selected in the tree for folder-scoped actions. */
  onSelectedFolderChange?: (dirPath: string | null) => void;
  /** Records an explicit folder open (favorite click or "Open Folder as Root") in Open Recent. */
  onRecordRecentFolder?: (dirPath: string) => void;
  /** Bookmarked / favorite folder paths shown in the Favorites section. */
  favoriteFolders?: string[];
  /** Adds or removes `dirPath` from the user's favorite folders. */
  onToggleFavoriteFolder?: (dirPath: string) => void;
  /** Notifies the parent app when a file or folder is renamed from the Explorer tree. */
  onItemRenamed?: (oldPath: string, newPath: string, newName: string, isDirectory: boolean) => void;
  /** Notifies the parent app when a file or folder is deleted from the Explorer tree. */
  onItemDeleted?: (deletedPath: string, isDirectory: boolean) => void;
  /** Incremented after a file save or rename so expanded folders refresh immediately. */
  refreshToken?: number;
  /** Opens a Source Control row's diff as a tab in the main editor (popup window when omitted). */
  onOpenGitDiff?: (target: GitTarget) => void;
  /**
   * Which sidebar panels are shown (View → Panels). A hidden panel is not rendered
   * at all and the remaining panels reflow to fill the space. Defaults to all visible.
   */
  panelVisibility?: SidebarPanelVisibility;
  /**
   * Hides a panel (right-click a panel header → "Hide <Panel>"). Goes through the same
   * state as View → Panels, so it persists and the menu can show it again. When omitted,
   * headers offer no "Hide" item.
   */
  onHidePanel?: (id: SidebarPanelId) => void;
  /** Persisted sidebar width in pixels (clamped to MIN/MAX on load). */
  initialWidth?: number;
  /** Called when the user finishes resizing (or resets) the sidebar width. */
  onWidthChange?: (width: number) => void;
  /** Persisted expanded folder paths keyed by normalized root folder path. */
  expandedFoldersByRoot?: ExpandedFoldersByRoot;
  /** Called when the expanded folder set for `rootFolderPath` changes (or stale paths are pruned). */
  onExpandedFoldersChange?: (rootFolderPath: string, expandedPaths: string[]) => void;
}

const DEFAULT_WIDTH = DEFAULT_EXPLORER_WIDTH;
const MIN_WIDTH = MIN_EXPLORER_WIDTH;
const MAX_WIDTH = MAX_EXPLORER_WIDTH;
/** Default maximum height of the Open Editors list before it scrolls internally (~7 rows). */
export const OPEN_EDITORS_MAX_HEIGHT = 180;
/** Default maximum height of the Favorites list before it scrolls internally (~6 rows). */
export const FAVORITES_MAX_HEIGHT = 160;
/** Auto-size cap of each panel body until the user drags a sash (the folder tree always fills). */
export const PANEL_DEFAULT_MAX_HEIGHTS: Readonly<Record<SidebarPanelId, number>> = {
  openEditors: OPEN_EDITORS_MAX_HEIGHT,
  favorites: FAVORITES_MAX_HEIGHT,
  sourceControl: SOURCE_CONTROL_MAX_HEIGHT,
  folderTree: MAX_PANEL_BODY_HEIGHT,
};
const PANEL_LABELS: Readonly<Record<SidebarPanelId, string>> = {
  openEditors: 'Open Editors',
  favorites: 'Favorites',
  sourceControl: 'Source Control',
  folderTree: 'Folder',
};

/**
 * State of the Explorer's (in-renderer) context menu.
 * - `item`: a tree entry, the tree background or the root folder header (`entry` null);
 *   shows the file operations, plus "Hide <Panel>" when opened from a panel header.
 * - `panelHeader`: the header of a panel without file operations (Open Editors,
 *   Favorites, Source Control); shows only "Hide <Panel>".
 */
export type ExplorerContextMenuState =
  | {
      kind: 'item';
      entry: ExplorerEntry | null;
      targetDirPath: string;
      x: number;
      y: number;
      /** Set when opened from a panel header, so the menu offers to hide that panel. */
      panelId?: SidebarPanelId;
    }
  | { kind: 'panelHeader'; panelId: SidebarPanelId; x: number; y: number };

/** Label of the context-menu item that hides a sidebar panel, e.g. "Hide Open Editors". */
export function getHidePanelLabel(id: SidebarPanelId): string {
  return `Hide ${SIDEBAR_PANEL_MENU_LABELS[id]}`;
}

/** In-progress sash drag: the layout and every expanded panel's body height when it began. */
interface SashDrag {
  sash: SidebarSash;
  layout: SidebarPanelLayout;
  startHeights: SidebarPanelHeights;
  startSizes: number[];
}
/** Name opacity for Git-ignored entries in the tree. */
const IGNORED_OPACITY = 0.55;
/** Positions the Git status overlay relative to a tree icon. */
const iconWrapStyle: React.CSSProperties = {
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
};

/** Gap kept between a popup menu and the window edge. */
export const MENU_EDGE_MARGIN = 4;

/**
 * Shifts a popup menu opened at (`x`, `y`) so it stays inside the viewport:
 * it moves up/left by the overflow and never past the top/left margin.
 */
export function clampMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  const maxX = viewportWidth - menuWidth - MENU_EDGE_MARGIN;
  const maxY = viewportHeight - menuHeight - MENU_EDGE_MARGIN;
  return {
    x: Math.max(MENU_EDGE_MARGIN, Math.min(x, maxX)),
    y: Math.max(MENU_EDGE_MARGIN, Math.min(y, maxY)),
  };
}

/** Extracts the basename of a directory or file path. */
export function getPathBasename(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

/** Extracts the parent directory of a file path, preserving its separator style. */
export function getParentDirPath(filePath: string): string {
  const lastSep = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (lastSep <= 0) return filePath;
  // Handle Windows drive roots like "C:\file.txt" -> "C:\"
  if (lastSep === 2 && /^[a-zA-Z]:[\\/]/.test(filePath)) {
    return filePath.slice(0, 3);
  }
  return filePath.slice(0, lastSep);
}

/**
 * Formats the subtle directory hint shown beside an item in "Open Editors"
 * (e.g. `src\renderer\src` when inside the root folder, or parent folder name).
 */
export function formatOpenEditorSubpath(
  filePath: string | null,
  rootFolderPath: string | null,
): string {
  if (!filePath) return '';
  const parentDir = getParentDirPath(filePath);
  if (!parentDir || parentDir === filePath) return '';

  if (rootFolderPath) {
    const normParent = normalizePathForCompare(parentDir);
    const normRoot = normalizePathForCompare(rootFolderPath);
    if (normParent === normRoot) return '';
    if (normParent.startsWith(normRoot + '/')) {
      const rel = normParent.slice(normRoot.length + 1);
      const sep = filePath.includes('\\') ? '\\' : '/';
      return rel.replace(/\//g, sep);
    }
  }

  return parentDir;
}

/**
 * Returns `targetPath` relative to `rootFolderPath` using the target's separator style,
 * or the full path when it is outside the root (or no root is set).
 */
export function getRelativePath(targetPath: string, rootFolderPath: string | null): string {
  if (!rootFolderPath) return targetPath;
  const normTarget = normalizePathForCompare(targetPath);
  const normRoot = normalizePathForCompare(rootFolderPath);
  if (normTarget === normRoot) return '.';
  if (!normTarget.startsWith(normRoot + '/')) return targetPath;
  const rel = normTarget.slice(normRoot.length + 1);
  return targetPath.includes('\\') ? rel.replace(/\//g, '\\') : rel;
}

/**
 * Sorts favorite folder paths alphabetically by folder basename
 * (case-insensitive with natural numeric ordering, falling back to full path).
 */
export function sortFavoriteFolders(folderPaths: string[]): string[] {
  return [...folderPaths].sort((a, b) => {
    const nameA = getPathBasename(a);
    const nameB = getPathBasename(b);
    const cmp = nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    const exactNameCmp = nameA.localeCompare(nameB);
    if (exactNameCmp !== 0) return exactNameCmp;
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
}

const FileExplorer: React.FC<FileExplorerProps> = ({
  isOpen,
  rootFolderPath,
  tabs,
  activeTabId,
  onSelectTab,
  onPinTab,
  onCloseTab,
  onOpenFileFromTree,
  onOpenGitDiff,
  onOpenPreviewFromTree,
  onOpenInIntegratedTerminal,
  onPickFolder,
  onCloseExplorer,
  onChangeRootFolder,
  onSelectedFolderChange,
  onRecordRecentFolder,
  favoriteFolders = [],
  onToggleFavoriteFolder,
  onItemRenamed,
  onItemDeleted,
  refreshToken = 0,
  panelVisibility = DEFAULT_SIDEBAR_PANEL_VISIBILITY,
  onHidePanel,
  initialWidth,
  onWidthChange,
  expandedFoldersByRoot,
  onExpandedFoldersChange,
}) => {
  const { currentTheme, colors } = useTheme();
  const [width, setWidth] = useState<number>(() => clampExplorerWidth(initialWidth));
  const [openEditorsExpanded, setOpenEditorsExpanded] = useState<boolean>(true);
  const [favoritesExpanded, setFavoritesExpanded] = useState<boolean>(true);
  const [sourceControlExpanded, setSourceControlExpanded] = useState<boolean>(loadSourceControlExpanded);
  /** Panel body heights set by dragging a sash (persisted); missing = auto-size. */
  const [panelHeights, setPanelHeights] = useState<SidebarPanelHeights>(loadPanelHeights);
  /** Scrollable body element of each panel, measured when a sash drag starts. */
  const panelBodyRefs = useRef<Partial<Record<SidebarPanelId, HTMLDivElement | null>>>({});
  const sashDragRef = useRef<SashDrag | null>(null);
  const [rootSectionExpanded, setRootSectionExpanded] = useState<boolean>(true);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [entriesByDir, setEntriesByDir] = useState<Record<string, ExplorerEntry[]>>({});
  const [rootError, setRootError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ExplorerContextMenuState | null>(null);
  /** The open menu when it targets a file/folder (file operations apply), else null. */
  const itemMenu = contextMenu?.kind === 'item' ? contextMenu : null;
  const [createTarget, setCreateTarget] = useState<{
    parentDirPath: string;
    kind: 'file' | 'folder';
  } | null>(null);
  const [createInput, setCreateInput] = useState<string>('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<ExplorerEntry | null>(null);
  const [renameInput, setRenameInput] = useState<string>('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExplorerEntry | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const filterSnapshotRef = useRef<{ expanded: Set<string>; scrollTop: number } | null>(null);

  const expandedDirsRef = useRef<Set<string>>(expandedDirs);
  expandedDirsRef.current = expandedDirs;
  const rootFolderPathRef = useRef<string | null>(rootFolderPath);
  rootFolderPathRef.current = rootFolderPath;
  const onExpandedFoldersChangeRef = useRef(onExpandedFoldersChange);
  onExpandedFoldersChangeRef.current = onExpandedFoldersChange;
  const hydratedRootRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialWidth !== undefined) {
      setWidth(clampExplorerWidth(initialWidth));
    }
  }, [initialWidth]);

  const dirtyColor = currentTheme === 'light' ? '#b45309' : '#e2c08d';
  const subtleTextColor = currentTheme === 'light' ? 'rgba(51,51,51,0.65)' : 'rgba(212,212,212,0.55)';
  const guideLineColor = currentTheme === 'light' ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.08)';
  const activeRowBg = currentTheme === 'light' ? '#d6ebff' : '#37373d';

  const { index: gitIndex, refresh: refreshGitOverlays } = useGitStatus(rootFolderPath, isOpen);
  const { result: sourceControl, refresh: refreshSourceControl } = useSourceControl(
    rootFolderPath,
    isOpen && panelVisibility.sourceControl,
  );
  /** Refreshes both the tree overlays and the Source Control section (each debounced). */
  const refreshGitStatus = useCallback(() => {
    refreshGitOverlays();
    refreshSourceControl();
  }, [refreshGitOverlays, refreshSourceControl]);

  // Persist dragged panel heights (same localStorage mechanism as the Source Control expanded state).
  useEffect(() => {
    savePanelHeights(panelHeights);
  }, [panelHeights]);

  const toggleSourceControlExpanded = () => {
    const next = !sourceControlExpanded;
    setSourceControlExpanded(next);
    saveSourceControlExpanded(next);
  };

  // Resizable section layout: hidden sections (View → Panels) are not rendered at all,
  // collapsed sections show only their header, and the last expanded section fills the
  // remaining height unless the "No folder opened" placeholder sits below the panels.
  const panelStates = getVisiblePanelStates({
    visibility: panelVisibility,
    expanded: {
      openEditors: openEditorsExpanded,
      favorites: favoritesExpanded,
      sourceControl: sourceControlExpanded,
      folderTree: rootSectionExpanded,
    },
    sourceControlAvailable: !!rootFolderPath && isSourceControlVisible(sourceControl),
    hasFolder: !!rootFolderPath,
  });
  const isPanelRendered = (id: SidebarPanelId) => panelStates.some(state => state.id === id);
  const showOpenEditors = isPanelRendered('openEditors');
  const showFavorites = isPanelRendered('favorites');
  const showSourceControl = isPanelRendered('sourceControl');
  const showFolderTree = isPanelRendered('folderTree');
  const showNoFolderPlaceholder = panelVisibility.folderTree && !rootFolderPath;
  const panelLayout = computePanelLayout(panelStates, shouldFillLastPanel(panelVisibility.folderTree, !!rootFolderPath));

  const getModeOf = (id: SidebarPanelId) =>
    getPanelMode(id, panelLayout.expandedIds.includes(id), panelLayout.fillerId);
  const panelSectionStyle = (id: SidebarPanelId): React.CSSProperties => getPanelSectionStyle(getModeOf(id));
  const panelBodyStyle = (id: SidebarPanelId): React.CSSProperties =>
    getPanelBodyStyle(getModeOf(id), panelHeights[id], PANEL_DEFAULT_MAX_HEIGHTS[id]);
  const panelBodyRef = (id: SidebarPanelId) => (el: HTMLDivElement | null) => {
    panelBodyRefs.current[id] = el;
  };

  /** Current body height of a panel (falls back to its stored / default height when unmeasurable). */
  const measurePanelBody = (id: SidebarPanelId): number => {
    const measured = panelBodyRefs.current[id]?.getBoundingClientRect().height ?? 0;
    if (measured > 0) return measured;
    return panelHeights[id] ?? PANEL_DEFAULT_MAX_HEIGHTS[id];
  };

  const handleSashResizeStart = (sash: SidebarSash) => {
    sashDragRef.current = {
      sash,
      layout: panelLayout,
      startHeights: panelHeights,
      startSizes: panelLayout.expandedIds.map(measurePanelBody),
    };
  };

  const handleSashResize = (deltaY: number) => {
    const drag = sashDragRef.current;
    if (!drag) return;
    setPanelHeights(applySashDrag(drag.startHeights, drag.layout, drag.sash.above, drag.startSizes, deltaY));
  };

  const handleSashResizeEnd = () => {
    sashDragRef.current = null;
  };

  const handleSashReset = (sash: SidebarSash) => {
    setPanelHeights(prev => clearPanelHeights(prev, sash.below ? [sash.above, sash.below] : [sash.above]));
  };

  /** Sash below the given section, when it is expanded and isn't the filler. */
  const renderSashBelow = (id: SidebarPanelId) => {
    const sash = panelLayout.sashes.find(candidate => candidate.above === id);
    if (!sash) return null;
    return (
      <PanelSash
        testId={`explorer-sash-${id}`}
        ariaLabel={`Resize ${PANEL_LABELS[id]} section`}
        title={`Drag to resize ${PANEL_LABELS[id]} height (double-click to reset)`}
        onResizeStart={() => handleSashResizeStart(sash)}
        onResize={handleSashResize}
        onResizeEnd={handleSashResizeEnd}
        onReset={() => handleSashReset(sash)}
      />
    );
  };

  const pruneFailedExpandedDir = useCallback((failedDirPath: string) => {
    const normFailed = normalizePathForCompare(failedDirPath);
    let removed = false;
    const next = new Set<string>();
    for (const existing of expandedDirsRef.current) {
      if (normalizePathForCompare(existing) === normFailed) {
        removed = true;
      } else {
        next.add(existing);
      }
    }
    if (!removed) return;
    expandedDirsRef.current = next;
    setExpandedDirs(next);
    const currentRoot = rootFolderPathRef.current;
    if (currentRoot) {
      onExpandedFoldersChangeRef.current?.(currentRoot, Array.from(next));
    }
  }, []);

  const loadDirectory = useCallback(async (dirPath: string, isRoot = false) => {
    const w = window as any;
    if (!w.electronAPI?.readDirectory) return;
    try {
      const res = await w.electronAPI.readDirectory(dirPath);
      if (res && res.ok) {
        if (isRoot) setRootError(null);
        setEntriesByDir(prev => ({
          ...prev,
          [normalizePathForCompare(dirPath)]: res.entries,
        }));
      } else if (isRoot) {
        setRootError(res?.error || 'Unable to read folder.');
      } else {
        pruneFailedExpandedDir(dirPath);
      }
    } catch (err) {
      if (isRoot) {
        setRootError(err instanceof Error ? err.message : 'Unable to read folder.');
      } else {
        pruneFailedExpandedDir(dirPath);
      }
    }
  }, [pruneFailedExpandedDir]);

  // Load root directory when rootFolderPath changes
  useEffect(() => {
    hydratedRootRef.current = null;
    expandedDirsRef.current = new Set();
    setExpandedDirs(new Set());
    setEntriesByDir({});
    setFilterQuery('');
    filterSnapshotRef.current = null;
    setRootError(null);
    setRootSectionExpanded(true);
    if (rootFolderPath) {
      void loadDirectory(rootFolderPath, true);
    }
  }, [rootFolderPath, loadDirectory]);

  // Restore persisted expanded folders for the active root once settings arrive
  useEffect(() => {
    if (!rootFolderPath || expandedFoldersByRoot === undefined) return;
    const normRoot = normalizePathForCompare(rootFolderPath);
    if (hydratedRootRef.current === normRoot) return;
    hydratedRootRef.current = normRoot;

    const rawSaved = expandedFoldersByRoot[normRoot];
    if (!Array.isArray(rawSaved) || rawSaved.length === 0) return;

    const pruned = pruneExpandedFoldersForRoot(rawSaved, rootFolderPath);
    if (pruned.length !== rawSaved.length) {
      onExpandedFoldersChangeRef.current?.(rootFolderPath, pruned);
    }
    if (pruned.length === 0) return;

    const next = new Set(pruned);
    expandedDirsRef.current = next;
    setExpandedDirs(next);
    for (const dirPath of pruned) {
      void loadDirectory(dirPath, false);
    }
  }, [rootFolderPath, expandedFoldersByRoot, loadDirectory]);

  // Refresh root and all expanded folders when refreshToken changes (e.g. after Save / Rename)
  useEffect(() => {
    if (!rootFolderPath || refreshToken === 0) return;
    void loadDirectory(rootFolderPath, true);
    for (const dirPath of Array.from(expandedDirsRef.current)) {
      void loadDirectory(dirPath, false);
    }
    refreshGitStatus();
  }, [refreshToken, rootFolderPath, loadDirectory, refreshGitStatus]);

  // Synchronize watched directories with the main process so external/saved files refresh live
  const watchedDirsList = React.useMemo(() => {
    if (!isOpen || !rootFolderPath || !rootSectionExpanded) return [];
    return [rootFolderPath, ...Array.from(expandedDirs)];
  }, [isOpen, rootFolderPath, rootSectionExpanded, expandedDirs]);

  const watchedDirsKey = JSON.stringify(watchedDirsList);

  useEffect(() => {
    const w = window as any;
    w.electronAPI?.syncWatchedDirs?.(JSON.parse(watchedDirsKey));
  }, [watchedDirsKey]);

  // Listen for directory-change notifications from the main process
  useEffect(() => {
    const w = window as any;
    if (!w.electronAPI?.onExplorerDirChanged) return;
    const unsubscribe = w.electronAPI.onExplorerDirChanged((changedDirPath: string) => {
      if (!changedDirPath) return;
      refreshGitStatus();
      const normChanged = normalizePathForCompare(changedDirPath);
      const currentRoot = rootFolderPathRef.current;
      if (currentRoot && normalizePathForCompare(currentRoot) === normChanged) {
        void loadDirectory(currentRoot, true);
        return;
      }
      for (const expanded of Array.from(expandedDirsRef.current)) {
        if (normalizePathForCompare(expanded) === normChanged) {
          void loadDirectory(expanded, false);
          return;
        }
      }
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [loadDirectory, refreshGitStatus]);

  const handleRefreshAll = useCallback(() => {
    if (!rootFolderPath) return;
    void loadDirectory(rootFolderPath, true);
    for (const dirPath of Array.from(expandedDirsRef.current)) {
      void loadDirectory(dirPath, false);
    }
    refreshGitStatus();
  }, [rootFolderPath, loadDirectory, refreshGitStatus]);

  const { run: runGitAction, element: gitActionsElement } = useGitActions({
    colors,
    isLightTheme: currentTheme === 'light',
    activeRowBg,
    onCompleted: handleRefreshAll,
  });

  // Keep the context menu fully inside the window (e.g. right-clicking near the bottom edge).
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  React.useLayoutEffect(() => {
    if (!contextMenu) {
      setContextMenuPos(null);
      return;
    }
    const el = contextMenuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setContextMenuPos(
      clampMenuPosition(contextMenu.x, contextMenu.y, rect.width, rect.height, window.innerWidth, window.innerHeight),
    );
  }, [contextMenu]);

  const handleCollapseAll = useCallback(() => {
    expandedDirsRef.current = new Set();
    setExpandedDirs(new Set());
    const currentRoot = rootFolderPathRef.current;
    if (currentRoot) {
      onExpandedFoldersChangeRef.current?.(currentRoot, []);
    }
  }, []);

  const toggleDirectory = useCallback(
    (dirPath: string) => {
      const next = new Set(expandedDirsRef.current);
      let found: string | null = null;
      const normTarget = normalizePathForCompare(dirPath);
      for (const existing of next) {
        if (normalizePathForCompare(existing) === normTarget) {
          found = existing;
          break;
        }
      }
      if (found) {
        next.delete(found);
      } else {
        next.add(dirPath);
        void loadDirectory(dirPath, false);
      }
      expandedDirsRef.current = next;
      setExpandedDirs(next);
      const currentRoot = rootFolderPathRef.current;
      if (currentRoot) {
        onExpandedFoldersChangeRef.current?.(currentRoot, Array.from(next));
      }
    },
    [loadDirectory],
  );

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    let latestWidth = startWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      latestWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + (moveEvent.clientX - startX)));
      setWidth(latestWidth);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      onWidthChange?.(latestWidth);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleResizeDoubleClick = () => {
    setWidth(DEFAULT_WIDTH);
    onWidthChange?.(DEFAULT_WIDTH);
  };

  const handleNewFileFromContextMenu = () => {
    if (!itemMenu) return;
    const { targetDirPath } = itemMenu;
    setContextMenu(null);
    setCreateTarget({ parentDirPath: targetDirPath, kind: 'file' });
    setCreateInput('');
    setCreateError(null);
  };

  const handleNewFolderFromContextMenu = () => {
    if (!itemMenu) return;
    const { targetDirPath } = itemMenu;
    setContextMenu(null);
    setCreateTarget({ parentDirPath: targetDirPath, kind: 'folder' });
    setCreateInput('');
    setCreateError(null);
  };

  const handleOpenTerminalFromContextMenu = () => {
    if (!itemMenu) return;
    const { targetDirPath } = itemMenu;
    setContextMenu(null);
    onOpenInIntegratedTerminal?.(targetDirPath);
  };

  /** Git target for the open context menu, or null outside a repository. */
  const getContextGitTarget = (): GitTarget | null => {
    if (!itemMenu || !gitIndex) return null;
    const { entry } = itemMenu;
    if (entry) {
      const status = getGitStatusForPath(gitIndex, entry.path, entry.isDirectory);
      return status ? { path: entry.path, isDirectory: entry.isDirectory, isRoot: false, status } : null;
    }
    // The Explorer root may itself be the repository root, which has no own status entry.
    const rootStatus =
      getGitStatusForPath(gitIndex, itemMenu.targetDirPath, true) ??
      (Array.from(gitIndex.files.values()).includes('conflicted') ? 'conflicted' : 'clean');
    return { path: itemMenu.targetDirPath, isDirectory: true, isRoot: true, status: rootStatus };
  };

  const handleHidePanelFromContextMenu = () => {
    const panelId = contextMenu?.panelId;
    setContextMenu(null);
    if (panelId) onHidePanel?.(panelId);
  };

  /** Right-click on a header of a panel without file operations: offer "Hide <Panel>". */
  const openPanelHeaderMenu = (panelId: SidebarPanelId) => (e: React.MouseEvent) => {
    if (!onHidePanel) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ kind: 'panelHeader', panelId, x: e.clientX, y: e.clientY });
  };

  const handleGitActionFromContextMenu = (action: GitMenuAction, target: GitTarget) => {
    setContextMenu(null);
    void runGitAction(action, target);
  };

  const closeCreateModal = () => {
    setCreateTarget(null);
    setCreateInput('');
    setCreateError(null);
  };

  const submitExplorerCreate = async () => {
    if (!createTarget) return;
    const name = createInput.trim();
    if (!name) {
      setCreateError('Name cannot be empty.');
      return;
    }
    if (/[\\/]/.test(name) || name === '.' || name === '..') {
      setCreateError('Name cannot contain path separators.');
      return;
    }

    const w = window as any;
    const { parentDirPath, kind } = createTarget;
    const isRootTarget =
      !!rootFolderPath &&
      normalizePathForCompare(parentDirPath) === normalizePathForCompare(rootFolderPath);

    if (kind === 'file') {
      if (!w.electronAPI?.createFile) {
        setCreateError('Create file is not available in this environment.');
        return;
      }
      const res = await w.electronAPI.createFile(parentDirPath, name);
      if (!res?.ok) {
        setCreateError(res?.error ?? 'Failed to create file.');
        return;
      }

      if (!isRootTarget) {
        setExpandedDirs(prev => {
          const next = new Set(prev);
          const normParent = normalizePathForCompare(parentDirPath);
          let exists = false;
          for (const p of next) {
            if (normalizePathForCompare(p) === normParent) {
              exists = true;
              break;
            }
          }
          if (!exists) next.add(parentDirPath);
          return next;
        });
      }
      setRootSectionExpanded(true);
      await loadDirectory(parentDirPath, isRootTarget);
      onOpenFileFromTree(res.path, { preview: false });
      closeCreateModal();
      return;
    }

    if (!w.electronAPI?.createFolder) {
      setCreateError('Create folder is not available in this environment.');
      return;
    }
    const res = await w.electronAPI.createFolder(parentDirPath, name);
    if (!res?.ok) {
      setCreateError(res?.error ?? 'Failed to create folder.');
      return;
    }

    if (!isRootTarget) {
      setExpandedDirs(prev => {
        const next = new Set(prev);
        const normParent = normalizePathForCompare(parentDirPath);
        let exists = false;
        for (const p of next) {
          if (normalizePathForCompare(p) === normParent) {
            exists = true;
            break;
          }
        }
        if (!exists) next.add(parentDirPath);
        return next;
      });
    }
    setRootSectionExpanded(true);
    await loadDirectory(parentDirPath, isRootTarget);
    closeCreateModal();
  };

  const handleOpenPreviewFromContextMenu = () => {
    if (!itemMenu?.entry || itemMenu.entry.isDirectory) return;
    const { entry } = itemMenu;
    setContextMenu(null);
    onOpenPreviewFromTree?.(entry.path);
  };

  const handleCopyPathFromContextMenu = (relative: boolean) => {
    if (!itemMenu?.entry) return;
    const { entry } = itemMenu;
    setContextMenu(null);
    const text = relative ? getRelativePath(entry.path, rootFolderPath) : entry.path;
    const w = window as Window & { electronAPI?: { copyToClipboard?: (text: string) => Promise<void> } };
    const write = w.electronAPI?.copyToClipboard
      ? w.electronAPI.copyToClipboard(text)
      : navigator.clipboard?.writeText(text);
    Promise.resolve(write).catch(err => console.error('Failed to copy path:', err));
  };

  const handleOpenFolderFromContextMenu = () => {
    if (!itemMenu?.entry) return;
    const { entry } = itemMenu;
    setContextMenu(null);
    if (entry.isDirectory) {
      onChangeRootFolder?.(entry.path);
      onRecordRecentFolder?.(entry.path);
    }
  };

  const isFolderFavorited = useCallback(
    (dirPath: string | null | undefined): boolean => {
      if (!dirPath) return false;
      const norm = normalizePathForCompare(dirPath);
      return favoriteFolders.some(f => normalizePathForCompare(f) === norm);
    },
    [favoriteFolders],
  );

  const sortedFavoriteFolders = React.useMemo(
    () => sortFavoriteFolders(favoriteFolders),
    [favoriteFolders],
  );

  const handleToggleFavoriteFromContextMenu = () => {
    if (!itemMenu) return;
    const { targetDirPath } = itemMenu;
    setContextMenu(null);
    if (targetDirPath) {
      onToggleFavoriteFolder?.(targetDirPath);
    }
  };

  const startRename = (entry: ExplorerEntry) => {
    setContextMenu(null);
    setRenameTarget(entry);
    setRenameInput(entry.name);
    setRenameError(null);
  };

  const handleStartRenameFromContextMenu = () => {
    if (!itemMenu?.entry) return;
    startRename(itemMenu.entry);
  };

  const closeRenameModal = () => {
    setRenameTarget(null);
    setRenameInput('');
    setRenameError(null);
  };

  const submitExplorerRename = async () => {
    if (!renameTarget) return;
    const newName = renameInput.trim();
    if (!newName) {
      setRenameError('Name cannot be empty.');
      return;
    }
    if (/[\\/]/.test(newName) || newName === '.' || newName === '..') {
      setRenameError('Name cannot contain path separators.');
      return;
    }
    if (newName === renameTarget.name) {
      closeRenameModal();
      return;
    }

    const w = window as any;
    if (!w.electronAPI?.renameFile) {
      setRenameError('Rename is not available in this environment.');
      return;
    }

    const res = await w.electronAPI.renameFile(renameTarget.path, newName);
    if (!res?.ok) {
      setRenameError(res?.error ?? 'Failed to rename.');
      return;
    }

    const oldPath = renameTarget.path;
    const newPath = res.newPath;
    const parentDir = getParentDirPath(oldPath);

    if (renameTarget.isDirectory) {
      const normOld = normalizePathForCompare(oldPath);
      setExpandedDirs(prev => {
        const next = new Set<string>();
        for (const p of prev) {
          const normP = normalizePathForCompare(p);
          if (normP === normOld) {
            next.add(newPath);
          } else if (normP.startsWith(normOld + '/')) {
            const sep = newPath.includes('\\') ? '\\' : '/';
            const suffix = normP.slice(normOld.length).replace(/\//g, sep);
            next.add(newPath + suffix);
          } else {
            next.add(p);
          }
        }
        return next;
      });
    }

    if (parentDir) {
      const isRootParent =
        !!rootFolderPath &&
        normalizePathForCompare(parentDir) === normalizePathForCompare(rootFolderPath);
      await loadDirectory(parentDir, isRootParent);
    }
    if (renameTarget.isDirectory && isDirExpanded(oldPath)) {
      await loadDirectory(newPath, false);
    }

    onItemRenamed?.(oldPath, newPath, newName, renameTarget.isDirectory);
    closeRenameModal();
  };

  const startDelete = (entry: ExplorerEntry) => {
    setContextMenu(null);
    setDeleteTarget(entry);
    setDeleteError(null);
  };

  const handleStartDeleteFromContextMenu = () => {
    if (!itemMenu?.entry) return;
    startDelete(itemMenu.entry);
  };

  const closeDeleteModal = () => {
    setDeleteTarget(null);
    setDeleteError(null);
  };

  const confirmExplorerDelete = async () => {
    if (!deleteTarget) return;
    const w = window as any;
    if (!w.electronAPI?.deletePath) {
      setDeleteError('Delete is not available in this environment.');
      return;
    }

    const res = await w.electronAPI.deletePath(deleteTarget.path);
    if (!res?.ok) {
      setDeleteError(res?.error ?? 'Failed to delete.');
      return;
    }

    const deletedPath = deleteTarget.path;
    const parentDir = getParentDirPath(deletedPath);

    if (deleteTarget.isDirectory) {
      const normDeleted = normalizePathForCompare(deletedPath);
      setExpandedDirs(prev => {
        const next = new Set<string>();
        for (const p of prev) {
          const normP = normalizePathForCompare(p);
          if (normP !== normDeleted && !normP.startsWith(normDeleted + '/')) {
            next.add(p);
          }
        }
        return next;
      });
    }

    if (parentDir) {
      const isRootParent =
        !!rootFolderPath &&
        normalizePathForCompare(parentDir) === normalizePathForCompare(rootFolderPath);
      await loadDirectory(parentDir, isRootParent);
    }

    onItemDeleted?.(deletedPath, deleteTarget.isDirectory);
    closeDeleteModal();
  };

  const filterResult = React.useMemo(() => rootFolderPath && filterQuery.trim()
    ? getExplorerFilterExpandedPaths(rootFolderPath, entriesByDir, filterQuery)
    : null, [rootFolderPath, entriesByDir, filterQuery]);
  if (!isOpen) return null;

  const activeTab = tabs.find(t => t.id === activeTabId) ?? null;
  const normActiveFilePath = activeTab?.filePath ? normalizePathForCompare(activeTab.filePath) : null;

  // Set of normalized file paths for dirty open tabs (used to show dirty dots on files & parent folders)
  const dirtyTabPaths = tabs
    .filter(t => t.isDirty && t.filePath)
    .map(t => normalizePathForCompare(t.filePath as string));

  const isFileDirty = (filePath: string): boolean => {
    const norm = normalizePathForCompare(filePath);
    return dirtyTabPaths.includes(norm);
  };

  const isFolderDirty = (dirPath: string): boolean => {
    const norm = normalizePathForCompare(dirPath) + '/';
    return dirtyTabPaths.some(p => p.startsWith(norm));
  };

  const isDirExpanded = (dirPath: string): boolean => {
    const norm = normalizePathForCompare(dirPath);
    for (const item of expandedDirs) {
      if (normalizePathForCompare(item) === norm) return true;
    }
    return false;
  };

  const applyFilterChange = (nextQuery: string) => {
    if (!filterSnapshotRef.current) {
      const tree = panelBodyRefs.current.folderTree;
      filterSnapshotRef.current = {
        expanded: new Set(expandedDirsRef.current),
        scrollTop: tree?.scrollTop ?? 0,
      };
    }
    setFilterQuery(nextQuery);
    if (!nextQuery.trim()) {
      const snapshot = filterSnapshotRef.current;
      filterSnapshotRef.current = null;
      if (snapshot) {
        expandedDirsRef.current = snapshot.expanded;
        setExpandedDirs(snapshot.expanded);
        requestAnimationFrame(() => {
          if (panelBodyRefs.current.folderTree) {
            panelBodyRefs.current.folderTree.scrollTop = snapshot.scrollTop;
          }
        });
      }
      return;
    }
    if (rootFolderPath) {
      const result = getExplorerFilterExpandedPaths(rootFolderPath, entriesByDir, nextQuery);
      const next = new Set(expandedDirsRef.current);
      result.expandedPaths.forEach(path => next.add(path));
      expandedDirsRef.current = next;
      setExpandedDirs(next);
      for (const path of result.expandedPaths) {
        if (!entriesByDir[normalizePathForCompare(path)]) void loadDirectory(path, false);
      }
    }
  };

  const handleTreeItemKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, entry: ExplorerEntry) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'F2') {
      e.preventDefault();
      startRename(entry);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      startDelete(entry);
    }
  };

  const renderTreeEntries = (dirPath: string, depth: number): React.ReactNode => {
    const entries = entriesByDir[normalizePathForCompare(dirPath)];
    if (!entries) return null;

    return entries.map(entry => {
      if (entry.isDirectory) {
        if (filterResult && !filterResult.matchingPaths.has(entry.path) && !filterResult.expandedPaths.has(entry.path)) {
          return null;
        }
        const expanded = isDirExpanded(entry.path);
        const folderHasDirty = isFolderDirty(entry.path);
        const folderGitStatus = getGitStatusForPath(gitIndex, entry.path, true);
        return (
          <React.Fragment key={entry.path}>
            <div
              role="treeitem"
              aria-expanded={expanded}
              tabIndex={-1}
              data-testid={`explorer-folder-${entry.name}`}
              data-path={entry.path}
              title={entry.path}
              onClick={e => {
                e.currentTarget.focus();
                onSelectedFolderChange?.(entry.path);
                toggleDirectory(entry.path);
              }}
              onKeyDown={e => handleTreeItemKeyDown(e, entry)}
              onContextMenu={e => {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.focus();
                setContextMenu({ kind: 'item', entry, targetDirPath: entry.path, x: e.clientX, y: e.clientY });
              }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
              }}
              style={{
                ...sidebarRowStyle,
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                padding: '0 8px',
                paddingLeft: `${10 + depth * 14}px`,
                cursor: 'pointer',
                fontSize: '13px',
                userSelect: 'none',
                position: 'relative',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', opacity: 0.75, flexShrink: 0 }}>
                {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
              <span style={iconWrapStyle}>
                <FolderIcon name={entry.name} isOpen={expanded} size={16} />
                {folderGitStatus && <GitStatusBadge status={folderGitStatus} />}
              </span>
              <span
                style={{
                  flexGrow: 1,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: folderHasDirty ? dirtyColor : colors.foreground,
                  opacity: folderGitStatus === 'ignored' ? IGNORED_OPACITY : 1,
                }}
              >
                {entry.name}
              </span>
              {folderHasDirty && (
                <span
                  data-testid={`explorer-folder-dirty-${entry.name}`}
                  style={{ color: dirtyColor, fontSize: '14px', lineHeight: 1, flexShrink: 0 }}
                >
                  ●
                </span>
              )}
            </div>
            {expanded && (
              <div
                style={{
                  position: 'relative',
                }}
              >
                {/* Vertical tree indent guide */}
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: `${16 + depth * 14}px`,
                    top: 0,
                    bottom: 0,
                    width: '1px',
                    backgroundColor: guideLineColor,
                    pointerEvents: 'none',
                  }}
                />
                {renderTreeEntries(entry.path, depth + 1)}
              </div>
            )}
          </React.Fragment>
        );
      }

      const normEntryPath = normalizePathForCompare(entry.path);
      if (filterResult && !filterResult.matchingPaths.has(entry.path)) return null;
      const isSelected = normActiveFilePath === normEntryPath;
      const dirty = isFileDirty(entry.path);
      const fileGitStatus = getGitStatusForPath(gitIndex, entry.path, false);

      return (
        <div
          key={entry.path}
          role="treeitem"
          aria-selected={isSelected}
          tabIndex={-1}
          data-testid={`explorer-file-${entry.name}`}
          data-path={entry.path}
          title={entry.path}
          onClick={e => {
            e.currentTarget.focus();
            onSelectedFolderChange?.(getParentDirPath(entry.path));
            onOpenFileFromTree(entry.path, { preview: true });
          }}
          onKeyDown={e => handleTreeItemKeyDown(e, entry)}
          onDoubleClick={() => onOpenFileFromTree(entry.path, { preview: false })}
          onContextMenu={e => {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.focus();
            setContextMenu({
              kind: 'item',
              entry,
              targetDirPath: getParentDirPath(entry.path),
              x: e.clientX,
              y: e.clientY,
            });
          }}
          onMouseEnter={e => {
            if (!isSelected) {
              (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
            }
          }}
          onMouseLeave={e => {
            if (!isSelected) {
              (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
            }
          }}
          style={{
            ...sidebarRowStyle,
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '0 8px',
            paddingLeft: `${10 + depth * 14 + 19}px`,
            cursor: 'pointer',
            fontSize: '13px',
            userSelect: 'none',
            backgroundColor: isSelected ? activeRowBg : 'transparent',
            color: dirty ? dirtyColor : colors.foreground,
          }}
        >
          <span style={iconWrapStyle}>
            <FileIcon filename={entry.name} size={16} />
            {fileGitStatus && <GitStatusBadge status={fileGitStatus} />}
          </span>
          <span
            style={{
              flexGrow: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              opacity: fileGitStatus === 'ignored' ? IGNORED_OPACITY : 1,
            }}
          >
            {entry.name}
          </span>
          {dirty && (
            <span
              data-testid={`explorer-file-dirty-${entry.name}`}
              style={{ color: dirtyColor, fontSize: '14px', lineHeight: 1, flexShrink: 0 }}
            >
              ●
            </span>
          )}
        </div>
      );
    });
  };

  const iconBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '22px',
    height: '22px',
    padding: 0,
    border: 'none',
    borderRadius: '4px',
    backgroundColor: 'transparent',
    color: colors.foreground,
    opacity: 0.75,
    cursor: 'pointer',
  };

  const sectionHeaderStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '5px 8px',
    fontSize: '11px',
    fontWeight: 700,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    cursor: 'pointer',
    userSelect: 'none',
    backgroundColor: colors.tabBackground,
    borderBottom: `1px solid ${colors.tabHover}`,
  };

  const rootFolderName = rootFolderPath ? getPathBasename(rootFolderPath) : '';

  return (
    <aside
      data-testid="file-explorer-sidebar"
      aria-label="File Explorer"
      style={{
        width: `${width}px`,
        minWidth: `${MIN_WIDTH}px`,
        maxWidth: `${MAX_WIDTH}px`,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: colors.tabBackground,
        color: colors.foreground,
        borderRight: `1px solid ${colors.tabHover}`,
        position: 'relative',
        flexShrink: 0,
        userSelect: 'none',
      }}
    >
      {/* Explorer Title Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 8px 6px 12px',
          borderBottom: `1px solid ${colors.tabHover}`,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontSize: '11px',
            fontWeight: 600,
            letterSpacing: '0.08em',
            opacity: 0.8,
            textTransform: 'uppercase',
          }}
        >
          Explorer
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
          <button
            data-testid="explorer-open-folder-btn"
            title="Open Folder in Explorer…"
            aria-label="Open Folder in Explorer"
            onClick={onPickFolder}
            style={iconBtnStyle}
          >
            <FolderOpen size={14} />
          </button>
          {rootFolderPath && (
            <>
              {(() => {
                const parentDir = getParentDirPath(rootFolderPath);
                const canGoUp =
                  !!parentDir &&
                  normalizePathForCompare(parentDir) !== normalizePathForCompare(rootFolderPath);
                if (!canGoUp || !onChangeRootFolder) return null;
                return (
                  <button
                    data-testid="explorer-parent-folder-btn"
                    title={`Open Parent Folder (${parentDir})`}
                    aria-label="Open Parent Folder"
                    onClick={() => onChangeRootFolder(parentDir)}
                    style={iconBtnStyle}
                  >
                    <ArrowUp size={14} />
                  </button>
                );
              })()}
              <button
                data-testid="explorer-refresh-btn"
                title="Refresh Explorer"
                aria-label="Refresh Explorer"
                onClick={handleRefreshAll}
                style={iconBtnStyle}
              >
                <RefreshCw size={13} />
              </button>
              <button
                data-testid="explorer-collapse-all-btn"
                title="Collapse Folders in Explorer"
                aria-label="Collapse Folders in Explorer"
                onClick={handleCollapseAll}
                style={iconBtnStyle}
              >
                <ChevronsDownUp size={14} />
              </button>
            </>
          )}
          <button
            data-testid="explorer-close-btn"
            title="Hide File Explorer (Cmd/Ctrl+B)"
            aria-label="Hide File Explorer"
            onClick={onCloseExplorer}
            style={iconBtnStyle}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Body: stacked collapsible sections, each scrolling inside its own height. Sashes between
          expanded sections resize them; with a folder open the last expanded section fills the rest. */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {showOpenEditors && (
          <>
            {/* Open Editors Section */}
            <div data-testid="explorer-open-editors-section" style={panelSectionStyle('openEditors')}>
              <div
                data-testid="explorer-open-editors-header"
                onClick={() => setOpenEditorsExpanded(prev => !prev)}
                onContextMenu={openPanelHeaderMenu('openEditors')}
                style={{ ...sectionHeaderStyle, flexShrink: 0 }}
              >
                {openEditorsExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span style={{ flexGrow: 1 }}>Open Editors</span>
                <span
                  data-testid="explorer-open-editors-count"
                  style={{
                    fontSize: '10px',
                    padding: '0 5px',
                    borderRadius: '8px',
                    backgroundColor: colors.tabHover,
                    opacity: 0.85,
                  }}
                >
                  {tabs.length}
                </span>
              </div>

              {openEditorsExpanded && (
                <div
                  ref={panelBodyRef('openEditors')}
                  data-testid="explorer-open-editors-list"
                  style={{
                    padding: '2px 0 4px',
                    ...panelBodyStyle('openEditors'),
                  }}
                >
                  {tabs.map(tab => {
                    const isActive = tab.id === activeTabId;
                    const subpath = formatOpenEditorSubpath(tab.filePath, rootFolderPath);
                    return (
                      <div
                        key={tab.id}
                        data-testid={`explorer-open-editor-${tab.id}`}
                        title={tab.filePath ?? tab.title}
                        onClick={() => onSelectTab(tab.id)}
                        onDoubleClick={() => onPinTab?.(tab.id)}
                        onMouseEnter={e => {
                          if (!isActive) {
                            (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                          }
                        }}
                        onMouseLeave={e => {
                          if (!isActive) {
                            (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                          }
                        }}
                        style={{
                          ...sidebarRowStyle,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '0 8px 0 10px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          backgroundColor: isActive ? activeRowBg : 'transparent',
                          color: tab.isDirty ? dirtyColor : colors.foreground,
                        }}
                      >
                        <button
                          type="button"
                          data-testid={`explorer-close-editor-${tab.id}`}
                          aria-label={`Close ${tab.title}`}
                          title="Close Tab"
                          onClick={e => onCloseTab(e, tab.id)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 0,
                            width: '16px',
                            height: '16px',
                            border: 'none',
                            background: 'transparent',
                            color: colors.foreground,
                            opacity: 0.65,
                            cursor: 'pointer',
                            flexShrink: 0,
                          }}
                        >
                          <X size={13} />
                        </button>
                        <FileIcon filename={tab.filePath ?? tab.title} size={15} />
                        <span
                          data-testid={`explorer-open-editor-title-${tab.id}`}
                          style={{
                            fontStyle: tab.isPreview ? 'italic' : 'normal',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            flexShrink: 0,
                            maxWidth: subpath ? '55%' : '100%',
                          }}
                        >
                          {tab.title}
                        </span>
                        {subpath && (
                          <span
                            data-testid={`explorer-open-editor-subpath-${tab.id}`}
                            style={{
                              fontSize: '11px',
                              color: subtleTextColor,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              flexGrow: 1,
                            }}
                          >
                            {subpath}
                          </span>
                        )}
                        {tab.isDirty && (
                          <span
                            data-testid={`explorer-open-editor-dirty-${tab.id}`}
                            style={{
                              marginLeft: 'auto',
                              color: dirtyColor,
                              fontSize: '13px',
                              lineHeight: 1,
                              flexShrink: 0,
                            }}
                          >
                            ●
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {renderSashBelow('openEditors')}
          </>
        )}

        {showFavorites && (
          <>
            {/* Favorites Section */}
            <div data-testid="explorer-favorites-section" style={panelSectionStyle('favorites')}>
              <div
                data-testid="explorer-favorites-header"
                onClick={() => setFavoritesExpanded(prev => !prev)}
                onContextMenu={openPanelHeaderMenu('favorites')}
                style={{
                  ...sectionHeaderStyle,
                  flexShrink: 0,
                  borderTop: !showOpenEditors || openEditorsExpanded ? 'none' : `1px solid ${colors.tabHover}`,
                }}
              >
                {favoritesExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span style={{ flexGrow: 1 }}>Favorites</span>
                <span
                  data-testid="explorer-favorites-count"
                  style={{
                    fontSize: '10px',
                    padding: '0 5px',
                    borderRadius: '8px',
                    backgroundColor: colors.tabHover,
                    opacity: 0.85,
                  }}
                >
                  {favoriteFolders.length}
                </span>
              </div>

              {favoritesExpanded && (
                <div
                  ref={panelBodyRef('favorites')}
                  data-testid="explorer-favorites-list"
                  style={{
                    padding: '2px 0 4px',
                    borderBottom: `1px solid ${colors.tabHover}`,
                    ...panelBodyStyle('favorites'),
                  }}
                >
                  {sortedFavoriteFolders.length === 0 ? (
                    <div
                      data-testid="explorer-favorites-empty"
                      style={{
                        padding: '6px 12px',
                        fontSize: '12px',
                        color: subtleTextColor,
                      }}
                    >
                      No favorite folders yet.
                    </div>
                  ) : (
                    sortedFavoriteFolders.map(favPath => {
                      const normFav = normalizePathForCompare(favPath);
                      const isCurrentRoot =
                        !!rootFolderPath && normalizePathForCompare(rootFolderPath) === normFav;
                      const favName = getPathBasename(favPath);
                      const parentHint = getParentDirPath(favPath);
                      const showParentHint =
                        parentHint && normalizePathForCompare(parentHint) !== normFav;
                      return (
                        <div
                          key={favPath}
                          data-testid={`explorer-favorite-item-${favName}`}
                          data-path={favPath}
                          title={favPath}
                          onClick={() => {
                            onChangeRootFolder?.(favPath);
                            onRecordRecentFolder?.(favPath);
                          }}
                          onMouseEnter={e => {
                            if (!isCurrentRoot) {
                              (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                            }
                          }}
                          onMouseLeave={e => {
                            if (!isCurrentRoot) {
                              (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                            }
                          }}
                          style={{
                            ...sidebarRowStyle,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '0 8px 0 10px',
                            cursor: 'pointer',
                            fontSize: '13px',
                            backgroundColor: isCurrentRoot ? activeRowBg : 'transparent',
                            color: colors.foreground,
                          }}
                        >
                          <button
                            type="button"
                            data-testid={`explorer-remove-favorite-${favName}`}
                            aria-label={`Remove ${favName} from Favorites`}
                            title="Remove from Favorites"
                            onClick={e => {
                              e.stopPropagation();
                              onToggleFavoriteFolder?.(favPath);
                            }}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: 0,
                              width: '16px',
                              height: '16px',
                              border: 'none',
                              background: 'transparent',
                              color: colors.foreground,
                              opacity: 0.65,
                              cursor: 'pointer',
                              flexShrink: 0,
                            }}
                          >
                            <X size={13} />
                          </button>
                          <FolderIcon name={favName} isOpen={isCurrentRoot} size={15} />
                          <span
                            data-testid={`explorer-favorite-title-${favName}`}
                            style={{
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              flexShrink: 0,
                              maxWidth: showParentHint ? '55%' : '100%',
                            }}
                          >
                            {favName}
                          </span>
                          {showParentHint && (
                            <span
                              data-testid={`explorer-favorite-subpath-${favName}`}
                              style={{
                                fontSize: '11px',
                                color: subtleTextColor,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                flexGrow: 1,
                              }}
                            >
                              {parentHint}
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {renderSashBelow('favorites')}
          </>
        )}

        {/* Source Control Section (hidden outside a Git repository) */}
        {showSourceControl && (
          <SourceControlPanel
            result={sourceControl}
            expanded={sourceControlExpanded}
            onToggleExpanded={toggleSourceControlExpanded}
            onHeaderContextMenu={openPanelHeaderMenu('sourceControl')}
            sectionStyle={panelSectionStyle('sourceControl')}
            bodyStyle={panelBodyStyle('sourceControl')}
            bodyRef={panelBodyRef('sourceControl')}
            isLightTheme={currentTheme === 'light'}
            activeRowBg={activeRowBg}
            subtleTextColor={subtleTextColor}
            headerStyle={sectionHeaderStyle}
            onRefresh={refreshGitStatus}
            onGitAction={(action, target) => void runGitAction(action, target)}
            onOpenFile={filePath => onOpenFileFromTree(filePath)}
            onOpenDiff={onOpenGitDiff}
            onChanged={refreshGitStatus}
          />
        )}
        {showSourceControl && renderSashBelow('sourceControl')}

        {/* Folder Tree Section (or the "No folder opened" placeholder while it is visible) */}
        {showFolderTree && rootFolderPath ? (
          <div data-testid="explorer-folder-section" style={panelSectionStyle('folderTree')}>
            <div
              data-testid="explorer-root-folder-header"
              title={rootFolderPath}
              onClick={() => setRootSectionExpanded(prev => !prev)}
              onContextMenu={e => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({
                  kind: 'item',
                  entry: null,
                  targetDirPath: rootFolderPath,
                  x: e.clientX,
                  y: e.clientY,
                  panelId: 'folderTree',
                });
              }}
              style={{
                ...sectionHeaderStyle,
                borderTop: 'none',
                textTransform: 'none',
                fontSize: '12px',
                flexShrink: 0,
              }}
            >
              {rootSectionExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span
                style={{
                  fontWeight: 700,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  flexGrow: 1,
                }}
              >
                {rootFolderName}
              </span>
              {onToggleFavoriteFolder && (
                <button
                  type="button"
                  data-testid="explorer-root-favorite-btn"
                  aria-label={
                    isFolderFavorited(rootFolderPath)
                      ? 'Remove Folder from Favorites'
                      : 'Add Folder to Favorites'
                  }
                  title={
                    isFolderFavorited(rootFolderPath)
                      ? 'Remove Folder from Favorites'
                      : 'Add Folder to Favorites'
                  }
                  onClick={e => {
                    e.stopPropagation();
                    onToggleFavoriteFolder(rootFolderPath);
                  }}
                  style={{
                    ...iconBtnStyle,
                    opacity: isFolderFavorited(rootFolderPath) ? 1 : 0.65,
                    color: isFolderFavorited(rootFolderPath) ? '#f59e0b' : colors.foreground,
                    flexShrink: 0,
                  }}
                >
                  <Star
                    size={13}
                    fill={isFolderFavorited(rootFolderPath) ? '#f59e0b' : 'none'}
                  />
                </button>
              )}
            </div>

            {rootSectionExpanded && (
              <>
                <div className="workspace-field explorer-filter" style={{ background: colors.background, color: colors.foreground, outlineColor: colors.tabBorder }}>
                  <ListFilter size={14} />
                  <input
                    data-testid="explorer-filter-input"
                    aria-label="Filter files and folders"
                    value={filterQuery}
                    placeholder="Filter files and folders"
                    onChange={e => applyFilterChange(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Escape' && filterQuery) {
                        e.stopPropagation();
                        applyFilterChange('');
                      }
                    }}
                  />
                  {filterResult && <span role="status">{filterResult.matchingPaths.size}</span>}
                  {filterQuery && (
                    <button type="button" className="workspace-action" aria-label="Clear file filter" title="Clear filter (Esc)"
                      onMouseDown={e => e.preventDefault()} onClick={() => applyFilterChange('')}>
                      <X size={14} />
                    </button>
                  )}
                </div>
                <div
                  ref={panelBodyRef('folderTree')}
                  role="tree"
                  aria-label={rootFolderName}
                  data-testid="explorer-tree"
                onContextMenu={e => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    kind: 'item',
                    entry: null,
                    targetDirPath: rootFolderPath,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                style={{
                  padding: '2px 0 8px',
                  ...panelBodyStyle('folderTree'),
                }}
              >
                {rootError ? (
                  <div
                    data-testid="explorer-root-error"
                    style={{ padding: '10px 12px', fontSize: '12px', opacity: 0.75 }}
                  >
                    {rootError}
                  </div>
                ) : filterResult?.matchingPaths.size === 0 ? (
                  <div data-testid="explorer-filter-empty" style={{ padding: '10px 12px', fontSize: '12px', opacity: 0.75, overflowWrap: 'anywhere' }}>
                    No files or folders match “{filterQuery}”.
                  </div>
                ) : (
                  renderTreeEntries(rootFolderPath, 0)
                )}
              </div>
              </>
            )}
          </div>
        ) : showNoFolderPlaceholder ? (
          <div
            data-testid="explorer-no-folder"
            style={{
              flexShrink: 0,
              padding: '16px 14px',
              fontSize: '12px',
              lineHeight: 1.5,
              borderTop: `1px solid ${colors.tabHover}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ opacity: 0.8 }}>No folder opened in Explorer.</div>
            <button
              type="button"
              data-testid="explorer-empty-open-folder-btn"
              onClick={onPickFolder}
              style={{
                padding: '6px 10px',
                borderRadius: '4px',
                border: `1px solid ${colors.tabBorder}`,
                backgroundColor: colors.tabBorder,
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Open Folder…
            </button>
            <div style={{ fontSize: '11px', opacity: 0.65 }}>
              Tip: Right-click any open tab and select &ldquo;Open Folder in File Explorer&rdquo; to browse its folder.
            </div>
          </div>
        ) : null}

        {/* Every visible panel is unavailable here (e.g. only Source Control is shown, outside a Git repo). */}
        {panelStates.length === 0 && !showNoFolderPlaceholder && (
          <div
            data-testid="explorer-no-panels"
            style={{ padding: '16px 14px', fontSize: '12px', lineHeight: 1.5, opacity: 0.7 }}
          >
            No panels to show. Use View &rsaquo; Panels to show more.
          </div>
        )}
      </div>

      {/* Right-edge Resize Handle */}
      <div
        data-testid="explorer-resize-handle"
        onMouseDown={handleResizeMouseDown}
        onDoubleClick={handleResizeDoubleClick}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: '4px',
          cursor: 'col-resize',
          zIndex: 10,
        }}
      />

      {/* Popups are portaled to <body> so editor/terminal panels can never cover or clip them. */}
      {createPortal(
        <>
          {/* Explorer Item Context Menu */}
          {contextMenu && (
            <>
              <div
                data-testid="explorer-context-menu-backdrop"
                style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
                onClick={() => setContextMenu(null)}
              />
              <div
                data-testid="explorer-context-menu"
                ref={contextMenuRef}
                role="menu"
                style={{
                  position: 'fixed',
                  top: contextMenuPos?.y ?? contextMenu.y,
                  left: contextMenuPos?.x ?? contextMenu.x,
                  zIndex: 9999,
                  backgroundColor: colors.background,
                  border: `1px solid ${colors.tabHover}`,
                  borderRadius: '4px',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
                  minWidth: '170px',
                  padding: '4px 0',
                }}
              >
                {itemMenu && (
                  <>
                  {onOpenPreviewFromTree &&
                    itemMenu.entry &&
                    !itemMenu.entry.isDirectory &&
                    isPreviewableTab(itemMenu.entry.name) && (
                      <>
                        <div
                          role="menuitem"
                          data-testid="explorer-context-open-preview"
                          onClick={handleOpenPreviewFromContextMenu}
                          onMouseEnter={e => {
                            (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                          }}
                          onMouseLeave={e => {
                            (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                          }}
                          style={{
                            padding: '7px 14px',
                            cursor: 'pointer',
                            fontSize: '13px',
                            color: colors.foreground,
                            backgroundColor: 'transparent',
                          }}
                        >
                          {isHtmlTab(itemMenu.entry.name) ? 'Open HTML Preview' : 'Open Markdown Preview'}
                        </div>
                        <div
                          style={{
                            height: '1px',
                            margin: '4px 0',
                            backgroundColor: colors.tabHover,
                          }}
                        />
                      </>
                    )}
                  <div
                    role="menuitem"
                    data-testid="explorer-context-open-terminal"
                    onClick={handleOpenTerminalFromContextMenu}
                    onMouseEnter={e => {
                      (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                    }}
                    onMouseLeave={e => {
                      (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                    }}
                    style={{
                      padding: '7px 14px',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: colors.foreground,
                      backgroundColor: 'transparent',
                    }}
                  >
                    Open in Integrated Terminal
                  </div>
                  {(() => {
                    const gitTarget = getContextGitTarget();
                    return gitTarget ? (
                      <GitSubmenu target={gitTarget} colors={colors} onPick={handleGitActionFromContextMenu} />
                    ) : null;
                  })()}
                  <div
                    style={{
                      height: '1px',
                      margin: '4px 0',
                      backgroundColor: colors.tabHover,
                    }}
                  />
                  {(itemMenu.entry === null || itemMenu.entry.isDirectory) && (
                    <>
                      <div
                        role="menuitem"
                        data-testid="explorer-context-new-file"
                        onClick={handleNewFileFromContextMenu}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                        }}
                        style={{
                          padding: '7px 14px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          color: colors.foreground,
                          backgroundColor: 'transparent',
                        }}
                      >
                        New File…
                      </div>
                      <div
                        role="menuitem"
                        data-testid="explorer-context-new-folder"
                        onClick={handleNewFolderFromContextMenu}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                        }}
                        style={{
                          padding: '7px 14px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          color: colors.foreground,
                          backgroundColor: 'transparent',
                        }}
                      >
                        New Folder…
                      </div>
                      {onToggleFavoriteFolder && (
                        <>
                          <div
                            style={{
                              height: '1px',
                              margin: '4px 0',
                              backgroundColor: colors.tabHover,
                            }}
                          />
                          <div
                            role="menuitem"
                            data-testid="explorer-context-toggle-favorite"
                            onClick={handleToggleFavoriteFromContextMenu}
                            onMouseEnter={e => {
                              (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                            }}
                            onMouseLeave={e => {
                              (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                            }}
                            style={{
                              padding: '7px 14px',
                              cursor: 'pointer',
                              fontSize: '13px',
                              color: colors.foreground,
                              backgroundColor: 'transparent',
                            }}
                          >
                            {isFolderFavorited(itemMenu.targetDirPath)
                              ? 'Remove from Favorites'
                              : 'Add to Favorites'}
                          </div>
                        </>
                      )}
                    </>
                  )}
                  {itemMenu.entry?.isDirectory && (
                    <>
                      <div
                        style={{
                          height: '1px',
                          margin: '4px 0',
                          backgroundColor: colors.tabHover,
                        }}
                      />
                      <div
                        role="menuitem"
                        data-testid="explorer-context-open-folder"
                        onClick={handleOpenFolderFromContextMenu}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                        }}
                        style={{
                          padding: '7px 14px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          color: colors.foreground,
                          backgroundColor: 'transparent',
                        }}
                      >
                        Open Folder
                      </div>
                      <div
                        style={{
                          height: '1px',
                          margin: '4px 0',
                          backgroundColor: colors.tabHover,
                        }}
                      />
                    </>
                  )}
                  {itemMenu.entry && (
                    <>
                      <div
                        role="menuitem"
                        data-testid="explorer-context-copy-path"
                        onClick={() => handleCopyPathFromContextMenu(false)}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                        }}
                        style={{
                          padding: '7px 14px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          color: colors.foreground,
                          backgroundColor: 'transparent',
                        }}
                      >
                        Copy Path
                      </div>
                      <div
                        role="menuitem"
                        data-testid="explorer-context-copy-relative-path"
                        onClick={() => handleCopyPathFromContextMenu(true)}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                        }}
                        style={{
                          padding: '7px 14px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          color: colors.foreground,
                          backgroundColor: 'transparent',
                        }}
                      >
                        Copy Relative Path
                      </div>
                      <div
                        style={{
                          height: '1px',
                          margin: '4px 0',
                          backgroundColor: colors.tabHover,
                        }}
                      />
                      <div
                        role="menuitem"
                        data-testid="explorer-context-rename"
                        onClick={handleStartRenameFromContextMenu}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                        }}
                        style={{
                          padding: '7px 14px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          color: colors.foreground,
                          backgroundColor: 'transparent',
                        }}
                      >
                        Rename…
                      </div>
                      <div
                        role="menuitem"
                        data-testid="explorer-context-delete"
                        onClick={handleStartDeleteFromContextMenu}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                        }}
                        style={{
                          padding: '7px 14px',
                          cursor: 'pointer',
                          fontSize: '13px',
                          color: '#e06c75',
                          backgroundColor: 'transparent',
                        }}
                      >
                        Delete
                      </div>
                    </>
                  )}
                  </>
                )}
                {contextMenu.panelId && onHidePanel && (
                  <>
                    {itemMenu && (
                      <div
                        style={{
                          height: '1px',
                          margin: '4px 0',
                          backgroundColor: colors.tabHover,
                        }}
                      />
                    )}
                    <div
                      role="menuitem"
                      data-testid="explorer-context-hide-panel"
                      onClick={handleHidePanelFromContextMenu}
                      onMouseEnter={e => {
                        (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.tabHover;
                      }}
                      onMouseLeave={e => {
                        (e.currentTarget as HTMLDivElement).style.backgroundColor = 'transparent';
                      }}
                      style={{
                        padding: '7px 14px',
                        cursor: 'pointer',
                        fontSize: '13px',
                        color: colors.foreground,
                        backgroundColor: 'transparent',
                      }}
                    >
                      {getHidePanelLabel(contextMenu.panelId)}
                    </div>
                  </>
                )}
              </div>
            </>
          )}

          {/* New File / New Folder Modal */}
          {createTarget && (
            <div
              data-testid="explorer-create-modal-backdrop"
              onClick={closeCreateModal}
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
                data-testid="explorer-create-modal"
                role="dialog"
                aria-label={`New ${createTarget.kind === 'folder' ? 'Folder' : 'File'}`}
                onClick={e => e.stopPropagation()}
                style={{
                  backgroundColor: colors.background,
                  border: `1px solid ${colors.tabHover}`,
                  borderRadius: '6px',
                  padding: '20px 24px',
                  minWidth: '340px',
                  boxShadow: '0 6px 24px rgba(0,0,0,0.4)',
                }}
              >
                <div style={{ fontSize: '14px', color: colors.foreground, marginBottom: '8px', fontWeight: 600 }}>
                  New {createTarget.kind === 'folder' ? 'Folder' : 'File'}
                </div>
                <div
                  data-testid="explorer-create-parent-hint"
                  title={createTarget.parentDirPath}
                  style={{
                    fontSize: '12px',
                    color: colors.foreground,
                    opacity: 0.7,
                    marginBottom: '10px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  In folder: {getPathBasename(createTarget.parentDirPath)}
                </div>
                <input
                  data-testid="explorer-create-input"
                  autoFocus
                  placeholder={createTarget.kind === 'folder' ? 'Folder name' : 'File name (e.g. notes.ts)'}
                  value={createInput}
                  onChange={e => {
                    setCreateInput(e.target.value);
                    if (createError) setCreateError(null);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void submitExplorerCreate();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      closeCreateModal();
                    }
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
                {createError && (
                  <div
                    data-testid="explorer-create-error"
                    style={{ marginTop: '8px', fontSize: '12px', color: '#e06c75' }}
                  >
                    {createError}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
                  <button
                    type="button"
                    data-testid="explorer-create-cancel"
                    onClick={closeCreateModal}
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
                    type="button"
                    data-testid="explorer-create-submit"
                    onClick={() => {
                      void submitExplorerCreate();
                    }}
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
                    Create
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Rename Modal for Explorer File/Folder */}
          {renameTarget && (
            <div
              data-testid="explorer-rename-modal-backdrop"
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
                data-testid="explorer-rename-modal"
                role="dialog"
                aria-label={`Rename ${renameTarget.isDirectory ? 'folder' : 'file'}`}
                onClick={e => e.stopPropagation()}
                style={{
                  backgroundColor: colors.background,
                  border: `1px solid ${colors.tabHover}`,
                  borderRadius: '6px',
                  padding: '20px 24px',
                  minWidth: '340px',
                  boxShadow: '0 6px 24px rgba(0,0,0,0.4)',
                }}
              >
                <div style={{ fontSize: '14px', color: colors.foreground, marginBottom: '12px', fontWeight: 600 }}>
                  Rename {renameTarget.isDirectory ? 'folder' : 'file'}
                </div>
                <div style={{ fontSize: '12px', color: colors.foreground, opacity: 0.7, marginBottom: '8px' }}>
                  Current name: {renameTarget.name}
                </div>
                <input
                  data-testid="explorer-rename-input"
                  autoFocus
                  value={renameInput}
                  onChange={e => {
                    setRenameInput(e.target.value);
                    if (renameError) setRenameError(null);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void submitExplorerRename();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      closeRenameModal();
                    }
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
                    data-testid="explorer-rename-error"
                    style={{ marginTop: '8px', fontSize: '12px', color: '#e06c75' }}
                  >
                    {renameError}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
                  <button
                    type="button"
                    data-testid="explorer-rename-cancel"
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
                    type="button"
                    data-testid="explorer-rename-submit"
                    onClick={() => {
                      void submitExplorerRename();
                    }}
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

          {/* Delete Confirmation Modal for Explorer File/Folder */}
          {deleteTarget && (
            <div
              data-testid="explorer-delete-modal-backdrop"
              onClick={closeDeleteModal}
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
                data-testid="explorer-delete-modal"
                role="dialog"
                aria-label={`Delete ${deleteTarget.isDirectory ? 'folder' : 'file'}`}
                onClick={e => e.stopPropagation()}
                style={{
                  backgroundColor: colors.background,
                  border: `1px solid ${colors.tabHover}`,
                  borderRadius: '6px',
                  padding: '20px 24px',
                  minWidth: '340px',
                  maxWidth: '440px',
                  boxShadow: '0 6px 24px rgba(0,0,0,0.4)',
                }}
              >
                <div style={{ fontSize: '14px', color: colors.foreground, marginBottom: '10px', fontWeight: 600 }}>
                  Delete {deleteTarget.isDirectory ? 'Folder' : 'File'}
                </div>
                <div style={{ fontSize: '13px', color: colors.foreground, lineHeight: 1.5 }}>
                  Are you sure you want to delete <strong>{deleteTarget.name}</strong>?
                  {deleteTarget.isDirectory && ' All files and subfolders inside it will also be deleted.'}
                </div>
                {deleteError && (
                  <div
                    data-testid="explorer-delete-error"
                    style={{ marginTop: '10px', fontSize: '12px', color: '#e06c75' }}
                  >
                    {deleteError}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '18px' }}>
                  <button
                    type="button"
                    data-testid="explorer-delete-cancel"
                    onClick={closeDeleteModal}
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
                    type="button"
                    data-testid="explorer-delete-confirm"
                    onClick={() => {
                      void confirmExplorerDelete();
                    }}
                    style={{
                      padding: '6px 14px',
                      fontSize: '13px',
                      color: '#ffffff',
                      backgroundColor: '#d9534f',
                      border: '1px solid #d9534f',
                      borderRadius: '3px',
                      cursor: 'pointer',
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          )}
          {gitActionsElement}
        </>,
        document.body,
      )}
    </aside>
  );
};

export default FileExplorer;
