import { app } from 'electron';
import { dirname, join } from 'path';
import * as fs from 'fs';
import { isEncodingKind } from '../shared/encodings';
import type { SessionData, SessionTab } from '../shared/session';
import type { WorkspaceList, WorkspaceRequest } from '../shared/workspaces';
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

export const MAX_RECENT_FILES = 10;
export const MAX_RECENT_FOLDERS = 10;

export interface AppSettings {
  workspaces?: { activeId: string; items: WorkspaceEntry[] };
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
  publish(settingsFile, JSON.stringify(merged));
}

type WorkspaceLayout = Pick<AppSettings, 'explorerFolderPath' | 'explorerVisible' | 'favoriteFolders' |
  'explorerWidth' | 'explorerExpandedFolders' | 'editorLayout' | 'sidebarPanels'>;

interface WorkspaceEntry {
  id: string;
  name: string;
  layout?: WorkspaceLayout;
}

function workspaceLayout(settings: WorkspaceLayout): WorkspaceLayout {
  return {
    explorerFolderPath: settings.explorerFolderPath ?? null,
    explorerVisible: settings.explorerVisible ?? false,
    favoriteFolders: settings.favoriteFolders ?? [],
    explorerWidth: clampExplorerWidth(settings.explorerWidth),
    explorerExpandedFolders: normalizeExpandedFoldersByRoot(settings.explorerExpandedFolders),
    editorLayout: normalizeEditorLayout(settings.editorLayout),
    sidebarPanels: settings.sidebarPanels ?? {},
  };
}

function workspaceCatalog(settings: AppSettings) {
  const catalog = settings.workspaces ?? { activeId: 'default', items: [{ id: 'default', name: 'Default' }] };
  if (!Array.isArray(catalog.items) || !catalog.items.some(item => item.id === catalog.activeId) ||
      catalog.items.some(item => typeof item.name !== 'string' ||
        (item.id !== 'default' && !/^[a-f0-9-]{36}$/.test(item.id)))) {
    throw new Error('Invalid workspace settings.');
  }
  return catalog;
}

