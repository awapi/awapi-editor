import { describe, it, expect } from 'vitest';
import {
  isSidebarShown,
  toggleExplorer,
  togglePanel,
  hidePanel,
  showAllPanels,
  revealFolderTree,
  type ExplorerVisibilityState,
} from './explorerVisibility';
import { DEFAULT_SIDEBAR_PANEL_VISIBILITY, type SidebarPanelVisibility } from '../../shared/sidebarPanels';

const all = (): SidebarPanelVisibility => ({ ...DEFAULT_SIDEBAR_PANEL_VISIBILITY });
const none = (): SidebarPanelVisibility => ({ openEditors: false, favorites: false, sourceControl: false, folderTree: false });
const state = (explorerOpen: boolean, panels: SidebarPanelVisibility): ExplorerVisibilityState => ({ explorerOpen, panels });

describe('explorerVisibility', () => {
  it('shows the sidebar only when open and at least one panel is visible', () => {
    expect(isSidebarShown(state(true, all()))).toBe(true);
    expect(isSidebarShown(state(false, all()))).toBe(false);
    expect(isSidebarShown(state(true, none()))).toBe(false);
    expect(isSidebarShown(state(true, { ...none(), favorites: true }))).toBe(true);
  });

  describe('toggleExplorer', () => {
    it('closes a shown sidebar without touching panels', () => {
      const panels = { ...all(), favorites: false };
      expect(toggleExplorer(state(true, panels))).toEqual(state(false, panels));
    });

    it('opens a closed sidebar keeping the visible panels', () => {
      const panels = { ...none(), sourceControl: true };
      const next = toggleExplorer(state(false, panels));
      expect(next).toEqual(state(true, panels));
      expect(next.panels).toBe(panels);
    });

    it('restores every panel when showing the sidebar while all panels are hidden', () => {
      expect(toggleExplorer(state(true, none()))).toEqual(state(true, all()));
      expect(toggleExplorer(state(false, none()))).toEqual(state(true, all()));
    });
  });

  describe('togglePanel', () => {
    it('hides a panel and leaves the open flag alone', () => {
      expect(togglePanel(state(true, all()), 'favorites')).toEqual(state(true, { ...all(), favorites: false }));
      expect(togglePanel(state(false, all()), 'favorites')).toEqual(state(false, { ...all(), favorites: false }));
    });

    it('hiding the last visible panel hides the sidebar', () => {
      const next = togglePanel(state(true, { ...none(), folderTree: true }), 'folderTree');
      expect(next.panels).toEqual(none());
      expect(isSidebarShown(next)).toBe(false);
    });

    it('showing a panel also opens the sidebar', () => {
      expect(togglePanel(state(false, none()), 'openEditors')).toEqual(state(true, { ...none(), openEditors: true }));
    });
  });

  describe('hidePanel', () => {
    it('hides one panel, leaving the open flag and other panels alone', () => {
      expect(hidePanel(state(true, all()), 'openEditors')).toEqual(state(true, { ...all(), openEditors: false }));
      expect(hidePanel(state(false, all()), 'folderTree')).toEqual(state(false, { ...all(), folderTree: false }));
    });

    it('keeps an already-hidden panel hidden (never toggles it back on)', () => {
      const panels = { ...all(), favorites: false };
      expect(hidePanel(state(true, panels), 'favorites').panels).toBe(panels);
    });

    it('hiding the last visible panel hides the sidebar', () => {
      expect(isSidebarShown(hidePanel(state(true, { ...none(), sourceControl: true }), 'sourceControl'))).toBe(false);
    });
  });

  it('showAllPanels makes every panel visible and opens the sidebar', () => {
    expect(showAllPanels()).toEqual(state(true, all()));
    expect(showAllPanels().panels).not.toBe(DEFAULT_SIDEBAR_PANEL_VISIBILITY);
  });

  it('revealFolderTree makes only the folder tree visible', () => {
    expect(revealFolderTree(none())).toEqual({ ...none(), folderTree: true });
    const panels = all();
    expect(revealFolderTree(panels)).toBe(panels);
  });
});
