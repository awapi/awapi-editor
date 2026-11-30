import type { CSSProperties } from 'react';
import { SIDEBAR_PANEL_IDS, type SidebarPanelId, type SidebarPanelVisibility } from '../../shared/sidebarPanels';

/**
 * Layout helpers for the stacked, collapsible sections of the File Explorer
 * sidebar (Open Editors, Favorites, Source Control, Folder Tree).
 *
 * Model (VS Code-style split view):
 * - A collapsed panel shows only its header and is never resized.
 * - When the folder tree section exists, the *last* expanded panel is the
 *   "filler": it takes all remaining height. Every other expanded panel has
 *   a fixed body height (user-set via a sash) or auto-sizes up to a default cap.
 * - A sash sits below each expanded, non-filler panel. Dragging it resizes the
 *   neighbouring expanded panels (zero-sum, cascading to farther panels once a
 *   neighbour hits the minimum); the filler's height is implicit.
 * - A panel hidden via View → Panels is left out of the layout entirely, so the
 *   remaining panels reflow exactly as if it did not exist.
 */

export type { SidebarPanelId, SidebarPanelVisibility };

/** Body heights (px, header excluded) set by dragging a sash. Missing = auto-size. */
export type SidebarPanelHeights = Partial<Record<SidebarPanelId, number>>;

export type SidebarPanelMode = 'collapsed' | 'fixed' | 'fill';

export interface SidebarPanelState {
  id: SidebarPanelId;
  expanded: boolean;
}

export interface SidebarSash {
  /** Panel directly above the sash (always expanded and fixed-height). */
  above: SidebarPanelId;
  /** Next expanded panel below the sash, or null when there is none. */
  below: SidebarPanelId | null;
}


export interface SidebarPanelLayout {
  /** Expanded panels in display order. */
  expandedIds: SidebarPanelId[];
  /** Panel taking all remaining height, if any. */
  fillerId: SidebarPanelId | null;
  sashes: SidebarSash[];
}

/** localStorage key holding the persisted {@link SidebarPanelHeights}. */
export const SIDEBAR_PANEL_HEIGHTS_KEY = 'awapi.explorer.panelHeights';
/** Smallest body height a panel can be dragged to. */
export const MIN_PANEL_BODY_HEIGHT = 48;
/** Largest body height a panel can be dragged to when no neighbour constrains it. */
export const MAX_PANEL_BODY_HEIGHT = 1200;
/** Height change per Arrow key press on a focused sash. */
export const SASH_KEYBOARD_STEP = 10;

/** Uniform row height (px) for every list in the sidebar panels. */
export const SIDEBAR_ROW_HEIGHT = 25;

/**
 * Shared sizing for sidebar list rows (Open Editors, Favorites, Source Control,
 * Folder Tree) so all lists have identical row spacing regardless of icon size
 * or content. Spread first; rows supply only horizontal padding afterwards.
 */
export const sidebarRowStyle: CSSProperties = {
  height: `${SIDEBAR_ROW_HEIGHT}px`,
  boxSizing: 'border-box',
  flexShrink: 0,
};

const PANEL_IDS: readonly SidebarPanelId[] = SIDEBAR_PANEL_IDS;

export interface VisiblePanelStatesInput {
  /** User-chosen visibility (View → Panels). */
  visibility: SidebarPanelVisibility;
  /** Collapsed/expanded state of each panel. */
  expanded: Record<SidebarPanelId, boolean>;
  /** Whether Source Control has anything to show (a Git repository is open). */
  sourceControlAvailable: boolean;
  /** Whether a folder is open (the folder tree section exists). */
  hasFolder: boolean;
}

/**
 * The panels that are actually rendered, in display order: hidden panels are
 * omitted, as are Source Control outside a Git repository and the folder tree
 * when no folder is open.
 */
export function getVisiblePanelStates({
  visibility,
  expanded,
  sourceControlAvailable,
  hasFolder,
}: VisiblePanelStatesInput): SidebarPanelState[] {
  return PANEL_IDS.filter(id => {
    if (!visibility[id]) return false;
    if (id === 'sourceControl') return sourceControlAvailable;
    if (id === 'folderTree') return hasFolder;
    return true;
  }).map(id => ({ id, expanded: expanded[id] }));
}

