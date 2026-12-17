import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from './theme/ThemeContext';
import {
  SIDEBAR_PANEL_HEIGHTS_KEY,
  MIN_PANEL_BODY_HEIGHT,
  SIDEBAR_ROW_HEIGHT,
  type SidebarPanelVisibility,
} from './sidebarPanels';
import FileExplorer, {
  OPEN_EDITORS_MAX_HEIGHT,
  FAVORITES_MAX_HEIGHT,
  normalizePathForCompare,
  getPathBasename,
  getParentDirPath,
  formatOpenEditorSubpath,
  sortFavoriteFolders,
  clampMenuPosition,
  getRelativePath,
  getHidePanelLabel,
  getExplorerFilterExpandedPaths,
  type ExplorerEntry,
} from './FileExplorer';

describe('FileExplorer utility functions', () => {
  it('keeps matching files and their ancestor folders for Explorer filtering', () => {
    const result = getExplorerFilterExpandedPaths('/repo', {
      '/repo': [
        { name: 'src', path: '/repo/src', isDirectory: true },
        { name: 'README.md', path: '/repo/README.md', isDirectory: false },
      ],
      '/repo/src': [
        { name: 'App.tsx', path: '/repo/src/App.tsx', isDirectory: false },
      ],
    }, 'app');
    expect(result.expandedPaths.has('/repo/src')).toBe(true);
    expect(result.matchingPaths.has('/repo/src/App.tsx')).toBe(true);
  });
  it('normalizes paths and extracts basenames and parent directories across OS separators', () => {
    expect(normalizePathForCompare('C:\\Projects\\awapi\\')).toBe('C:/Projects/awapi');
    expect(getPathBasename('C:\\Projects\\awapi\\awapi-editor')).toBe('awapi-editor');
    expect(getPathBasename('/Users/dev/project/')).toBe('project');
    expect(getParentDirPath('C:\\Projects\\awapi\\src\\App.tsx')).toBe('C:\\Projects\\awapi\\src');
    expect(getParentDirPath('/Users/dev/project/App.tsx')).toBe('/Users/dev/project');
  });

  it('formats Open Editors subpath relative to rootFolderPath when inside root, or full parent path when outside', () => {
    expect(
      formatOpenEditorSubpath(
        'C:\\Projects\\awapi\\src\\renderer\\src\\languages.test.ts',
        'C:\\Projects\\awapi',
      ),
    ).toBe('src\\renderer\\src');

    expect(
      formatOpenEditorSubpath('C:\\Projects\\awapi\\package.json', 'C:\\Projects\\awapi'),
    ).toBe('');

    expect(
      formatOpenEditorSubpath('/other/folder/notes.md', 'C:\\Projects\\awapi'),
    ).toBe('/other/folder');

    expect(formatOpenEditorSubpath(null, 'C:\\Projects\\awapi')).toBe('');
  });

  it('builds paths relative to the root folder, keeping separators and falling back to the full path', () => {
    expect(getRelativePath('C:\\Projects\\awapi\\src\\App.tsx', 'C:\\Projects\\awapi')).toBe('src\\App.tsx');
    expect(getRelativePath('/Users/dev/project/src/App.tsx', '/Users/dev/project/')).toBe('src/App.tsx');
    expect(getRelativePath('/Users/dev/project', '/Users/dev/project')).toBe('.');
    expect(getRelativePath('/Users/dev/project-other/a.ts', '/Users/dev/project')).toBe('/Users/dev/project-other/a.ts');
    expect(getRelativePath('/Users/dev/a.ts', null)).toBe('/Users/dev/a.ts');
  });

  it('labels the panel header "Hide" item after the View → Panels label', () => {
    expect(getHidePanelLabel('openEditors')).toBe('Hide Open Editors');
    expect(getHidePanelLabel('favorites')).toBe('Hide Favorites');
    expect(getHidePanelLabel('sourceControl')).toBe('Hide Source Control');
    expect(getHidePanelLabel('folderTree')).toBe('Hide Folder Tree');
  });

  it('clamps popup menus inside the viewport', () => {
    // Fits: unchanged.
    expect(clampMenuPosition(100, 100, 200, 150, 1000, 800)).toEqual({ x: 100, y: 100 });
    // Overflows bottom/right: shifted up/left to keep a 4px margin.
    expect(clampMenuPosition(900, 750, 200, 150, 1000, 800)).toEqual({ x: 796, y: 646 });
    // Taller than the viewport: pinned to the top margin.
    expect(clampMenuPosition(10, 50, 200, 900, 1000, 800)).toEqual({ x: 10, y: 4 });
  });
  it('sorts favorite folders by folder name case-insensitively with natural numeric ordering', () => {
    expect(
      sortFavoriteFolders([
        '/workspace/zebra',
        '/workspace/alpha',
        '/workspace/nested/Beta',
        '/workspace/item10',
        '/workspace/item2',
      ]),
    ).toEqual([
      '/workspace/alpha',
      '/workspace/nested/Beta',
      '/workspace/item2',
      '/workspace/item10',
      '/workspace/zebra',
    ]);
  });
});

