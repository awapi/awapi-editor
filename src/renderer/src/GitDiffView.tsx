import React, { useEffect, useState } from 'react';
import * as MonacoReact from '@monaco-editor/react';
import type { ThemeColors } from './theme/ThemeContext';
import { GIT_ERROR_COLOR } from './GitDialogCommon';
import { Clipboard, Columns2, FileText, Lock, RefreshCw, Rows2 } from 'lucide-react';
import './WorkspaceTools.css';
import { inferLanguageFromFilename } from './languages';
import { getGitTargetCwd, type GitTarget } from './gitMenu';
import { formatEditorFontFamilyForCss } from '../../shared/editorPreferences';

const DiffEditorComponent: React.ComponentType<Record<string, unknown>> | undefined = (
  MonacoReact as unknown as { DiffEditor?: React.ComponentType<Record<string, unknown>> }
).DiffEditor;

export type GitDiffViewMode = 'sideBySide' | 'inline';

/** localStorage key remembering the last chosen diff layout. */
export const GIT_DIFF_VIEW_MODE_KEY = 'awapi.gitDiffViewMode';

function loadViewMode(): GitDiffViewMode {
  try {
    return window.localStorage.getItem(GIT_DIFF_VIEW_MODE_KEY) === 'inline' ? 'inline' : 'sideBySide';
  } catch {
    return 'sideBySide';
  }
}

type DiffState =
  | { kind: 'loading' }
  | { kind: 'error'; error: string }
  | { kind: 'ready'; original: string; modified: string; binary: boolean };

/** Builds the `getGitDiff` options for a target (undefined = plain HEAD vs working tree). */
export function getGitDiffOptions(
  target: GitTarget,
): { revision?: string; staged?: boolean; oldPath?: string } | undefined {
  if (target.revision) return { revision: target.revision, oldPath: target.oldPath };
  if (!target.staged && !target.oldPath) return undefined;
  return { ...(target.staged ? { staged: true } : {}), ...(target.oldPath ? { oldPath: target.oldPath } : {}) };
}

/** Left/right pane captions for a diff target. */
export function getGitDiffLabels(target: GitTarget): { original: string; modified: string } {
  const shortRev = target.revision?.slice(0, 7);
  return {
    original: shortRev ? `${shortRev}^ (parent)` : 'HEAD',
    modified: shortRev ?? (target.staged ? 'Index (staged)' : 'Working tree'),
  };
}

export interface GitDiffViewProps {
  target?: GitTarget;
  /** Direct, transient text diff (for example, clipboard vs active document). */
  directDiff?: {
    original: string;
    modified: string;
    originalLabel: string;
    modifiedLabel: string;
    language?: string;
  };
  colors: ThemeColors;
  isLightTheme: boolean;
  /** Changing this re-fetches the diff (e.g. after a save or a git action). */
  reloadToken?: number;
  /** Extra buttons rendered at the right of the toolbar. */
  toolbarExtra?: React.ReactNode;
  /** Monaco font size; the popup uses 13, the editor tab matches the main editor. */
  fontSize?: number;
  /** Optional Monaco font family override from editor preferences. */
  fontFamily?: string | null;
  /** Re-fetch when the window regains focus (files may have changed in another tool). */
  refreshOnFocus?: boolean;
}

/**
 * Read-only Monaco diff of a file: HEAD vs working tree, HEAD vs index (`staged`),
 * or a commit vs its parent (`revision`). Used both by the Git diff popup window
 * and by diff tabs in the main editor area.
 */