/**
 * Whether the last expanded panel should fill the sidebar's remaining height.
 * Only the "No folder opened" placeholder (shown while the folder tree panel is
 * visible but no folder is open) sits below the panels and absorbs free space;
 * otherwise nothing does, so the last expanded panel fills it.
 */
export function shouldFillLastPanel(folderTreeVisible: boolean, hasFolder: boolean): boolean {
  return hasFolder || !folderTreeVisible;
}

/**
 * Determines which panel fills the remaining height and where the sashes go.
 * `fillLast` should be true when the sidebar has nothing else below the panels
 * to absorb free space (i.e. a folder is open).
 */
export function computePanelLayout(panels: readonly SidebarPanelState[], fillLast: boolean): SidebarPanelLayout {
  const expandedIds = panels.filter(p => p.expanded).map(p => p.id);
  const fillerId = fillLast && expandedIds.length > 0 ? expandedIds[expandedIds.length - 1] : null;
  const sashes: SidebarSash[] = [];
  expandedIds.forEach((id, i) => {
    if (id === fillerId) return;
    sashes.push({ above: id, below: expandedIds[i + 1] ?? null });
  });
  return { expandedIds, fillerId, sashes };
}

/** Mode a panel renders in, given its expanded state and the layout's filler. */
export function getPanelMode(id: SidebarPanelId, expanded: boolean, fillerId: SidebarPanelId | null): SidebarPanelMode {
  if (!expanded) return 'collapsed';
  return id === fillerId ? 'fill' : 'fixed';
}

/**
 * New body heights after dragging a sash by `delta` px (positive = down).
 *
 * `above` lists the expanded panels above the sash, nearest first; `below` the
 * expanded panels below it, nearest first. Like VS Code, space is taken from
 * the nearest panels first, cascading to farther ones, and never pushes any
 * panel under `min`; the taken space goes to the panel nearest the sash on the
 * other side. The upper panel never grows past `max`. With nothing below (no
 * folder open), it simply grows or shrinks.
 */
export function resizeAtSash(
  above: readonly number[],
  below: readonly number[],
  delta: number,
  min: number = MIN_PANEL_BODY_HEIGHT,
  max: number = MAX_PANEL_BODY_HEIGHT,
): { above: number[]; below: number[] } {
  const nextAbove = [...above];
  const nextBelow = [...below];
  const done = () => ({ above: nextAbove.map(Math.round), below: nextBelow.map(Math.round) });
  if (nextAbove.length === 0 || delta === 0) return done();

  /** Shrinks `sizes` (nearest first) by up to `amount` in total; returns what was taken. */
  const take = (sizes: number[], amount: number): number => {
    let taken = 0;
    for (let i = 0; i < sizes.length && taken < amount; i++) {
      const portion = Math.min(Math.max(0, sizes[i] - min), amount - taken);
      sizes[i] -= portion;
      taken += portion;
    }
    return taken;
  };

  if (delta > 0) {
    const wanted = Math.min(delta, Math.max(0, max - nextAbove[0]));
    nextAbove[0] += nextBelow.length > 0 ? take(nextBelow, wanted) : wanted;
  } else {
    const taken = take(nextAbove, -delta);
    if (nextBelow.length > 0) nextBelow[0] += taken;
  }
  return done();
}

/**
 * Applies a sash drag to the stored heights. `startHeights` are the stored
 * heights and `startSizes` the measured body height of each id in
 * `layout.expandedIds` when the drag began; the result is always computed from
 * that snapshot so a drag is a pure function of its total offset. The filler's
 * height is never stored; other panels are stored once they differ from their
 * start size (or if they already had a stored height).
 */
