import { describe, it, expect } from 'vitest';
import {
  SIDEBAR_PANEL_IDS,
  SIDEBAR_PANEL_MENU_LABELS,
  DEFAULT_SIDEBAR_PANEL_VISIBILITY,
  isSidebarPanelId,
  normalizeSidebarPanelVisibility,
  setSidebarPanelVisible,
  toggleSidebarPanelVisibility,
  isAnySidebarPanelVisible,
  areAllSidebarPanelsVisible,
  areSidebarPanelVisibilitiesEqual,
  sidebarPanelMenuItemId,
  type SidebarPanelVisibility,
} from './sidebarPanels';

const allHidden: SidebarPanelVisibility = {
  openEditors: false,
  favorites: false,
  sourceControl: false,
  folderTree: false,
};

describe('shared/sidebarPanels', () => {
  it('lists every panel in display order with a menu label', () => {
    expect(SIDEBAR_PANEL_IDS).toEqual(['openEditors', 'favorites', 'sourceControl', 'folderTree']);
    for (const id of SIDEBAR_PANEL_IDS) {
      expect(SIDEBAR_PANEL_MENU_LABELS[id]).toBeTruthy();
      expect(DEFAULT_SIDEBAR_PANEL_VISIBILITY[id]).toBe(true);
    }
  });

  it('recognises panel ids', () => {
    expect(isSidebarPanelId('favorites')).toBe(true);
    expect(isSidebarPanelId('folderTree')).toBe(true);
    expect(isSidebarPanelId('terminal')).toBe(false);
    expect(isSidebarPanelId(3)).toBe(false);
    expect(isSidebarPanelId(null)).toBe(false);
  });

  describe('normalizeSidebarPanelVisibility', () => {
    it('defaults to all visible for missing or invalid input', () => {
      for (const raw of [undefined, null, 'x', 5, [], [false]]) {
        expect(normalizeSidebarPanelVisibility(raw)).toEqual(DEFAULT_SIDEBAR_PANEL_VISIBILITY);
      }
    });

    it('keeps boolean entries, defaults the rest, and drops unknown keys', () => {
      expect(
        normalizeSidebarPanelVisibility({ favorites: false, sourceControl: 'no', bogus: false, folderTree: false }),
      ).toEqual({ openEditors: true, favorites: false, sourceControl: true, folderTree: false });
    });

    it('returns a fresh object (never the frozen default)', () => {
      const result = normalizeSidebarPanelVisibility(undefined);
      expect(result).not.toBe(DEFAULT_SIDEBAR_PANEL_VISIBILITY);
      result.favorites = false;
      expect(DEFAULT_SIDEBAR_PANEL_VISIBILITY.favorites).toBe(true);
    });
  });

  it('sets and toggles a single panel immutably', () => {
    const base = normalizeSidebarPanelVisibility(undefined);
    const hidden = setSidebarPanelVisible(base, 'favorites', false);
    expect(hidden).toEqual({ ...base, favorites: false });
    expect(base.favorites).toBe(true);
    expect(setSidebarPanelVisible(hidden, 'favorites', false)).toBe(hidden);
    expect(toggleSidebarPanelVisibility(hidden, 'favorites')).toEqual(base);
    expect(toggleSidebarPanelVisibility(base, 'sourceControl').sourceControl).toBe(false);
  });

  it('reports whether any / all panels are visible', () => {
    const base = normalizeSidebarPanelVisibility(undefined);
    expect(isAnySidebarPanelVisible(base)).toBe(true);
    expect(areAllSidebarPanelsVisible(base)).toBe(true);
    expect(isAnySidebarPanelVisible(allHidden)).toBe(false);
    expect(areAllSidebarPanelsVisible(allHidden)).toBe(false);
    const one = { ...allHidden, folderTree: true };
    expect(isAnySidebarPanelVisible(one)).toBe(true);
    expect(areAllSidebarPanelsVisible(one)).toBe(false);
  });

  it('compares visibilities by value', () => {
    expect(areSidebarPanelVisibilitiesEqual(allHidden, { ...allHidden })).toBe(true);
    expect(areSidebarPanelVisibilitiesEqual(allHidden, { ...allHidden, favorites: true })).toBe(false);
  });

  it('builds unique menu item ids', () => {
    const ids = SIDEBAR_PANEL_IDS.map(sidebarPanelMenuItemId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(sidebarPanelMenuItemId('openEditors')).toBe('view-panel-openEditors');
  });
});
