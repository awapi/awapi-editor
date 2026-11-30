import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  FileText,
  GitBranch,
  Minus,
  Plus,
  RefreshCw,
  Undo2,
} from 'lucide-react';
import { useTheme } from './theme/ThemeContext';
import { FileIcon } from './FileIcon';
import {
  GIT_CHANGE_BADGES,
  GIT_CHANGE_LABELS,
  toGitFileStatus,
  type GitChangeKind,
  type GitOperation,
  type GitSourceControlFile,
  type GitSourceControlResult,
} from '../../shared/git';
import type { GitMenuAction, GitTarget } from './gitMenu';
import { GIT_ERROR_COLOR, gitButtonStyle } from './GitDialogCommon';
import { sidebarRowStyle } from './sidebarPanels';

/** localStorage key remembering whether the Source Control section is expanded. */
export const SOURCE_CONTROL_EXPANDED_KEY = 'awapi.explorer.sourceControlExpanded';
/** Default maximum height of the Source Control list before it scrolls internally. */
export const SOURCE_CONTROL_MAX_HEIGHT = 260;
/** Rows rendered per group; huge change sets (e.g. a forgotten build folder) are truncated. */
export const SOURCE_CONTROL_MAX_ROWS = 300;

export type SourceControlGroup = 'staged' | 'unstaged' | 'conflicted';

type OkResult = Extract<GitSourceControlResult, { ok: true }>;

const GROUP_TITLES: Record<SourceControlGroup, string> = {
  conflicted: 'Merge Changes',
  staged: 'Staged Changes',
  unstaged: 'Changes',
};

const DARK_BADGE_COLORS: Record<GitChangeKind, string> = {
  modified: '#e2c08d',
  typechange: '#e2c08d',
  added: '#81b88b',
  deleted: '#c74e39',
  renamed: '#73c991',
  copied: '#73c991',
  untracked: '#73c991',
  conflicted: '#e4676b',
};

const LIGHT_BADGE_COLORS: Record<GitChangeKind, string> = {
  modified: '#895503',
  typechange: '#895503',
  added: '#587c0c',
  deleted: '#ad0707',
  renamed: '#007100',
  copied: '#007100',
  untracked: '#007100',
  conflicted: '#ad0707',
};

/** Color of a change's letter badge and file name in the current theme. */
export function getChangeBadgeColor(kind: GitChangeKind, isLightTheme: boolean): string {
  return (isLightTheme ? LIGHT_BADGE_COLORS : DARK_BADGE_COLORS)[kind];
}

/** Splits a repo-relative path into its file name and parent folder (`''` at the root). */
export function splitRepoPath(path: string): { name: string; dir: string } {
  const sep = path.lastIndexOf('/');
  return sep < 0 ? { name: path, dir: '' } : { name: path.slice(sep + 1), dir: path.slice(0, sep) };
}

/** Total number of rows (staged + unstaged + conflicted) shown in the header badge. */
export function getSourceControlCount(result: GitSourceControlResult | null): number {
  if (!result || !result.ok) return 0;
  return result.staged.length + result.unstaged.length + result.conflicted.length;
}

/** Git target used for repository-wide actions (Commit, Push, Pull, Fetch, Switch). */
export function getRepoTarget(repoRoot: string): GitTarget {
  return { path: repoRoot, isDirectory: true, isRoot: true, status: 'modified', cwd: repoRoot };
}

/**
 * Diff window target for a row: HEAD vs index for staged rows, HEAD vs working
 * tree otherwise. Git runs from the repo root since a deleted file's folder may be gone.
 */
export function buildDiffTarget(file: GitSourceControlFile, repoRoot: string, group: SourceControlGroup): GitTarget {
  const staged = group === 'staged';
  return {
    path: file.absPath,
    isDirectory: false,
    isRoot: false,
    status: toGitFileStatus(file.kind, staged),
    cwd: repoRoot,
    ...(staged ? { staged: true } : {}),
    ...(file.oldAbsPath ? { oldPath: file.oldAbsPath } : {}),
  };
}

/**
 * Paths for a group-wide operation. The repo root (`.`) is the cheapest pathspec,
 * but it would also touch unmerged files, so list files explicitly during conflicts.
 */
export function getGroupOperationPaths(files: GitSourceControlFile[], repoRoot: string, hasConflicts: boolean): string[] {
  return hasConflicts ? files.map(f => f.absPath) : [repoRoot];
}

/** True when the Source Control section renders (a repository, or a Git error to show). */
export function isSourceControlVisible(result: GitSourceControlResult | null): boolean {
  return !!result && (result.ok || result.reason === 'error');
}

