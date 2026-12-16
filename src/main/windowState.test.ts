import { describe, it, expect } from 'vitest';
import {
  DEFAULT_WINDOW_WIDTH,
  DEFAULT_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  sanitizeWindowState,
  normalizeWindowState,
  isWindowBoundsVisible,
  captureWindowState,
  type DisplayWorkArea,
} from './windowState';

const PRIMARY: DisplayWorkArea = { x: 0, y: 0, width: 1920, height: 1040 };
const RIGHT_MONITOR: DisplayWorkArea = { x: 1920, y: 0, width: 1920, height: 1040 };
const LEFT_MONITOR: DisplayWorkArea = { x: -1920, y: 0, width: 1920, height: 1040 };

describe('windowState', () => {
  it('returns centered defaults on primary display when saved state is missing or invalid', () => {
    for (const invalid of [undefined, null, 'bad', 42, {}, { width: NaN, height: 700 }, { width: -100, height: 500 }]) {
      const result = normalizeWindowState(invalid, [PRIMARY], PRIMARY);
      expect(result).toEqual({
        x: Math.round((PRIMARY.width - DEFAULT_WINDOW_WIDTH) / 2),
        y: Math.round((PRIMARY.height - DEFAULT_WINDOW_HEIGHT) / 2),
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT,
        isMaximized: false,
      });
    }
  });

  it('recenters on primary display when the saved monitor was removed', () => {
    const savedOnRemovedRightMonitor = {
      x: 2100,
      y: 120,
      width: 1100,
      height: 800,
      isMaximized: false,
    };
    const result = normalizeWindowState(savedOnRemovedRightMonitor, [PRIMARY], PRIMARY);
    expect(result).toEqual({
      x: Math.round((PRIMARY.width - 1100) / 2),
      y: Math.round((PRIMARY.height - 800) / 2),
      width: 1100,
      height: 800,
      isMaximized: false,
    });
    expect(isWindowBoundsVisible({ x: result.x!, y: result.y!, width: result.width, height: result.height }, [PRIMARY])).toBe(true);
  });

  it('keeps a window on a secondary monitor with negative coordinates when that monitor is attached', () => {
    const saved = { x: -1600, y: 100, width: 1000, height: 700, isMaximized: false };
    const result = normalizeWindowState(saved, [PRIMARY, LEFT_MONITOR], PRIMARY);
    expect(result).toEqual(saved);
  });

  it('keeps a partially visible window when its title-bar strip still overlaps a display', () => {
    const partiallyOffRight = { x: 1600, y: 100, width: 1000, height: 700, isMaximized: false };
    const result = normalizeWindowState(partiallyOffRight, [PRIMARY], PRIMARY);
    expect(result).toEqual(partiallyOffRight);
  });

  it('recenters when only a tiny sliver or no title-bar is visible (or title-bar is above workArea)', () => {
    // Only 20px visible on right edge (below 100px threshold)
    const sliver = { x: 1900, y: 100, width: 1000, height: 700, isMaximized: false };
    const resSliver = normalizeWindowState(sliver, [PRIMARY], PRIMARY);
    expect(resSliver.x).toBe(Math.round((PRIMARY.width - 1000) / 2));

    // Top edge sits above the display workArea (e.g. under macOS menu bar)
    const macDisplay: DisplayWorkArea = { x: 0, y: 25, width: 1440, height: 875 };
    const aboveTop = { x: 200, y: -10, width: 900, height: 600, isMaximized: false };
    const resAbove = normalizeWindowState(aboveTop, [macDisplay], macDisplay);
    expect(resAbove.y).toBeGreaterThanOrEqual(macDisplay.y);
  });

  it('clamps oversized and undersized dimensions to display workArea and minimums', () => {
    const smallDisplay: DisplayWorkArea = { x: 0, y: 0, width: 1280, height: 720 };
    const oversized = { x: 50, y: 50, width: 3000, height: 2000, isMaximized: false };
    const resOver = normalizeWindowState(oversized, [smallDisplay], smallDisplay);
    expect(resOver.width).toBe(1280);
    expect(resOver.height).toBe(720);

    const undersized = { x: 100, y: 100, width: 100, height: 50, isMaximized: false };
    const resUnder = normalizeWindowState(undersized, [PRIMARY], PRIMARY);
    expect(resUnder.width).toBe(MIN_WINDOW_WIDTH);
    expect(resUnder.height).toBe(MIN_WINDOW_HEIGHT);
  });

  it('preserves the isMaximized flag even when recentering after monitor removal', () => {
    const saved = { x: 2200, y: 80, width: 1200, height: 800, isMaximized: true };
    const result = normalizeWindowState(saved, [PRIMARY], PRIMARY);
    expect(result.isMaximized).toBe(true);
    expect(result.x).toBe(Math.round((PRIMARY.width - 1200) / 2));
    expect(result.y).toBe(Math.round((PRIMARY.height - 800) / 2));

    // When the monitor is still attached, preserves both coordinates and isMaximized.
    const stillAttached = normalizeWindowState(saved, [PRIMARY, RIGHT_MONITOR], PRIMARY);
    expect(stillAttached).toEqual(saved);
  });

  it('drops non-finite x/y while keeping valid width/height/isMaximized', () => {
    expect(sanitizeWindowState({ x: NaN, y: 10, width: 900, height: 600, isMaximized: true })).toEqual({
      width: 900,
      height: 600,
      isMaximized: true,
    });
  });

  it('captureWindowState uses getNormalBounds when maximized or fullscreen and getBounds otherwise', () => {
    const normal = { x: 100, y: 120, width: 1024, height: 768 };
    const maxed = { x: 0, y: 0, width: 1920, height: 1040 };

    expect(
      captureWindowState({
        isDestroyed: () => false,
        isMaximized: () => true,
        isFullScreen: () => false,
        getBounds: () => maxed,
        getNormalBounds: () => normal,
      }),
    ).toEqual({ ...normal, isMaximized: true });

    expect(
      captureWindowState({
        isDestroyed: () => false,
        isMaximized: () => false,
        isFullScreen: () => true,
        getBounds: () => maxed,
        getNormalBounds: () => normal,
      }),
    ).toEqual({ ...normal, isMaximized: false });

    expect(
      captureWindowState({
        isDestroyed: () => false,
        isMaximized: () => false,
        isFullScreen: () => false,
        getBounds: () => normal,
        getNormalBounds: () => maxed,
      }),
    ).toEqual({ ...normal, isMaximized: false });

    expect(
      captureWindowState({
        isDestroyed: () => true,
        isMaximized: () => false,
        isFullScreen: () => false,
        getBounds: () => normal,
        getNormalBounds: () => normal,
      }),
    ).toBeNull();
  });
});
