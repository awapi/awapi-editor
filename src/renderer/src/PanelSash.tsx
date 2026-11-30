import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from './theme/ThemeContext';
import { SASH_KEYBOARD_STEP } from './sidebarPanels';

export interface PanelSashProps {
  testId: string;
  ariaLabel: string;
  title?: string;
  /** Called once when a drag (or keyboard nudge) begins, before any `onResize`. */
  onResizeStart: () => void;
  /** Vertical offset in px from where the drag started (positive = down). */
  onResize: (deltaY: number) => void;
  onResizeEnd: () => void;
  /** Double-click: reset the neighbouring panels to their default size. */
  onReset?: () => void;
  keyboardStep?: number;
}

/**
 * Horizontal drag handle ("sash") between two stacked sidebar panels.
 * Supports mouse drag, double-click to reset, and ArrowUp / ArrowDown when focused.
 */
export const PanelSash: React.FC<PanelSashProps> = ({
  testId,
  ariaLabel,
  title = 'Drag to resize (double-click to reset)',
  onResizeStart,
  onResize,
  onResizeEnd,
  onReset,
  keyboardStep = SASH_KEYBOARD_STEP,
}) => {
  const { colors } = useTheme();
  const [isHovered, setIsHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  /** Detaches the window listeners of an in-progress drag. */
  const stopDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopDragRef.current?.(), []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stopDragRef.current?.();
    const startY = e.clientY;
    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = 'row-resize';
    setIsDragging(true);
    onResizeStart();

    const onMouseMove = (moveEvent: MouseEvent) => onResize(moveEvent.clientY - startY);
    const stop = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = previousCursor;
      stopDragRef.current = null;
    };
    const onMouseUp = () => {
      stop();
      setIsDragging(false);
      onResizeEnd();
    };

    stopDragRef.current = stop;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    onResizeStart();
    onResize(e.key === 'ArrowDown' ? keyboardStep : -keyboardStep);
    onResizeEnd();
  };

  const isActive = isHovered || isDragging || isFocused;

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={ariaLabel}
      title={title}
      tabIndex={0}
      data-testid={testId}
      data-dragging={isDragging ? 'true' : undefined}
      onMouseDown={handleMouseDown}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      style={{
        height: '4px',
        flexShrink: 0,
        cursor: 'row-resize',
        outline: 'none',
        backgroundColor: isActive ? colors.tabBorder : colors.tabHover,
        transition: 'background-color 0.12s ease',
      }}
    />
  );
};

export default PanelSash;
