import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from './theme/ThemeContext';
import {
  DEFAULT_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  SPLIT_RATIO_KEYBOARD_STEP,
  clampSplitRatio,
} from '../../shared/layout';

export interface SplitSashProps {
  ratio: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onChange: (nextRatio: number) => void;
  onCommit: (nextRatio: number) => void;
  testId?: string;
  ariaLabel?: string;
}

/**
 * Vertical drag handle ("sash") between the left and right split editor panes.
 * Supports mouse drag, double-click to reset to 50/50, and ArrowLeft/ArrowRight/Home/End keys.
 */
export const SplitSash: React.FC<SplitSashProps> = ({
  ratio,
  containerRef,
  onChange,
  onCommit,
  testId = 'split-pane-sash',
  ariaLabel = 'Resize split panes',
}) => {
  const { colors } = useTheme();
  const [isHovered, setIsHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const stopDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopDragRef.current?.(), []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stopDragRef.current?.();

    const startX = e.clientX;
    const startRatio = clampSplitRatio(ratio);
    const containerWidth = containerRef.current?.getBoundingClientRect().width || 0;
    let latestRatio = startRatio;

    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = 'col-resize';
    setIsDragging(true);

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (containerWidth <= 0) return;
      const deltaRatio = (moveEvent.clientX - startX) / containerWidth;
      latestRatio = clampSplitRatio(startRatio + deltaRatio);
      onChange(latestRatio);
    };

    const stop = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = previousCursor;
      stopDragRef.current = null;
    };

    const onMouseUp = () => {
      stop();
      setIsDragging(false);
      onCommit(latestRatio);
    };

    stopDragRef.current = stop;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleDoubleClick = () => {
    onChange(DEFAULT_SPLIT_RATIO);
    onCommit(DEFAULT_SPLIT_RATIO);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let nextRatio: number | null = null;
    if (e.key === 'ArrowLeft') {
      nextRatio = clampSplitRatio(ratio - SPLIT_RATIO_KEYBOARD_STEP);
    } else if (e.key === 'ArrowRight') {
      nextRatio = clampSplitRatio(ratio + SPLIT_RATIO_KEYBOARD_STEP);
    } else if (e.key === 'Home') {
      nextRatio = MIN_SPLIT_RATIO;
    } else if (e.key === 'End') {
      nextRatio = MAX_SPLIT_RATIO;
    }
    if (nextRatio === null) return;
    e.preventDefault();
    onChange(nextRatio);
    onCommit(nextRatio);
  };

  const isActive = isHovered || isDragging || isFocused;

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={Math.round(MIN_SPLIT_RATIO * 100)}
      aria-valuemax={Math.round(MAX_SPLIT_RATIO * 100)}
      aria-valuenow={Math.round(clampSplitRatio(ratio) * 100)}
      title="Drag to resize split panes (double-click to reset)"
      tabIndex={0}
      data-testid={testId}
      data-dragging={isDragging ? 'true' : undefined}
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      style={{
        width: '4px',
        flexShrink: 0,
        height: '100%',
        cursor: 'col-resize',
        outline: 'none',
        backgroundColor: isActive ? colors.tabBorder : colors.tabHover,
        transition: 'background-color 0.12s ease',
      }}
    />
  );
};

export default SplitSash;
