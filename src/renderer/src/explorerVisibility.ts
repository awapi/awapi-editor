import {
  DEFAULT_SIDEBAR_PANEL_VISIBILITY,
  isAnySidebarPanelVisible,
  setSidebarPanelVisible,
  toggleSidebarPanelVisibility,
  type SidebarPanelId,
  type SidebarPanelVisibility,
} from '../../shared/sidebarPanels';

/**
 * Main-window sidebar visibility: whether the File Explorer sidebar is open
 * (Cmd/Ctrl+B, persisted as `explorerVisible`) and which of its panels are shown
 * (View → Panels, persisted as `sidebarPanels`).
 *
 * The sidebar is rendered only when it is open AND at least one panel is
 * visible; hiding the last panel therefore hides the whole sidebar area.
 */
export interface ExplorerVisibilityState {
  explorerOpen: boolean;
  panels: SidebarPanelVisibility;
}

const allPanelsVisible = (): SidebarPanelVisibility => ({ ...DEFAULT_SIDEBAR_PANEL_VISIBILITY });

/** Whether the sidebar is actually rendered. */
export function isSidebarShown(state: ExplorerVisibilityState): boolean {
  return state.explorerOpen && isAnySidebarPanelVisible(state.panels);
}

/**
 * Toggle File Explorer (Cmd/Ctrl+B, menu, toolbar button). Showing the sidebar
 * while every panel is hidden restores all panels, so the toggle never "opens"
 * an invisible sidebar.
 */
export function toggleExplorer(state: ExplorerVisibilityState): ExplorerVisibilityState {
  if (isSidebarShown(state)) return { ...state, explorerOpen: false };
  return {
    explorerOpen: true,
    panels: isAnySidebarPanelVisible(state.panels) ? state.panels : allPanelsVisible(),
  };
}

/**
 * View → Panels → <panel>: flips one panel. Showing a panel also opens the
 * sidebar (so the user sees it); hiding one leaves the open flag alone.
 */
export function togglePanel(state: ExplorerVisibilityState, id: SidebarPanelId): ExplorerVisibilityState {
  const panels = toggleSidebarPanelVisibility(state.panels, id);
  return { explorerOpen: panels[id] ? true : state.explorerOpen, panels };
}

/**
 * Panel header context menu → "Hide <Panel>": hides one panel (a no-op when it is
 * already hidden). Hiding the last visible panel hides the sidebar area.
 */
export function hidePanel(state: ExplorerVisibilityState, id: SidebarPanelId): ExplorerVisibilityState {
  return { ...state, panels: setSidebarPanelVisible(state.panels, id, false) };
}

/** View → Panels → Show All Panels: every panel visible and the sidebar open. */
export function showAllPanels(): ExplorerVisibilityState {
  return { explorerOpen: true, panels: allPanelsVisible() };
}

/**
 * A folder was opened in the explorer (Open Folder…, CLI/OS argument, tab context
 * menu): make sure the folder tree is visible so the folder can be seen.
 */
export function revealFolderTree(panels: SidebarPanelVisibility): SidebarPanelVisibility {
  return setSidebarPanelVisible(panels, 'folderTree', true);
}
