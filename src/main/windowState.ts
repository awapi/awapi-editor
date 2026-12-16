/**
 * Pure main-process window bounds & maximized-state persistence helpers.
 * Accepts plain display work-area rectangles so all multi-monitor and
 * removed-display edge cases are unit-tested without launching Electron.
 */

export const DEFAULT_WINDOW_WIDTH = 1024;
export const DEFAULT_WINDOW_HEIGHT = 768;
export const MIN_WINDOW_WIDTH = 480;
export const MIN_WINDOW_HEIGHT = 320;

/** Height of the top title-bar strip that must remain reachable on a display. */
export const TITLEBAR_STRIP_HEIGHT = 48;
/** Minimum horizontal title-bar overlap (px) required to consider a window visible. */
export const MIN_VISIBLE_TITLEBAR_WIDTH = 100;
/** Minimum vertical title-bar overlap (px) required to consider a window visible. */
export const MIN_VISIBLE_TITLEBAR_HEIGHT = 32;

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized: boolean;
}

export interface CapturableWindow {
  isDestroyed(): boolean;
  isMaximized(): boolean;
  isFullScreen(): boolean;
  getBounds(): DisplayWorkArea;
  getNormalBounds(): DisplayWorkArea;
}

const FALLBACK_DISPLAY: DisplayWorkArea = {
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validates raw persisted window state from settings.json.
 * Rejects non-objects, NaN/Infinity, and non-positive dimensions.
 */
export function sanitizeWindowState(raw: unknown): WindowState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (!isFiniteNumber(obj.width) || !isFiniteNumber(obj.height)) return undefined;
  if (obj.width <= 0 || obj.height <= 0) return undefined;

  const hasCoords = isFiniteNumber(obj.x) && isFiniteNumber(obj.y);
  return {
    ...(hasCoords ? { x: Math.round(obj.x as number), y: Math.round(obj.y as number) } : {}),
    width: Math.round(obj.width),
    height: Math.round(obj.height),
    isMaximized: obj.isMaximized === true,
  };
}

function clampSizeToDisplay(
  width: number,
  height: number,
  display: DisplayWorkArea,
): { width: number; height: number } {
  const maxW = Math.max(1, Math.floor(display.width));
  const maxH = Math.max(1, Math.floor(display.height));
  const minW = Math.min(MIN_WINDOW_WIDTH, maxW);
  const minH = Math.min(MIN_WINDOW_HEIGHT, maxH);
  return {
    width: Math.round(Math.min(maxW, Math.max(minW, width))),
    height: Math.round(Math.min(maxH, Math.max(minH, height))),
  };
}

function computeTitlebarOverlap(
  rect: DisplayWorkArea,
  display: DisplayWorkArea,
): { overlapW: number; overlapH: number; area: number } {
  const stripHeight = Math.min(rect.height, TITLEBAR_STRIP_HEIGHT);
  const left = Math.max(rect.x, display.x);
  const right = Math.min(rect.x + rect.width, display.x + display.width);
  const top = Math.max(rect.y, display.y);
  const bottom = Math.min(rect.y + stripHeight, display.y + display.height);
  const overlapW = Math.max(0, right - left);
  const overlapH = Math.max(0, bottom - top);
  return { overlapW, overlapH, area: overlapW * overlapH };
}

function hasVisibleTitlebarOnDisplay(rect: DisplayWorkArea, display: DisplayWorkArea): boolean {
  // Never allow the top edge of the window to sit above the display workArea
  // (e.g. hidden under the macOS menu bar or off the top edge of the monitor).
  if (rect.y < display.y) return false;
  const stripHeight = Math.min(rect.height, TITLEBAR_STRIP_HEIGHT);
  const requiredW = Math.min(MIN_VISIBLE_TITLEBAR_WIDTH, rect.width);
  const requiredH = Math.min(MIN_VISIBLE_TITLEBAR_HEIGHT, stripHeight);
  const { overlapW, overlapH } = computeTitlebarOverlap(rect, display);
  return overlapW >= requiredW && overlapH >= requiredH;
}

/** Returns true when at least a usable title-bar strip intersects any display workArea. */
export function isWindowBoundsVisible(
  bounds: DisplayWorkArea,
  displays: readonly DisplayWorkArea[],
): boolean {
  return displays.some(display => hasVisibleTitlebarOnDisplay(bounds, display));
}

function centerOnDisplay(width: number, height: number, display: DisplayWorkArea): { x: number; y: number } {
  return {
    x: Math.round(display.x + Math.max(0, (display.width - width) / 2)),
    y: Math.round(display.y + Math.max(0, (display.height - height) / 2)),
  };
}

