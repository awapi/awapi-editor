import { app } from 'electron';
import { dirname, join } from 'path';
import * as fs from 'fs';
import type { EncodingKind } from '../shared/encodings';
import type { SidebarPanelVisibility } from '../shared/sidebarPanels';
import {
  normalizeEditorPreferences,
  type EditorPreferences,
} from '../shared/editorPreferences';

/** Line-ending kinds supported by the editor. */
type EolKind = 'LF' | 'CRLF';

export const MAX_RECENT_FILES = 10;

export interface AppSettings {
  /** Custom directory where session folder is stored. null = use userData default. */
  sessionDir: string | null;
  /** Last selected theme ('dark' | 'light'). null/undefined = default dark. */
  theme?: string | null;
  /** Most recently opened/saved file paths (newest first). */
  recentFiles?: string[];
  /** Shared starting directory for Open File and Open Folder. */
  lastOpenDirectory?: string;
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
  const merged: AppSettings = {
    ...current,
    ...settings,
    sessionDir: settings.sessionDir !== undefined ? settings.sessionDir : current.sessionDir,
    ...(normalizedEditorPrefs !== undefined ? { editorPreferences: normalizedEditorPrefs } : {}),
  };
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
      tabs: (oldData.tabs || []).map((tab: any) => ({
        id: tab.id,
        title: tab.title,
        filePath: tab.filePath,
        isDirty: tab.isDirty ?? false,
        language: tab.language,
        eol: tab.eol,
        encoding: tab.encoding as EncodingKind | undefined,
        themeOverride: tab.themeOverride,
      })),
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
      tabs: (sessionData.tabs || []).map((tab: any) => ({
        id: tab.id,
        title: tab.title,
        filePath: tab.filePath,
        isDirty: tab.isDirty ?? false,
        language: tab.language,
        eol: tab.eol,
        encoding: tab.encoding as EncodingKind | undefined,
        themeOverride: tab.themeOverride,
      })),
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
