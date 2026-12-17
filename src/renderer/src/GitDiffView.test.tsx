import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { defaultDark } from './theme/ThemeContext';

const diffProps: Array<Record<string, any>> = [];
vi.mock('@monaco-editor/react', () => ({
  DiffEditor: (props: Record<string, any>) => {
    diffProps.push(props);
    return <div data-testid="mock-diff-editor" />;
  },
}));

import { GitDiffView, getGitDiffLabels, getGitDiffOptions } from './GitDiffView';

const target = { path: '/repo/a.ts', isDirectory: false, isRoot: false, status: 'modified' as const };

describe('getGitDiffOptions / getGitDiffLabels', () => {
  it('maps targets to getGitDiff options', () => {
    expect(getGitDiffOptions(target)).toBeUndefined();
    expect(getGitDiffOptions({ ...target, staged: true })).toEqual({ staged: true });
    expect(getGitDiffOptions({ ...target, oldPath: '/repo/old.ts' })).toEqual({ oldPath: '/repo/old.ts' });
    expect(getGitDiffOptions({ ...target, revision: 'abc' })).toEqual({ revision: 'abc', oldPath: undefined });
  });

  it('labels the compared sides', () => {
    expect(getGitDiffLabels(target)).toEqual({ original: 'HEAD', modified: 'Working tree' });
    expect(getGitDiffLabels({ ...target, staged: true }).modified).toBe('Index (staged)');
    expect(getGitDiffLabels({ ...target, revision: 'abcdef1234' })).toEqual({ original: 'abcdef1^ (parent)', modified: 'abcdef1' });
  });
});

describe('GitDiffView', () => {
  let getGitDiff: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    diffProps.length = 0;
    window.localStorage.clear();
    getGitDiff = vi.fn(async () => ({ ok: true, original: 'a\n', modified: 'b\n', binary: false }));
    (window as any).electronAPI = { getGitDiff };
  });

  it('renders a read-only diff with the requested font size', async () => {
    render(<GitDiffView target={target} colors={defaultDark} isLightTheme={false} fontSize={14} />);
    await screen.findByTestId('mock-diff-editor');
    expect(diffProps.at(-1)!.options).toMatchObject({ readOnly: true, fontSize: 14 });
    expect(diffProps.at(-1)!.modified).toBe('b\n');
  });

  it('passes custom fontFamily and resets null fontFamily to undefined own property', async () => {
    const { rerender } = render(
      <GitDiffView target={target} colors={defaultDark} isLightTheme={false} fontSize={14} fontFamily="Fira Code" />,
    );
    await screen.findByTestId('mock-diff-editor');
    expect(diffProps.at(-1)!.options.fontFamily).toBe('Fira Code');

    rerender(
      <GitDiffView target={target} colors={defaultDark} isLightTheme={false} fontSize={14} fontFamily={null} />,
    );
    await waitFor(() => expect(diffProps.at(-1)!.options.fontFamily).toBeUndefined());
    expect(Object.prototype.hasOwnProperty.call(diffProps.at(-1)!.options, 'fontFamily')).toBe(true);
  });

  it('re-fetches on the Refresh button and when reloadToken changes', async () => {
    const { rerender } = render(<GitDiffView target={target} colors={defaultDark} isLightTheme={false} reloadToken={0} />);
    await waitFor(() => expect(getGitDiff).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('git-diff-refresh'));
    await waitFor(() => expect(getGitDiff).toHaveBeenCalledTimes(2));
    rerender(<GitDiffView target={target} colors={defaultDark} isLightTheme={false} reloadToken={1} />);
    await waitFor(() => expect(getGitDiff).toHaveBeenCalledTimes(3));
  });

  it('re-fetches on window focus only when refreshOnFocus is set', async () => {
    const { unmount } = render(<GitDiffView target={target} colors={defaultDark} isLightTheme={false} />);
    await waitFor(() => expect(getGitDiff).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event('focus'));
    expect(getGitDiff).toHaveBeenCalledTimes(1);
    unmount();

    render(<GitDiffView target={target} colors={defaultDark} isLightTheme={false} refreshOnFocus />);
    await waitFor(() => expect(getGitDiff).toHaveBeenCalledTimes(2));
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(getGitDiff).toHaveBeenCalledTimes(3));
  });

  it('shows git errors', async () => {
    getGitDiff.mockResolvedValueOnce({ ok: false, error: 'boom' });
    render(<GitDiffView target={target} colors={defaultDark} isLightTheme={false} />);
    expect((await screen.findByTestId('git-diff-error')).textContent).toBe('boom');
  });

  it('renders transient clipboard text read-only without calling Git', async () => {
    render(
      <GitDiffView
        directDiff={{
          original: 'from clipboard',
          modified: 'from document',
          originalLabel: 'Clipboard',
          modifiedLabel: 'notes.txt',
          language: 'plaintext',
        }}
        colors={defaultDark}
        isLightTheme={false}
      />,
    );
    await screen.findByTestId('mock-diff-editor');
    expect(getGitDiff).not.toHaveBeenCalled();
    expect(screen.getByTitle('Read-only comparison')).toBeTruthy();
    expect(screen.queryByTestId('git-diff-refresh')).toBeNull();
    expect(diffProps.at(-1)!.original).toBe('from clipboard');
    expect(diffProps.at(-1)!.modified).toBe('from document');
    expect(diffProps.at(-1)!.options.readOnly).toBe(true);
  });
});
