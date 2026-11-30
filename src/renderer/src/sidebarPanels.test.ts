import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  MAX_PANEL_BODY_HEIGHT,
  MIN_PANEL_BODY_HEIGHT,
  SIDEBAR_PANEL_HEIGHTS_KEY,
  SIDEBAR_ROW_HEIGHT,
  sidebarRowStyle,
  applySashDrag,
  clearPanelHeights,
  computePanelLayout,
  getPanelBodyStyle,
  getPanelMode,
  getPanelSectionStyle,
  getVisiblePanelStates,
  loadPanelHeights,
  shouldFillLastPanel,
  resizeAtSash,
  sanitizePanelHeights,
  savePanelHeights,
  type SidebarPanelState,
  type SidebarPanelVisibility,
} from './sidebarPanels';

const MIN = MIN_PANEL_BODY_HEIGHT;

describe('computePanelLayout', () => {
  const all: SidebarPanelState[] = [
    { id: 'openEditors', expanded: true },
    { id: 'favorites', expanded: true },
    { id: 'sourceControl', expanded: true },
    { id: 'folderTree', expanded: true },
  ];

  it('makes the last expanded panel the filler and adds a sash below every other expanded panel', () => {
    expect(computePanelLayout(all, true)).toEqual({
      expandedIds: ['openEditors', 'favorites', 'sourceControl', 'folderTree'],
      fillerId: 'folderTree',
      sashes: [
        { above: 'openEditors', below: 'favorites' },
        { above: 'favorites', below: 'sourceControl' },
        { above: 'sourceControl', below: 'folderTree' },
      ],
    });
  });

  it('skips collapsed panels, pairing each sash with the next expanded panel', () => {
    const layout = computePanelLayout(
      [
        { id: 'openEditors', expanded: true },
        { id: 'favorites', expanded: false },
        { id: 'sourceControl', expanded: false },
        { id: 'folderTree', expanded: true },
      ],
      true,
    );
    expect(layout.fillerId).toBe('folderTree');
    expect(layout.sashes).toEqual([{ above: 'openEditors', below: 'folderTree' }]);
  });

  it('uses the last expanded panel as filler when the folder tree is collapsed', () => {
    const layout = computePanelLayout(
      [
        { id: 'openEditors', expanded: true },
        { id: 'favorites', expanded: true },
        { id: 'folderTree', expanded: false },
      ],
      true,
    );
    expect(layout.fillerId).toBe('favorites');
    expect(layout.sashes).toEqual([{ above: 'openEditors', below: 'favorites' }]);
  });

  it('has no filler without a folder, so the last expanded panel gets a sash with nothing below', () => {
    const layout = computePanelLayout(
      [
        { id: 'openEditors', expanded: true },
        { id: 'favorites', expanded: true },
      ],
      false,
    );
    expect(layout.fillerId).toBeNull();
    expect(layout.sashes).toEqual([
      { above: 'openEditors', below: 'favorites' },
      { above: 'favorites', below: null },
    ]);
  });

  it('returns no filler or sashes when every panel is collapsed', () => {
    expect(computePanelLayout(all.map(p => ({ ...p, expanded: false })), true)).toEqual({
      expandedIds: [],
      fillerId: null,
      sashes: [],
    });
  });
});

describe('getPanelMode', () => {
  it('maps expanded state and filler to a mode', () => {
    expect(getPanelMode('favorites', false, 'favorites')).toBe('collapsed');
    expect(getPanelMode('favorites', true, 'favorites')).toBe('fill');
    expect(getPanelMode('favorites', true, 'folderTree')).toBe('fixed');
    expect(getPanelMode('favorites', true, null)).toBe('fixed');
  });
});

