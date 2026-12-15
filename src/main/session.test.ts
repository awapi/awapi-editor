import { describe, it, expect, vi, beforeEach } from 'vitest';

const files = new Map<string, string>();
const dirs = new Set<string>(['/mock-userdata', '/mock-docs']);

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'userData') return '/mock-userdata';
      if (name === 'documents') return '/mock-docs';
      return '/mock-userdata';
    },
  },
}));

vi.mock('path', () => ({
  dirname: (p: string) => p.slice(0, p.lastIndexOf('/')),
  join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
}));

vi.mock('fs', () => ({
  promises: {
    stat: async (p: string) => {
      if (!dirs.has(p) && !files.has(p)) throw new Error(`ENOENT: ${p}`);
      return { isDirectory: () => dirs.has(p) };
    },
  },
  existsSync: (p: string) => files.has(p) || dirs.has(p),
  readFileSync: (p: string) => {
    const content = files.get(p);
    if (content === undefined) throw new Error(`ENOENT: ${p}`);
    return content;
  },
  writeFileSync: (p: string, data: string) => {
    files.set(p, data);
  },
  mkdirSync: (p: string) => {
    dirs.add(p);
  },
  readdirSync: () => [],
  unlinkSync: (p: string) => {
    files.delete(p);
  },
  renameSync: (oldP: string, newP: string) => {
    const val = files.get(oldP);
    if (val !== undefined) {
      files.set(newP, val);
      files.delete(oldP);
    }
  },
}));

import {
  MAX_RECENT_FILES,
  loadAppSettings,
  saveAppSettings,
  pickOpenPaths,
  getRecentFiles,
  addRecentFile,
  removeRecentFile,
  clearRecentFiles,
} from './session';

