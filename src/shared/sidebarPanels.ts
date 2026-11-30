/**
 * Visibility of the main window's left sidebar panels (Open Editors, Favorites,
 * Source Control, Folder Tree), shared by Main (View → Panels menu checkmarks),
 * Preload (IPC payload type) and Renderer (what the File Explorer renders).
 *
 * A hidden panel is not rendered at all (header included); this is separate from
 * a panel's collapsed/expanded state. When every panel is hidden the sidebar
 * itself is not rendered.
 */

/** Left sidebar panels, in display order. */
export const SIDEBAR_PANEL_IDS = ['openEditors', 'favorites', 'sourceControl', 'folderTree'] as const;

export type SidebarPanelId = (typeof SIDEBAR_PANEL_IDS)[number];

/** Visible (true) / hidden (false) state of every sidebar panel. */
export type SidebarPanelVisibility = Record<SidebarPanelId, boolean>;

/** Labels used for the View → Panels menu items. */
export const SIDEBAR_PANEL_MENU_LABELS: Readonly<Record<SidebarPanelId, string>> = {
  openEditors: 'Open Editors',
  favorites: 'Favorites',
  sourceControl: 'Source Control',
  folderTree: 'Folder Tree',
};

/** Every panel visible (the default for new installs and unknown/missing values). */
export const DEFAULT_SIDEBAR_PANEL_VISIBILITY: Readonly<SidebarPanelVisibility> = Object.freeze({
  openEditors: true,
  favorites: true,
  sourceControl: true,
  folderTree: true,
});

export function isSidebarPanelId(value: unknown): value is SidebarPanelId {
  return typeof value === 'string' && (SIDEBAR_PANEL_IDS as readonly string[]).includes(value);
}

/**
 * Coerces untrusted input (persisted settings, IPC payloads) into a complete
 * visibility record. Missing or non-boolean entries default to visible.
 */
export function normalizeSidebarPanelVisibility(raw: unknown): SidebarPanelVisibility {
  const result: SidebarPanelVisibility = { ...DEFAULT_SIDEBAR_PANEL_VISIBILITY };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const record = raw as Record<string, unknown>;
  for (const id of SIDEBAR_PANEL_IDS) {
    if (typeof record[id] === 'boolean') result[id] = record[id] as boolean;
  }
  return result;
}

/** Returns `visibility` with one panel shown or hidden (the same object when unchanged). */
export function setSidebarPanelVisible(
  visibility: SidebarPanelVisibility,
  id: SidebarPanelId,
  visible: boolean,
): SidebarPanelVisibility {
  if (visibility[id] === visible) return visibility;
  return { ...visibility, [id]: visible };
}

/** Returns `visibility` with one panel's visibility flipped. */
export function toggleSidebarPanelVisibility(
  visibility: SidebarPanelVisibility,
  id: SidebarPanelId,
): SidebarPanelVisibility {
  return setSidebarPanelVisible(visibility, id, !visibility[id]);
}

/** True when at least one panel is visible (otherwise the sidebar is not rendered). */
export function isAnySidebarPanelVisible(visibility: SidebarPanelVisibility): boolean {
  return SIDEBAR_PANEL_IDS.some(id => visibility[id]);
}

/** True when every panel is visible. */
export function areAllSidebarPanelsVisible(visibility: SidebarPanelVisibility): boolean {
  return SIDEBAR_PANEL_IDS.every(id => visibility[id]);
}

export function areSidebarPanelVisibilitiesEqual(a: SidebarPanelVisibility, b: SidebarPanelVisibility): boolean {
  return SIDEBAR_PANEL_IDS.every(id => a[id] === b[id]);
}

/** Id of the View → Panels checkbox menu item for a panel. */
export function sidebarPanelMenuItemId(id: SidebarPanelId): string {
  return `view-panel-${id}`;
}
