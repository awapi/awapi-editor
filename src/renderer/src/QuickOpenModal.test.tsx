import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { ThemeProvider } from './theme/ThemeContext';
import QuickOpenModal from './QuickOpenModal';

function renderModal(
  props: Partial<React.ComponentProps<typeof QuickOpenModal>> = {},
) {
  const defaultProps: React.ComponentProps<typeof QuickOpenModal> = {
    isOpen: true,
    tabs: [
      { id: 't1', title: 'App.tsx', filePath: '/repo/src/App.tsx', isDirty: false },
      { id: 't2', title: 'Untitled-1', filePath: null, isDirty: true },
    ],
    activeTabId: 't1',
    explorerFolderPath: '/repo',
    favoriteFolders: ['/fav/alpha'],
    onSelectTab: vi.fn(),
    onSelectFile: vi.fn(),
    onSelectFolder: vi.fn(),
    onClose: vi.fn(),
    onRestoreFallbackFocus: vi.fn(),
    ...props,
  };

  return {
    ...render(
      <ThemeProvider>
        <QuickOpenModal {...defaultProps} />
      </ThemeProvider>,
    ),
    props: defaultProps,
  };
}

describe('QuickOpenModal', () => {
  const mockGetRecentEntries = vi.fn();
  const mockListQuickOpenFiles = vi.fn();
  const mockCancelQuickOpen = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRecentEntries.mockResolvedValue({
      recentFiles: ['/repo/README.md'],
      recentFolders: ['/recent/beta'],
    });
    mockListQuickOpenFiles.mockResolvedValue({
      ok: true,
      files: ['/repo/src/a/index.ts', '/repo/src/b/index.ts'],
      truncated: false,
      cancelled: false,
    });
    mockCancelQuickOpen.mockResolvedValue(undefined);

    (window as unknown as { electronAPI: Record<string, unknown> }).electronAPI = {
      getRecentEntries: mockGetRecentEntries,
      listQuickOpenFiles: mockListQuickOpenFiles,
      cancelQuickOpen: mockCancelQuickOpen,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows deduplicated items with distinguishing paths and filters by fuzzy query', async () => {
    renderModal();

    await waitFor(() => {
      expect(screen.getAllByTestId('quick-open-option').length).toBe(7);
    });

    // Distinguishing paths for the two duplicate index.ts files.
    const details = screen.getAllByTestId('quick-open-detail').map(el => el.textContent);
    expect(details).toContain('a');
    expect(details).toContain('b');

    // Type a fuzzy query and wait for debounced filtering.
    const input = screen.getByTestId('quick-open-input');
    fireEvent.change(input, { target: { value: 'b/idx' } });

    await waitFor(() => {
      const options = screen.getAllByTestId('quick-open-option');
      expect(options).toHaveLength(1);
      expect(options[0].textContent).toContain('index.ts');
      expect(options[0].textContent).toContain('b');
    });
  });

  it('uses the latest input on immediate Enter, including when the previous list was empty', async () => {
    const { props } = renderModal();
    await screen.findAllByText('index.ts');
    vi.useFakeTimers();
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'End' });
    fireEvent.change(input, { target: { value: 'zzzzzzz' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSelectFolder).not.toHaveBeenCalled();
    expect(props.onSelectTab).not.toHaveBeenCalled();
    expect(props.onSelectFile).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(100); });
    expect(screen.queryByRole('option')).toBeNull();
    fireEvent.change(input, { target: { value: 'b/idx' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSelectFile).toHaveBeenCalledWith('/repo/src/b/index.ts');
  });

  it('navigates with ArrowDown, ArrowUp, Home, End, PageDown, PageUp and selects on Enter', async () => {
    const { props } = renderModal();

    await waitFor(() => {
      expect(screen.getAllByTestId('quick-open-option').length).toBe(7);
    });

    const input = screen.getByTestId('quick-open-input');
    const getSelectedIndex = () =>
      screen.getAllByTestId('quick-open-option').findIndex(el => el.getAttribute('aria-selected') === 'true');

    expect(getSelectedIndex()).toBe(0);

    // ArrowUp wraps to last item.
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(getSelectedIndex()).toBe(6);

    // ArrowDown wraps back to 0.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(getSelectedIndex()).toBe(0);

    // End jumps to last, Home jumps to first.
    fireEvent.keyDown(input, { key: 'End' });
    expect(getSelectedIndex()).toBe(6);
    fireEvent.keyDown(input, { key: 'Home' });
    expect(getSelectedIndex()).toBe(0);

    // PageDown clamps to last, PageUp clamps to first.
    fireEvent.keyDown(input, { key: 'PageDown' });
    expect(getSelectedIndex()).toBe(6);
    fireEvent.keyDown(input, { key: 'PageUp' });
    expect(getSelectedIndex()).toBe(0);

    // Move to second item (Untitled-1 tab) and press Enter.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(props.onSelectTab).toHaveBeenCalledWith('t2');
  });

  it('restores focus to previously focused element and cancels query on Escape', async () => {
    const triggerBtn = document.createElement('button');
    triggerBtn.textContent = 'Trigger';
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();
    expect(document.activeElement).toBe(triggerBtn);

    const onClose = vi.fn();
    renderModal({ onClose });

    const input = screen.getByTestId('quick-open-input');
    expect(document.activeElement).toBe(input);

    await waitFor(() => {
      expect(screen.getAllByTestId('quick-open-option').length).toBe(7);
    });

    fireEvent.keyDown(input, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockCancelQuickOpen).toHaveBeenCalled();
    expect(document.activeElement).toBe(triggerBtn);

    document.body.removeChild(triggerBtn);
  });

  it('removes loaded files before the next folder scan resolves', async () => {
    mockGetRecentEntries.mockResolvedValue({ recentFiles: [], recentFolders: [] });
    const { rerender, props } = renderModal({ tabs: [], favoriteFolders: [] });
    await screen.findAllByText('index.ts');
    mockListQuickOpenFiles.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      rerender(
        <ThemeProvider>
          <QuickOpenModal {...props} explorerFolderPath="/other" />
        </ThemeProvider>,
      );
    });
    expect(screen.queryByText('index.ts')).toBeNull();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(props.onSelectFile).not.toHaveBeenCalled();
  });

  it('ignores stale async folder results when root changes before earlier query resolves', async () => {
    let resolveFirst!: (val: unknown) => void;
    let resolveSecond!: (val: unknown) => void;

    mockListQuickOpenFiles
      .mockImplementationOnce(() => new Promise(res => { resolveFirst = res; }))
      .mockImplementationOnce(() => new Promise(res => { resolveSecond = res; }));

    const { rerender, props } = renderModal({ explorerFolderPath: '/repo-old' });

    // Switch root before first scan completes.
    rerender(
      <ThemeProvider>
        <QuickOpenModal {...props} explorerFolderPath="/repo-new" />
      </ThemeProvider>,
    );

    expect(mockCancelQuickOpen).toHaveBeenCalled();

    // Resolve the newer query first, then resolve the stale query late.
    await act(async () => {
      resolveSecond({ ok: true, files: ['/repo-new/fresh.ts'], truncated: false, cancelled: false });
    });

    await waitFor(() => {
      expect(screen.getByTestId('quick-open-listbox').textContent).toContain('fresh.ts');
    });

    await act(async () => {
      resolveFirst({ ok: true, files: ['/repo-old/stale.ts'], truncated: false, cancelled: false });
    });

    // Stale file must NOT overwrite the newer results.
    expect(screen.getByTestId('quick-open-listbox').textContent).toContain('fresh.ts');
    expect(screen.getByTestId('quick-open-listbox').textContent).not.toContain('stale.ts');
  });

  it('displays an inline error when opening an unreadable/missing file fails', async () => {
    const onSelectFile = vi.fn().mockResolvedValue('Could not open file.');
    renderModal({ tabs: [], favoriteFolders: [], onSelectFile });

    await waitFor(() => {
      expect(screen.getAllByTestId('quick-open-option').length).toBeGreaterThan(0);
    });

    const input = screen.getByTestId('quick-open-input');
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('quick-open-error').textContent).toBe('Could not open file.');
    });
  });
});
