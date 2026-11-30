import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from './theme/ThemeContext';
import { SIDEBAR_ROW_HEIGHT } from './sidebarPanels';
import {
  SourceControlPanel,
  SOURCE_CONTROL_EXPANDED_KEY,
  SOURCE_CONTROL_MAX_ROWS,
  buildDiffTarget,
  getChangeBadgeColor,
  getGroupOperationPaths,
  getRepoTarget,
  getSourceControlCount,
  isSourceControlVisible,
  loadSourceControlExpanded,
  saveSourceControlExpanded,
  splitRepoPath,
  type SourceControlPanelProps,
} from './SourceControlPanel';
import type { GitSourceControlFile, GitSourceControlResult } from '../../shared/git';

const file = (path: string, kind: GitSourceControlFile['kind'], extra: Partial<GitSourceControlFile> = {}): GitSourceControlFile => ({
  path,
  kind,
  absPath: `/repo/${path}`,
  ...extra,
});

const okResult = (overrides: Partial<Extract<GitSourceControlResult, { ok: true }>> = {}): GitSourceControlResult => ({
  ok: true,
  repoRoot: '/repo',
  mergeInProgress: false,
  branch: 'main',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  noCommits: false,
  staged: [file('src/staged.ts', 'modified')],
  unstaged: [file('src/app.ts', 'modified'), file('notes.md', 'untracked'), file('gone.ts', 'deleted')],
  conflicted: [],
  ...overrides,
});

