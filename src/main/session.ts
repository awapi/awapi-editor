import { app } from 'electron';
import { dirname, join } from 'path';
import * as fs from 'fs';
import type { EncodingKind } from '../shared/encodings';
import type { SidebarPanelVisibility } from '../shared/sidebarPanels';
import {
  normalizeEditorPreferences,
  type EditorPreferences,
} from '../shared/editorPreferences';
import {
  clampExplorerWidth,
  normalizeEditorLayout,
  normalizeExpandedFoldersByRoot,
  sanitizeTabViewState,
  type EditorLayoutState,
  type ExpandedFoldersByRoot,
} from '../shared/layout';
import { sanitizeWindowState, type WindowState } from './windowState';

/** Line-ending kinds supported by the editor. */
type EolKind = 'LF' | 'CRLF';

export const MAX_RECENT_FILES = 10;
export const MAX_RECENT_FOLDERS = 10;

export interface AppSettings {
  /** Custom directory where session folder is stored. null = use userData default. */
  sessionDir: string | null;
  /** Last selected theme ('dark' | 'light'). null/undefined = default dark. */
  theme?: string | null;
  /** Most recently opened/saved file paths (newest first). */
  recentFiles?: string[];
  /** Most recently opened folder paths (newest first). */
  recentFolders?: string[];
  /** Shared starting directory for Open File and Open Folder. */
  lastOpenDirectory?: string;
  /** Remembered starting directory for Save As / saving untitled documents. */
  lastSaveDirectory?: string;
  /** "Open in External Terminal" app. null/undefined = automatic; see TerminalPreference. */
  externalTerminal?: string | null;
  /** Shell for the integrated terminal. null/undefined = automatic; see TerminalPreference. */
  integratedShell?: string | null;
  /** Console (fixed-width) font family for the integrated terminal. null/undefined = default stack. */
  terminalFont?: string | null;
  /** Last opened folder path in the File Explorer sidebar. null/undefined = none. */
  explorerFolderPath?: string | null;
  /** Whether the File Explorer sidebar was visible. */
  explorerVisible?: boolean;
  /** Bookmarked / favorite folder paths shown in the File Explorer sidebar. */
  favoriteFolders?: string[];
  /** Visible (true) / hidden (false) left sidebar panels (View → Panels). Missing = visible. */
  sidebarPanels?: Partial<SidebarPanelVisibility>;
  /** User editor preferences (font, indentation, wrap, minimap, line numbers, whitespace). */
  editorPreferences?: EditorPreferences;
  /** Main window bounds and maximized state. */
  windowState?: WindowState;
  /** File Explorer sidebar width in pixels. */
  explorerWidth?: number;
  /** Expanded folder paths remembered per normalized root folder path. */
  explorerExpandedFolders?: ExpandedFoldersByRoot;
  /** Persisted split/diff pane view mode, secondary tab ID, and split proportion. */
  editorLayout?: EditorLayoutState;
}

/** Lazily compute settings file path (not at module load time) */
function getSettingsFilePath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

export function loadAppSettings(): AppSettings {
  try {
    const settingsFile = getSettingsFilePath();
    if (fs.existsSync(settingsFile)) {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf-8')) as AppSettings;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (parsed.editorPreferences !== undefined) {
          parsed.editorPreferences = normalizeEditorPreferences(parsed.editorPreferences);
        }
        if (parsed.windowState !== undefined) {
          const validWindowState = sanitizeWindowState(parsed.windowState);
          if (validWindowState) {
            parsed.windowState = validWindowState;
          } else {
            delete parsed.windowState;
          }
        }
        if (parsed.explorerWidth !== undefined) {
          parsed.explorerWidth = clampExplorerWidth(parsed.explorerWidth);
        }
        if (parsed.explorerExpandedFolders !== undefined) {
          parsed.explorerExpandedFolders = normalizeExpandedFoldersByRoot(parsed.explorerExpandedFolders);
        }
        if (parsed.editorLayout !== undefined) {
          parsed.editorLayout = normalizeEditorLayout(parsed.editorLayout);
        }
        return parsed;
      }
    }
  } catch {
    // ignore corrupt settings
  }
  return { sessionDir: null };
}

