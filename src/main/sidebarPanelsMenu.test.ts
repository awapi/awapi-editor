import { describe, it, expect, vi } from 'vitest';
import {
  buildSidebarPanelsSubmenu,
  syncSidebarPanelMenuItems,
  SHOW_ALL_SIDEBAR_PANELS_MENU_ID,
  type SidebarPanelsMenu,
} from './sidebarPanelsMenu';
import {
  DEFAULT_SIDEBAR_PANEL_VISIBILITY,
  SIDEBAR_PANEL_IDS,
  sidebarPanelMenuItemId,
  type SidebarPanelVisibility,
} from '../shared/sidebarPanels';

const visibility = (overrides: Partial<SidebarPanelVisibility> = {}): SidebarPanelVisibility => ({
  ...DEFAULT_SIDEBAR_PANEL_VISIBILITY,
  ...overrides,
});

function createMenu(): SidebarPanelsMenu & { items: Map<string, { checked: boolean; enabled: boolean }> } {
  const items = new Map<string, { checked: boolean; enabled: boolean }>();
  for (const id of SIDEBAR_PANEL_IDS) items.set(sidebarPanelMenuItemId(id), { checked: true, enabled: true });
  items.set(SHOW_ALL_SIDEBAR_PANELS_MENU_ID, { checked: false, enabled: true });
  return { items, getMenuItemById: (id: string) => items.get(id) ?? null };
}

describe('sidebarPanelsMenu', () => {
  describe('buildSidebarPanelsSubmenu', () => {
    it('creates one checkbox per panel reflecting visibility, then Show All', () => {
      const items = buildSidebarPanelsSubmenu(visibility({ favorites: false }), { onToggle: vi.fn(), onShowAll: vi.fn() });
      expect(items.map(i => i.label ?? i.type)).toEqual([
        'Open Editors',
        'Favorites',
        'Source Control',
        'Folder Tree',
        'separator',
        'Show All Panels',
      ]);
      const checkboxes = items.slice(0, 4);
      expect(checkboxes.every(i => i.type === 'checkbox')).toBe(true);
      expect(checkboxes.map(i => i.checked)).toEqual([true, false, true, true]);
      expect(checkboxes.map(i => i.id)).toEqual(SIDEBAR_PANEL_IDS.map(sidebarPanelMenuItemId));
      expect(items[5].id).toBe(SHOW_ALL_SIDEBAR_PANELS_MENU_ID);
      expect(items[5].enabled).toBe(true);
    });

    it('disables Show All Panels when every panel is already visible', () => {
      const items = buildSidebarPanelsSubmenu(visibility(), { onToggle: vi.fn(), onShowAll: vi.fn() });
      expect(items[5].enabled).toBe(false);
    });

    it('routes clicks to the matching action', () => {
      const onToggle = vi.fn();
      const onShowAll = vi.fn();
      const items = buildSidebarPanelsSubmenu(visibility({ folderTree: false }), { onToggle, onShowAll });
      const click = (index: number) =>
        (items[index].click as unknown as () => void)();
      click(2);
      expect(onToggle).toHaveBeenCalledWith('sourceControl');
      click(3);
      expect(onToggle).toHaveBeenLastCalledWith('folderTree');
      click(5);
      expect(onShowAll).toHaveBeenCalledTimes(1);
    });
  });

  describe('syncSidebarPanelMenuItems', () => {
    it('updates checkmarks and the Show All enabled state in place', () => {
      const menu = createMenu();
      syncSidebarPanelMenuItems(menu, visibility({ openEditors: false, sourceControl: false }));
      expect(menu.items.get(sidebarPanelMenuItemId('openEditors'))?.checked).toBe(false);
      expect(menu.items.get(sidebarPanelMenuItemId('favorites'))?.checked).toBe(true);
      expect(menu.items.get(sidebarPanelMenuItemId('sourceControl'))?.checked).toBe(false);
      expect(menu.items.get(sidebarPanelMenuItemId('folderTree'))?.checked).toBe(true);
      expect(menu.items.get(SHOW_ALL_SIDEBAR_PANELS_MENU_ID)?.enabled).toBe(true);

      syncSidebarPanelMenuItems(menu, visibility());
      expect(SIDEBAR_PANEL_IDS.every(id => menu.items.get(sidebarPanelMenuItemId(id))?.checked)).toBe(true);
      expect(menu.items.get(SHOW_ALL_SIDEBAR_PANELS_MENU_ID)?.enabled).toBe(false);
    });

    it('ignores a missing menu or missing items', () => {
      expect(() => syncSidebarPanelMenuItems(null, visibility())).not.toThrow();
      expect(() => syncSidebarPanelMenuItems({ getMenuItemById: () => null }, visibility())).not.toThrow();
    });
  });
});