export const GitDiffView: React.FC<GitDiffViewProps> = ({
  target,
  directDiff,
  colors,
  isLightTheme,
  reloadToken = 0,
  toolbarExtra,
  fontSize = 13,
  fontFamily,
  refreshOnFocus = false,
}) => {
  const [state, setState] = useState<DiffState>({ kind: 'loading' });
  const [viewMode, setViewMode] = useState<GitDiffViewMode>(loadViewMode);
  const [manualReload, setManualReload] = useState(0);

  const changeViewMode = (mode: GitDiffViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(GIT_DIFF_VIEW_MODE_KEY, mode);
    } catch {
      // Storage unavailable: the choice just isn't remembered.
    }
  };

  useEffect(() => {
    if (directDiff) {
      setState({
        kind: 'ready',
        original: directDiff.original,
        modified: directDiff.modified,
        binary: false,
      });
      return;
    }
    if (!target) {
      setState({ kind: 'error', error: 'No diff target was provided.' });
      return;
    }
    let cancelled = false;
    void window.electronAPI.getGitDiff(getGitTargetCwd(target), target.path, getGitDiffOptions(target)).then(res => {
      if (cancelled) return;
      setState(res.ok ? { kind: 'ready', ...res } : { kind: 'error', error: res.error });
    });
    return () => {
      cancelled = true;
    };
  }, [target, directDiff, reloadToken, manualReload]);

  useEffect(() => {
    if (!refreshOnFocus) return;
    const onFocus = () => setManualReload(n => n + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshOnFocus]);

  const language = directDiff?.language ?? (target ? inferLanguageFromFilename(target.path) : 'plaintext');
  const labels = directDiff
    ? { original: directDiff.originalLabel, modified: directDiff.modifiedLabel }
    : target
      ? getGitDiffLabels(target)
      : { original: 'Original', modified: 'Modified' };

  return (
    <div data-testid="git-diff-view" style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, height: '100%', minHeight: 0 }}>
      <div className="comparison-header" style={{ color: colors.foreground, '--accent': colors.tabBorder } as React.CSSProperties}>
        {viewMode === 'sideBySide' ? (
          <>
            <span title={labels.original}>{directDiff && <Clipboard size={14} />}<b>{labels.original}</b></span>
            <span title={labels.modified}>{directDiff && <FileText size={14} />}<b>{labels.modified}</b></span>
          </>
        ) : (
          <span title={`${labels.original} → ${labels.modified}`}><b>{labels.original} → {labels.modified}</b></span>
        )}
        <div role="group" aria-label="Diff layout">
          {directDiff && <span className="comparison-lock" title="Read-only comparison"><Lock size={12} />Read-only</span>}
          <button
            type="button"
            data-testid="git-diff-side-by-side"
            aria-pressed={viewMode === 'sideBySide'}
            onClick={() => changeViewMode('sideBySide')}
            className="workspace-action" aria-label="Side by side" title="Side by side"
          >
            <Columns2 size={14} /><span>Side by side</span>
          </button>
          <button
            type="button"
            data-testid="git-diff-inline"
            aria-pressed={viewMode === 'inline'}
            onClick={() => changeViewMode('inline')}
            className="workspace-action" aria-label="Inline" title="Inline"
          >
            <Rows2 size={14} /><span>Inline</span>
          </button>
          {!directDiff && <button
            type="button"
            data-testid="git-diff-refresh"
            title="Refresh diff"
            onClick={() => setManualReload(n => n + 1)}
            className="workspace-action" aria-label="Refresh diff"
          >
            <RefreshCw size={14} />
          </button>}
          {toolbarExtra}
        </div>
      </div>
      <div style={{ flex: 1, minHeight: 0, border: `1px solid ${colors.tabHover}` }}>
        {state.kind === 'loading' && <div style={{ padding: '10px', opacity: 0.7 }}>Loading diff…</div>}
        {state.kind === 'error' && (
          <div data-testid="git-diff-error" style={{ padding: '10px', color: GIT_ERROR_COLOR }}>
            {state.error}
          </div>
        )}
        {state.kind === 'ready' && state.binary && (
          <div data-testid="git-diff-binary" style={{ padding: '10px', opacity: 0.7 }}>
            Binary file — no text diff available.
          </div>
        )}
        {state.kind === 'ready' && !state.binary && DiffEditorComponent && (
          <DiffEditorComponent
            height="100%"
            theme={isLightTheme ? 'light' : 'vs-dark'}
            original={state.original}
            modified={state.modified}
            originalLanguage={language}
            modifiedLanguage={language}
            options={{
              renderSideBySide: viewMode === 'sideBySide',
              // Monaco otherwise silently falls back to inline below ~900px wide.
              useInlineViewWhenSpaceIsLimited: false,
              readOnly: true,
              originalEditable: false,
              minimap: { enabled: false },
              fontSize,
              ...(fontFamily !== undefined ? { fontFamily: formatEditorFontFamilyForCss(fontFamily) } : {}),
              // Re-layout when the container is resized.
              automaticLayout: true,
            }}
          />
        )}
      </div>
    </div>
  );
};

export default GitDiffView;