export function saveAppSettings(settings: Partial<AppSettings>): void {
  const current = loadAppSettings();
  const normalizedEditorPrefs =
    settings.editorPreferences !== undefined
      ? normalizeEditorPreferences(
          settings.editorPreferences,
          current.editorPreferences ? normalizeEditorPreferences(current.editorPreferences) : undefined,
        )
      : current.editorPreferences;
  const normalizedWindowState =
    settings.windowState !== undefined
      ? sanitizeWindowState(settings.windowState)
      : current.windowState;
  const normalizedExplorerWidth =
    settings.explorerWidth !== undefined
      ? clampExplorerWidth(settings.explorerWidth)
      : current.explorerWidth;
  const normalizedExpandedFolders =
    settings.explorerExpandedFolders !== undefined
      ? normalizeExpandedFoldersByRoot(settings.explorerExpandedFolders)
      : current.explorerExpandedFolders;
  const normalizedEditorLayout =
    settings.editorLayout !== undefined
      ? normalizeEditorLayout(settings.editorLayout)
      : current.editorLayout;
  const merged: AppSettings = {
    ...current,
    ...settings,
    sessionDir: settings.sessionDir !== undefined ? settings.sessionDir : current.sessionDir,
    ...(normalizedEditorPrefs !== undefined ? { editorPreferences: normalizedEditorPrefs } : {}),
    ...(normalizedWindowState !== undefined ? { windowState: normalizedWindowState } : {}),
    ...(normalizedExplorerWidth !== undefined ? { explorerWidth: normalizedExplorerWidth } : {}),
    ...(normalizedExpandedFolders !== undefined ? { explorerExpandedFolders: normalizedExpandedFolders } : {}),
    ...(normalizedEditorLayout !== undefined ? { editorLayout: normalizedEditorLayout } : {}),
  };
  if (settings.windowState !== undefined && normalizedWindowState === undefined) {
    delete merged.windowState;
  }
  const settingsFile = getSettingsFilePath();
  const dir = join(app.getPath('userData'));
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(settingsFile, JSON.stringify(merged), 'utf-8');
}

export async function pickOpenPaths(
  kind: 'file' | 'folder',
  showDialog: (defaultPath: string | undefined) => Promise<Electron.OpenDialogReturnValue>,
): Promise<string[]> {
  const previous = loadAppSettings().lastOpenDirectory;
  let defaultPath: string | undefined;
  if (typeof previous === 'string' && previous) {
    try {
      if ((await fs.promises.stat(previous)).isDirectory()) defaultPath = previous;
    } catch (error) {
      console.warn('Last open directory is unavailable:', error);
    }
  }

  const { canceled, filePaths } = await showDialog(defaultPath);
  if (canceled || !filePaths.length) return [];

  const directory = kind === 'file' ? dirname(filePaths[0]) : filePaths[0];
  if (directory !== previous) {
    try {
      saveAppSettings({ lastOpenDirectory: directory });
    } catch (error) {
      console.error('Failed to remember the open directory:', error);
    }
  }
  return filePaths;
}

export interface SaveDialogOptions {
  /** Existing document path (preferred during Save As on a file-backed tab). */
  defaultPath?: string;
  /** Suggested file name (e.g. tab title) when saving an untitled document. */
  suggestedName?: string;
  /** When set (e.g. Save As from a read-only tab), refuse to overwrite this path. */
  disallowOverwritePath?: string;
}

export function parseSaveDialogOptions(raw: unknown): SaveDialogOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const options: SaveDialogOptions = {};
  if (typeof obj.defaultPath === 'string' && obj.defaultPath.trim()) {
    options.defaultPath = obj.defaultPath;
  }
  if (typeof obj.suggestedName === 'string' && obj.suggestedName.trim()) {
    options.suggestedName = obj.suggestedName;
  }
  if (typeof obj.disallowOverwritePath === 'string' && obj.disallowOverwritePath.trim()) {
    options.disallowOverwritePath = obj.disallowOverwritePath;
  }
  return options;
}