describe('resizeAtSash', () => {
  it('moves space between the two neighbours (zero-sum)', () => {
    expect(resizeAtSash([100], [200], 30)).toEqual({ above: [130], below: [170] });
    expect(resizeAtSash([100], [200], -30)).toEqual({ above: [70], below: [230] });
  });

  it('never pushes a panel under the minimum height', () => {
    expect(resizeAtSash([100], [200], 500)).toEqual({ above: [100 + 200 - MIN], below: [MIN] });
    expect(resizeAtSash([100], [200], -500)).toEqual({ above: [MIN], below: [200 + 100 - MIN] });
  });

  it('cascades to farther panels once the nearest one reaches the minimum', () => {
    // Growing: below[0] gives 52, below[1] gives the remaining 48.
    expect(resizeAtSash([100], [100, 300], 100)).toEqual({ above: [200], below: [MIN, 252] });
    // Shrinking: above[0] gives 52, above[1] gives the remaining 18.
    expect(resizeAtSash([100, 150], [300], -70)).toEqual({ above: [MIN, 132], below: [370] });
  });

  it('leaves panels already smaller than the minimum untouched', () => {
    expect(resizeAtSash([100], [30, 300], 40)).toEqual({ above: [140], below: [30, 260] });
  });

  it('caps the upper panel at the maximum height', () => {
    expect(resizeAtSash([MAX_PANEL_BODY_HEIGHT - 10], [500], 100)).toEqual({
      above: [MAX_PANEL_BODY_HEIGHT],
      below: [490],
    });
  });

  it('only resizes the upper panel when nothing is below it', () => {
    expect(resizeAtSash([100], [], 50)).toEqual({ above: [150], below: [] });
    expect(resizeAtSash([100], [], -500)).toEqual({ above: [MIN], below: [] });
    expect(resizeAtSash([100], [], 5000)).toEqual({ above: [MAX_PANEL_BODY_HEIGHT], below: [] });
  });

  it('rounds fractional measured sizes and handles no-op drags', () => {
    expect(resizeAtSash([100.4], [200.6], 0)).toEqual({ above: [100], below: [201] });
    expect(resizeAtSash([], [200], 10)).toEqual({ above: [], below: [200] });
  });
});

describe('applySashDrag', () => {
  const layout = { expandedIds: ['openEditors', 'favorites', 'folderTree'] as const, fillerId: 'folderTree' as const };
  const ids = { expandedIds: [...layout.expandedIds], fillerId: layout.fillerId };

  it('stores the changed panels but never the filler', () => {
    expect(applySashDrag({}, ids, 'favorites', [100, 60, 300], 40)).toEqual({ favorites: 100 });
  });

  it('stores both fixed neighbours when the lower one is not the filler', () => {
    expect(applySashDrag({}, ids, 'openEditors', [100, 160, 300], 40)).toEqual({ openEditors: 140, favorites: 120 });
  });

  it('is computed from the drag-start snapshot, dropping panels that returned to their start size', () => {
    expect(applySashDrag({ favorites: 90 }, ids, 'favorites', [100, 90, 300], 0)).toEqual({ favorites: 90 });
    expect(applySashDrag({}, ids, 'favorites', [100, 60, 300], 0)).toEqual({});
  });

  it('ignores unknown sashes and mismatched sizes', () => {
    const start = { openEditors: 120 };
    expect(applySashDrag(start, ids, 'sourceControl', [100, 60, 300], 40)).toBe(start);
    expect(applySashDrag(start, ids, 'openEditors', [100, 60], 40)).toBe(start);
  });
});

describe('panel height persistence', () => {
  beforeEach(() => window.localStorage.clear());

  it('sanitizes stored heights', () => {
    expect(sanitizePanelHeights(null)).toEqual({});
    expect(sanitizePanelHeights([1, 2])).toEqual({});
    expect(
      sanitizePanelHeights({ openEditors: 10, favorites: 99999, sourceControl: 120.6, folderTree: 'x', bogus: 100 }),
    ).toEqual({ openEditors: MIN, favorites: MAX_PANEL_BODY_HEIGHT, sourceControl: 121 });
    expect(sanitizePanelHeights({ openEditors: -5, favorites: Number.NaN })).toEqual({});
  });

  it('round-trips heights through localStorage and removes the key when empty', () => {
    savePanelHeights({ openEditors: 200, favorites: 90 });
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_PANEL_HEIGHTS_KEY) ?? '')).toEqual({ openEditors: 200, favorites: 90 });
    expect(loadPanelHeights()).toEqual({ openEditors: 200, favorites: 90 });

    savePanelHeights({});
    expect(window.localStorage.getItem(SIDEBAR_PANEL_HEIGHTS_KEY)).toBeNull();
    expect(loadPanelHeights()).toEqual({});
  });

  it('falls back to defaults on corrupt or unavailable storage', () => {
    window.localStorage.setItem(SIDEBAR_PANEL_HEIGHTS_KEY, '{not json');
    expect(loadPanelHeights()).toEqual({});

    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      expect(loadPanelHeights()).toEqual({});
      expect(() => savePanelHeights({ openEditors: 100 })).not.toThrow();
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
  });

  it('clears selected heights, returning the same object when nothing changes', () => {
    const heights = { openEditors: 100, favorites: 90 };
    expect(clearPanelHeights(heights, ['favorites'])).toEqual({ openEditors: 100 });
    expect(heights).toEqual({ openEditors: 100, favorites: 90 });
    expect(clearPanelHeights(heights, ['sourceControl'])).toBe(heights);
  });
});