describe('session settings and recent files', () => {
  beforeEach(() => {
    files.clear();
    dirs.clear();
    dirs.add('/mock-userdata');
    dirs.add('/mock-docs');
  });

  it('shares the selected directory between open dialogs and preserves it on cancel', async () => {
    const folder = vi.fn().mockResolvedValue({ canceled: false, filePaths: ['/mock-docs'] });
    await pickOpenPaths('folder', folder);
    expect(folder).toHaveBeenCalledWith(undefined);

    const paths = ['/mock-userdata/a.txt', '/mock-userdata/b.txt'];
    const filesDialog = vi.fn().mockResolvedValue({ canceled: false, filePaths: paths });
    expect(await pickOpenPaths('file', filesDialog)).toEqual(paths);
    expect(filesDialog).toHaveBeenCalledWith('/mock-docs');

    const cancel = vi.fn().mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await pickOpenPaths('folder', cancel)).toEqual([]);
    expect(cancel).toHaveBeenCalledWith('/mock-userdata');
    expect(loadAppSettings().lastOpenDirectory).toBe('/mock-userdata');
  });

  it('uses the system default when the remembered folder no longer exists', async () => {
    saveAppSettings({ lastOpenDirectory: '/gone' });
    const dialog = vi.fn().mockResolvedValue({ canceled: false, filePaths: ['/mock-docs'] });
    await pickOpenPaths('folder', dialog);
    expect(dialog).toHaveBeenCalledWith(undefined);
    expect(loadAppSettings().lastOpenDirectory).toBe('/mock-docs');
  });

  it('starts with empty recent files by default', () => {
    expect(getRecentFiles()).toEqual([]);
  });

  it('adds recent files in most-recent-first order and deduplicates existing entries', () => {
    addRecentFile('/tmp/a.txt');
    addRecentFile('/tmp/b.txt');
    addRecentFile('/tmp/c.txt');
    expect(getRecentFiles()).toEqual(['/tmp/c.txt', '/tmp/b.txt', '/tmp/a.txt']);

    // Re-adding /tmp/a.txt moves it to the top without duplicating
    addRecentFile('/tmp/a.txt');
    expect(getRecentFiles()).toEqual(['/tmp/a.txt', '/tmp/c.txt', '/tmp/b.txt']);
  });

  it('caps recent files at MAX_RECENT_FILES', () => {
    for (let i = 1; i <= MAX_RECENT_FILES + 5; i++) {
      addRecentFile(`/tmp/file-${i}.txt`);
    }
    const recent = getRecentFiles();
    expect(recent.length).toBe(MAX_RECENT_FILES);
    expect(recent[0]).toBe(`/tmp/file-${MAX_RECENT_FILES + 5}.txt`);
    expect(recent[recent.length - 1]).toBe('/tmp/file-6.txt');
  });

  it('removes a single file from recent files', () => {
    addRecentFile('/tmp/a.txt');
    addRecentFile('/tmp/b.txt');
    removeRecentFile('/tmp/a.txt');
    expect(getRecentFiles()).toEqual(['/tmp/b.txt']);
  });

  it('clears all recent files', () => {
    addRecentFile('/tmp/a.txt');
    addRecentFile('/tmp/b.txt');
    clearRecentFiles();
    expect(getRecentFiles()).toEqual([]);
  });

  it('preserves recentFiles when saving other settings like theme or sessionDir', () => {
    addRecentFile('/tmp/keep-me.txt');
    saveAppSettings({ sessionDir: '/custom/dir', theme: 'light' });

    const loaded = loadAppSettings();
    expect(loaded.sessionDir).toBe('/custom/dir');
    expect(loaded.theme).toBe('light');
    expect(loaded.recentFiles).toEqual(['/tmp/keep-me.txt']);
  });

  it('persists and restores explorerFolderPath, explorerVisible, and favoriteFolders in settings', () => {
    saveAppSettings({
      explorerFolderPath: '/workspace/project',
      explorerVisible: true,
      favoriteFolders: ['/workspace/project', '/workspace/docs'],
    });
    const loaded = loadAppSettings();
    expect(loaded.explorerFolderPath).toBe('/workspace/project');
    expect(loaded.explorerVisible).toBe(true);
    expect(loaded.favoriteFolders).toEqual(['/workspace/project', '/workspace/docs']);
  });

  it('leaves editorPreferences undefined when absent in settings.json', () => {
    expect(loadAppSettings().editorPreferences).toBeUndefined();
  });

  it('normalizes editorPreferences on save and load so invalid values never persist', () => {
    saveAppSettings({
      editorPreferences: {
        fontFamily: '  Fira Code; color: red  ',
        fontSize: 999,
        tabSize: 0,
        insertSpaces: false,
        detectIndentation: false,
        wordWrap: false,
        minimap: false,
        lineNumbers: 'relative',
        renderWhitespace: 'all',
      },
    });
    const loaded = loadAppSettings();
    expect(loaded.editorPreferences).toEqual({
      fontFamily: 'Fira Code color red',
      fontSize: 40,
      tabSize: 1,
      insertSpaces: false,
      detectIndentation: false,
      wordWrap: false,
      minimap: false,
      lineNumbers: 'relative',
      renderWhitespace: 'all',
    });

    // Explicit 4 spaces (detectIndentation: false) persists across save/load.
    saveAppSettings({
      editorPreferences: {
        ...loaded.editorPreferences!,
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
      },
    });
    expect(loadAppSettings().editorPreferences).toMatchObject({
      tabSize: 4,
      insertSpaces: true,
      detectIndentation: false,
    });

    // Corrupt values written directly to settings.json are normalized on load.
    files.set(
      '/mock-userdata/settings.json',
      JSON.stringify({
        sessionDir: null,
        editorPreferences: {
          fontSize: 'huge',
          tabSize: -5,
          lineNumbers: 'bogus',
          renderWhitespace: 42,
        },
      }),
    );
    expect(loadAppSettings().editorPreferences).toEqual({
      fontFamily: null,
      fontSize: 14,
      tabSize: 1,
      insertSpaces: true,
      detectIndentation: false,
      wordWrap: true,
      minimap: null,
      lineNumbers: 'on',
      renderWhitespace: 'none',
    });
  });
});