export function sanitizeSaveFileName(suggestedName?: string): string {
  if (typeof suggestedName !== 'string') return 'Untitled.txt';
  const cleaned = suggestedName
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'Untitled.txt';
  if (cleaned.toLowerCase() === 'untitled') return 'Untitled.txt';
  return cleaned;
}

export async function pickSavePath(
  options: SaveDialogOptions | undefined,
  showDialog: (defaultPath: string) => Promise<Electron.SaveDialogReturnValue>,
): Promise<string | null> {
  const existingPath =
    typeof options?.defaultPath === 'string' && options.defaultPath.trim()
      ? options.defaultPath
      : undefined;

  const previous = loadAppSettings().lastSaveDirectory;
  let defaultPath: string;
  if (existingPath) {
    defaultPath = existingPath;
  } else {
    const fileName = sanitizeSaveFileName(options?.suggestedName);
    let rememberedDir: string | undefined;
    if (typeof previous === 'string' && previous) {
      try {
        if ((await fs.promises.stat(previous)).isDirectory()) rememberedDir = previous;
      } catch (error) {
        console.warn('Last save directory is unavailable:', error);
      }
    }
    defaultPath = rememberedDir ? join(rememberedDir, fileName) : fileName;
  }

  const { canceled, filePath } = await showDialog(defaultPath);
  if (canceled || !filePath) return null;

  if (!existingPath) {
    const directory = dirname(filePath);
    if (directory && directory !== previous) {
      try {
        saveAppSettings({ lastSaveDirectory: directory });
      } catch (error) {
        console.error('Failed to remember the save directory:', error);
      }
    }
  }
  return filePath;
}

/** Return the list of recently opened/saved file paths (newest first). */
export function getRecentFiles(): string[] {
  const list = loadAppSettings().recentFiles;
  return Array.isArray(list) ? list : [];
}

/**
 * Add a file path to the top of the recent files list, deduplicating any
 * existing entry and capping at `MAX_RECENT_FILES`.
 */
export function addRecentFile(filePath: string): string[] {
  if (!filePath || typeof filePath !== 'string') return getRecentFiles();
  const existing = getRecentFiles().filter(p => p !== filePath);
  const updated = [filePath, ...existing].slice(0, MAX_RECENT_FILES);
  saveAppSettings({ recentFiles: updated });
  return updated;
}

/** Clear all recently opened/saved file paths. */
export function clearRecentFiles(): void {
  saveAppSettings({ recentFiles: [] });
}

/** Remove a single file path from the recent files list. */
export function removeRecentFile(filePath: string): string[] {
  const updated = getRecentFiles().filter(p => p !== filePath);
  saveAppSettings({ recentFiles: updated });
  return updated;
}

/**
 * Normalize a folder path into a deduplication key: strips trailing separators
 * (preserving roots such as `/` and `C:/`) and lowercases on case-insensitive
 * platforms (`win32`, `darwin`).
 */
export function normalizeRecentFolderKey(
  folderPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const unified = platform === 'win32' ? folderPath.replace(/\\/g, '/') : folderPath;
  let normalized: string;
  if (/^\/+$/.test(unified)) {
    normalized = '/';
  } else if (/^[a-zA-Z]:\/+$/.test(unified)) {
    // Preserve the root separator on Windows drive roots (e.g. "C:/").
    normalized = `${unified.slice(0, 2)}/`;
  } else {
    normalized = unified.replace(/\/+$/, '');
  }
  return platform === 'win32' || platform === 'darwin'
    ? normalized.toLowerCase()
    : normalized;
}

/** Return the list of recently opened folder paths (newest first). */
export function getRecentFolders(): string[] {
  const list = loadAppSettings().recentFolders;
  if (!Array.isArray(list)) return [];
  return list
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .slice(0, MAX_RECENT_FOLDERS);
}