/**
 * Normalizes a persisted window state against the currently attached displays.
 * - Clamps width/height to minimums and to the target display workArea.
 * - Keeps the saved position if a usable title-bar strip is visible on any display.
 * - Recenters on the primary display when the saved monitor was removed, when the
 *   window is off-screen, or when saved state is missing/invalid.
 */
export function normalizeWindowState(
  saved: unknown,
  displays: readonly DisplayWorkArea[],
  primaryDisplay?: DisplayWorkArea,
): WindowState {
  const validDisplays = displays.filter(
    d => isFiniteNumber(d.x) && isFiniteNumber(d.y) && isFiniteNumber(d.width) && isFiniteNumber(d.height) && d.width > 0 && d.height > 0,
  );
  const primary = primaryDisplay && primaryDisplay.width > 0 && primaryDisplay.height > 0
    ? primaryDisplay
    : validDisplays[0] ?? FALLBACK_DISPLAY;
  const searchDisplays = validDisplays.length > 0 ? validDisplays : [primary];

  const sanitized = sanitizeWindowState(saved);
  if (!sanitized) {
    const size = clampSizeToDisplay(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT, primary);
    const pos = centerOnDisplay(size.width, size.height, primary);
    return {
      x: pos.x,
      y: pos.y,
      width: size.width,
      height: size.height,
      isMaximized: false,
    };
  }

  if (sanitized.x === undefined || sanitized.y === undefined) {
    const size = clampSizeToDisplay(sanitized.width, sanitized.height, primary);
    const pos = centerOnDisplay(size.width, size.height, primary);
    return {
      x: pos.x,
      y: pos.y,
      width: size.width,
      height: size.height,
      isMaximized: sanitized.isMaximized,
    };
  }

  const candidateRect: DisplayWorkArea = {
    x: sanitized.x,
    y: sanitized.y,
    width: Math.max(MIN_WINDOW_WIDTH, sanitized.width),
    height: Math.max(MIN_WINDOW_HEIGHT, sanitized.height),
  };

  // Pick the display with the largest visible title-bar overlap.
  let bestDisplay: DisplayWorkArea | null = null;
  let bestArea = 0;
  for (const display of searchDisplays) {
    if (!hasVisibleTitlebarOnDisplay(candidateRect, display)) continue;
    const { area } = computeTitlebarOverlap(candidateRect, display);
    if (area > bestArea) {
      bestArea = area;
      bestDisplay = display;
    }
  }

  if (!bestDisplay) {
    // Monitor was removed or window was off-screen: recenter on primary display.
    const size = clampSizeToDisplay(sanitized.width, sanitized.height, primary);
    const pos = centerOnDisplay(size.width, size.height, primary);
    return {
      x: pos.x,
      y: pos.y,
      width: size.width,
      height: size.height,
      isMaximized: sanitized.isMaximized,
    };
  }

  const size = clampSizeToDisplay(sanitized.width, sanitized.height, bestDisplay);
  let x = sanitized.x;
  let y = sanitized.y;

  // If clamping width/height reduced title-bar overlap below threshold, nudge onto bestDisplay.
  if (!hasVisibleTitlebarOnDisplay({ x, y, width: size.width, height: size.height }, bestDisplay)) {
    const minX = bestDisplay.x - size.width + Math.min(MIN_VISIBLE_TITLEBAR_WIDTH, size.width);
    const maxX = bestDisplay.x + bestDisplay.width - Math.min(MIN_VISIBLE_TITLEBAR_WIDTH, size.width);
    x = Math.round(Math.min(maxX, Math.max(minX, x)));
    const maxY = bestDisplay.y + bestDisplay.height - Math.min(MIN_VISIBLE_TITLEBAR_HEIGHT, size.height);
    y = Math.round(Math.min(maxY, Math.max(bestDisplay.y, y)));
  }

  return {
    x,
    y,
    width: size.width,
    height: size.height,
    isMaximized: sanitized.isMaximized,
  };
}

/**
 * Captures the current window bounds and maximized flag.
 * Uses `getNormalBounds()` when maximized or fullscreen so restoring later
 * unmaximizes back to the user's normal size and position.
 */
export function captureWindowState(win: CapturableWindow | null | undefined): WindowState | null {
  if (!win || win.isDestroyed()) return null;
  const isMaximized = win.isMaximized();
  const bounds = isMaximized || win.isFullScreen() ? win.getNormalBounds() : win.getBounds();
  return sanitizeWindowState({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized,
  }) ?? null;
}