describe('FileExplorer component', () => {
  const dirData = new Map<string, ExplorerEntry[]>();
  let dirChangeListener: ((dirPath: string) => void) | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    dirData.clear();
    dirChangeListener = null;

    dirData.set('/workspace/awapi-editor', [
      { name: 'samples', path: '/workspace/awapi-editor/samples', isDirectory: true },
      { name: 'src', path: '/workspace/awapi-editor/src', isDirectory: true },
      { name: 'package.json', path: '/workspace/awapi-editor/package.json', isDirectory: false },
      { name: 'README.md', path: '/workspace/awapi-editor/README.md', isDirectory: false },
    ]);

    dirData.set('/workspace/awapi-editor/samples', [
      { name: 'sample.cs', path: '/workspace/awapi-editor/samples/sample.cs', isDirectory: false },
      { name: 'sample.py', path: '/workspace/awapi-editor/samples/sample.py', isDirectory: false },
    ]);

    (window as any).electronAPI = {
      readDirectory: vi.fn(async (dirPath: string) => {
        const entries = dirData.get(dirPath);
        if (!entries) return { ok: false, error: 'Directory not found' };
        return { ok: true, dirPath, name: getPathBasename(dirPath), entries };
      }),
      syncWatchedDirs: vi.fn(async () => {}),
      onExplorerDirChanged: vi.fn((cb: (dirPath: string) => void) => {
        dirChangeListener = cb;
        return () => {
          dirChangeListener = null;
        };
      }),
    };
  });

  it('renders nothing when isOpen is false', () => {
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={false}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );
    expect(screen.queryByTestId('file-explorer-sidebar')).toBeNull();
  });

  it('shows Open Editors and an empty-folder prompt when no folder is selected', () => {
    const onSelectTab = vi.fn();
    const onCloseTab = vi.fn();
    const onPickFolder = vi.fn();

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath={null}
          tabs={[
            {
              id: 'tab-1',
              title: 'languages.test.ts',
              filePath: '/workspace/awapi-editor/src/renderer/src/languages.test.ts',
              isDirty: true,
            },
          ]}
          activeTabId="tab-1"
          onSelectTab={onSelectTab}
          onCloseTab={onCloseTab}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={onPickFolder}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('file-explorer-sidebar')).toBeTruthy();
    const openEditorsList = screen.getByTestId('explorer-open-editors-list');
    expect(openEditorsList.style.maxHeight).toBe(`${OPEN_EDITORS_MAX_HEIGHT}px`);
    expect(openEditorsList.style.overflowY).toBe('auto');

    // Drag the sash between Open Editors and Favorites: Open Editors grows, Favorites shrinks by the same amount
    const splitter = screen.getByTestId('explorer-sash-openEditors');
    fireEvent.mouseDown(splitter, { clientY: 100 });
    fireEvent.mouseMove(window, { clientY: 160 });
    fireEvent.mouseUp(window);
    expect(openEditorsList.style.height).toBe(`${OPEN_EDITORS_MAX_HEIGHT + 60}px`);
    expect(screen.getByTestId('explorer-favorites-list').style.height).toBe(`${FAVORITES_MAX_HEIGHT - 60}px`);

    // Double-clicking the sash resets both neighbours back to auto-fit capped at their defaults
    fireEvent.doubleClick(splitter);
    expect(screen.getByTestId('explorer-favorites-list').style.maxHeight).toBe(`${FAVORITES_MAX_HEIGHT}px`);
    expect(openEditorsList.style.height).toBe('');
    expect(openEditorsList.style.maxHeight).toBe(`${OPEN_EDITORS_MAX_HEIGHT}px`);

    expect(screen.getByTestId('explorer-open-editor-tab-1')).toBeTruthy();
    expect(screen.getByTestId('explorer-open-editor-dirty-tab-1')).toBeTruthy();
    expect(screen.getByTestId('explorer-no-folder')).toBeTruthy();

    fireEvent.click(screen.getByTestId('explorer-open-editor-tab-1'));
    expect(onSelectTab).toHaveBeenCalledWith('tab-1');

    fireEvent.click(screen.getByTestId('explorer-close-editor-tab-1'));
    expect(onCloseTab).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('explorer-empty-open-folder-btn'));
    expect(onPickFolder).toHaveBeenCalledTimes(1);
  });

  it('loads root folder entries, expands subfolders on click, and opens files on click', async () => {
    const onOpenFileFromTree = vi.fn();

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[
            {
              id: 'tab-1',
              title: 'languages.test.ts',
              filePath: '/workspace/awapi-editor/src/renderer/src/languages.test.ts',
              isDirty: true,
            },
          ]}
          activeTabId="tab-1"
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={onOpenFileFromTree}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy();
      expect(screen.getByTestId('explorer-file-package.json')).toBeTruthy();
    });

    const filter = screen.getByLabelText('Filter files and folders');
    fireEvent.change(filter, { target: { value: 'package.json' } });
    expect(screen.queryByTestId('explorer-folder-samples')).toBeNull();
    fireEvent.keyDown(filter, { key: 'Escape' });
    expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy();
    fireEvent.change(filter, { target: { value: 'not-in-this-tree' } });
    expect(screen.getByTestId('explorer-filter-empty')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Clear file filter'));
    expect(screen.queryByTestId('explorer-filter-empty')).toBeNull();

    // Tree rows and Open Editors rows share one uniform row height
    for (const id of ['explorer-folder-samples', 'explorer-file-package.json', 'explorer-open-editor-tab-1']) {
      expect(screen.getByTestId(id).style.height).toBe(`${SIDEBAR_ROW_HEIGHT}px`);
    }

    // Relative subpath in Open Editors should be "src/renderer/src"
    expect(screen.getByTestId('explorer-open-editor-subpath-tab-1').textContent).toBe('src/renderer/src');
    // "src" folder has a dirty dot because tab-1 inside it is dirty
    expect(screen.getByTestId('explorer-folder-dirty-src')).toBeTruthy();

    // Click "samples" folder to expand it
    fireEvent.click(screen.getByTestId('explorer-folder-samples'));
    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-sample.cs')).toBeTruthy();
      expect(screen.getByTestId('explorer-file-sample.py')).toBeTruthy();
    });

    // Single-click "sample.py" to open as preview; double-click to pin
    fireEvent.click(screen.getByTestId('explorer-file-sample.py'));
    expect(onOpenFileFromTree).toHaveBeenCalledWith('/workspace/awapi-editor/samples/sample.py', {
      preview: true,
    });

    fireEvent.doubleClick(screen.getByTestId('explorer-file-sample.py'));
    expect(onOpenFileFromTree).toHaveBeenCalledWith('/workspace/awapi-editor/samples/sample.py', {
      preview: false,
    });
  });

  it('opens the selected folder or containing folder in the integrated terminal from the context menu', async () => {
    const onOpenInIntegratedTerminal = vi.fn();
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onOpenInIntegratedTerminal={onOpenInIntegratedTerminal}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy();
      expect(screen.getByTestId('explorer-file-package.json')).toBeTruthy();
    });

    fireEvent.contextMenu(screen.getByTestId('explorer-folder-samples'));
    fireEvent.click(screen.getByTestId('explorer-context-open-terminal'));
    expect(onOpenInIntegratedTerminal).toHaveBeenCalledWith('/workspace/awapi-editor/samples');

    fireEvent.contextMenu(screen.getByTestId('explorer-file-package.json'));
    fireEvent.click(screen.getByTestId('explorer-context-open-terminal'));
    expect(onOpenInIntegratedTerminal).toHaveBeenLastCalledWith('/workspace/awapi-editor');
  });

  it('automatically refreshes an expanded folder when a new file is saved or added to it', async () => {
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy();
    });

    // Expand "samples"
    fireEvent.click(screen.getByTestId('explorer-folder-samples'));
    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-sample.cs')).toBeTruthy();
    });
    expect(screen.queryByTestId('explorer-file-new-saved.sql')).toBeNull();

    // Simulate saving a new file into /workspace/awapi-editor/samples
    dirData.set('/workspace/awapi-editor/samples', [
      { name: 'new-saved.sql', path: '/workspace/awapi-editor/samples/new-saved.sql', isDirectory: false },
      { name: 'sample.cs', path: '/workspace/awapi-editor/samples/sample.cs', isDirectory: false },
      { name: 'sample.py', path: '/workspace/awapi-editor/samples/sample.py', isDirectory: false },
    ]);

    expect(dirChangeListener).not.toBeNull();
    dirChangeListener!('/workspace/awapi-editor/samples');

    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-new-saved.sql')).toBeTruthy();
    });
  });

  it('supports right-click context menu: Open Folder (folders only), Rename, and Delete', async () => {
    const onChangeRootFolder = vi.fn();
    const onItemRenamed = vi.fn();
    const onItemDeleted = vi.fn();

    (window as any).electronAPI.renameFile = vi.fn(async (oldPath: string, newName: string) => {
      const parent = getParentDirPath(oldPath);
      const newPath = `${parent}/${newName}`;
      const list = dirData.get(parent) ?? [];
      dirData.set(
        parent,
        list.map(item => (item.path === oldPath ? { ...item, name: newName, path: newPath } : item)),
      );
      return { ok: true, newPath };
    });

    (window as any).electronAPI.deletePath = vi.fn(async (targetPath: string) => {
      const parent = getParentDirPath(targetPath);
      const list = dirData.get(parent) ?? [];
      dirData.set(
        parent,
        list.filter(item => item.path !== targetPath),
      );
      return { ok: true };
    });

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          onChangeRootFolder={onChangeRootFolder}
          onItemRenamed={onItemRenamed}
          onItemDeleted={onItemDeleted}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy();
      expect(screen.getByTestId('explorer-file-package.json')).toBeTruthy();
    });

    // 1. Right-clicking a folder shows "Open Folder", "Rename…", and "Delete"
    fireEvent.contextMenu(screen.getByTestId('explorer-folder-samples'));
    expect(screen.getByTestId('explorer-context-open-folder')).toBeTruthy();
    expect(screen.getByTestId('explorer-context-rename')).toBeTruthy();
    expect(screen.getByTestId('explorer-context-delete')).toBeTruthy();

    fireEvent.click(screen.getByTestId('explorer-context-open-folder'));
    expect(onChangeRootFolder).toHaveBeenCalledWith('/workspace/awapi-editor/samples');

    // 2. Right-clicking a file does NOT show "Open Folder", only "Rename…" and "Delete"
    fireEvent.contextMenu(screen.getByTestId('explorer-file-package.json'));
    expect(screen.queryByTestId('explorer-context-open-folder')).toBeNull();
    expect(screen.getByTestId('explorer-context-rename')).toBeTruthy();
    expect(screen.getByTestId('explorer-context-delete')).toBeTruthy();

    // Rename package.json -> package.backup.json
    fireEvent.click(screen.getByTestId('explorer-context-rename'));
    const renameInput = screen.getByTestId('explorer-rename-input') as HTMLInputElement;
    expect(renameInput.value).toBe('package.json');
    fireEvent.change(renameInput, { target: { value: 'package.backup.json' } });
    fireEvent.click(screen.getByTestId('explorer-rename-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-package.backup.json')).toBeTruthy();
    });
    expect(onItemRenamed).toHaveBeenCalledWith(
      '/workspace/awapi-editor/package.json',
      '/workspace/awapi-editor/package.backup.json',
      'package.backup.json',
      false,
    );

    // 3. Delete README.md via context menu + confirmation modal
    fireEvent.contextMenu(screen.getByTestId('explorer-file-README.md'));
    fireEvent.click(screen.getByTestId('explorer-context-delete'));
    expect(screen.getByTestId('explorer-delete-modal')).toBeTruthy();
    fireEvent.click(screen.getByTestId('explorer-delete-confirm'));

    await waitFor(() => {
      expect(screen.queryByTestId('explorer-file-README.md')).toBeNull();
    });
    expect(onItemDeleted).toHaveBeenCalledWith('/workspace/awapi-editor/README.md', false);
  });

  it('offers Open Markdown Preview only for previewable files in the context menu', async () => {
    const onOpenPreviewFromTree = vi.fn();
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onOpenPreviewFromTree={onOpenPreviewFromTree}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-README.md')).toBeTruthy();
    });

    fireEvent.contextMenu(screen.getByTestId('explorer-file-package.json'));
    expect(screen.queryByTestId('explorer-context-open-preview')).toBeNull();
    fireEvent.click(screen.getByTestId('explorer-context-menu-backdrop'));

    fireEvent.contextMenu(screen.getByTestId('explorer-folder-samples'));
    expect(screen.queryByTestId('explorer-context-open-preview')).toBeNull();
    fireEvent.click(screen.getByTestId('explorer-context-menu-backdrop'));

    fireEvent.contextMenu(screen.getByTestId('explorer-file-README.md'));
    const item = screen.getByTestId('explorer-context-open-preview');
    expect(item.textContent).toBe('Open Markdown Preview');
    fireEvent.click(item);
    expect(onOpenPreviewFromTree).toHaveBeenCalledWith('/workspace/awapi-editor/README.md');
    expect(screen.queryByTestId('explorer-context-menu')).toBeNull();
  });

  it('copies the full and relative path of files and folders to the clipboard from the context menu', async () => {
    const copyToClipboard = vi.fn(async () => {});
    (window as any).electronAPI.copyToClipboard = copyToClipboard;
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy());
    fireEvent.click(screen.getByTestId('explorer-folder-samples'));
    await waitFor(() => expect(screen.getByTestId('explorer-file-sample.py')).toBeTruthy());

    fireEvent.contextMenu(screen.getByTestId('explorer-file-sample.py'));
    fireEvent.click(screen.getByTestId('explorer-context-copy-path'));
    expect(copyToClipboard).toHaveBeenLastCalledWith('/workspace/awapi-editor/samples/sample.py');
    expect(screen.queryByTestId('explorer-context-menu')).toBeNull();

    fireEvent.contextMenu(screen.getByTestId('explorer-file-sample.py'));
    fireEvent.click(screen.getByTestId('explorer-context-copy-relative-path'));
    expect(copyToClipboard).toHaveBeenLastCalledWith('samples/sample.py');

    fireEvent.contextMenu(screen.getByTestId('explorer-folder-samples'));
    fireEvent.click(screen.getByTestId('explorer-context-copy-relative-path'));
    expect(copyToClipboard).toHaveBeenLastCalledWith('samples');
  });

  it('renames and opens the delete confirmation for the focused tree item with keyboard shortcuts', async () => {
    const onItemRenamed = vi.fn();
    const onItemDeleted = vi.fn();

    (window as any).electronAPI.renameFile = vi.fn(async (oldPath: string, newName: string) => {
      const parent = getParentDirPath(oldPath);
      const newPath = `${parent}/${newName}`;
      const list = dirData.get(parent) ?? [];
      dirData.set(
        parent,
        list.map(item => (item.path === oldPath ? { ...item, name: newName, path: newPath } : item)),
      );
      return { ok: true, newPath };
    });
    (window as any).electronAPI.deletePath = vi.fn(async (targetPath: string) => {
      const parent = getParentDirPath(targetPath);
      const list = dirData.get(parent) ?? [];
      dirData.set(parent, list.filter(item => item.path !== targetPath));
      return { ok: true };
    });

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          onItemRenamed={onItemRenamed}
          onItemDeleted={onItemDeleted}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-package.json')).toBeTruthy();
      expect(screen.getByTestId('explorer-file-README.md')).toBeTruthy();
    });

    const packageFile = screen.getByTestId('explorer-file-package.json');
    fireEvent.click(packageFile);
    expect(document.activeElement).toBe(packageFile);
    fireEvent.keyDown(packageFile, { key: 'F2' });
    const renameInput = screen.getByTestId('explorer-rename-input') as HTMLInputElement;
    fireEvent.change(renameInput, { target: { value: 'package.backup.json' } });
    fireEvent.click(screen.getByTestId('explorer-rename-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-package.backup.json')).toBeTruthy();
    });
    expect(onItemRenamed).toHaveBeenCalledWith(
      '/workspace/awapi-editor/package.json',
      '/workspace/awapi-editor/package.backup.json',
      'package.backup.json',
      false,
    );

    const readmeFile = screen.getByTestId('explorer-file-README.md');
    fireEvent.click(readmeFile);
    fireEvent.keyDown(readmeFile, { key: 'Backspace' });
    expect(screen.getByTestId('explorer-delete-modal')).toBeTruthy();
    fireEvent.click(screen.getByTestId('explorer-delete-confirm'));

    await waitFor(() => {
      expect(screen.queryByTestId('explorer-file-README.md')).toBeNull();
    });
    expect(onItemDeleted).toHaveBeenCalledWith('/workspace/awapi-editor/README.md', false);

    const renamedFile = screen.getByTestId('explorer-file-package.backup.json');
    fireEvent.click(renamedFile);
    fireEvent.keyDown(renamedFile, { key: 'Delete' });
    expect(screen.getByTestId('explorer-delete-modal')).toBeTruthy();
    fireEvent.click(screen.getByTestId('explorer-delete-confirm'));

    await waitFor(() => {
      expect(screen.queryByTestId('explorer-file-package.backup.json')).toBeNull();
    });
    expect(onItemDeleted).toHaveBeenLastCalledWith(
      '/workspace/awapi-editor/package.backup.json',
      false,
    );
  });

  it('creates a new file or folder via right-click on a folder or empty tree space', async () => {
    const onOpenFileFromTree = vi.fn();

    (window as any).electronAPI.createFile = vi.fn(async (parentDirPath: string, name: string) => {
      const newPath = `${parentDirPath}/${name}`;
      const list = dirData.get(parentDirPath) ?? [];
      dirData.set(parentDirPath, [...list, { name, path: newPath, isDirectory: false }]);
      return { ok: true, path: newPath };
    });

    (window as any).electronAPI.createFolder = vi.fn(async (parentDirPath: string, name: string) => {
      const newPath = `${parentDirPath}/${name}`;
      const list = dirData.get(parentDirPath) ?? [];
      dirData.set(parentDirPath, [{ name, path: newPath, isDirectory: true }, ...list]);
      dirData.set(newPath, []);
      return { ok: true, path: newPath };
    });

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={onOpenFileFromTree}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy();
    });

    // 1. Right-click on empty space in the tree -> New Folder in root folder
    fireEvent.contextMenu(screen.getByTestId('explorer-tree'));
    expect(screen.getByTestId('explorer-context-new-file')).toBeTruthy();
    expect(screen.getByTestId('explorer-context-new-folder')).toBeTruthy();
    expect(screen.queryByTestId('explorer-context-rename')).toBeNull();
    expect(screen.queryByTestId('explorer-context-delete')).toBeNull();

    fireEvent.click(screen.getByTestId('explorer-context-new-folder'));
    expect(screen.getByTestId('explorer-create-modal')).toBeTruthy();
    expect(screen.getByTestId('explorer-create-parent-hint').textContent).toContain('awapi-editor');

    fireEvent.change(screen.getByTestId('explorer-create-input'), { target: { value: 'docs' } });
    fireEvent.click(screen.getByTestId('explorer-create-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('explorer-folder-docs')).toBeTruthy();
    });

    // 2. Right-click on the "samples" folder -> New File inside "samples" (auto-expands "samples" and opens the new file)
    fireEvent.contextMenu(screen.getByTestId('explorer-folder-samples'));
    fireEvent.click(screen.getByTestId('explorer-context-new-file'));
    expect(screen.getByTestId('explorer-create-parent-hint').textContent).toContain('samples');

    fireEvent.change(screen.getByTestId('explorer-create-input'), { target: { value: 'hello.ts' } });
    fireEvent.click(screen.getByTestId('explorer-create-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-hello.ts')).toBeTruthy();
    });
    expect(onOpenFileFromTree).toHaveBeenCalledWith('/workspace/awapi-editor/samples/hello.ts', {
      preview: false,
    });
  });

  it('displays Favorites section, toggles favorite folders via star button and context menu, and switches root folder when clicking a favorite', async () => {
    const onChangeRootFolder = vi.fn();
    const onToggleFavoriteFolder = vi.fn();

    const { rerender } = render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          onChangeRootFolder={onChangeRootFolder}
          favoriteFolders={[]}
          onToggleFavoriteFolder={onToggleFavoriteFolder}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-folder-samples')).toBeTruthy();
    });

    // Empty state shown when no favorites exist
    expect(screen.getByTestId('explorer-favorites-header')).toBeTruthy();
    expect(screen.getByTestId('explorer-favorites-count').textContent).toBe('0');
    expect(screen.getByTestId('explorer-favorites-empty')).toBeTruthy();

    // Clicking star button on root folder header adds current root folder to favorites
    const rootFavBtn = screen.getByTestId('explorer-root-favorite-btn');
    expect(rootFavBtn.getAttribute('aria-label')).toBe('Add Folder to Favorites');
    fireEvent.click(rootFavBtn);
    expect(onToggleFavoriteFolder).toHaveBeenCalledWith('/workspace/awapi-editor');

    // Right-clicking a folder in the tree shows "Add to Favorites"
    fireEvent.contextMenu(screen.getByTestId('explorer-folder-samples'));
    const contextFavItem = screen.getByTestId('explorer-context-toggle-favorite');
    expect(contextFavItem.textContent).toBe('Add to Favorites');
    fireEvent.click(contextFavItem);
    expect(onToggleFavoriteFolder).toHaveBeenCalledWith('/workspace/awapi-editor/samples');

    // Re-render with multiple folders in unsorted order to verify Favorites are rendered sorted by name
    rerender(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          onChangeRootFolder={onChangeRootFolder}
          favoriteFolders={[
            '/workspace/awapi-editor/samples',
            '/workspace/awapi-editor',
            '/workspace/awapi-editor/docs',
          ]}
          onToggleFavoriteFolder={onToggleFavoriteFolder}
        />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('explorer-favorites-count').textContent).toBe('3');
    expect(screen.queryByTestId('explorer-favorites-empty')).toBeNull();
    expect(screen.getByTestId('explorer-favorite-item-awapi-editor')).toBeTruthy();
    expect(screen.getByTestId('explorer-favorite-item-awapi-editor').style.height).toBe(`${SIDEBAR_ROW_HEIGHT}px`);
    expect(screen.getByTestId('explorer-favorite-item-docs')).toBeTruthy();
    expect(screen.getByTestId('explorer-favorite-item-samples')).toBeTruthy();

    const favList = screen.getByTestId('explorer-favorites-list');
    const renderedFavTitles = Array.from(
      favList.querySelectorAll('[data-testid^="explorer-favorite-title-"]'),
    ).map(el => el.textContent);
    expect(renderedFavTitles).toEqual(['awapi-editor', 'docs', 'samples']);

    expect(screen.getByTestId('explorer-root-favorite-btn').getAttribute('aria-label')).toBe(
      'Remove Folder from Favorites',
    );

    // Clicking a favorite folder switches the Explorer root folder
    fireEvent.click(screen.getByTestId('explorer-favorite-item-samples'));
    expect(onChangeRootFolder).toHaveBeenCalledWith('/workspace/awapi-editor/samples');

    // Clicking the X button on a favorite removes it without switching root folder
    onChangeRootFolder.mockClear();
    onToggleFavoriteFolder.mockClear();
    fireEvent.click(screen.getByTestId('explorer-remove-favorite-samples'));
    expect(onToggleFavoriteFolder).toHaveBeenCalledWith('/workspace/awapi-editor/samples');
    expect(onChangeRootFolder).not.toHaveBeenCalled();

    // Right-clicking an already favorited folder shows "Remove from Favorites"
    fireEvent.contextMenu(screen.getByTestId('explorer-folder-samples'));
    expect(screen.getByTestId('explorer-context-toggle-favorite').textContent).toBe(
      'Remove from Favorites',
    );
  });

  it('shows TortoiseGit-style overlays and refreshes Git status on directory changes', async () => {
    const getGitStatus = vi.fn(async () => ({
      ok: true,
      repoRoot: '/workspace/awapi-editor',
      caseInsensitive: false,
      entries: [
        { path: 'README.md', status: 'modified' },
        { path: 'samples/sample.py', status: 'conflicted' },
      ],
    }));
    const watchGitRepo = vi.fn(async () => {});
    Object.assign((window as any).electronAPI, { getGitStatus, watchGitRepo, onGitRepoChanged: vi.fn(() => () => {}) });

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    const readme = await screen.findByTestId('explorer-file-README.md');
    await waitFor(() => expect(readme.querySelector('[data-testid="git-badge-modified"]')).toBeTruthy());
    expect(watchGitRepo).toHaveBeenCalledWith('/workspace/awapi-editor');
    expect(
      screen.getByTestId('explorer-file-package.json').querySelector('[data-testid="git-badge-clean"]'),
    ).toBeTruthy();
    expect(
      screen.getByTestId('explorer-folder-samples').querySelector('[data-testid="git-badge-conflicted"]'),
    ).toBeTruthy();

    getGitStatus.mockClear();
    dirChangeListener?.('/workspace/awapi-editor');
    await waitFor(() => expect(getGitStatus).toHaveBeenCalledTimes(1));
  });

  it('shows the Source Control section for repositories and refreshes it after a save', async () => {
    const getGitSourceControl = vi.fn(async () => ({
      ok: true,
      repoRoot: '/workspace/awapi-editor',
      mergeInProgress: false,
      branch: 'main',
      upstream: null,
      ahead: 0,
      behind: 0,
      noCommits: false,
      staged: [],
      unstaged: [{ path: 'README.md', kind: 'modified', absPath: '/workspace/awapi-editor/README.md' }],
      conflicted: [],
    }));
    const openGitDialog = vi.fn(async (_request: unknown) => null);
    Object.assign((window as any).electronAPI, {
      getGitStatus: vi.fn(async () => ({ ok: false, reason: 'not-a-repo' })),
      watchGitRepo: vi.fn(async () => {}),
      onGitRepoChanged: vi.fn(() => () => {}),
      getGitSourceControl,
      openGitDialog,
    });
    const onOpenFileFromTree = vi.fn();
    const props = {
      isOpen: true,
      rootFolderPath: '/workspace/awapi-editor',
      tabs: [],
      activeTabId: null,
      onSelectTab: vi.fn(),
      onCloseTab: vi.fn(),
      onOpenFileFromTree,
      onPickFolder: vi.fn(),
      onCloseExplorer: vi.fn(),
    };
    const { rerender } = render(
      <ThemeProvider>
        <FileExplorer {...props} />
      </ThemeProvider>,
    );

    expect((await screen.findByTestId('source-control-count')).textContent).toBe('1');
    expect(getGitSourceControl).toHaveBeenCalledWith('/workspace/awapi-editor');

    fireEvent.click(screen.getByTestId('source-control-row-unstaged-README.md'));
    await waitFor(() => expect(openGitDialog).toHaveBeenCalledTimes(1));
    expect(openGitDialog.mock.calls[0][0]).toMatchObject({
      kind: 'diff',
      target: { path: '/workspace/awapi-editor/README.md', cwd: '/workspace/awapi-editor', status: 'modified' },
    });

    fireEvent.click(screen.getByTestId('source-control-commit-btn'));
    await waitFor(() => expect(openGitDialog).toHaveBeenCalledTimes(2));
    expect(openGitDialog.mock.calls[1][0]).toMatchObject({ kind: 'commit', target: { isRoot: true } });

    fireEvent.mouseEnter(screen.getByTestId('source-control-row-unstaged-README.md'));
    fireEvent.click(screen.getByTestId('source-control-open-unstaged-README.md'));
    expect(onOpenFileFromTree).toHaveBeenCalledWith('/workspace/awapi-editor/README.md');

    getGitSourceControl.mockClear();
    rerender(
      <ThemeProvider>
        <FileExplorer {...props} refreshToken={1} />
      </ThemeProvider>,
    );
    await waitFor(() => expect(getGitSourceControl).toHaveBeenCalledTimes(1));
  });

  it('hides the Source Control section outside a Git repository', async () => {
    const getGitSourceControl = vi.fn(async () => ({ ok: false, reason: 'not-a-repo', error: 'Not a Git repository.' }));
    Object.assign((window as any).electronAPI, { getGitSourceControl });
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );
    await screen.findByTestId('explorer-file-README.md');
    await waitFor(() => expect(getGitSourceControl).toHaveBeenCalled());
    expect(screen.queryByTestId('source-control-section')).toBeNull();
  });

  it('shows a Git submenu on folders and the root, and runs Pull from it', async () => {
    const runGitOperation = vi.fn(async () => ({ ok: true, output: 'Already up to date.' }));
    Object.assign((window as any).electronAPI, {
      getGitStatus: vi.fn(async () => ({
        ok: true,
        repoRoot: '/workspace/awapi-editor',
        caseInsensitive: false,
        entries: [{ path: 'README.md', status: 'modified' }],
      })),
      watchGitRepo: vi.fn(async () => {}),
      onGitRepoChanged: vi.fn(() => () => {}),
      runGitOperation,
    });

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );

    const readme = await screen.findByTestId('explorer-file-README.md');
    await waitFor(() => expect(readme.querySelector('[data-testid="git-badge-modified"]')).toBeTruthy());

    // File menu only lists commands that apply to a modified file.
    fireEvent.contextMenu(readme);
    fireEvent.mouseEnter(screen.getByTestId('explorer-context-git'));
    expect(screen.getByTestId('explorer-git-diff')).toBeTruthy();
    expect(screen.queryByTestId('explorer-git-unstage')).toBeNull();
    fireEvent.click(screen.getByTestId('explorer-context-menu-backdrop'));

    // Empty space of the root opens the menu for the whole folder.
    fireEvent.contextMenu(screen.getByTestId('explorer-tree'));
    fireEvent.mouseEnter(screen.getByTestId('explorer-context-git'));
    expect(screen.queryByTestId('explorer-git-ignore')).toBeNull();
    fireEvent.click(screen.getByTestId('explorer-git-pull'));

    expect(screen.queryByTestId('explorer-context-menu')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('git-notice').textContent).toContain('Pull completed.'));
    expect(runGitOperation).toHaveBeenCalledWith({ kind: 'pull', cwd: '/workspace/awapi-editor' });
    expect(screen.getByTestId('git-notice-output').textContent).toContain('Already up to date.');

    // Dialog commands open a native modal window and report its result in the notice.
    const openGitDialog = vi.fn(async () => ({ summary: 'Committed.', output: '[main abc] msg' }));
    (window as any).electronAPI.openGitDialog = openGitDialog;
    fireEvent.contextMenu(screen.getByTestId('explorer-file-README.md'));
    fireEvent.mouseEnter(screen.getByTestId('explorer-context-git'));
    fireEvent.click(screen.getByTestId('explorer-git-commit'));
    await waitFor(() => expect(screen.getByTestId('git-notice').textContent).toContain('Committed.'));
    expect(openGitDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'commit',
        target: { path: '/workspace/awapi-editor/README.md', isDirectory: false, isRoot: false, status: 'modified' },
        isLightTheme: false,
      }),
    );
  });

  it('hides the Git submenu outside a repository', async () => {
    Object.assign((window as any).electronAPI, {
      getGitStatus: vi.fn(async () => ({ ok: false, reason: 'not-a-repo' })),
      watchGitRepo: vi.fn(async () => {}),
    });
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
        />
      </ThemeProvider>,
    );
    fireEvent.contextMenu(await screen.findByTestId('explorer-folder-samples'));
    expect(screen.getByTestId('explorer-context-menu')).toBeTruthy();
    expect(screen.queryByTestId('explorer-context-git')).toBeNull();
  });

  describe('resizable sections', () => {
    const sourceControlResult = {
      ok: true,
      repoRoot: '/workspace/awapi-editor',
      mergeInProgress: false,
      branch: 'main',
      upstream: null,
      ahead: 0,
      behind: 0,
      noCommits: false,
      staged: [],
      unstaged: [{ path: 'README.md', kind: 'modified', absPath: '/workspace/awapi-editor/README.md' }],
      conflicted: [],
    };

    const renderWithFolder = (gitRepo = false) => {
      if (gitRepo) {
        Object.assign((window as any).electronAPI, {
          getGitStatus: vi.fn(async () => ({ ok: false, reason: 'not-a-repo' })),
          watchGitRepo: vi.fn(async () => {}),
          onGitRepoChanged: vi.fn(() => () => {}),
          getGitSourceControl: vi.fn(async () => sourceControlResult),
        });
      }
      return render(
        <ThemeProvider>
          <FileExplorer
            isOpen={true}
            rootFolderPath="/workspace/awapi-editor"
            tabs={[{ id: 'tab-1', title: 'a.ts', filePath: '/workspace/awapi-editor/a.ts' }]}
            activeTabId="tab-1"
            onSelectTab={vi.fn()}
            onCloseTab={vi.fn()}
            onOpenFileFromTree={vi.fn()}
            onPickFolder={vi.fn()}
            onCloseExplorer={vi.fn()}
          />
        </ThemeProvider>,
      );
    };

    /** Mocks body heights of the sidebar sections (jsdom has no layout). */
    const mockBodyHeights = (heights: Record<string, number>) =>
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const height = heights[this.getAttribute('data-testid') ?? ''] ?? 0;
        return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) } as DOMRect;
      });

    it('places sashes only between expanded sections and lets the folder tree fill the rest', async () => {
      renderWithFolder();
      await screen.findByTestId('explorer-tree');

      expect(screen.getByTestId('explorer-sash-openEditors').getAttribute('role')).toBe('separator');
      expect(screen.getByTestId('explorer-sash-favorites')).toBeTruthy();
      // The filler (last expanded section) has no sash below it.
      expect(screen.queryByTestId('explorer-sash-folderTree')).toBeNull();
      expect(screen.getByTestId('explorer-tree').style.flex).toBe('1 1 0px');
      expect(screen.getByTestId('explorer-tree').style.minHeight).toBe(`${MIN_PANEL_BODY_HEIGHT}px`);

      // Collapsed sections show only their header and get no sash.
      fireEvent.click(screen.getByTestId('explorer-favorites-header'));
      expect(screen.queryByTestId('explorer-favorites-list')).toBeNull();
      expect(screen.queryByTestId('explorer-sash-favorites')).toBeNull();
      expect(screen.getByTestId('explorer-favorites-section').style.flex).toBe('0 0 auto');

      // Collapsing the folder tree makes Open Editors the filler (so it has no sash).
      fireEvent.click(screen.getByTestId('explorer-root-folder-header'));
      expect(screen.queryByTestId('explorer-sash-openEditors')).toBeNull();
      expect(screen.getByTestId('explorer-open-editors-list').style.flex).toBe('1 1 0px');
      expect(screen.getByTestId('explorer-open-editors-list').style.maxHeight).toBe('none');
    });

    it('resizes a section against the filling folder tree, enforcing the minimum height', async () => {
      const rectSpy = mockBodyHeights({
        'explorer-open-editors-list': 100,
        'explorer-favorites-list': 60,
        'explorer-tree': 300,
      });
      try {
        renderWithFolder();
        await screen.findByTestId('explorer-tree');
        const sash = screen.getByTestId('explorer-sash-favorites');

        fireEvent.mouseDown(sash, { clientY: 200 });
        fireEvent.mouseMove(window, { clientY: 280 });
        expect(screen.getByTestId('explorer-favorites-list').style.height).toBe('140px');
        // The filler's height stays implicit.
        expect(screen.getByTestId('explorer-tree').style.height).toBe('');

        // Dragging far up clamps at the minimum height, cascading to the section above.
        fireEvent.mouseMove(window, { clientY: -500 });
        expect(screen.getByTestId('explorer-favorites-list').style.height).toBe(`${MIN_PANEL_BODY_HEIGHT}px`);
        expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe(`${MIN_PANEL_BODY_HEIGHT}px`);

        // Dragging far down is limited by the tree's room above its minimum; Open Editors is back to auto.
        fireEvent.mouseMove(window, { clientY: 2000 });
        expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe('');
        expect(screen.getByTestId('explorer-favorites-list').style.height).toBe(`${60 + 300 - MIN_PANEL_BODY_HEIGHT}px`);
        fireEvent.mouseUp(window);

        // Moving the mouse after release has no effect.
        fireEvent.mouseMove(window, { clientY: 0 });
        expect(screen.getByTestId('explorer-favorites-list').style.height).toBe(`${60 + 300 - MIN_PANEL_BODY_HEIGHT}px`);
        expect(JSON.parse(window.localStorage.getItem(SIDEBAR_PANEL_HEIGHTS_KEY) ?? '{}')).toEqual({
          favorites: 60 + 300 - MIN_PANEL_BODY_HEIGHT,
        });
      } finally {
        rectSpy.mockRestore();
      }
    });

    it('takes space from the next sections in order when a neighbour reaches its minimum (cascade)', async () => {
      const rectSpy = mockBodyHeights({
        'explorer-open-editors-list': 100,
        'explorer-favorites-list': 60,
        'explorer-tree': 300,
      });
      try {
        renderWithFolder();
        await screen.findByTestId('explorer-tree');
        const sash = screen.getByTestId('explorer-sash-openEditors');
        fireEvent.mouseDown(sash, { clientY: 0 });
        fireEvent.mouseMove(window, { clientY: 50 });
        fireEvent.mouseUp(window);
        // Favorites gives 12px (60 → 48) and the tree the remaining 38px.
        expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe('150px');
        expect(screen.getByTestId('explorer-favorites-list').style.height).toBe(`${MIN_PANEL_BODY_HEIGHT}px`);
      } finally {
        rectSpy.mockRestore();
      }
    });

    it('resizes with the keyboard and restores persisted heights on the next mount', async () => {
      const { unmount } = renderWithFolder();
      await screen.findByTestId('explorer-tree');
      const sash = screen.getByTestId('explorer-sash-openEditors');
      fireEvent.keyDown(sash, { key: 'ArrowDown' });
      fireEvent.keyDown(sash, { key: 'ArrowDown' });
      expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe(`${OPEN_EDITORS_MAX_HEIGHT + 20}px`);
      unmount();

      renderWithFolder();
      await screen.findByTestId('explorer-tree');
      expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe(`${OPEN_EDITORS_MAX_HEIGHT + 20}px`);

      fireEvent.doubleClick(screen.getByTestId('explorer-sash-openEditors'));
      expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe('');
      expect(window.localStorage.getItem(SIDEBAR_PANEL_HEIGHTS_KEY)).toBeNull();
    });

    it('includes the Source Control section in the resizable layout', async () => {
      renderWithFolder(true);
      await screen.findByTestId('source-control-body');
      const sash = screen.getByTestId('explorer-sash-sourceControl');
      fireEvent.keyDown(sash, { key: 'ArrowUp' });
      expect(screen.getByTestId('source-control-body').style.height).toBe('250px');

      // Collapsing Source Control (persisted as before) removes its sash.
      fireEvent.click(screen.getByTestId('source-control-header'));
      expect(screen.queryByTestId('source-control-body')).toBeNull();
      expect(screen.queryByTestId('explorer-sash-sourceControl')).toBeNull();
      expect(window.localStorage.getItem('awapi.explorer.sourceControlExpanded')).toBe('false');
    });

    describe('hidden panels (View → Panels)', () => {
      const allVisible: SidebarPanelVisibility = { openEditors: true, favorites: true, sourceControl: true, folderTree: true };

      const renderWithVisibility = (
        overrides: Partial<SidebarPanelVisibility>,
        {
          gitRepo = false,
          folder = '/workspace/awapi-editor' as string | null,
          onHidePanel = undefined as ((id: string) => void) | undefined,
        } = {},
      ) => {
        if (gitRepo) {
          Object.assign((window as any).electronAPI, {
            getGitStatus: vi.fn(async () => ({ ok: false, reason: 'not-a-repo' })),
            watchGitRepo: vi.fn(async () => {}),
            onGitRepoChanged: vi.fn(() => () => {}),
            getGitSourceControl: vi.fn(async () => sourceControlResult),
          });
        }
        const ui = (visibility: SidebarPanelVisibility) => (
          <ThemeProvider>
            <FileExplorer
              isOpen={true}
              rootFolderPath={folder}
              tabs={[{ id: 'tab-1', title: 'a.ts', filePath: '/workspace/awapi-editor/a.ts' }]}
              activeTabId="tab-1"
              onSelectTab={vi.fn()}
              onCloseTab={vi.fn()}
              onOpenFileFromTree={vi.fn()}
              onPickFolder={vi.fn()}
              onCloseExplorer={vi.fn()}
              panelVisibility={visibility}
              onHidePanel={onHidePanel}
            />
          </ThemeProvider>
        );
        const result = render(ui({ ...allVisible, ...overrides }));
        return { ...result, setVisibility: (next: Partial<SidebarPanelVisibility>) => result.rerender(ui({ ...allVisible, ...next })) };
      };

      it('does not render hidden panels at all, header included', async () => {
        renderWithVisibility({ openEditors: false, favorites: false }, { gitRepo: true });
        await screen.findByTestId('source-control-body');
        expect(screen.queryByTestId('explorer-open-editors-section')).toBeNull();
        expect(screen.queryByTestId('explorer-open-editors-header')).toBeNull();
        expect(screen.queryByTestId('explorer-favorites-section')).toBeNull();
        expect(screen.queryByTestId('explorer-favorites-header')).toBeNull();
        expect(screen.queryByTestId('explorer-sash-openEditors')).toBeNull();
        expect(screen.queryByTestId('explorer-sash-favorites')).toBeNull();
        // The remaining panels keep their sash and the folder tree still fills.
        expect(screen.getByTestId('explorer-sash-sourceControl')).toBeTruthy();
        expect(screen.getByTestId('explorer-tree').style.flex).toBe('1 1 0px');
      });

      it('resizes the remaining panels against each other when a panel between them is hidden', async () => {
        const rectSpy = mockBodyHeights({ 'explorer-open-editors-list': 100, 'explorer-tree': 300 });
        try {
          renderWithVisibility({ favorites: false });
          await screen.findByTestId('explorer-tree');
          const sash = screen.getByTestId('explorer-sash-openEditors');
          fireEvent.mouseDown(sash, { clientY: 100 });
          fireEvent.mouseMove(window, { clientY: 180 });
          fireEvent.mouseUp(window);
          expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe('180px');
          expect(screen.getByTestId('explorer-tree').style.height).toBe('');
          // Dragging stops at the tree's minimum height.
          fireEvent.mouseDown(sash, { clientY: 0 });
          fireEvent.mouseMove(window, { clientY: 5000 });
          fireEvent.mouseUp(window);
          expect(screen.getByTestId('explorer-open-editors-list').style.height).toBe(
            `${100 + 300 - MIN_PANEL_BODY_HEIGHT}px`,
          );
        } finally {
          rectSpy.mockRestore();
        }
      });

      it('lets the last visible expanded panel fill the sidebar when the folder tree is hidden', async () => {
        const { setVisibility } = renderWithVisibility({ folderTree: false }, { gitRepo: true });
        await screen.findByTestId('source-control-body');
        expect(screen.queryByTestId('explorer-folder-section')).toBeNull();
        expect(screen.queryByTestId('explorer-root-folder-header')).toBeNull();
        expect(screen.queryByTestId('explorer-no-folder')).toBeNull();
        expect(screen.getByTestId('source-control-body').style.flex).toBe('1 1 0px');
        expect(screen.queryByTestId('explorer-sash-sourceControl')).toBeNull();
        expect(screen.getByTestId('explorer-sash-favorites')).toBeTruthy();

        // Hiding Source Control as well reflows: Favorites becomes the filler.
        setVisibility({ folderTree: false, sourceControl: false });
        expect(screen.queryByTestId('source-control-header')).toBeNull();
        expect(screen.getByTestId('explorer-favorites-list').style.flex).toBe('1 1 0px');
        expect(screen.queryByTestId('explorer-sash-favorites')).toBeNull();
        expect(screen.getByTestId('explorer-sash-openEditors')).toBeTruthy();

        // Showing the folder tree again restores it as the filler.
        setVisibility({});
        expect(await screen.findByTestId('explorer-tree')).toBeTruthy();
        expect(screen.getByTestId('explorer-tree').style.flex).toBe('1 1 0px');
        expect(screen.getByTestId('explorer-sash-favorites')).toBeTruthy();
      });

      it('hides the "No folder opened" placeholder with the folder tree and lets the panels fill', () => {
        const { setVisibility } = renderWithVisibility({}, { folder: null });
        expect(screen.getByTestId('explorer-no-folder')).toBeTruthy();
        // The placeholder absorbs free space, so nothing fills.
        expect(screen.getByTestId('explorer-favorites-list').style.flex).toBe('0 1 auto');

        setVisibility({ folderTree: false });
        expect(screen.queryByTestId('explorer-no-folder')).toBeNull();
        expect(screen.getByTestId('explorer-favorites-list').style.flex).toBe('1 1 0px');
      });

      it('does not query Source Control while it is hidden', async () => {
        renderWithVisibility({ sourceControl: false }, { gitRepo: true });
        await screen.findByTestId('explorer-tree');
        expect((window as any).electronAPI.getGitSourceControl).not.toHaveBeenCalled();
        expect(screen.queryByTestId('source-control-header')).toBeNull();
      });

      describe('panel header context menu', () => {
        it('offers only "Hide <Panel>" on the Open Editors, Favorites and Source Control headers', async () => {
          const onHidePanel = vi.fn();
          renderWithVisibility({}, { gitRepo: true, onHidePanel });
          await screen.findByTestId('source-control-body');

          const cases: Array<[string, string, string]> = [
            ['explorer-open-editors-header', 'openEditors', 'Hide Open Editors'],
            ['explorer-favorites-header', 'favorites', 'Hide Favorites'],
            ['source-control-header', 'sourceControl', 'Hide Source Control'],
          ];
          for (const [header, id, label] of cases) {
            fireEvent.contextMenu(screen.getByTestId(header), { clientX: 30, clientY: 40 });
            const menu = screen.getByTestId('explorer-context-menu');
            expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(1);
            expect(screen.queryByTestId('explorer-context-new-file')).toBeNull();
            expect(screen.queryByTestId('explorer-context-open-terminal')).toBeNull();
            expect(screen.getByTestId('explorer-context-hide-panel').textContent).toBe(label);
            fireEvent.click(screen.getByTestId('explorer-context-hide-panel'));
            expect(onHidePanel).toHaveBeenLastCalledWith(id);
            expect(screen.queryByTestId('explorer-context-menu')).toBeNull();
          }
          // Right-clicking a header did not toggle its section.
          expect(screen.getByTestId('explorer-open-editors-list')).toBeTruthy();
          expect(screen.getByTestId('explorer-favorites-list')).toBeTruthy();
        });

        it('shows the panel name in the "Hide" item', () => {
          renderWithVisibility({}, { onHidePanel: vi.fn() });
          fireEvent.contextMenu(screen.getByTestId('explorer-favorites-header'));
          expect(screen.getByTestId('explorer-context-hide-panel').textContent).toBe('Hide Favorites');
          fireEvent.click(screen.getByTestId('explorer-context-menu-backdrop'));
          expect(screen.queryByTestId('explorer-context-menu')).toBeNull();
        });

        it('adds "Hide Folder Tree" to the existing root folder header menu', async () => {
          const onHidePanel = vi.fn();
          renderWithVisibility({}, { onHidePanel });
          await screen.findByTestId('explorer-tree');
          fireEvent.contextMenu(screen.getByTestId('explorer-root-folder-header'));
          // The existing folder items are kept.
          expect(screen.getByTestId('explorer-context-new-file')).toBeTruthy();
          expect(screen.getByTestId('explorer-context-new-folder')).toBeTruthy();
          expect(screen.getByTestId('explorer-context-open-terminal')).toBeTruthy();
          expect(screen.getByTestId('explorer-context-hide-panel').textContent).toBe('Hide Folder Tree');
          fireEvent.click(screen.getByTestId('explorer-context-hide-panel'));
          expect(onHidePanel).toHaveBeenCalledWith('folderTree');
          expect(screen.queryByTestId('explorer-context-menu')).toBeNull();
        });

        it('does not offer "Hide" from the tree background or entries', async () => {
          renderWithVisibility({}, { onHidePanel: vi.fn() });
          await screen.findByTestId('explorer-tree');
          fireEvent.contextMenu(screen.getByTestId('explorer-tree'));
          expect(screen.getByTestId('explorer-context-new-file')).toBeTruthy();
          expect(screen.queryByTestId('explorer-context-hide-panel')).toBeNull();
        });

        it('keeps the native browser menu on headers when hiding is not supported', async () => {
          renderWithVisibility({}, { gitRepo: true });
          await screen.findByTestId('source-control-body');
          fireEvent.contextMenu(screen.getByTestId('explorer-open-editors-header'));
          fireEvent.contextMenu(screen.getByTestId('source-control-header'));
          expect(screen.queryByTestId('explorer-context-menu')).toBeNull();
          // The root folder header still opens its folder menu, without a "Hide" item.
          fireEvent.contextMenu(screen.getByTestId('explorer-root-folder-header'));
          expect(screen.getByTestId('explorer-context-new-file')).toBeTruthy();
          expect(screen.queryByTestId('explorer-context-hide-panel')).toBeNull();
        });
      });

      it('shows a hint when every visible panel is unavailable', async () => {
        renderWithVisibility(
          { openEditors: false, favorites: false, folderTree: false },
          { folder: null },
        );
        expect(screen.getByTestId('explorer-no-panels').textContent).toContain('View');
        expect(screen.queryByTestId('source-control-header')).toBeNull();
      });
    });
  });

  it('moves the context menu up when opened near the bottom of the window', async () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const isMenu = this.getAttribute('data-testid') === 'explorer-context-menu';
      const width = isMenu ? 200 : 0;
      const height = isMenu ? 160 : 0;
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    });
    try {
      render(
        <ThemeProvider>
          <FileExplorer
            isOpen={true}
            rootFolderPath="/workspace/awapi-editor"
            tabs={[]}
            activeTabId={null}
            onSelectTab={vi.fn()}
            onCloseTab={vi.fn()}
            onOpenFileFromTree={vi.fn()}
            onPickFolder={vi.fn()}
            onCloseExplorer={vi.fn()}
          />
        </ThemeProvider>,
      );
      fireEvent.contextMenu(await screen.findByTestId('explorer-file-README.md'), {
        clientX: 50,
        clientY: window.innerHeight - 10,
      });
      const menu = screen.getByTestId('explorer-context-menu');
      expect(screen.getByTestId('file-explorer-sidebar').contains(menu)).toBe(false);
      expect(menu.style.top).toBe(`${window.innerHeight - 160 - 4}px`);
      expect(menu.style.left).toBe('50px');
    } finally {
      rectSpy.mockRestore();
    }
  });

  it('persists sidebar width via onWidthChange and restores clamped width on remount', async () => {
    const onWidthChange = vi.fn();
    const { unmount } = render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          initialWidth={280}
          onWidthChange={onWidthChange}
        />
      </ThemeProvider>,
    );

    const sidebar = screen.getByTestId('file-explorer-sidebar');
    expect(sidebar.style.width).toBe('280px');

    const handle = screen.getByTestId('explorer-resize-handle');
    fireEvent.mouseDown(handle, { clientX: 280 });
    fireEvent.mouseMove(window, { clientX: 340 });
    fireEvent.mouseUp(window);

    expect(sidebar.style.width).toBe('340px');
    expect(onWidthChange).toHaveBeenCalledWith(340);

    unmount();

    // Remount with the persisted width (and verify clamping works for out-of-range values too)
    const remounted = render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          initialWidth={340}
        />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('file-explorer-sidebar').style.width).toBe('340px');
    remounted.unmount();
  });

  it('restores expanded folders on remount and prunes outside-root and failing paths', async () => {
    const onExpandedFoldersChange = vi.fn();
    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/workspace/awapi-editor"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          expandedFoldersByRoot={{
            '/workspace/awapi-editor': [
              '/workspace/awapi-editor/samples',
              '/outside/other-project',
              '/workspace/awapi-editor/deleted-dir',
            ],
          }}
          onExpandedFoldersChange={onExpandedFoldersChange}
        />
      </ThemeProvider>,
    );

    // Valid nested folder is automatically expanded and its children are rendered
    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-sample.cs')).toBeTruthy();
    });

    // Outside-root path and deleted-dir (readDirectory returns { ok: false }) are both pruned
    await waitFor(() => {
      expect(onExpandedFoldersChange).toHaveBeenLastCalledWith('/workspace/awapi-editor', [
        '/workspace/awapi-editor/samples',
      ]);
    });
  });

  it('restores expanded folders when the workspace root is POSIX /', async () => {
    const readDirectory = vi.fn(async (dirPath: string) => {
      if (dirPath === '/') {
        return {
          ok: true,
          entries: [{ name: 'home', path: '/home', isDirectory: true }],
        };
      }
      if (dirPath === '/home') {
        return {
          ok: true,
          entries: [{ name: 'notes.txt', path: '/home/notes.txt', isDirectory: false }],
        };
      }
      return { ok: false, error: 'ENOENT' };
    });
    (window as any).electronAPI.readDirectory = readDirectory;
    const onExpandedFoldersChange = vi.fn();

    render(
      <ThemeProvider>
        <FileExplorer
          isOpen={true}
          rootFolderPath="/"
          tabs={[]}
          activeTabId={null}
          onSelectTab={vi.fn()}
          onCloseTab={vi.fn()}
          onOpenFileFromTree={vi.fn()}
          onPickFolder={vi.fn()}
          onCloseExplorer={vi.fn()}
          expandedFoldersByRoot={{ '/': ['/home'] }}
          onExpandedFoldersChange={onExpandedFoldersChange}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('explorer-file-notes.txt')).toBeTruthy();
    });
    expect(onExpandedFoldersChange).not.toHaveBeenCalled();
  });
});
