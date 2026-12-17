import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import JsonView, { jsonPathKey } from './JsonView';
import { defaultDark } from './theme/ThemeContext';

describe('JsonView', () => {
  it('copies the selected nested path without parent clicks overriding it', async () => {
    (window as any).electronAPI = { copyToClipboard: vi.fn().mockResolvedValue(undefined) };
    render(<JsonView content={'{"a":{"b":1},"items":[true]}'} mode="tree" colors={defaultDark} onChange={vi.fn()} />);
    expect(screen.getByTestId('json-tree-view')).toBeTruthy();
    fireEvent.click(screen.getByTestId('json-key-$.a.b'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON Path' }));
    expect(window.electronAPI.copyToClipboard).toHaveBeenCalledWith('$.a.b');
    expect(await screen.findByText('Path copied')).toBeTruthy();
  });

  it('reveals deep matches and restores collapsed branches when cleared', () => {
    render(<JsonView content={'{"a":{"b":[{"first-name":"Ada"}]},"c":1}'} mode="tree" colors={defaultDark} onChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Collapse $.a'));
    const input = screen.getByLabelText('Search keys and values');
    fireEvent.change(input, { target: { value: 'ada' } });
    expect(screen.queryByTestId('json-key-$.c')).toBeNull();
    fireEvent.click(screen.getByTestId('json-key-$.a.b[0]["first-name"]'));
    expect(screen.getByText('$.a.b[0]["first-name"]')).toBeTruthy();
    fireEvent.change(input, { target: { value: 'absent' } });
    expect(screen.getByText('No matching keys or values')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByLabelText('Expand $.a')).toBeTruthy();
    expect(screen.queryByTestId('json-copy-actions')).toBeNull();
  });

  it('reports selected nodes and keys for editor selection', () => {
    const onSelectNode = vi.fn();
    const onSelectKey = vi.fn();
    render(
      <JsonView
        content={'{"a":{"b":1},"items":[true]}'}
        mode="split"
        colors={defaultDark}
        onChange={vi.fn()}
        onSelectNode={onSelectNode}
        onSelectKey={onSelectKey}
      />,
    );
    fireEvent.click(screen.getByTestId('json-key-$.a'));
    expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ kind: 'object', path: '$.a' }));
    expect(onSelectKey).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }));
  });

  it('reveals collapsed ancestors for an editor selection without selecting back in Monaco', () => {
    const content = '{"items":[{"nested":{"a.b":123}}]}';
    const start = content.indexOf('123');
    const onSelectNode = vi.fn();
    render(<JsonView content={content} mode="split" colors={defaultDark} onChange={vi.fn()}
      editorRange={{ start, end: start + 3 }} onSelectNode={onSelectNode} />);
    expect(screen.getByTestId('json-key-$.items[0].nested["a.b"]').getAttribute('aria-pressed')).toBe('true');
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('shows parse locations and leaves content editable through the callback', () => {
    const onChange = vi.fn();
    const { rerender } = render(<JsonView content={'{"a":}'} mode="tree" colors={defaultDark} onChange={onChange} />);
    expect(screen.getByTestId('json-error').textContent).toContain('line 1');

    rerender(<JsonView content={'{"a":1}'} mode="split" colors={defaultDark} onChange={onChange} />);
    expect(screen.getByTestId('json-tree-view')).toBeTruthy();
  });

  it('builds bracket JSON paths for unusual keys', () => {
    expect(jsonPathKey('$', 'first-name')).toBe('$["first-name"]');
  });
});