/**
 * Add a folder path to the top of the recent folders list, deduplicating any
 * equivalent entry (keeping the newest spelling) and capping at `MAX_RECENT_FOLDERS`.
 */
export function addRecentFolder(
  folderPath: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (!folderPath || typeof folderPath !== 'string' || !folderPath.trim()) {
    return getRecentFolders();
  }
  const targetKey = normalizeRecentFolderKey(folderPath, platform);
  const existing = getRecentFolders().filter(
    p => normalizeRecentFolderKey(p, platform) !== targetKey,
  );
  const updated = [folderPath, ...existing].slice(0, MAX_RECENT_FOLDERS);
  saveAppSettings({ recentFolders: updated });
  return updated;
}

/** Clear all recently opened folder paths without affecting recent files or favorites. */
export function clearRecentFolders(): void {
  saveAppSettings({ recentFolders: [] });
}

/** Remove a single folder path from the recent folders list. */
export function removeRecentFolder(
  folderPath: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (!folderPath || typeof folderPath !== 'string') return getRecentFolders();
  const targetKey = normalizeRecentFolderKey(folderPath, platform);
  const updated = getRecentFolders().filter(
    p => normalizeRecentFolderKey(p, platform) !== targetKey,
  );
  saveAppSettings({ recentFolders: updated });
  return updated;
}

/**
 * Get the default backup folder location (user's Documents folder).
 * This is user-accessible on all platforms and follows OS conventions.
 */
export function getDefaultBackupDir(): string {
  return join(app.getPath('documents'), 'AwapiEditor', 'Backups');
}

export function getSessionDirPath(): string {
  const settings = loadAppSettings();
  const baseDir = settings.sessionDir || getDefaultBackupDir();
  return join(baseDir, 'session');
}

export function getSessionMetadataPath(): string {
  return join(getSessionDirPath(), 'session.json');
}

export function getUnsavedFilesDirPath(): string {
  return join(getSessionDirPath(), 'unsaved');
}

export function getUnsavedFilePath(tabId: string): string {
  return join(getUnsavedFilesDirPath(), `${tabId}.txt`);
}

/**
 * Ensure session folder structure exists: session/ and session/unsaved/
 */
export function ensureSessionFolders(): void {
  const sessionDir = getSessionDirPath();
  const unsavedDir = getUnsavedFilesDirPath();
  if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });
  if (!fs.existsSync(unsavedDir)) fs.mkdirSync(unsavedDir, { recursive: true });
}

/**
 * Migrate old session.json (single file) to new folder structure.
 * Called on startup if old session.json exists but new structure doesn't.
 */
export function migrateOldSessionFormat(): void {
  const settings = loadAppSettings();
  const baseDir = settings.sessionDir || app.getPath('userData');
  const oldSessionFile = join(baseDir, 'session.json');
  const newSessionDir = getSessionDirPath();

  // Only migrate if old file exists and new structure doesn't
  if (!fs.existsSync(oldSessionFile) || fs.existsSync(newSessionDir)) {
    return;
  }

  try {
    const oldData = JSON.parse(fs.readFileSync(oldSessionFile, 'utf-8')) as any;
    ensureSessionFolders();

    // Save unsaved file contents to individual files
    if (oldData.tabs && Array.isArray(oldData.tabs)) {
      for (const tab of oldData.tabs) {
        if (tab.content && (tab.isDirty || !tab.filePath)) {
          const unsavedPath = getUnsavedFilePath(tab.id);
          fs.writeFileSync(unsavedPath, tab.content, 'utf-8');
        }
      }
    }

    // Save metadata (without content)
    const metadata = {
      activeTabId: oldData.activeTabId || null,
      tabs: (oldData.tabs || []).map((tab: any) => {
        const viewState = sanitizeTabViewState(tab.viewState);
        return {
          id: tab.id,
          title: tab.title,
          filePath: tab.filePath,
          isDirty: tab.isDirty ?? false,
          language: tab.language,
          eol: tab.eol,
          encoding: tab.encoding as EncodingKind | undefined,
          themeOverride: tab.themeOverride,
          ...(tab.readOnly === true ? { readOnly: true } : {}),
          ...(viewState ? { viewState } : {}),
        };
      }),
    };
    fs.writeFileSync(getSessionMetadataPath(), JSON.stringify(metadata), 'utf-8');

    // Rename old file as backup
    const backupPath = oldSessionFile + '.backup';
    fs.renameSync(oldSessionFile, backupPath);
    console.log(`Migrated session from old format. Backup saved to: ${backupPath}`);
  } catch (err) {
    console.error('Failed to migrate old session format:', err);
  }
}

