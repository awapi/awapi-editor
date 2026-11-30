import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from './theme/ThemeContext';
import { PanelSash, type PanelSashProps } from './PanelSash';
import { SASH_KEYBOARD_STEP } from './sidebarPanels';

const renderSash = (props: Partial<PanelSashProps> = {}) => {
  const handlers = {
    onResizeStart: vi.fn(),
    onResize: vi.fn(),
    onResizeEnd: vi.fn(),
    onReset: vi.fn(),
  };
  const utils = render(
    <ThemeProvider>
      <PanelSash testId="sash" ariaLabel="Resize Favorites section" {...handlers} {...props} />
    </ThemeProvider>,
  );
  return { ...utils, ...handlers, sash: screen.getByTestId('sash') };
};

describe('PanelSash', () => {
  it('renders an accessible, focusable horizontal separator', () => {
    const { sash } = renderSash();
    expect(sash.getAttribute('role')).toBe('separator');
    expect(sash.getAttribute('aria-orientation')).toBe('horizontal');
    expect(sash.getAttribute('aria-label')).toBe('Resize Favorites section');
    expect(sash.getAttribute('tabindex')).toBe('0');
    expect(sash.style.cursor).toBe('row-resize');
  });

  it('reports drag offsets relative to the start position until the mouse is released', () => {
    const { sash, onResizeStart, onResize, onResizeEnd } = renderSash();
    fireEvent.mouseDown(sash, { clientY: 100 });
    expect(onResizeStart).toHaveBeenCalledTimes(1);
    expect(sash.getAttribute('data-dragging')).toBe('true');
    expect(document.body.style.cursor).toBe('row-resize');

    fireEvent.mouseMove(window, { clientY: 130 });
    fireEvent.mouseMove(window, { clientY: 80 });
    expect(onResize.mock.calls).toEqual([[30], [-20]]);

    fireEvent.mouseUp(window);
    expect(onResizeEnd).toHaveBeenCalledTimes(1);
    expect(sash.getAttribute('data-dragging')).toBeNull();
    expect(document.body.style.cursor).toBe('');

    fireEvent.mouseMove(window, { clientY: 200 });
    expect(onResize).toHaveBeenCalledTimes(2);
  });

  it('ignores non-primary mouse buttons', () => {
    const { sash, onResizeStart } = renderSash();
    fireEvent.mouseDown(sash, { clientY: 100, button: 2 });
    expect(onResizeStart).not.toHaveBeenCalled();
  });

  it('resets on double-click', () => {
    const { sash, onReset } = renderSash();
    fireEvent.doubleClick(sash);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('nudges by a step with ArrowUp / ArrowDown and ignores other keys', () => {
    const { sash, onResizeStart, onResize, onResizeEnd } = renderSash();
    fireEvent.keyDown(sash, { key: 'ArrowDown' });
    fireEvent.keyDown(sash, { key: 'ArrowUp' });
    fireEvent.keyDown(sash, { key: 'Enter' });
    expect(onResize.mock.calls).toEqual([[SASH_KEYBOARD_STEP], [-SASH_KEYBOARD_STEP]]);
    expect(onResizeStart).toHaveBeenCalledTimes(2);
    expect(onResizeEnd).toHaveBeenCalledTimes(2);
  });

  it('supports a custom keyboard step', () => {
    const { sash, onResize } = renderSash({ keyboardStep: 25 });
    fireEvent.keyDown(sash, { key: 'ArrowDown' });
    expect(onResize).toHaveBeenCalledWith(25);
  });

  it('highlights while hovered or focused', () => {
    const { sash } = renderSash();
    const idle = sash.style.backgroundColor;
    fireEvent.mouseEnter(sash);
    const hovered = sash.style.backgroundColor;
    expect(hovered).not.toBe(idle);
    fireEvent.mouseLeave(sash);
    expect(sash.style.backgroundColor).toBe(idle);
    fireEvent.focus(sash);
    expect(sash.style.backgroundColor).toBe(hovered);
    fireEvent.blur(sash);
    expect(sash.style.backgroundColor).toBe(idle);
  });

  it('detaches drag listeners when unmounted mid-drag', () => {
    const { sash, onResize, unmount } = renderSash();
    fireEvent.mouseDown(sash, { clientY: 100 });
    unmount();
    fireEvent.mouseMove(window, { clientY: 150 });
    expect(onResize).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('');
  });
});
