import React, { useEffect, useState } from 'react';
import * as MonacoReact from '@monaco-editor/react';
import type { ThemeColors } from './theme/ThemeContext';
import { GIT_ERROR_COLOR, gitButtonStyle } from './GitDialogCommon';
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
  target: GitTarget;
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

  const toggleStyle = (active: boolean): React.CSSProperties => ({
    ...gitButtonStyle(colors, active ? 'primary' : 'secondary'),
    padding: '3px 10px',
    fontSize: '12px',
  });

  useEffect(() => {
    let cancelled = false;
    void window.electronAPI.getGitDiff(getGitTargetCwd(target), target.path, getGitDiffOptions(target)).then(res => {
      if (cancelled) return;
      setState(res.ok ? { kind: 'ready', ...res } : { kind: 'error', error: res.error });
    });
    return () => {
      cancelled = true;
    };
  }, [target, reloadToken, manualReload]);

  useEffect(() => {
    if (!refreshOnFocus) return;
    const onFocus = () => setManualReload(n => n + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshOnFocus]);

  const language = inferLanguageFromFilename(target.path);
  const labels = getGitDiffLabels(target);

  return (
    <div data-testid="git-diff-view" style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, height: '100%', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
        {viewMode === 'sideBySide' ? (
          <>
            <span style={{ flex: 1, opacity: 0.7 }}>{labels.original}</span>
            <span style={{ flex: 1, opacity: 0.7 }}>{labels.modified}</span>
          </>
        ) : (
          <span style={{ flex: 1, opacity: 0.7 }}>{labels.original} → {labels.modified}</span>
        )}
        <div role="group" aria-label="Diff layout" style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
          <button
            type="button"
            data-testid="git-diff-side-by-side"
            aria-pressed={viewMode === 'sideBySide'}
            onClick={() => changeViewMode('sideBySide')}
            style={toggleStyle(viewMode === 'sideBySide')}
          >
            Side by side
          </button>
          <button
            type="button"
            data-testid="git-diff-inline"
            aria-pressed={viewMode === 'inline'}
            onClick={() => changeViewMode('inline')}
            style={toggleStyle(viewMode === 'inline')}
          >
            Inline
          </button>
          <button
            type="button"
            data-testid="git-diff-refresh"
            title="Refresh diff"
            onClick={() => setManualReload(n => n + 1)}
            style={toggleStyle(false)}
          >
            Refresh
          </button>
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
