import React from 'react';
import type { ThemeColors } from './theme/ThemeContext';
import { GitModal, gitButtonStyle } from './GitDialogCommon';
import type { GitTarget } from './gitMenu';
import { getGitDialogTitle } from '../../shared/gitDialog';
import { GitDiffView } from './GitDiffView';

export { GIT_DIFF_VIEW_MODE_KEY, type GitDiffViewMode } from './GitDiffView';

interface GitDiffDialogProps {
  target: GitTarget;
  colors: ThemeColors;
  isLightTheme: boolean;
  onClose: () => void;
}

/** Git diff popup window: a {@link GitDiffView} wrapped in the shared Git modal chrome. */
export const GitDiffDialog: React.FC<GitDiffDialogProps> = ({ target, colors, isLightTheme, onClose }) => (
  <GitModal
    title={getGitDialogTitle({ kind: 'diff', target })}
    testId="git-diff-dialog"
    colors={colors}
    onClose={onClose}
    footer={
      <button type="button" onClick={onClose} style={gitButtonStyle(colors)}>
        Close
      </button>
    }
  >
    <GitDiffView target={target} colors={colors} isLightTheme={isLightTheme} />
  </GitModal>
);

export default GitDiffDialog;