describe('panel styles', () => {
  it('keeps collapsed sections at header height, lets fixed ones shrink and the filler grow', () => {
    expect(getPanelSectionStyle('collapsed')).toMatchObject({ flex: '0 0 auto' });
    expect(getPanelSectionStyle('fixed')).toMatchObject({ flex: '0 1 auto', minHeight: 0, overflow: 'hidden' });
    expect(getPanelSectionStyle('fill')).toMatchObject({ flex: '1 1 0px' });
  });

  it('scrolls bodies internally with dragged, auto or filling heights', () => {
    expect(getPanelBodyStyle('fixed', undefined, 180)).toMatchObject({ maxHeight: '180px', overflowY: 'auto' });
    expect(getPanelBodyStyle('fixed', undefined, 180).height).toBeUndefined();
    expect(getPanelBodyStyle('fixed', 240, 180)).toMatchObject({
      height: '240px',
      maxHeight: '240px',
      minHeight: `${MIN}px`,
      overflowY: 'auto',
      boxSizing: 'border-box',
    });
    expect(getPanelBodyStyle('fill', 240, 180)).toMatchObject({
      flex: '1 1 0px',
      minHeight: `${MIN}px`,
      maxHeight: 'none',
      overflowY: 'auto',
    });
    expect(getPanelBodyStyle('fill', 240, 180).height).toBeUndefined();
  });
});

describe('sidebarRowStyle', () => {
  it('gives every sidebar list row the same fixed, non-shrinking height', () => {
    expect(SIDEBAR_ROW_HEIGHT).toBe(25);
    expect(sidebarRowStyle).toEqual({ height: '25px', boxSizing: 'border-box', flexShrink: 0 });
  });
});

describe('getVisiblePanelStates', () => {
  const allVisible: SidebarPanelVisibility = { openEditors: true, favorites: true, sourceControl: true, folderTree: true };
  const expanded = { openEditors: true, favorites: false, sourceControl: true, folderTree: true };
  const ids = (states: SidebarPanelState[]) => states.map(s => s.id);

  it('includes every available panel in display order with its expanded state', () => {
    const states = getVisiblePanelStates({ visibility: allVisible, expanded, sourceControlAvailable: true, hasFolder: true });
    expect(states).toEqual([
      { id: 'openEditors', expanded: true },
      { id: 'favorites', expanded: false },
      { id: 'sourceControl', expanded: true },
      { id: 'folderTree', expanded: true },
    ]);
  });

  it('omits hidden panels', () => {
    const states = getVisiblePanelStates({
      visibility: { ...allVisible, openEditors: false, sourceControl: false },
      expanded,
      sourceControlAvailable: true,
      hasFolder: true,
    });
    expect(ids(states)).toEqual(['favorites', 'folderTree']);
  });

  it('omits Source Control outside a Git repo and the folder tree without a folder, even when visible', () => {
    const states = getVisiblePanelStates({ visibility: allVisible, expanded, sourceControlAvailable: false, hasFolder: false });
    expect(ids(states)).toEqual(['openEditors', 'favorites']);
  });

  it('returns nothing when every panel is hidden', () => {
    const none: SidebarPanelVisibility = { openEditors: false, favorites: false, sourceControl: false, folderTree: false };
    expect(getVisiblePanelStates({ visibility: none, expanded, sourceControlAvailable: true, hasFolder: true })).toEqual([]);
  });

  it('feeds computePanelLayout so the last visible expanded panel fills and sashes skip hidden panels', () => {
    const states = getVisiblePanelStates({
      visibility: { ...allVisible, favorites: false, folderTree: false },
      expanded: { openEditors: true, favorites: true, sourceControl: true, folderTree: true },
      sourceControlAvailable: true,
      hasFolder: true,
    });
    const layout = computePanelLayout(states, shouldFillLastPanel(false, true));
    expect(layout.expandedIds).toEqual(['openEditors', 'sourceControl']);
    expect(layout.fillerId).toBe('sourceControl');
    expect(layout.sashes).toEqual([{ above: 'openEditors', below: 'sourceControl' }]);
  });
});

describe('shouldFillLastPanel', () => {
  it('fills when a folder is open (folder tree visible or not)', () => {
    expect(shouldFillLastPanel(true, true)).toBe(true);
    expect(shouldFillLastPanel(false, true)).toBe(true);
  });

  it('does not fill while the "No folder opened" placeholder sits below the panels', () => {
    expect(shouldFillLastPanel(true, false)).toBe(false);
  });

  it('fills when the folder tree panel is hidden and no folder is open', () => {
    expect(shouldFillLastPanel(false, false)).toBe(true);
  });
});
