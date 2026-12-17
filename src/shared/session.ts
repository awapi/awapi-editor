import type { EncodingKind } from './encodings';
import type { TabViewState } from './layout';

export interface SessionTab {
  id: string;
  title: string;
  filePath: string | null;
  content: string;
  isDirty: boolean;
  /** Explicit Monaco language override (undefined = infer from filename). */
  language?: string;
  /** Line-ending kind used when saving this tab. Defaults to LF on restore. */
  eol?: 'LF' | 'CRLF';
  /** Character encoding used when saving this tab. Defaults to utf-8 on restore. */
  encoding?: EncodingKind;
  /** Per-tab editor theme override (light/dark). Undefined = follow global theme. */
  themeOverride?: 'light' | 'dark';
  /** Per-tab read-only lock state. */
  readOnly?: boolean;
  /** Per-tab cursor and scroll reading position. */
  viewState?: TabViewState;
}

export interface SessionData {
  activeTabId: string | null;
  tabs: SessionTab[];
  recoveryWarning?: string;
}
