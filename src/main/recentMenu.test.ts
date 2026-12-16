import { describe, it, expect, vi } from 'vitest';
import { buildOpenRecentSubmenu } from './recentMenu';

function makeActions() {
  return {
    onOpenFile: vi.fn(),
    onOpenFolder: vi.fn(),
    onClearFiles: vi.fn(),
    onClearFolders: vi.fn(),
  };
}

describe('buildOpenRecentSubmenu', () => {
  it('renders disabled placeholders and disabled clear items when both lists are empty', () => {
    const actions = makeActions();
    const items = buildOpenRecentSubmenu([], [], actions);

    expect(items.map(i => i.label ?? i.type)).toEqual([
      'No Recent Files',
      'separator',
      'No Recent Folders',
      'separator',
      'Clear Recent Files',
      'Clear Recent Folders',
    ]);
    expect(items[0].enabled).toBe(false);
    expect(items[2].enabled).toBe(false);
    expect(items[4].enabled).toBe(false);
    expect(items[5].enabled).toBe(false);
  });

  it('keeps files and folders in separate sections and wires click handlers independently', () => {
    const actions = makeActions();
    const items = buildOpenRecentSubmenu(
      ['/a/one.txt', '/a/two.txt'],
      ['/workspace/alpha', '/workspace/beta'],
      actions,
    );

    expect(items.map(i => i.label ?? i.type)).toEqual([
      '/a/one.txt',
      '/a/two.txt',
      'separator',
      '/workspace/alpha',
      '/workspace/beta',
      'separator',
      'Clear Recent Files',
      'Clear Recent Folders',
    ]);

    expect(items[6].enabled).toBe(true);
    expect(items[7].enabled).toBe(true);

    items[0].click?.({} as any, undefined, {} as any);
    items[3].click?.({} as any, undefined, {} as any);
    items[6].click?.({} as any, undefined, {} as any);
    items[7].click?.({} as any, undefined, {} as any);

    expect(actions.onOpenFile).toHaveBeenCalledWith('/a/one.txt');
    expect(actions.onOpenFolder).toHaveBeenCalledWith('/workspace/alpha');
    expect(actions.onClearFiles).toHaveBeenCalledTimes(1);
    expect(actions.onClearFolders).toHaveBeenCalledTimes(1);
  });

  it('enables only the non-empty section clear item when one list is empty', () => {
    const actions = makeActions();

    const filesOnly = buildOpenRecentSubmenu(['/a/one.txt'], [], actions);
    expect(filesOnly.find(i => i.label === 'No Recent Folders')?.enabled).toBe(false);
    expect(filesOnly.find(i => i.label === 'Clear Recent Files')?.enabled).toBe(true);
    expect(filesOnly.find(i => i.label === 'Clear Recent Folders')?.enabled).toBe(false);

    const foldersOnly = buildOpenRecentSubmenu([], ['/workspace/alpha'], actions);
    expect(foldersOnly.find(i => i.label === 'No Recent Files')?.enabled).toBe(false);
    expect(foldersOnly.find(i => i.label === 'Clear Recent Files')?.enabled).toBe(false);
    expect(foldersOnly.find(i => i.label === 'Clear Recent Folders')?.enabled).toBe(true);
  });
});
