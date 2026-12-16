import React, { useRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from './theme/ThemeContext';
import { SplitSash } from './SplitSash';
import { DEFAULT_SPLIT_RATIO, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO } from '../../shared/layout';

const Harness: React.FC<{
  ratio: number;
  onChange: (r: number) => void;
  onCommit: (r: number) => void;
}> = ({ ratio, onChange, onCommit }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  return (
    <ThemeProvider>
      <div
        ref={(el) => {
          containerRef.current = el;
          if (el) {
            vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
              x: 0,
              y: 0,
              left: 0,
              top: 0,
              right: 1000,
              bottom: 600,
              width: 1000,
              height: 600,
              toJSON: () => ({}),
            });
          }
        }}
      >
        <SplitSash ratio={ratio} containerRef={containerRef} onChange={onChange} onCommit={onCommit} />
      </div>
    </ThemeProvider>
  );
};

describe('SplitSash', () => {
  it('updates ratio on mouse drag and commits on mouseup with clamping', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<Harness ratio={0.5} onChange={onChange} onCommit={onCommit} />);

    const sash = screen.getByTestId('split-pane-sash');
    fireEvent.mouseDown(sash, { button: 0, clientX: 500 });
    fireEvent.mouseMove(window, { clientX: 650 });
    expect(onChange).toHaveBeenLastCalledWith(0.65);

    // Drag beyond maximum clamps to MAX_SPLIT_RATIO
    fireEvent.mouseMove(window, { clientX: 990 });
    expect(onChange).toHaveBeenLastCalledWith(MAX_SPLIT_RATIO);

    fireEvent.mouseUp(window);
    expect(onCommit).toHaveBeenCalledWith(MAX_SPLIT_RATIO);
  });

  it('resets ratio to default on double-click and supports keyboard navigation', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<Harness ratio={0.65} onChange={onChange} onCommit={onCommit} />);

    const sash = screen.getByTestId('split-pane-sash');
    fireEvent.doubleClick(sash);
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_SPLIT_RATIO);
    expect(onCommit).toHaveBeenLastCalledWith(DEFAULT_SPLIT_RATIO);

    fireEvent.keyDown(sash, { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenLastCalledWith(0.6);

    fireEvent.keyDown(sash, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(0.7);

    fireEvent.keyDown(sash, { key: 'Home' });
    expect(onCommit).toHaveBeenLastCalledWith(MIN_SPLIT_RATIO);

    fireEvent.keyDown(sash, { key: 'End' });
    expect(onCommit).toHaveBeenLastCalledWith(MAX_SPLIT_RATIO);
  });
});