describe('SourceControlPanel helpers', () => {
  it('splits repo paths into name and folder', () => {
    expect(splitRepoPath('src/renderer/App.tsx')).toEqual({ name: 'App.tsx', dir: 'src/renderer' });
    expect(splitRepoPath('README.md')).toEqual({ name: 'README.md', dir: '' });
  });

  it('counts every row and treats failures as zero', () => {
    expect(getSourceControlCount(okResult())).toBe(4);
    expect(getSourceControlCount(null)).toBe(0);
    expect(getSourceControlCount({ ok: false, reason: 'not-a-repo', error: 'x' })).toBe(0);
  });

  it('builds diff targets: HEAD vs index for staged rows, HEAD vs work tree otherwise, from the repo root', () => {
    const renamed = file('b.ts', 'renamed', { oldPath: 'a.ts', oldAbsPath: '/repo/a.ts' });
    expect(buildDiffTarget(renamed, '/repo', 'staged')).toEqual({
      path: '/repo/b.ts',
      isDirectory: false,
      isRoot: false,
      status: 'renamed',
      cwd: '/repo',
      staged: true,
      oldPath: '/repo/a.ts',
    });
    expect(buildDiffTarget(file('x.ts', 'untracked'), '/repo', 'unstaged')).toEqual({
      path: '/repo/x.ts',
      isDirectory: false,
      isRoot: false,
      status: 'untracked',
      cwd: '/repo',
    });
    expect(getRepoTarget('/repo')).toMatchObject({ path: '/repo', isDirectory: true, isRoot: true, cwd: '/repo' });
  });

  it('uses the repo root for group operations unless conflicts require explicit paths', () => {
    const files = [file('a.ts', 'modified'), file('b.ts', 'deleted')];
    expect(getGroupOperationPaths(files, '/repo', false)).toEqual(['/repo']);
    expect(getGroupOperationPaths(files, '/repo', true)).toEqual(['/repo/a.ts', '/repo/b.ts']);
  });

  it('picks theme-specific badge colors', () => {
    expect(getChangeBadgeColor('modified', false)).not.toBe(getChangeBadgeColor('modified', true));
    expect(getChangeBadgeColor('deleted', false)).toMatch(/^#/);
  });
});

describe('SourceControlPanel component', () => {
  let runGitOperation: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.localStorage.clear();
    runGitOperation = vi.fn(async () => ({ ok: true, output: '' }));
    (window as any).electronAPI = { runGitOperation };
  });

  const renderPanel = (props: Partial<SourceControlPanelProps> = {}) => {
    const handlers = {
      onRefresh: vi.fn(),
      onGitAction: vi.fn(),
      onOpenFile: vi.fn(),
      onChanged: vi.fn(),
    };
    const utils = render(
      <ThemeProvider>
        <SourceControlPanel
          result={okResult()}
          isLightTheme={false}
          activeRowBg="#37373d"
          subtleTextColor="#888"
          headerStyle={{ display: 'flex' }}
          {...handlers}
          {...props}
        />
      </ThemeProvider>,
    );
    return { ...utils, ...handlers };
  };

  it('is hidden outside a repository, when Git is missing, and before the first load', () => {
    const { container, rerender } = renderPanel({ result: { ok: false, reason: 'not-a-repo', error: 'Not a Git repository.' } });
    expect(screen.queryByTestId('source-control-section')).toBeNull();
    rerender(
      <ThemeProvider>
        <SourceControlPanel
          result={null}
          isLightTheme={false}
          activeRowBg=""
          subtleTextColor=""
          headerStyle={{}}
          onRefresh={vi.fn()}
          onGitAction={vi.fn()}
          onOpenFile={vi.fn()}
          onChanged={vi.fn()}
        />
      </ThemeProvider>,
    );
    expect(container.querySelector('[data-testid="source-control-section"]')).toBeNull();
  });

  it('shows Git errors inside the section', () => {
    renderPanel({ result: { ok: false, reason: 'error', error: 'index corrupt' } });
    expect(screen.getByTestId('source-control-error').textContent).toBe('index corrupt');
    expect(screen.queryByTestId('source-control-commit-btn')).toBeNull();
  });

  it('groups changes with status badges, folder hints, counts, and branch info', () => {
    renderPanel({ result: okResult({ ahead: 2, behind: 1, mergeInProgress: true }) });
    expect(screen.getByTestId('source-control-count').textContent).toBe('4');
    expect(screen.getByTestId('source-control-group-count-staged').textContent).toBe('1');
    expect(screen.getByTestId('source-control-group-count-unstaged').textContent).toBe('3');
    expect(screen.queryByTestId('source-control-group-conflicted')).toBeNull();

    expect(screen.getByTestId('source-control-badge-staged-src/staged.ts').textContent).toBe('M');
    expect(screen.getByTestId('source-control-badge-unstaged-notes.md').textContent).toBe('U');
    expect(screen.getByTestId('source-control-badge-unstaged-gone.ts').textContent).toBe('D');
    const row = screen.getByTestId('source-control-row-unstaged-src/app.ts');
    expect(row.textContent).toContain('app.ts');
    expect(row.textContent).toContain('src');
    expect(row.style.height).toBe(`${SIDEBAR_ROW_HEIGHT}px`);
    expect(screen.getByTestId('source-control-group-header-unstaged').style.height).toBe(`${SIDEBAR_ROW_HEIGHT}px`);

    expect(screen.getByTestId('source-control-branch-name').textContent).toBe('main');
    expect(screen.getByTestId('source-control-ahead-behind').textContent).toBe('↓1 ↑2');
    expect(screen.getByTestId('source-control-merging')).toBeTruthy();
  });

  it('shows an empty state for a clean repository and labels a detached HEAD', () => {
    renderPanel({ result: okResult({ staged: [], unstaged: [], branch: null }) });
    expect(screen.getByTestId('source-control-empty').textContent).toBe('No changes.');
    expect(screen.getByTestId('source-control-branch-name').textContent).toBe('Detached HEAD');
    expect(screen.queryByTestId('source-control-ahead-behind')).toBeNull();
  });

  it('lists merge conflicts in their own group', () => {
    renderPanel({ result: okResult({ conflicted: [file('c.ts', 'conflicted')] }) });
    expect(screen.getByTestId('source-control-badge-conflicted-c.ts').textContent).toBe('!');
    expect(screen.getByTestId('source-control-count').textContent).toBe('5');
  });

  it('remembers the collapsed state and collapses sub-groups', () => {
    const { unmount } = renderPanel();
    fireEvent.click(screen.getByTestId('source-control-group-header-unstaged'));
    expect(screen.queryByTestId('source-control-row-unstaged-src/app.ts')).toBeNull();
    expect(screen.getByTestId('source-control-row-staged-src/staged.ts')).toBeTruthy();

    fireEvent.click(screen.getByTestId('source-control-header'));
    expect(screen.queryByTestId('source-control-body')).toBeNull();
    expect(window.localStorage.getItem(SOURCE_CONTROL_EXPANDED_KEY)).toBe('false');
    unmount();

    renderPanel();
    expect(screen.queryByTestId('source-control-body')).toBeNull();
    expect(screen.getByTestId('source-control-header').getAttribute('aria-expanded')).toBe('false');
  });

  it('runs repository actions from the header without toggling the section', () => {
    const { onGitAction, onRefresh } = renderPanel();
    fireEvent.click(screen.getByTestId('source-control-commit-btn'));
    fireEvent.click(screen.getByTestId('source-control-push-btn'));
    fireEvent.click(screen.getByTestId('source-control-pull-btn'));
    fireEvent.click(screen.getByTestId('source-control-fetch-btn'));
    fireEvent.click(screen.getByTestId('source-control-branch-name'));
    fireEvent.click(screen.getByTestId('source-control-refresh-btn'));
    expect(onGitAction.mock.calls.map(([action]) => action)).toEqual(['commit', 'push', 'pull', 'fetch', 'switch']);
    expect(onGitAction.mock.calls[0][1]).toMatchObject({ path: '/repo', isRoot: true, cwd: '/repo' });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('source-control-body')).toBeTruthy();
  });

  it('spaces the header action buttons apart and away from the count badge', () => {
    renderPanel();
    const actions = screen.getByTestId('source-control-header-actions');
    expect(actions.style.gap).toBe('5px');
    expect(actions.style.marginRight).toBe('2px');
    expect(actions.contains(screen.getByTestId('source-control-commit-btn'))).toBe(true);
    expect(actions.contains(screen.getByTestId('source-control-refresh-btn'))).toBe(true);
    expect(actions.contains(screen.getByTestId('source-control-count'))).toBe(false);
    expect(screen.getByTestId('source-control-commit-btn').style.width).toBe('20px');
    expect(screen.getByTestId('source-control-commit-btn').style.height).toBe('20px');
  });

  it('forwards a right-click on the header without toggling the section', () => {
    const onHeaderContextMenu = vi.fn();
    renderPanel({ onHeaderContextMenu });
    fireEvent.contextMenu(screen.getByTestId('source-control-header'));
    expect(onHeaderContextMenu).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('source-control-body')).toBeTruthy();
  });

  it('opens the diff on row click (staged rows compare with the index)', () => {
    const { onGitAction } = renderPanel();
    fireEvent.click(screen.getByTestId('source-control-row-staged-src/staged.ts'));
    expect(onGitAction).toHaveBeenLastCalledWith('diff', expect.objectContaining({ path: '/repo/src/staged.ts', staged: true }));
    fireEvent.click(screen.getByTestId('source-control-row-unstaged-gone.ts'));
    const target = onGitAction.mock.calls.at(-1)![1];
    expect(target).toMatchObject({ path: '/repo/gone.ts', status: 'deleted', cwd: '/repo' });
    expect(target.staged).toBeUndefined();
  });

  it('opens the diff in the editor via onOpenDiff instead of the popup when provided', () => {
    const onOpenDiff = vi.fn();
    const { onGitAction } = renderPanel({ onOpenDiff });
    fireEvent.click(screen.getByTestId('source-control-row-staged-src/staged.ts'));
    expect(onOpenDiff).toHaveBeenCalledWith(expect.objectContaining({ path: '/repo/src/staged.ts', staged: true }));
    expect(onGitAction).not.toHaveBeenCalledWith('diff', expect.anything());
  });

  it('stages, unstages, and opens files from hover actions, then refreshes', async () => {
    const { onChanged, onOpenFile } = renderPanel();
    fireEvent.mouseEnter(screen.getByTestId('source-control-row-unstaged-src/app.ts'));
    fireEvent.click(screen.getByTestId('source-control-stage-unstaged-src/app.ts'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(runGitOperation).toHaveBeenLastCalledWith({ kind: 'add', cwd: '/repo', paths: ['/repo/src/app.ts'] });

    fireEvent.click(screen.getByTestId('source-control-open-unstaged-src/app.ts'));
    expect(onOpenFile).toHaveBeenCalledWith('/repo/src/app.ts');

    fireEvent.mouseEnter(screen.getByTestId('source-control-row-staged-src/staged.ts'));
    fireEvent.click(screen.getByTestId('source-control-unstage-staged-src/staged.ts'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(runGitOperation).toHaveBeenLastCalledWith({ kind: 'unstage', cwd: '/repo', paths: ['/repo/src/staged.ts'] });

    // Deleted files cannot be opened; untracked files cannot be discarded.
    fireEvent.mouseEnter(screen.getByTestId('source-control-row-unstaged-gone.ts'));
    expect(screen.queryByTestId('source-control-open-unstaged-gone.ts')).toBeNull();
    fireEvent.mouseEnter(screen.getByTestId('source-control-row-unstaged-notes.md'));
    expect(screen.queryByTestId('source-control-discard-unstaged-notes.md')).toBeNull();
  });

  it('stages and unstages whole groups', async () => {
    const { onChanged } = renderPanel();
    fireEvent.click(screen.getByTestId('source-control-stage-all'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(runGitOperation).toHaveBeenLastCalledWith({ kind: 'add', cwd: '/repo', paths: ['/repo'] });
    fireEvent.click(screen.getByTestId('source-control-unstage-all'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(runGitOperation).toHaveBeenLastCalledWith({ kind: 'unstage', cwd: '/repo', paths: ['/repo'] });
  });

  it('asks for confirmation before discarding and can be canceled', async () => {
    const { onChanged } = renderPanel();
    fireEvent.mouseEnter(screen.getByTestId('source-control-row-unstaged-src/app.ts'));
    fireEvent.click(screen.getByTestId('source-control-discard-unstaged-src/app.ts'));
    expect(screen.getByTestId('source-control-confirm-message').textContent).toContain('"app.ts"');
    fireEvent.click(screen.getByTestId('source-control-confirm-cancel'));
    expect(screen.queryByTestId('source-control-confirm')).toBeNull();
    expect(runGitOperation).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('source-control-discard-unstaged-src/app.ts'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('source-control-confirm')).toBeNull();

    fireEvent.click(screen.getByTestId('source-control-discard-unstaged-src/app.ts'));
    fireEvent.click(screen.getByTestId('source-control-confirm-ok'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(runGitOperation).toHaveBeenCalledWith({ kind: 'discard', cwd: '/repo', paths: ['/repo/src/app.ts'] });
  });

  it('discards all tracked changes, listing files explicitly during a merge conflict', async () => {
    renderPanel({ result: okResult({ conflicted: [file('c.ts', 'conflicted')] }) });
    fireEvent.click(screen.getByTestId('source-control-discard-all'));
    expect(screen.getByTestId('source-control-confirm-message').textContent).toContain('2 files');
    fireEvent.click(screen.getByTestId('source-control-confirm-ok'));
    await waitFor(() =>
      expect(runGitOperation).toHaveBeenCalledWith({ kind: 'discard', cwd: '/repo', paths: ['/repo/src/app.ts', '/repo/gone.ts'] }),
    );
  });

  it('shows operation failures inline', async () => {
    runGitOperation.mockResolvedValueOnce({ ok: false, error: 'fatal: index.lock exists' });
    renderPanel();
    fireEvent.click(screen.getByTestId('source-control-stage-all'));
    expect((await screen.findByTestId('source-control-op-error')).textContent).toContain('index.lock exists');
  });

  it('truncates very large groups', () => {
    const many = Array.from({ length: SOURCE_CONTROL_MAX_ROWS + 5 }, (_, i) => file(`f${i}.txt`, 'untracked'));
    renderPanel({ result: okResult({ staged: [], unstaged: many }) });
    expect(screen.getByTestId('source-control-more-unstaged').textContent).toContain('5 more');
    expect(screen.getByTestId('source-control-count').textContent).toBe(String(SOURCE_CONTROL_MAX_ROWS + 5));
  });

  it('supports a controlled expanded state without touching storage', () => {
    const onToggleExpanded = vi.fn();
    const { rerender } = renderPanel({ expanded: false, onToggleExpanded });
    expect(screen.queryByTestId('source-control-body')).toBeNull();
    fireEvent.click(screen.getByTestId('source-control-header'));
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);
    // Still collapsed until the parent changes the prop.
    expect(screen.queryByTestId('source-control-body')).toBeNull();
    expect(window.localStorage.getItem(SOURCE_CONTROL_EXPANDED_KEY)).toBeNull();

    rerender(
      <ThemeProvider>
        <SourceControlPanel
          result={okResult()}
          isLightTheme={false}
          activeRowBg=""
          subtleTextColor=""
          headerStyle={{}}
          onRefresh={vi.fn()}
          onGitAction={vi.fn()}
          onOpenFile={vi.fn()}
          onChanged={vi.fn()}
          expanded={true}
          onToggleExpanded={onToggleExpanded}
        />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('source-control-body')).toBeTruthy();
  });

  it('applies section / body style overrides and exposes the body element', () => {
    const bodyRef = React.createRef<HTMLDivElement>();
    renderPanel({
      sectionStyle: { flex: '1 1 0px' },
      bodyStyle: { height: '120px', maxHeight: '120px' },
      bodyRef,
    });
    expect(screen.getByTestId('source-control-section').style.flex).toBe('1 1 0px');
    const body = screen.getByTestId('source-control-body');
    expect(body.style.height).toBe('120px');
    expect(body.style.maxHeight).toBe('120px');
    expect(body.style.overflowY).toBe('auto');
    expect(bodyRef.current).toBe(body);
  });
});

describe('Source Control visibility and persisted expanded state', () => {
  beforeEach(() => window.localStorage.clear());

  it('is visible for repositories and Git errors only', () => {
    expect(isSourceControlVisible(okResult())).toBe(true);
    expect(isSourceControlVisible({ ok: false, reason: 'error', error: 'boom' })).toBe(true);
    expect(isSourceControlVisible({ ok: false, reason: 'not-a-repo', error: 'Not a Git repository.' })).toBe(false);
    expect(isSourceControlVisible(null)).toBe(false);
  });

  it('defaults to expanded and round-trips through localStorage', () => {
    expect(loadSourceControlExpanded()).toBe(true);
    saveSourceControlExpanded(false);
    expect(window.localStorage.getItem(SOURCE_CONTROL_EXPANDED_KEY)).toBe('false');
    expect(loadSourceControlExpanded()).toBe(false);
    saveSourceControlExpanded(true);
    expect(loadSourceControlExpanded()).toBe(true);
  });
});
