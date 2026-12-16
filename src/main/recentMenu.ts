import type { MenuItemConstructorOptions } from 'electron';

export interface OpenRecentMenuActions {
  onOpenFile: (filePath: string) => void;
  onOpenFolder: (folderPath: string) => void;
  onClearFiles: () => void;
  onClearFolders: () => void;
}

/**
 * Builds the `File -> Open Recent` submenu with separate Files and Folders
 * sections and independent clear actions.
 */
export function buildOpenRecentSubmenu(
  recentFiles: readonly string[],
  recentFolders: readonly string[],
  actions: OpenRecentMenuActions,
): MenuItemConstructorOptions[] {
  const fileItems: MenuItemConstructorOptions[] =
    recentFiles.length === 0
      ? [{ label: 'No Recent Files', enabled: false }]
      : recentFiles.map(filePath => ({
          label: filePath,
          click: () => actions.onOpenFile(filePath),
        }));

  const folderItems: MenuItemConstructorOptions[] =
    recentFolders.length === 0
      ? [{ label: 'No Recent Folders', enabled: false }]
      : recentFolders.map(folderPath => ({
          label: folderPath,
          click: () => actions.onOpenFolder(folderPath),
        }));

  return [
    ...fileItems,
    { type: 'separator' },
    ...folderItems,
    { type: 'separator' },
    {
      label: 'Clear Recent Files',
      enabled: recentFiles.length > 0,
      click: () => actions.onClearFiles(),
    },
    {
      label: 'Clear Recent Folders',
      enabled: recentFolders.length > 0,
      click: () => actions.onClearFolders(),
    },
  ];
}
