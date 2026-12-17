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
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
    return content;
  },
  writeFileSync: (p: string, data: string) => {
    files.set(p, data);
  },
  mkdirSync: (p: string) => {
    dirs.add(p);
  },
  readdirSync: (dir: string) => [...files.keys()].filter(p => p.startsWith(`${dir}/`)).map(p => p.slice(dir.length + 1)),
  unlinkSync: (p: string) => {
    files.delete(p);
  },
  renameSync: (oldP: string, newP: string) => {
    if (newP === blockedPath) throw new Error('ENOSPC');
    const val = files.get(oldP);
    if (val !== undefined) {
      files.set(newP, val);
      files.delete(oldP);
    }
  },
}));

import {
  MAX_RECENT_FILES,
  MAX_RECENT_FOLDERS,
  loadAppSettings,
  saveAppSettings,
  saveSession,
  loadSession,
  manageWorkspaces,
  pickOpenPaths,
  pickSavePath,
  parseSaveDialogOptions,
  sanitizeSaveFileName,
  getRecentFiles,
  addRecentFile,
  removeRecentFile,
  clearRecentFiles,
  normalizeRecentFolderKey,
  getRecentFolders,
  addRecentFolder,
  removeRecentFolder,
  clearRecentFolders,
} from './session';

let blockedPath = '';
describe('session settings and recent files', () => {
  beforeEach(() => {
    files.clear();
    blockedPath = '';
    dirs.clear();
    dirs.add('/mock-userdata');
    dirs.add('/mock-docs');
  });

  const root = '/mock-docs/AwapiEditor/Backups/session';
  const path = `${root}/session.json`;
  const draft = { id: 'a', title: 'note', content: 'draft', filePath: null, isDirty: true };

  it('round-trips independent drafts, active editors, folders and splits across named workspaces', () => {
    const layout = { viewMode: 'split' as const, secondaryTabId: 'a', splitRatio: 0.37 };
    saveAppSettings({ theme: 'light', explorerFolderPath: '/one', favoriteFolders: ['/one'], explorerVisible: true, editorLayout: layout });
    const session = { activeTabId: 'b', tabs: [draft, { ...draft, id: 'b', content: 'second' }] };
    const { activeId, items } = manageWorkspaces({ action: 'create', name: ' Next ' });
    const next = items[1].id;
    expect(items[1].name).toBe('Next');
    manageWorkspaces({ action: 'switch', from: activeId, id: next, session });
    expect(loadSession()).toBeNull();
    expect(loadAppSettings()).toMatchObject({ theme: 'light', explorerFolderPath: null, favoriteFolders: [], editorLayout: { viewMode: 'single' } });
    saveAppSettings({ explorerFolderPath: '/two' });
    const second = { activeTabId: 'a', tabs: [{ ...draft, content: 'unrelated' }] };
    manageWorkspaces({ action: 'switch', from: next, id: activeId, session: second });
    expect(loadSession()).toEqual(session);
    expect(loadAppSettings()).toMatchObject({ explorerFolderPath: '/one', favoriteFolders: ['/one'], editorLayout: layout });
    manageWorkspaces({ action: 'rename', id: next, name: 'Renamed' });
    manageWorkspaces({ action: 'switch', from: activeId, id: next, session });
    expect(loadSession()).toEqual(second);
    expect(loadAppSettings().explorerFolderPath).toBe('/two');
    expect(manageWorkspaces({ action: 'list' })).toMatchObject({ activeId: next, items: [{ name: 'Default' }, { name: 'Renamed' }] });
  });

  it('rejects invalid names and active deletion, removing only the inactive entry', () => {
    const { activeId, items } = manageWorkspaces({ action: 'create', name: 'Next' });
    expect(() => manageWorkspaces({ action: 'create', name: ' next ' })).toThrow(/already/);
    expect(() => manageWorkspaces({ action: 'rename', id: activeId, name: '  ' })).toThrow(/name/);
    expect(() => manageWorkspaces({ action: 'delete', id: activeId })).toThrow(/Switch/);
    files.set('/source.txt', 'on disk');
    manageWorkspaces({ action: 'switch', from: activeId, id: items[1].id,
      session: { activeTabId: 'a', tabs: [{ ...draft, filePath: '/source.txt' }] } });
    const before = files.get(path);
    expect(manageWorkspaces({ action: 'delete', id: activeId }).items).toEqual([items[1]]);
    expect(files.get('/source.txt')).toBe('on disk');
    expect(files.get(path)).toBe(before);
  });

  it('does not change workspaces when a backup or settings commit fails', () => {
    const { activeId, items } = manageWorkspaces({ action: 'create', name: 'Next' });
    for (const blocked of [path, '/mock-userdata/settings.json']) {
      blockedPath = blocked;
      expect(() => manageWorkspaces({ action: 'switch', from: activeId, id: items[1].id,
        session: { activeTabId: 'a', tabs: [draft] } })).toThrow();
      expect(manageWorkspaces({ action: 'list' }).activeId).toBe(activeId);
    }
  });

  it('keeps the committed snapshot through interrupted publication and restores intentional empty edits', () => {
    expect(saveSession({ tabs: [draft] })).toBe(true);
    blockedPath = path;
    expect(saveSession({ tabs: [{ ...draft, content: 'partial' }] })).toBe(false);
    dirs.add(`${root}/unsaved`);
    expect(loadSession()).toMatchObject({
      tabs: [draft, { content: 'partial', filePath: null, isDirty: true }],
      recoveryWarning: expect.stringContaining('interrupted'),
    });
    blockedPath = '';
    expect(saveSession({ tabs: [{ ...draft, content: '' }] })).toBe(true);
    expect(loadSession()?.tabs[0].content).toBe('');
  });

  it('retains unchanged drafts and only removes superseded managed files after a commit', () => {
    const other = `${root}/unsaved/other.txt`;
    files.set(other, 'original');
    saveSession({ tabs: [draft] });
    const original = [...files.keys()].find(key => files.get(key) === draft.content)!;
    saveSession({ tabs: [draft] });
    expect(files.get(original)).toBe('draft');
    saveSession({ tabs: [] });
    expect(files.has(original)).toBe(false);
    expect(files.get(other)).toBe('original');
  });

  it('uses mirrored metadata after corruption without modifying the originals', () => {
    const clean = { ...draft, id: 'b', filePath: '/file', content: '', isDirty: false };
    saveSession({ tabs: [draft, clean], activeTabId: 'b' });
    files.set(path, '{');
    expect(loadSession()).toMatchObject({ tabs: [draft, clean], activeTabId: 'b', recoveryWarning: expect.stringContaining('backup') });
    expect(files.get(path)).toBe('{');
  });

  it('salvages orphaned v0.5.6 text without associating it with a source file', () => {
    dirs.add(`${root}/unsaved`);
    files.set(path, 'broken');
    files.set(`${root}/unsaved/a.txt`, 'notes');
    expect(loadSession()?.tabs).toMatchObject([{ content: 'notes', filePath: null, isDirty: true }]);
  });

  it('keeps valid legacy tabs alongside invalid rows and missing drafts', () => {
    files.set(path, JSON.stringify({ tabs: [null, draft, { ...draft, id: 'b' }], activeTabId: 'b' }));
    files.set(`${root}/unsaved/a.txt`, 'draft');
    expect(loadSession()).toMatchObject({ tabs: [draft], activeTabId: 'a', recoveryWarning: expect.stringContaining('Missing draft') });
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

  it('persists lastOpenDirectory across restart and falls back when path is not a directory', async () => {
    dirs.add('/workspace/src');
    const first = vi.fn().mockResolvedValue({
      canceled: false,
      filePaths: ['/workspace/src/one.ts', '/workspace/src/two.ts'],
    });
    expect(await pickOpenPaths('file', first)).toEqual(['/workspace/src/one.ts', '/workspace/src/two.ts']);

    // Simulate a fresh module load after app restart reading persisted settings.json.
    vi.resetModules();
    const reloaded = await import('./session');
    expect(reloaded.loadAppSettings().lastOpenDirectory).toBe('/workspace/src');
    const afterRestart = vi.fn().mockResolvedValue({ canceled: true, filePaths: [] });
    await reloaded.pickOpenPaths('folder', afterRestart);
    expect(afterRestart).toHaveBeenCalledWith('/workspace/src');

    // If the remembered path is a file rather than a directory, fall back to undefined.
    files.set('/workspace/not-a-dir.txt', 'hello');
    reloaded.saveAppSettings({ lastOpenDirectory: '/workspace/not-a-dir.txt' });
    const filePathDialog = vi.fn().mockResolvedValue({ canceled: true, filePaths: [] });
    await reloaded.pickOpenPaths('file', filePathDialog);
    expect(filePathDialog).toHaveBeenCalledWith(undefined);
  });

  it('validates Save As dialog options and sanitizes suggested filenames', () => {
    expect(parseSaveDialogOptions(null)).toEqual({});
    expect(parseSaveDialogOptions([])).toEqual({});
    expect(parseSaveDialogOptions({ defaultPath: '  ', suggestedName: 123 })).toEqual({});
    expect(parseSaveDialogOptions({ defaultPath: '/docs/a.txt', suggestedName: 'a.txt' })).toEqual({
      defaultPath: '/docs/a.txt',
      suggestedName: 'a.txt',
    });

    expect(sanitizeSaveFileName(undefined)).toBe('Untitled.txt');
    expect(sanitizeSaveFileName('')).toBe('Untitled.txt');
    expect(sanitizeSaveFileName('Untitled')).toBe('Untitled.txt');
    expect(sanitizeSaveFileName('notes.md')).toBe('notes.md');
    expect(sanitizeSaveFileName('.gitignore')).toBe('.gitignore');
    expect(sanitizeSaveFileName('..')).toBe('Untitled.txt');
    expect(sanitizeSaveFileName('bad:name*?.txt')).toBe('badname.txt');
  });

  it('remembers lastSaveDirectory for untitled saves independently of lastOpenDirectory and persists across restart', async () => {
    dirs.add('/saves');
    dirs.add('/opens');
    saveAppSettings({ lastOpenDirectory: '/opens' });

    // First untitled save has no remembered save directory -> bare Untitled.txt
    const firstSave = vi.fn().mockResolvedValue({ canceled: false, filePath: '/saves/draft.txt' });
    expect(await pickSavePath({ suggestedName: 'Untitled' }, firstSave)).toBe('/saves/draft.txt');
    expect(firstSave).toHaveBeenCalledWith('Untitled.txt');
    expect(loadAppSettings().lastSaveDirectory).toBe('/saves');
    expect(loadAppSettings().lastOpenDirectory).toBe('/opens');

    // Subsequent untitled save uses lastSaveDirectory + sanitized name (even after restart)
    vi.resetModules();
    const reloaded = await import('./session');
    const secondSave = vi.fn().mockResolvedValue({ canceled: true, filePath: '' });
    expect(await reloaded.pickSavePath({ suggestedName: 'Untitled' }, secondSave)).toBeNull();
    expect(secondSave).toHaveBeenCalledWith('/saves/Untitled.txt');
    // Cancel leaves lastSaveDirectory unchanged
    expect(reloaded.loadAppSettings().lastSaveDirectory).toBe('/saves');

    // Open dialogs remain unaffected by lastSaveDirectory
    const openDialog = vi.fn().mockResolvedValue({ canceled: true, filePaths: [] });
    await reloaded.pickOpenPaths('file', openDialog);
    expect(openDialog).toHaveBeenCalledWith('/opens');
  });

  it('prefers an existing document path on Save As without overwriting lastSaveDirectory', async () => {
    dirs.add('/saves');
    dirs.add('/projects/app');
    saveAppSettings({ lastSaveDirectory: '/saves' });

    const saveAsExisting = vi.fn().mockResolvedValue({
      canceled: false,
      filePath: '/projects/app/copy.ts',
    });
    expect(
      await pickSavePath(
        { defaultPath: '/projects/app/index.ts', suggestedName: 'index.ts' },
        saveAsExisting,
      ),
    ).toBe('/projects/app/copy.ts');
    expect(saveAsExisting).toHaveBeenCalledWith('/projects/app/index.ts');
    // Must not overwrite lastSaveDirectory remembered for untitled documents
    expect(loadAppSettings().lastSaveDirectory).toBe('/saves');
  });

  it('falls back to bare filename when remembered lastSaveDirectory was deleted', async () => {
    saveAppSettings({ lastSaveDirectory: '/deleted-save-dir' });
    dirs.add('/mock-docs');

    const saveDialog = vi.fn().mockResolvedValue({
      canceled: false,
      filePath: '/mock-docs/notes.md',
    });
    expect(await pickSavePath({ suggestedName: 'notes.md' }, saveDialog)).toBe('/mock-docs/notes.md');
    expect(saveDialog).toHaveBeenCalledWith('notes.md');
    expect(loadAppSettings().lastSaveDirectory).toBe('/mock-docs');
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

  it('persists, normalizes, and restores windowState, explorerWidth, explorerExpandedFolders, and editorLayout', () => {
    saveAppSettings({
      windowState: { x: 120.4, y: 80.6, width: 1280, height: 860, isMaximized: true },
      explorerWidth: 999,
      explorerExpandedFolders: {
        'C:\\proj\\': ['C:\\proj\\src', 'C:\\outside\\bad'],
      },
      editorLayout: {
        viewMode: 'split',
        secondaryTabId: 'tab-2',
        splitRatio: 0.99,
      },
    });

    const loaded = loadAppSettings();
    expect(loaded.windowState).toEqual({ x: 120, y: 81, width: 1280, height: 860, isMaximized: true });
    expect(loaded.explorerWidth).toBe(520);
    expect(loaded.explorerExpandedFolders).toEqual({ 'C:/proj': ['C:\\proj\\src'] });
    expect(loaded.editorLayout).toEqual({
      viewMode: 'split',
      secondaryTabId: 'tab-2',
      splitRatio: 0.85,
    });
  });

  it('round-trips per-tab viewState in saveSession/loadSession and supports legacy sessions without it', () => {
    const saved = saveSession({
      activeTabId: 'tab-1',
      tabs: [
        {
          id: 'tab-1',
          title: 'notes.md',
          filePath: '/workspace/notes.md',
          content: '',
          isDirty: false,
          viewState: { line: 18, column: 7, scrollTop: 320, scrollLeft: 12 },
        },
        {
          id: 'tab-2',
          title: 'legacy.txt',
          filePath: null,
          content: 'hello',
          isDirty: true,
        },
      ],
    });
    expect(saved).toBe(true);

    const restored = loadSession()!;
    expect(restored.activeTabId).toBe('tab-1');
    expect(restored.tabs[0].viewState).toEqual({ line: 18, column: 7, scrollTop: 320, scrollLeft: 12 });
    expect(restored.tabs[1].viewState).toBeUndefined();
    expect(restored.tabs[1].content).toBe('hello');
  });

  it('round-trips readOnly boolean per tab and ignores invalid non-boolean values', () => {
    const saved = saveSession({
      activeTabId: 'tab-1',
      tabs: [
        {
          id: 'tab-1',
          title: 'locked.txt',
          filePath: '/workspace/locked.txt',
          content: '',
          isDirty: false,
          readOnly: true,
        },
        {
          id: 'tab-2',
          title: 'bad.txt',
          filePath: null,
          content: 'abc',
          isDirty: true,
          readOnly: 'yes',
        },
      ],
    });
    expect(saved).toBe(true);

    const restored = loadSession()!;
    expect(restored.tabs[0].readOnly).toBe(true);
    expect(restored.tabs[1].readOnly).toBeUndefined();
  });

  it('parses disallowOverwritePath in SaveDialogOptions', () => {
    expect(
      parseSaveDialogOptions({
        defaultPath: '/work/a.txt',
        suggestedName: 'a.txt',
        disallowOverwritePath: '/work/a.txt',
      }),
    ).toEqual({
      defaultPath: '/work/a.txt',
      suggestedName: 'a.txt',
      disallowOverwritePath: '/work/a.txt',
    });
  });

  describe('recent folders', () => {
    it('starts empty and ignores malformed or non-string entries', () => {
      expect(getRecentFolders()).toEqual([]);

      files.set('/mock-userdata/settings.json', JSON.stringify({ sessionDir: null, recentFolders: 'not-an-array' }));
      expect(getRecentFolders()).toEqual([]);

      files.set(
        '/mock-userdata/settings.json',
        JSON.stringify({
          sessionDir: null,
          recentFolders: [
            '/valid/1',
            '',
            '   ',
            42,
            null,
            ...Array.from({ length: 12 }, (_, i) => `/valid/extra-${i}`),
          ],
        }),
      );
      const sanitized = getRecentFolders();
      expect(sanitized.length).toBe(MAX_RECENT_FOLDERS);
      expect(sanitized[0]).toBe('/valid/1');
      expect(sanitized[1]).toBe('/valid/extra-0');
    });

    it('adds folders newest-first, deduplicates case/trailing-slash variants, and caps at MAX_RECENT_FOLDERS', () => {
      addRecentFolder('C:\\Projects\\Alpha\\', 'win32');
      addRecentFolder('C:\\Projects\\Beta', 'win32');
      // Re-adding Alpha with different case and without trailing slash moves it to top with newest spelling
      addRecentFolder('c:\\projects\\alpha', 'win32');
      expect(getRecentFolders()).toEqual(['c:\\projects\\alpha', 'C:\\Projects\\Beta']);

      // Preserves Windows drive root separator and POSIX root
      expect(normalizeRecentFolderKey('C:\\', 'win32')).toBe('c:/');
      expect(normalizeRecentFolderKey('C:/', 'win32')).toBe('c:/');
      expect(normalizeRecentFolderKey('/', 'linux')).toBe('/');

      addRecentFolder('C:\\', 'win32');
      addRecentFolder('c:/', 'win32');
      expect(getRecentFolders()[0]).toBe('c:/');
      expect(getRecentFolders().filter(p => p.toLowerCase().startsWith('c:')).length).toBe(3);

      // macOS is case-insensitive; Linux is case-sensitive
      clearRecentFolders();
      addRecentFolder('/Users/Me/Proj/', 'darwin');
      addRecentFolder('/users/me/proj', 'darwin');
      expect(getRecentFolders()).toEqual(['/users/me/proj']);

      clearRecentFolders();
      addRecentFolder('/home/me/Proj/', 'linux');
      addRecentFolder('/home/me/Proj', 'linux');
      addRecentFolder('/home/me/proj', 'linux');
      expect(getRecentFolders()).toEqual(['/home/me/proj', '/home/me/Proj']);

      // Cap at MAX_RECENT_FOLDERS
      clearRecentFolders();
      for (let i = 1; i <= MAX_RECENT_FOLDERS + 4; i++) {
        addRecentFolder(`/workspace/folder-${i}`, 'linux');
      }
      const capped = getRecentFolders();
      expect(capped.length).toBe(MAX_RECENT_FOLDERS);
      expect(capped[0]).toBe(`/workspace/folder-${MAX_RECENT_FOLDERS + 4}`);
      expect(capped[capped.length - 1]).toBe('/workspace/folder-5');
    });

    it('removes a single folder using normalized matching', () => {
      addRecentFolder('C:\\Work\\One', 'win32');
      addRecentFolder('C:\\Work\\Two', 'win32');
      removeRecentFolder('c:/work/one/', 'win32');
      expect(getRecentFolders()).toEqual(['C:\\Work\\Two']);
    });

    it('clears recent folders without affecting favoriteFolders or recentFiles, and vice versa', () => {
      saveAppSettings({ favoriteFolders: ['/fav/one', '/fav/two'] });
      addRecentFile('/tmp/file.txt');
      addRecentFolder('/workspace/one', 'linux');
      addRecentFolder('/workspace/two', 'linux');

      clearRecentFolders();
      expect(getRecentFolders()).toEqual([]);
      expect(getRecentFiles()).toEqual(['/tmp/file.txt']);
      expect(loadAppSettings().favoriteFolders).toEqual(['/fav/one', '/fav/two']);

      addRecentFolder('/workspace/keep', 'linux');
      clearRecentFiles();
      expect(getRecentFiles()).toEqual([]);
      expect(getRecentFolders()).toEqual(['/workspace/keep']);
      expect(loadAppSettings().favoriteFolders).toEqual(['/fav/one', '/fav/two']);
    });
  });
});