export function applySashDrag(
  startHeights: SidebarPanelHeights,
  layout: Pick<SidebarPanelLayout, 'expandedIds' | 'fillerId'>,
  sashAbove: SidebarPanelId,
  startSizes: readonly number[],
  delta: number,
): SidebarPanelHeights {
  const index = layout.expandedIds.indexOf(sashAbove);
  if (index < 0 || startSizes.length !== layout.expandedIds.length) return startHeights;
  const aboveIds = layout.expandedIds.slice(0, index + 1).reverse();
  const belowIds = layout.expandedIds.slice(index + 1);
  const aboveStart = startSizes.slice(0, index + 1).reverse();
  const belowStart = startSizes.slice(index + 1);
  const result = resizeAtSash(aboveStart, belowStart, delta);

  const next: SidebarPanelHeights = { ...startHeights };
  const store = (ids: SidebarPanelId[], start: number[], sizes: number[]) => {
    ids.forEach((id, i) => {
      if (id === layout.fillerId) return;
      if (sizes[i] !== Math.round(start[i]) || startHeights[id] !== undefined) next[id] = sizes[i];
      else delete next[id];
    });
  };
  store(aboveIds, aboveStart, result.above);
  store(belowIds, belowStart, result.below);
  return next;
}

/** Keeps only known panel ids with finite heights, clamped to [MIN, MAX]. */
export function sanitizePanelHeights(raw: unknown): SidebarPanelHeights {
  const result: SidebarPanelHeights = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const record = raw as Record<string, unknown>;
  for (const id of PANEL_IDS) {
    const value = record[id];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      result[id] = Math.round(Math.min(MAX_PANEL_BODY_HEIGHT, Math.max(MIN_PANEL_BODY_HEIGHT, value)));
    }
  }
  return result;
}

export function loadPanelHeights(): SidebarPanelHeights {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_PANEL_HEIGHTS_KEY);
    return stored ? sanitizePanelHeights(JSON.parse(stored)) : {};
  } catch {
    return {};
  }
}

export function savePanelHeights(heights: SidebarPanelHeights): void {
  try {
    if (Object.keys(heights).length === 0) {
      window.localStorage.removeItem(SIDEBAR_PANEL_HEIGHTS_KEY);
    } else {
      window.localStorage.setItem(SIDEBAR_PANEL_HEIGHTS_KEY, JSON.stringify(heights));
    }
  } catch {
    // Storage unavailable: heights just aren't remembered.
  }
}

/** Removes the given panels' heights (back to auto-size). Returns `heights` itself when nothing changes. */
export function clearPanelHeights(heights: SidebarPanelHeights, ids: readonly SidebarPanelId[]): SidebarPanelHeights {
  if (!ids.some(id => heights[id] !== undefined)) return heights;
  const next: SidebarPanelHeights = { ...heights };
  for (const id of ids) delete next[id];
  return next;
}

/** Style of a panel's outer section (header + body) inside the sidebar's flex column. */
export function getPanelSectionStyle(mode: SidebarPanelMode): CSSProperties {
  const base: CSSProperties = { display: 'flex', flexDirection: 'column' };
  switch (mode) {
    case 'collapsed':
      return { ...base, flex: '0 0 auto' };
    case 'fixed':
      // May shrink (clipping its own body) when the window is too short for every panel.
      return { ...base, flex: '0 1 auto', minHeight: 0, overflow: 'hidden' };
    case 'fill':
      // Auto min-height keeps header + MIN_PANEL_BODY_HEIGHT visible.
      return { ...base, flex: '1 1 0px' };
  }
}

/**
 * Style of a panel's scrollable body. Fixed panels use the dragged height, or
 * auto-size up to `defaultMaxHeight`; the filler takes all remaining height.
 */
export function getPanelBodyStyle(
  mode: SidebarPanelMode,
  height: number | undefined,
  defaultMaxHeight: number,
): CSSProperties {
  // border-box so a measured height (getBoundingClientRect) equals the stored height.
  const base: CSSProperties = { overflowY: 'auto', overflowX: 'hidden', boxSizing: 'border-box' };
  if (mode === 'fill') {
    return { ...base, flex: '1 1 0px', minHeight: `${MIN_PANEL_BODY_HEIGHT}px`, maxHeight: 'none' };
  }
  if (height !== undefined) {
    return {
      ...base,
      flex: '0 1 auto',
      height: `${height}px`,
      maxHeight: `${height}px`,
      minHeight: `${MIN_PANEL_BODY_HEIGHT}px`,
    };
  }
  return { ...base, flex: '0 1 auto', maxHeight: `${defaultMaxHeight}px` };
}