/** Persisted expanded state of the Source Control section (defaults to expanded). */
export function loadSourceControlExpanded(): boolean {
  try {
    return window.localStorage.getItem(SOURCE_CONTROL_EXPANDED_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveSourceControlExpanded(expanded: boolean): void {
  try {
    window.localStorage.setItem(SOURCE_CONTROL_EXPANDED_KEY, expanded ? 'true' : 'false');
  } catch {
    // Storage unavailable: the choice just isn't remembered.
  }
}

interface PendingDiscard {
  title: string;
  message: string;
  paths: string[];
}

export interface SourceControlPanelProps {
  result: GitSourceControlResult | null;
  isLightTheme: boolean;
  activeRowBg: string;
  subtleTextColor: string;
  /** Section header style shared with the other Explorer sections. */
  headerStyle: React.CSSProperties;
  onRefresh: () => void;
  /** Runs an Explorer Git action (opens the Commit / Diff / Switch dialog, or Pull / Push / Fetch). */
  onGitAction: (action: GitMenuAction, target: GitTarget) => void;
  onOpenFile: (absPath: string) => void;
  /** Opens a row's diff in the main editor. Falls back to the Diff popup window (`onGitAction('diff')`) when omitted. */
  onOpenDiff?: (target: GitTarget) => void;
  /** Called after stage / unstage / discard so the panel and the Explorer overlays refresh. */
  onChanged: () => void;
  maxListHeight?: number;
  /** Controlled expanded state; the panel manages (and persists) its own when omitted. */
  expanded?: boolean;
  /** Called on header click when `expanded` is controlled. */
  onToggleExpanded?: () => void;
  /** Overrides for the outer section style (used by the Explorer's resizable layout). */
  sectionStyle?: React.CSSProperties;
  /** Overrides for the scrollable body style (height / flex sizing). */
  bodyStyle?: React.CSSProperties;
  /** Ref to the scrollable body, so the Explorer can measure it while resizing. */
  bodyRef?: React.Ref<HTMLDivElement>;
  /** Right-click on the section header (the Explorer opens its "Hide Source Control" menu). */
  onHeaderContextMenu?: (event: React.MouseEvent<HTMLDivElement>) => void;
}

/**
 * Explorer "Source Control" section: lists uncommitted changes (staged,
 * unstaged/untracked, and merge conflicts) of the workspace repository.
 * Clicking a row opens its diff; hover actions stage, unstage, discard, or open
 * the file. Hidden outside a Git repository.
 */
export const SourceControlPanel: React.FC<SourceControlPanelProps> = ({
  result,
  isLightTheme,
  activeRowBg,
  subtleTextColor,
  headerStyle,
  onRefresh,
  onGitAction,
  onOpenFile,
  onOpenDiff,
  onChanged,
  maxListHeight = SOURCE_CONTROL_MAX_HEIGHT,
  expanded: controlledExpanded,
  onToggleExpanded,
  sectionStyle,
  bodyStyle,
  bodyRef,
  onHeaderContextMenu,
}) => {
  const { colors } = useTheme();
  const [internalExpanded, setInternalExpanded] = useState<boolean>(loadSourceControlExpanded);
  const isControlled = controlledExpanded !== undefined;
  const expanded = isControlled ? controlledExpanded : internalExpanded;
  const [collapsedGroups, setCollapsedGroups] = useState<Set<SourceControlGroup>>(new Set());
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscard | null>(null);

  const toggleExpanded = () => {
    if (isControlled) {
      onToggleExpanded?.();
      return;
    }
    setInternalExpanded(prev => {
      saveSourceControlExpanded(!prev);
      return !prev;
    });
  };

  const toggleGroup = (group: SourceControlGroup) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  };

  const runOperation = useCallback(
    async (op: GitOperation) => {
      setBusy(true);
      setOpError(null);
      try {
        const res = await window.electronAPI.runGitOperation(op);
        if (!res.ok) setOpError(res.error);
      } catch (err) {
        setOpError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
        onChanged();
      }
    },
    [onChanged],
  );

  useEffect(() => {
    if (!pendingDiscard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingDiscard(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDiscard]);

  // Not a repository (or Git missing): the section is hidden entirely.
  if (!result || !isSourceControlVisible(result)) return null;

  const ok: OkResult | null = result.ok ? result : null;
  const repoRoot = ok?.repoRoot ?? '';
  const count = getSourceControlCount(result);
  const hasConflicts = (ok?.conflicted.length ?? 0) > 0;

  const iconBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    padding: 0,
    border: 'none',
    borderRadius: '4px',
    backgroundColor: 'transparent',
    color: colors.foreground,
    opacity: 0.75,
    cursor: 'pointer',
    flexShrink: 0,
  };

  const headerButton = (
    testId: string,
    title: string,
    icon: React.ReactNode,
    onClick: () => void,
    disabled = false,
  ) => (
    <button
      type="button"
      data-testid={testId}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={e => {
        e.stopPropagation();
        onClick();
      }}
      style={{ ...iconBtnStyle, opacity: disabled ? 0.35 : iconBtnStyle.opacity, cursor: disabled ? 'default' : 'pointer' }}
    >
      {icon}
    </button>
  );

  const askDiscard = (files: GitSourceControlFile[], all: boolean) => {
    const tracked = files.filter(f => f.kind !== 'untracked');
    if (tracked.length === 0) return;
    setPendingDiscard({
      title: all ? 'Discard All Changes' : 'Discard Changes',
      message: all
        ? `Discard unstaged changes in ${tracked.length} file${tracked.length === 1 ? '' : 's'}? Staged changes and untracked files are kept. This cannot be undone.`
        : `Discard unstaged changes in "${splitRepoPath(tracked[0].path).name}"? This cannot be undone.`,
      paths: all ? getGroupOperationPaths(tracked, repoRoot, hasConflicts) : [tracked[0].absPath],
    });
  };

  const confirmDiscard = () => {
    if (!pendingDiscard) return;
    const { paths } = pendingDiscard;
    setPendingDiscard(null);
    void runOperation({ kind: 'discard', cwd: repoRoot, paths });
  };

  const renderRow = (file: GitSourceControlFile, group: SourceControlGroup) => {
    const key = `${group}:${file.path}`;
    const hovered = hoveredRow === key;
    const { name, dir } = splitRepoPath(file.path);
    const color = getChangeBadgeColor(file.kind, isLightTheme);
    const label = GIT_CHANGE_LABELS[file.kind];
    const deletedOnDisk = file.kind === 'deleted' && group !== 'staged';
    const tooltip = `${file.path}${file.oldPath ? ` (from ${file.oldPath})` : ''} — ${label}${group === 'staged' ? ' (staged)' : ''}`;

    const rowAction = (action: string, title: string, icon: React.ReactNode, onClick: () => void) => (
      <button
        type="button"
        data-testid={`source-control-${action}-${group}-${file.path}`}
        title={title}
        aria-label={`${title}: ${file.path}`}
        disabled={busy}
        onClick={e => {
          e.stopPropagation();
          onClick();
        }}
        style={{ ...iconBtnStyle, width: '18px', height: '18px', opacity: busy ? 0.35 : 0.8 }}
      >
        {icon}
      </button>
    );

    return (
      <div
        key={key}
        role="treeitem"
        aria-selected={false}
        data-testid={`source-control-row-${group}-${file.path}`}
        title={tooltip}
        onClick={() => {
          const target = buildDiffTarget(file, repoRoot, group);
          if (onOpenDiff) onOpenDiff(target);
          else onGitAction('diff', target);
        }}
        onMouseEnter={() => setHoveredRow(key)}
        onMouseLeave={() => setHoveredRow(prev => (prev === key ? null : prev))}
        style={{
          ...sidebarRowStyle,
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '0 8px 0 22px',
          cursor: 'pointer',
          fontSize: '13px',
          backgroundColor: hovered ? colors.tabHover : 'transparent',
        }}
      >
        <FileIcon filename={name} size={15} />
        <span
          style={{
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            flexShrink: 1,
            minWidth: 0,
            color,
            textDecoration: file.kind === 'deleted' ? 'line-through' : undefined,
          }}
        >
          {name}
        </span>
        <span
          style={{
            fontSize: '11px',
            color: subtleTextColor,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            flex: 1,
            minWidth: 0,
          }}
        >
          {dir}
        </span>
        {hovered && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '1px', flexShrink: 0 }}>
            {!deletedOnDisk && rowAction('open', 'Open File', <FileText size={13} />, () => onOpenFile(file.absPath))}
            {group === 'unstaged' &&
              file.kind !== 'untracked' &&
              rowAction('discard', 'Discard Changes', <Undo2 size={13} />, () => askDiscard([file], false))}
            {group === 'staged'
              ? rowAction('unstage', 'Unstage Changes', <Minus size={13} />, () =>
                  void runOperation({ kind: 'unstage', cwd: repoRoot, paths: [file.absPath] }),
                )
              : rowAction('stage', group === 'conflicted' ? 'Mark as Resolved (Stage)' : 'Stage Changes', <Plus size={13} />, () =>
                  void runOperation({ kind: 'add', cwd: repoRoot, paths: [file.absPath] }),
                )}
          </span>
        )}
        <span
          role="img"
          aria-label={label}
          data-testid={`source-control-badge-${group}-${file.path}`}
          style={{ width: '12px', textAlign: 'center', fontSize: '11px', fontWeight: 700, color, flexShrink: 0 }}
        >
          {GIT_CHANGE_BADGES[file.kind]}
        </span>
      </div>
    );
  };

  const renderGroup = (group: SourceControlGroup, files: GitSourceControlFile[]) => {
    if (files.length === 0) return null;
    const collapsed = collapsedGroups.has(group);
    const groupButtons: React.ReactNode[] = [];
    if (group === 'staged') {
      groupButtons.push(
        headerButton('source-control-unstage-all', 'Unstage All Changes', <Minus size={13} />, () =>
          void runOperation({ kind: 'unstage', cwd: repoRoot, paths: getGroupOperationPaths(files, repoRoot, hasConflicts) }),
        busy),
      );
    } else if (group === 'unstaged') {
      if (files.some(f => f.kind !== 'untracked')) {
        groupButtons.push(
          headerButton('source-control-discard-all', 'Discard All Changes', <Undo2 size={13} />, () => askDiscard(files, true), busy),
        );
      }
      groupButtons.push(
        headerButton('source-control-stage-all', 'Stage All Changes', <Plus size={13} />, () =>
          void runOperation({ kind: 'add', cwd: repoRoot, paths: getGroupOperationPaths(files, repoRoot, hasConflicts) }),
        busy),
      );
    }
    const visible = files.slice(0, SOURCE_CONTROL_MAX_ROWS);
    return (
      <div role="group" aria-label={GROUP_TITLES[group]} data-testid={`source-control-group-${group}`}>
        <div
          data-testid={`source-control-group-header-${group}`}
          onClick={() => toggleGroup(group)}
          style={{
            ...sidebarRowStyle,
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            padding: '0 8px',
            fontSize: '11px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <span style={{ flexGrow: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {GROUP_TITLES[group]}
          </span>
          {groupButtons.map((btn, i) => (
            <React.Fragment key={i}>{btn}</React.Fragment>
          ))}
          <span
            data-testid={`source-control-group-count-${group}`}
            style={{ fontSize: '10px', padding: '0 5px', borderRadius: '8px', backgroundColor: colors.tabHover, opacity: 0.85 }}
          >
            {files.length}
          </span>
        </div>
        {!collapsed && (
          <div role="tree" aria-label={GROUP_TITLES[group]}>
            {visible.map(file => renderRow(file, group))}
            {files.length > visible.length && (
              <div
                data-testid={`source-control-more-${group}`}
                style={{ padding: '2px 8px 2px 22px', fontSize: '11px', color: subtleTextColor }}
              >
                …and {files.length - visible.length} more
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const repoTarget = ok ? getRepoTarget(repoRoot) : null;

  return (
    <div
      data-testid="source-control-section"
      style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', ...sectionStyle }}
    >
      <div
        data-testid="source-control-header"
        role="button"
        aria-expanded={expanded}
        onClick={toggleExpanded}
        onContextMenu={onHeaderContextMenu}
        style={{ ...headerStyle, borderTop: 'none', flexShrink: 0 }}
      >
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span style={{ flexGrow: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Source Control</span>
        {repoTarget && (
          <span
            data-testid="source-control-header-actions"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginRight: '2px', textTransform: 'none' }}
          >
            {headerButton('source-control-commit-btn', 'Commit…', <Check size={14} />, () => onGitAction('commit', repoTarget))}
            {headerButton('source-control-pull-btn', 'Pull', <ArrowDownToLine size={13} />, () => onGitAction('pull', repoTarget))}
            {headerButton('source-control-push-btn', 'Push', <ArrowUpFromLine size={13} />, () => onGitAction('push', repoTarget))}
            {headerButton('source-control-refresh-btn', 'Refresh Source Control', <RefreshCw size={12} />, onRefresh)}
          </span>
        )}
        <span
          data-testid="source-control-count"
          style={{ fontSize: '10px', padding: '0 5px', borderRadius: '8px', backgroundColor: colors.tabHover, opacity: 0.85 }}
        >
          {count}
        </span>
      </div>

      {expanded && (
        <div
          ref={bodyRef}
          data-testid="source-control-body"
          style={{
            padding: '2px 0 4px',
            maxHeight: `${maxListHeight}px`,
            overflowY: 'auto',
            overflowX: 'hidden',
            borderBottom: `1px solid ${colors.tabHover}`,
            ...bodyStyle,
          }}
        >
          {!ok && !result.ok && (
            <div data-testid="source-control-error" style={{ padding: '6px 12px', fontSize: '12px', color: GIT_ERROR_COLOR }}>
              {result.error}
            </div>
          )}
          {ok && repoTarget && (
            <>
              <div
                data-testid="source-control-branch"
                style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '2px 8px 2px 10px', fontSize: '12px' }}
              >
                <GitBranch size={13} style={{ flexShrink: 0, opacity: 0.8 }} />
                <button
                  type="button"
                  data-testid="source-control-branch-name"
                  title={`${ok.branch ?? 'Detached HEAD'}${ok.upstream ? ` → ${ok.upstream}` : ''} — Switch/Checkout…`}
                  onClick={() => onGitAction('switch', repoTarget)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: colors.foreground,
                    padding: 0,
                    font: 'inherit',
                    cursor: 'pointer',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    minWidth: 0,
                  }}
                >
                  {ok.branch ?? 'Detached HEAD'}
                </button>
                {(ok.ahead > 0 || ok.behind > 0) && (
                  <span
                    data-testid="source-control-ahead-behind"
                    title={`${ok.behind} to pull, ${ok.ahead} to push`}
                    style={{ fontSize: '11px', color: subtleTextColor, whiteSpace: 'nowrap' }}
                  >
                    {ok.behind > 0 ? `↓${ok.behind}` : ''}
                    {ok.behind > 0 && ok.ahead > 0 ? ' ' : ''}
                    {ok.ahead > 0 ? `↑${ok.ahead}` : ''}
                  </span>
                )}
                {ok.mergeInProgress && (
                  <span
                    data-testid="source-control-merging"
                    style={{ fontSize: '10px', padding: '0 4px', borderRadius: '3px', backgroundColor: activeRowBg }}
                  >
                    MERGING
                  </span>
                )}
                <span style={{ flex: 1 }} />
                {headerButton('source-control-fetch-btn', 'Fetch', <CloudDownload size={13} />, () => onGitAction('fetch', repoTarget))}
              </div>
              {opError && (
                <div
                  role="alert"
                  data-testid="source-control-op-error"
                  style={{ display: 'flex', gap: '6px', padding: '4px 12px', fontSize: '11px', color: GIT_ERROR_COLOR }}
                >
                  <span style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{opError}</span>
                  <button
                    type="button"
                    aria-label="Dismiss"
                    onClick={() => setOpError(null)}
                    style={{ border: 'none', background: 'transparent', color: colors.foreground, cursor: 'pointer', padding: 0 }}
                  >
                    ×
                  </button>
                </div>
              )}
              {count === 0 ? (
                <div data-testid="source-control-empty" style={{ padding: '6px 12px', fontSize: '12px', color: subtleTextColor }}>
                  No changes.
                </div>
              ) : (
                <>
                  {renderGroup('conflicted', ok.conflicted)}
                  {renderGroup('staged', ok.staged)}
                  {renderGroup('unstaged', ok.unstaged)}
                </>
              )}
            </>
          )}
        </div>
      )}

      {pendingDiscard &&
        createPortal(
          <div
            data-testid="source-control-confirm-overlay"
            onClick={() => setPendingDiscard(null)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 10002,
              backgroundColor: 'rgba(0,0,0,0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="source-control-confirm-title"
              data-testid="source-control-confirm"
              onClick={e => e.stopPropagation()}
              style={{
                width: '380px',
                maxWidth: '90vw',
                padding: '14px 16px',
                backgroundColor: colors.tabBackground,
                color: colors.foreground,
                border: `1px solid ${colors.tabHover}`,
                borderRadius: '6px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                fontSize: '13px',
              }}
            >
              <div id="source-control-confirm-title" style={{ fontWeight: 600, marginBottom: '8px' }}>
                {pendingDiscard.title}
              </div>
              <div data-testid="source-control-confirm-message" style={{ marginBottom: '14px', lineHeight: 1.4 }}>
                {pendingDiscard.message}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  data-testid="source-control-confirm-cancel"
                  onClick={() => setPendingDiscard(null)}
                  style={gitButtonStyle(colors)}
                  autoFocus
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="source-control-confirm-ok"
                  onClick={confirmDiscard}
                  style={gitButtonStyle(colors, 'danger')}
                >
                  Discard
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export default SourceControlPanel;