export function manageWorkspaces(request: WorkspaceRequest): WorkspaceList {
  const settings = loadAppSettings();
  const catalog = workspaceCatalog(settings);
  const { items } = catalog;
  const target = 'id' in request ? items.find(item => item.id === request.id) : undefined;
  if ('id' in request && !target) throw new Error('Workspace not found.');
  let layout: WorkspaceLayout = {};
  switch (request.action) {
    case 'list':
      break;
    case 'create':
    case 'rename': {
      const name = typeof request.name === 'string' ? request.name.trim() : '';
      if (!name || name.length > 80) throw new Error('Use a workspace name of 1–80 characters.');
      if (items.some(item => item !== target && item.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('That workspace name is already in use.');
      }
      if (request.action === 'create') items.push({ id: crypto.randomUUID(), name });
      else if (target) target.name = name;
      break;
    }
    case 'delete':
      if (!target || target.id === catalog.activeId) throw new Error('Switch to another workspace before deleting this one.');
      // Only forget the entry. Never traverse a workspace's folders or delete recovery files.
      items.splice(items.indexOf(target), 1);
      break;
    case 'switch': {
      const current = items.find(item => item.id === catalog.activeId);
      if (!current || !target || current.id !== request.from) throw new Error('The active workspace has changed.');
      if (current === target) break;
      if (!saveSession(request.session)) throw new Error('Could not back up the current workspace. Switch cancelled.');
      current.layout = workspaceLayout(settings);
      layout = workspaceLayout(target.layout ?? {});
      delete target.layout;
      catalog.activeId = target.id;
      break;
    }
    default:
      throw new Error('Invalid workspace action.');
  }
  if (request.action !== 'list') saveAppSettings({ workspaces: catalog, ...layout });
  return { activeId: catalog.activeId, items: items.map(({ id, name }) => ({ id, name })) };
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
  const { activeId } = workspaceCatalog(settings);
  return activeId === 'default' ? join(baseDir, 'session') : join(baseDir, 'workspaces', activeId, 'session');
}

export function getSessionMetadataPath(): string {
  return join(getSessionDirPath(), 'session.json');
}

export function getUnsavedFilesDirPath(): string {
  return join(getSessionDirPath(), 'unsaved');
}

type StoredTab = Omit<SessionTab, 'content'> & { draft?: string };

function parseTab(value: unknown): StoredTab {
  if (!value || typeof value !== 'object') throw new Error('Invalid tab metadata');
  const tab = value as Record<string, unknown>;
  const { id, title, filePath, draft } = tab;
  if (typeof id !== 'string' || !/^[\w.-]+$/.test(id) || typeof title !== 'string' ||
      (filePath != null && typeof filePath !== 'string') ||
      (tab.isDirty !== undefined && typeof tab.isDirty !== 'boolean') ||
      (draft !== undefined && (typeof draft !== 'string' || !/^[\da-f-]{36}\.txt$/.test(draft)))) {
    throw new Error('Invalid tab metadata');
  }
  const viewState = sanitizeTabViewState(tab.viewState);
  return {
    id, title, filePath: filePath || null, isDirty: tab.isDirty === true,
    ...(draft ? { draft } : {}),
    ...(typeof tab.language === 'string' ? { language: tab.language } : {}),
    ...(tab.eol === 'LF' || tab.eol === 'CRLF' ? { eol: tab.eol } : {}),
    ...(isEncodingKind(tab.encoding) ? { encoding: tab.encoding } : {}),
    ...(tab.themeOverride === 'light' || tab.themeOverride === 'dark' ? { themeOverride: tab.themeOverride } : {}),
    ...(tab.readOnly === true ? { readOnly: true } : {}),
    ...(viewState ? { viewState } : {}),
  };
}

function readOptional(path: string): string | undefined {
  try {
    return fs.readFileSync(path, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function parseMetadata(raw: string): { activeTabId: string | null; tabs: unknown[] } {
  const data = JSON.parse(raw);
  if (!Array.isArray(data?.tabs)) throw new Error('Invalid session metadata');
  return { activeTabId: typeof data.activeTabId === 'string' ? data.activeTabId : null, tabs: data.tabs };
}

function publish(path: string, content: string): void {
  const temp = `${path}.tmp`;
  fs.writeFileSync(temp, content, 'utf-8');
  fs.renameSync(temp, path);
}

export function saveSession(data: unknown): boolean {
  try {
    if (!data || typeof data !== 'object' || !('tabs' in data) || !Array.isArray(data.tabs)) {
      throw new Error('Invalid session');
    }
    const path = getSessionMetadataPath();
    const dir = join(dirname(path), 'unsaved');
    const raw = readOptional(path);
    const previous = raw === undefined ? [] : parseMetadata(raw).tabs.map(parseTab);
    fs.mkdirSync(dir, { recursive: true });
    const ids = new Set<string>();
    const tabs = data.tabs.map((value: unknown) => {
      const tab = parseTab(value);
      if (ids.has(tab.id)) throw new Error('Duplicate tab ID');
      ids.add(tab.id);
      delete tab.draft;
      if (tab.isDirty || !tab.filePath) {
        const { content } = value as Record<string, unknown>;
        if (typeof content !== 'string') throw new Error('Missing draft content');
        const prior = previous.find(entry => entry.id === tab.id);
        if (prior?.draft && readOptional(join(dir, prior.draft)) === content) {
          tab.draft = prior.draft;
        } else {
          tab.draft = `${crypto.randomUUID()}.txt`;
          publish(join(dir, tab.draft), content);
        }
      }
      return tab;
    });
    const activeTabId = 'activeTabId' in data && typeof data.activeTabId === 'string' ? data.activeTabId : null;
    const metadata = JSON.stringify({ activeTabId, tabs });
    // The manifest rename commits the whole snapshot. Never sweep unrelated or interrupted drafts.
    publish(path, metadata);
    publish(`${path}.bak`, metadata);
    const retained = new Set(tabs.map(tab => tab.draft));
    for (const tab of previous) {
      if (tab.draft && !retained.has(tab.draft)) {
        try {
          fs.unlinkSync(join(dir, tab.draft));
        } catch (error) {
          console.warn('Cannot remove superseded draft:', error);
        }
      }
    }
    return true;
  } catch (error) {
    console.error('Failed to save session:', error);
    return false;
  }
}

export function loadSession(): SessionData | null {
  const tabs: SessionTab[] = [];
  const warnings: string[] = [];
  const used = new Set<string>();
  let activeTabId: string | null = null;
  try {
    const path = getSessionMetadataPath();
    const dir = join(dirname(path), 'unsaved');
    let metadata;
    let inline = false;
    for (const candidate of [path, `${path}.bak`]) {
      try {
        const raw = readOptional(candidate);
        if (raw === undefined) continue;
        metadata = parseMetadata(raw);
        if (candidate !== path) warnings.push('Restored backup metadata.');
        break;
      } catch (error) {
        console.error('Cannot read session metadata:', error);
        warnings.push(`Cannot read ${candidate}.`);
      }
    }
    if (!metadata && !warnings.length && !fs.existsSync(dirname(path)) && workspaceCatalog(loadAppSettings()).activeId === 'default') {
      const oldPath = join(loadAppSettings().sessionDir || app.getPath('userData'), 'session.json');
      const raw = readOptional(oldPath);
      if (raw !== undefined) {
        metadata = parseMetadata(raw);
        inline = true;
      }
    }
    const ids = new Set<string>();
    let salvage = !metadata;
    for (const value of metadata?.tabs ?? []) {
      try {
        const { draft, ...tab } = parseTab(value);
        if (ids.has(tab.id)) throw new Error('Duplicate tab ID');
        let content = '';
        if (tab.isDirty || !tab.filePath) {
          const name = draft ?? `${tab.id}.txt`;
          const text = inline ? (value as Record<string, unknown>).content : readOptional(join(dir, name));
          if (typeof text === 'string') content = text;
          else if (draft || tab.isDirty) {
            warnings.push(`Missing draft for ${tab.title}.`);
            salvage = true;
            continue;
          }
          used.add(name);
        }
        ids.add(tab.id);
        tabs.push({ ...tab, content });
      } catch (error) {
        console.error('Cannot restore session tab:', error);
        warnings.push('Skipped an invalid or unreadable tab.');
        salvage = true;
      }
    }
    activeTabId = metadata?.activeTabId ?? null;
    if (fs.existsSync(`${path}.tmp`)) {
      warnings.push('The last session backup was interrupted.');
      salvage = true;
    }
    if (salvage) {
      const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
      for (const name of names) {
        if (!name.endsWith('.txt') || used.has(name)) continue;
        try {
          const content = fs.readFileSync(join(dir, name), 'utf-8');
          tabs.push({ id: crypto.randomUUID(), title: `Recovered ${name}`, content, filePath: null, isDirty: true });
        } catch (error) {
          console.error('Cannot recover draft:', error);
          warnings.push(`Cannot read ${name}.`);
        }
      }
      if (!metadata && tabs.length) warnings.push('Recovered drafts without session metadata.');
      if (!metadata && !warnings.length) return null;
    }
  } catch (error) {
    console.error('Failed to load session:', error);
    warnings.push('Session storage is unavailable or damaged.');
  }
  return {
    activeTabId: tabs.some(tab => tab.id === activeTabId) ? activeTabId : tabs[0]?.id ?? null,
    tabs,
    ...(warnings.length ? { recoveryWarning: [...new Set(warnings)].join(' ') } : {}),
  };
}
