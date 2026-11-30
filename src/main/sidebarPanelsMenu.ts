import type { MenuItemConstructorOptions } from 'electron';
import {
  SIDEBAR_PANEL_IDS,
  SIDEBAR_PANEL_MENU_LABELS,
  areAllSidebarPanelsVisible,
  sidebarPanelMenuItemId,
  type SidebarPanelId,
  type SidebarPanelVisibility,
} from '../shared/sidebarPanels';

/**
 * View → Panels submenu of the main window's application menu: one checkbox per
 * left sidebar panel (checked = visible) plus "Show All Panels".
 *
 * The renderer owns the visibility state. Menu clicks only ask the renderer to
 * change it (`menu:toggleSidebarPanel` / `menu:showAllSidebarPanels`); the renderer
 * reports the resulting state back via `view:setSidebarPanelVisibility`, which is
 * what updates the checkmarks (see {@link syncSidebarPanelMenuItems}).
 */

/** Id of the View → Panels → Show All Panels item. */
export const SHOW_ALL_SIDEBAR_PANELS_MENU_ID = 'view-panels-show-all';

export interface SidebarPanelsMenuActions {
  /** Asks the renderer to flip one panel's visibility. */
  onToggle: (id: SidebarPanelId) => void;
  /** Asks the renderer to make every panel visible. */
  onShowAll: () => void;
}

/** Items of the View → Panels submenu reflecting `visibility`. */
export function buildSidebarPanelsSubmenu(
  visibility: SidebarPanelVisibility,
  actions: SidebarPanelsMenuActions,
): MenuItemConstructorOptions[] {
  return [
    ...SIDEBAR_PANEL_IDS.map((id): MenuItemConstructorOptions => ({
      id: sidebarPanelMenuItemId(id),
      label: SIDEBAR_PANEL_MENU_LABELS[id],
      type: 'checkbox',
      checked: visibility[id],
      click: () => actions.onToggle(id),
    })),
    { type: 'separator' },
    {
      id: SHOW_ALL_SIDEBAR_PANELS_MENU_ID,
      label: 'Show All Panels',
      enabled: !areAllSidebarPanelsVisible(visibility),
      click: () => actions.onShowAll(),
    },
  ];
}

export interface SidebarPanelsMenu {
  getMenuItemById: (id: string) => { checked: boolean; enabled: boolean } | null;
}

/**
 * Updates the View → Panels items of an already-built menu in place. Also used
 * right after a click to undo Electron's automatic checkbox flip until the
 * renderer confirms the new state.
 */
export function syncSidebarPanelMenuItems(
  menu: SidebarPanelsMenu | null | undefined,
  visibility: SidebarPanelVisibility,
): void {
  if (!menu) return;
  for (const id of SIDEBAR_PANEL_IDS) {
    const item = menu.getMenuItemById(sidebarPanelMenuItemId(id));
    if (item) item.checked = visibility[id];
  }
  const showAll = menu.getMenuItemById(SHOW_ALL_SIDEBAR_PANELS_MENU_ID);
  if (showAll) showAll.enabled = !areAllSidebarPanelsVisible(visibility);
}