/**
 * Save the editor session (open tabs) to disk using folder-based structure.
 * Metadata stored in session/session.json, unsaved content in session/unsaved/{tabId}.txt
 */
export function saveSession(sessionData: any): boolean {
  try {
    ensureSessionFolders();

    // Get list of current tab IDs to clean up deleted ones
    const currentTabIds = new Set<string>();
    if (sessionData.tabs && Array.isArray(sessionData.tabs)) {
      for (const tab of sessionData.tabs) {
        currentTabIds.add(tab.id);
        // Save unsaved file content
        if (tab.content && (tab.isDirty || !tab.filePath)) {
          const unsavedPath = getUnsavedFilePath(tab.id);
          fs.writeFileSync(unsavedPath, tab.content, 'utf-8');
        }
      }
    }

    // Clean up unsaved files for deleted tabs
    const unsavedDir = getUnsavedFilesDirPath();
    if (fs.existsSync(unsavedDir)) {
      const files = fs.readdirSync(unsavedDir);
      for (const file of files) {
        const tabId = file.replace(/\.txt$/, '');
        if (!currentTabIds.has(tabId)) {
          fs.unlinkSync(join(unsavedDir, file));
        }
      }
    }

    // Save metadata (without content)
    const metadata = {
      activeTabId: sessionData.activeTabId || null,
      tabs: (sessionData.tabs || []).map((tab: any) => {
        const viewState = sanitizeTabViewState(tab.viewState);
        return {
          id: tab.id,
          title: tab.title,
          filePath: tab.filePath,
          isDirty: tab.isDirty ?? false,
          language: tab.language,
          eol: tab.eol,
          encoding: tab.encoding as EncodingKind | undefined,
          themeOverride: tab.themeOverride,
          ...(tab.readOnly === true ? { readOnly: true } : {}),
          ...(viewState ? { viewState } : {}),
        };
      }),
    };
    fs.writeFileSync(getSessionMetadataPath(), JSON.stringify(metadata), 'utf-8');
    return true;
  } catch (error) {
    console.error('Failed to save session:', error);
    return false;
  }
}

/**
 * Load the editor session from disk.
 * Reads metadata from session/session.json and content from session/unsaved/{tabId}.txt
 */
export function loadSession(): any {
  try {
    // Migrate old format if needed
    migrateOldSessionFormat();

    const metadataPath = getSessionMetadataPath();
    if (!fs.existsSync(metadataPath)) return null;

    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf-8')) as any;

    // Load unsaved file contents
    const tabs = (metadata.tabs || []).map((tab: any) => {
      let content = '';
      if (tab.isDirty || !tab.filePath) {
        const unsavedPath = getUnsavedFilePath(tab.id);
        if (fs.existsSync(unsavedPath)) {
          content = fs.readFileSync(unsavedPath, 'utf-8');
        }
      }
      const viewState = sanitizeTabViewState(tab.viewState);
      return {
        id: tab.id,
        title: tab.title,
        filePath: tab.filePath,
        content,
        isDirty: tab.isDirty ?? false,
        language: tab.language,
        eol: tab.eol,
        encoding: tab.encoding,
        themeOverride: tab.themeOverride,
        ...(tab.readOnly === true ? { readOnly: true } : {}),
        ...(viewState ? { viewState } : {}),
      };
    });

    return {
      activeTabId: metadata.activeTabId || null,
      tabs,
    };
  } catch (error) {
    console.error('Failed to load session:', error);
    return null;
  }
}
