import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CaseSensitive, ChevronRight, FileText, Regex, Replace, Search, WholeWord, X } from 'lucide-react';
import './WorkspaceTools.css';
import { useTheme } from './theme/ThemeContext';
import { useDebouncedValue } from './useDebouncedValue';
import { isRasterImagePath } from '../../shared/images';
import { buildFolderReplacePreviews, matchesGlobList, type FolderReplacePreview, type FolderSearchFileResult } from '../../shared/folderSearch';

/** Delay before the query (and edited tab content) is searched. */
export const FIND_IN_TABS_DEBOUNCE_MS = 150;
/** Maximum number of matches collected and listed in the results panel. */
export const MAX_FIND_IN_TABS_RESULTS = 1000;

export interface SearchableTab {
  id: string;
  title: string;
  filePath: string | null;
  content: string;
  readOnly?: boolean;
  isDirty?: boolean;
  eol?: 'LF' | 'CRLF';
  encoding?: string;
}

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  useRegex?: boolean;
}

export interface TabSearchMatch {
  tabId: string;
  tabTitle: string;
  filePath: string | null;
  lineNumber: number;
  column: number;
  matchLength: number;
  lineText: string;
  matchText: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a global RegExp for the given query and search options.
 * Returns `{ regex: null, error }` when regex compilation fails or query is empty.
 */
export function buildSearchRegex(
  query: string,
  options: SearchOptions = {},
): { regex: RegExp | null; error?: string } {
  if (!query) return { regex: null };
  let source = options.useRegex ? query : escapeRegExp(query);
  if (options.wholeWord) {
    source = `\\b(?:${source})\\b`;
  }
  const flags = options.caseSensitive ? 'g' : 'gi';
  try {
    return { regex: new RegExp(source, flags) };
  } catch (err) {
    return { regex: null, error: (err as Error).message };
  }
}

/**
 * Searches across all provided tabs and returns every line/column match, up
 * to `maxMatches`. `truncated` is true when the search stopped at the limit.
 */
export function searchInTabs(
  tabs: SearchableTab[],
  query: string,
  options: SearchOptions = {},
  maxMatches = Infinity,
): { matches: TabSearchMatch[]; error?: string; truncated?: boolean } {
  const { regex, error } = buildSearchRegex(query, options);
  if (error) return { matches: [], error };
  if (!regex) return { matches: [] };

  const matches: TabSearchMatch[] = [];

  for (const tab of tabs) {
    const lines = tab.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      regex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(lineText)) !== null) {
        if (m[0].length === 0) {
          regex.lastIndex++;
          continue;
        }
        if (matches.length >= maxMatches) return { matches, truncated: true };
        matches.push({
          tabId: tab.id,
          tabTitle: tab.title,
          filePath: tab.filePath,
          lineNumber: i + 1,
          column: m.index + 1,
          matchLength: m[0].length,
          lineText,
          matchText: m[0],
        });
      }
    }
  }

  return { matches };
}

/**
 * Expands a JavaScript replacement template (`$$`, `$&`, `` $` ``, `$'`,
 * `$1`–`$99`, `$<name>`) for a single regex match, following the same rules
 * as `String.prototype.replace`.
 */
export function expandReplacement(
  template: string,
  match: string,
  captures: (string | undefined)[],
  position: number,
  subject: string,
  namedGroups?: Record<string, string | undefined>,
): string {
  let result = '';
  for (let i = 0; i < template.length; i++) {
    const ch = template[i];
    const next = template[i + 1];
    if (ch !== '$' || next === undefined) {
      result += ch;
      continue;
    }
    if (next === '$') {
      result += '$';
      i++;
    } else if (next === '&') {
      result += match;
      i++;
    } else if (next === '`') {
      result += subject.slice(0, position);
      i++;
    } else if (next === "'") {
      result += subject.slice(position + match.length);
      i++;
    } else if (next >= '0' && next <= '9') {
      const twoDigit = template.slice(i + 1, i + 3);
      const twoIndex = /^\d\d$/.test(twoDigit) ? Number(twoDigit) : NaN;
      const oneIndex = Number(next);
      if (twoIndex >= 1 && twoIndex <= captures.length) {
        result += captures[twoIndex - 1] ?? '';
        i += 2;
      } else if (oneIndex >= 1 && oneIndex <= captures.length) {
        result += captures[oneIndex - 1] ?? '';
        i++;
      } else {
        result += ch;
      }
    } else if (next === '<' && namedGroups) {
      const close = template.indexOf('>', i + 2);
      if (close === -1) {
        result += ch;
      } else {
        result += namedGroups[template.slice(i + 2, close)] ?? '';
        i = close;
      }
    } else {
      result += ch;
    }
  }
  return result;
}

function replaceMatches(content: string, regex: RegExp, replacement: string, useRegex = false) {
  let replacements = 0;
  const updated = content.split('\n').map(line =>
    line.replace(regex, (...args: unknown[]) => {
      const matched = args[0] as string;
      if (!matched.length) return matched;
      replacements++;
      if (!useRegex) return replacement;
      const hasGroups = typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null;
      const groups = hasGroups ? args[args.length - 1] as Record<string, string | undefined> : undefined;
      const positionIndex = args.length - (hasGroups ? 3 : 2);
      const captures = args.slice(1, positionIndex) as (string | undefined)[];
      return expandReplacement(replacement, matched, captures, args[positionIndex] as number, line, groups);
    }),
  ).join('\n');
  return updated === content ? undefined : { content: updated, replacements };
}

/**
 * Replaces all occurrences of `query` with `replacement` across all provided
 * tabs. Returns the updated content per tab and the total replacement count.
 *
 * Matching runs line by line with the same regex as `searchInTabs`, so the
 * replaced occurrences are exactly the ones listed in the search results
 * (`^`/`$` anchor to each line, lookarounds and `\b` see the whole line).
 * In regex mode the replacement supports `$1`, `$&`, `$<name>`, etc.; in
 * literal mode it is inserted verbatim.
 */
export function replaceAllInTabs(
  tabs: SearchableTab[],
  query: string,
  replacement: string,
  options: SearchOptions = {},
): {
  updatedByTabId: Record<string, { content: string; replacements: number }>;
  totalReplacements: number;
  skippedReadOnlyTabs: number;
  error?: string;
} {
  const { regex, error } = buildSearchRegex(query, options);
  if (error) return { updatedByTabId: {}, totalReplacements: 0, skippedReadOnlyTabs: 0, error };
  if (!regex) return { updatedByTabId: {}, totalReplacements: 0, skippedReadOnlyTabs: 0 };

  const updatedByTabId: Record<string, { content: string; replacements: number }> = {};
  let totalReplacements = 0;
  let skippedReadOnlyTabs = 0;

  for (const tab of tabs) {
    if (tab.readOnly) {
      const hasMatch = tab.content.split('\n').some(line => {
        regex.lastIndex = 0;
        const m = regex.exec(line);
        return m !== null && m[0].length > 0;
      });
      if (hasMatch) skippedReadOnlyTabs++;
      continue;
    }
    const update = replaceMatches(tab.content, regex, replacement, options.useRegex);
    if (update) {
      updatedByTabId[tab.id] = update;
      totalReplacements += update.replacements;
    }
  }

  return { updatedByTabId, totalReplacements, skippedReadOnlyTabs };
}

interface FindInTabsPanelProps {
  isOpen: boolean;
  tabs: SearchableTab[];
  folderScopePath?: string | null;
  selectedFolderPath?: string | null;
  onReplaceInFolder?: (previews: FolderReplacePreview[]) => Promise<string>;
  onClose: () => void;
  onSelectMatch: (match: TabSearchMatch) => void | Promise<string | null>;
  onReplaceAllInTabs: (updatedByTabId: Record<string, { content: string; replacements: number }>) => void;
}

const FindInTabsPanel: React.FC<FindInTabsPanelProps> = ({
  isOpen,
  tabs,
  folderScopePath,
  selectedFolderPath,
  onReplaceInFolder,
  onClose,
  onSelectMatch,
  onReplaceAllInTabs,
}) => {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [scope, setScope] = useState<'tabs' | 'current-folder' | 'selected-folder'>('tabs');
  const [includeGlobs, setIncludeGlobs] = useState('');
  const [excludeGlobs, setExcludeGlobs] = useState('');
  const [folderMatches, setFolderMatches] = useState<TabSearchMatch[]>([]);
  const [folderStatus, setFolderStatus] = useState<string | null>(null);
  const [folderPreviews, setFolderPreviews] = useState<FolderReplacePreview[]>([]);
  const folderScanRequestRef = useRef(0);
  const previewRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const folder = scope === 'selected-folder' ? selectedFolderPath : folderScopePath;

  useEffect(() => {
    previewRequest.current++;
    setFolderPreviews([]);
    setStatusMessage(null);
  }, [query, replacement, scope, folder, caseSensitive, wholeWord, useRegex, includeGlobs, excludeGlobs, isOpen]);

  // Search on debounced inputs so typing (in the query box or the editor)
  // doesn't re-scan every tab on each keystroke, and memoize so unrelated
  // App re-renders don't trigger a search at all.
  const searchQuery = useDebouncedValue(query, FIND_IN_TABS_DEBOUNCE_MS);
  const searchTabs = useDebouncedValue(tabs, FIND_IN_TABS_DEBOUNCE_MS);
  const searchPending = query !== searchQuery;

  const { matches, error, truncated } = useMemo(
    () =>
      isOpen && scope === 'tabs'
        ? searchInTabs(searchTabs, searchQuery, { caseSensitive, wholeWord, useRegex }, MAX_FIND_IN_TABS_RESULTS)
        : { matches: [] as TabSearchMatch[] },
    [isOpen, scope, searchTabs, searchQuery, caseSensitive, wholeWord, useRegex],
  );

  useEffect(() => {
    setFolderPreviews([]);
    if (!isOpen || scope === 'tabs') {
      setFolderMatches([]);
      setFolderStatus(null);
      return;
    }
    const root = scope === 'selected-folder' ? selectedFolderPath : folderScopePath;
    if (!root || !searchQuery) {
      setFolderMatches([]);
      setFolderStatus(root ? null : 'Choose or open a folder first.');
      return;
    }

    const requestId = ++folderScanRequestRef.current;
    let cancelled = false;
    setFolderMatches([]);
    setFolderStatus('Scanning folder…');

    void (async () => {
      try {
        const w = window as any;
        if (!w.electronAPI?.listQuickOpenFiles) {
          setFolderStatus('Folder search is unavailable.');
          return;
        }
        const scan = await w.electronAPI.listQuickOpenFiles(root, requestId);
        if (cancelled || scan.cancelled) return;
        if (!scan.ok) {
          setFolderStatus(scan.error || 'Could not scan folder.');
          return;
        }

        const include = includeGlobs.split(',').map(v => v.trim()).filter(Boolean);
        const exclude = excludeGlobs.split(',').map(v => v.trim()).filter(Boolean);
        const { regex, error: regexError } = buildSearchRegex(searchQuery, {
          caseSensitive,
          wholeWord,
          useRegex,
        });
        if (regexError || !regex) {
          setFolderStatus(regexError ? `Invalid regex: ${regexError}` : null);
          return;
        }

        const openByPath = new Map(
          tabs
            .filter(tab => tab.filePath)
            .map(tab => [tab.filePath as string, tab]),
        );
        const nextMatches: TabSearchMatch[] = [];
        let unreadable = 0;
        let binary = 0;
        let paged = 0;
        for (const filePath of scan.files) {
          if (cancelled) return;
          if (!matchesGlobList(filePath, include, exclude)) continue;
          if (isRasterImagePath(filePath)) {
            binary++;
            continue;
          }
          let content: string | null = null;
          const openTab = openByPath.get(filePath);
          if (openTab) {
            content = openTab.content;
          } else if (w.electronAPI?.readFile) {
            try {
              const opened = await w.electronAPI.readFile(filePath, { trackRecent: false });
              if (opened?.paged) {
                paged++;
                continue;
              }
              content = opened?.content ?? null;
            } catch {
              unreadable++;
              continue;
            }
          }
          if (content === null) {
            unreadable++;
            continue;
          }
          if (content.includes('\u0000')) {
            binary++;
            continue;
          }
          const lines = content.split('\n');
          for (let i = 0; i < lines.length && nextMatches.length < MAX_FIND_IN_TABS_RESULTS; i++) {
            regex.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = regex.exec(lines[i])) !== null) {
              if (match[0].length === 0) {
                regex.lastIndex++;
                continue;
              }
              if (nextMatches.length >= MAX_FIND_IN_TABS_RESULTS) break;
              const tabTitle = filePath.split(/[\\/]/).pop() || filePath;
              nextMatches.push({
                tabId: openTab?.id ?? `folder:${filePath}`,
                tabTitle,
                filePath,
                lineNumber: i + 1,
                column: match.index + 1,
                matchLength: match[0].length,
                lineText: lines[i],
                matchText: match[0],
              });
            }
          }
        }
        if (!cancelled) {
          setFolderMatches(nextMatches);
          const suffix = unreadable + binary + paged > 0
            ? `; skipped ${binary} binary, ${unreadable} unreadable, ${paged} large`
            : '';
          setFolderStatus(nextMatches.length === 0 ? `No matches found${suffix}.`
            : suffix ? `${nextMatches.length} matches${suffix}` : null);
        }
      } catch {
        if (!cancelled) setFolderStatus('Folder search failed.');
      }
    })();

    return () => {
      cancelled = true;
      void window.electronAPI?.cancelQuickOpen?.(requestId);
    };
  }, [isOpen, scope, folderScopePath, selectedFolderPath, searchQuery, includeGlobs, excludeGlobs, caseSensitive, wholeWord, useRegex, tabs, refresh]);

  const effectiveMatches = scope === 'tabs' ? matches : folderMatches;
  const effectiveError = scope === 'tabs' ? error : undefined;

  const matchesByTab = useMemo(() => {
    const groups = new Map<string, { tabTitle: string; filePath: string | null; items: TabSearchMatch[] }>();
    for (const match of effectiveMatches) {
      const existing = groups.get(match.tabId);
      if (existing) {
        existing.items.push(match);
      } else {
        groups.set(match.tabId, {
          tabTitle: match.tabTitle,
          filePath: match.filePath,
          items: [match],
        });
      }
    }
    return groups;
  }, [effectiveMatches]);

  if (!isOpen) return null;

  const replaceAllDisabled = busy || !query || searchPending || !!effectiveError || effectiveMatches.length === 0 ||
    (scope !== 'tabs' && !onReplaceInFolder);

  const handleReplaceAll = () => {
    if (replaceAllDisabled) return;
    if (scope !== 'tabs' && onReplaceInFolder) {
      const request = ++previewRequest.current;
      setBusy(true);
      setStatusMessage('Preparing preview…');
      void (async () => {
        const uniquePaths = new Set(effectiveMatches.map(match => match.filePath));
        const openByPath = new Map(tabs.map(tab => [tab.filePath, tab]));
        const files: FolderSearchFileResult[] = [];
        let unreadable = 0;
        for (const filePath of uniquePaths) {
          if (request !== previewRequest.current) return;
          if (!filePath) continue;
          const open = openByPath.get(filePath);
          if (open) {
            files.push({
              filePath,
              content: open.content,
              eol: open.eol ?? 'LF',
              encoding: open.encoding,
              readOnly: open.readOnly,
              isOpen: true,
              isDirty: open.isDirty,
            });
          } else {
            try {
              const opened = await window.electronAPI.readFile(filePath, { trackRecent: false });
              if (opened && !opened.paged) {
                files.push({
                  filePath,
                  content: opened.content,
                  eol: opened.eol ?? 'LF',
                  encoding: opened.encoding,
                  isOpen: false,
                  isDirty: false,
                });
              } else unreadable++;
            } catch {
              unreadable++;
            }
          }
        }
        if (request !== previewRequest.current) return;
        const { regex } = buildSearchRegex(searchQuery, { caseSensitive, wholeWord, useRegex });
        if (!regex) throw new Error('Invalid search expression');
        const previews = buildFolderReplacePreviews(files, content =>
          replaceMatches(content, regex, replacement, useRegex));
        setFolderPreviews(previews);
        setStatusMessage(unreadable ? `Skipped ${unreadable} unreadable files.` : previews.length ? null : 'No changes to preview.');
      })().catch(error => {
        if (request === previewRequest.current) setStatusMessage(`Preview failed: ${error.message}`);
      }).finally(() => setBusy(false));
      return;
    }
    const result = replaceAllInTabs(tabs, query, replacement, {
      caseSensitive,
      wholeWord,
      useRegex,
    });
    if (result.error) return;
    const skippedSuffix =
      result.skippedReadOnlyTabs > 0
        ? ` (skipped ${result.skippedReadOnlyTabs} read-only tab${result.skippedReadOnlyTabs === 1 ? '' : 's'})`
        : '';
    if (result.totalReplacements > 0) {
      onReplaceAllInTabs(result.updatedByTabId);
      const tabCount = Object.keys(result.updatedByTabId).length;
      setStatusMessage(
        `Replaced ${result.totalReplacements} occurrence${result.totalReplacements === 1 ? '' : 's'} across ${tabCount} tab${tabCount === 1 ? '' : 's'}${skippedSuffix}.`,
      );
    } else if (result.skippedReadOnlyTabs > 0) {
      setStatusMessage(
        `Skipped ${result.skippedReadOnlyTabs} read-only tab${result.skippedReadOnlyTabs === 1 ? '' : 's'}; no writable matches replaced.`,
      );
    } else {
      setStatusMessage('No matches found to replace.');
    }
  };

  const selectedFiles = folderPreviews.filter(preview => preview.selected);

  return (
    <div
      data-testid="find-in-tabs-panel"
      role="region"
      aria-label="Find and replace"
      className="workspace-search"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
      style={{
        '--accent': colors.tabBorder,
        '--surface': colors.background,
        borderTop: `1px solid ${colors.tabHover}`,
        backgroundColor: colors.tabBackground,
        color: colors.foreground,
        flexShrink: 0,
      } as React.CSSProperties}
    >
      {/* Header / controls */}
      <div className="search-controls">
        <div className="workspace-field search-query">
        <Search size={14} />
        <input
          data-testid="find-in-tabs-query"
          autoFocus
          value={query}
          aria-label="Find"
          placeholder={scope === 'tabs' ? 'Find in open tabs' : 'Find in folder'}
          onChange={e => {
            setQuery(e.target.value);
            if (statusMessage) setStatusMessage(null);
          }}
        />
        {([
          ['case', 'Match Case', CaseSensitive, caseSensitive, setCaseSensitive],
          ['word', 'Match Whole Word', WholeWord, wholeWord, setWholeWord],
          ['regex', 'Use Regular Expression', Regex, useRegex, setUseRegex],
        ] as const).map(([id, title, Icon, active, toggle]) => (
          <button key={id} type="button" className="workspace-action" data-testid={`find-in-tabs-${id}-toggle`}
            title={title} aria-label={title} aria-pressed={active} onClick={() => toggle(!active)}>
            <Icon size={15} />
          </button>
        ))}
        </div>
        <div className="workspace-field search-replace">
          <Replace size={14} />
          <input data-testid="find-in-tabs-replace" value={replacement} aria-label="Replace with"
            placeholder="Replace with" onChange={e => setReplacement(e.target.value)} />
          <button type="button" className="workspace-action search-primary"
            data-testid="find-in-tabs-replace-all-btn" disabled={replaceAllDisabled} onClick={handleReplaceAll}>
            {scope === 'tabs' ? 'Replace all' : 'Preview changes'}
          </button>
        </div>
        <select
          data-testid="find-in-tabs-scope"
          aria-label="Search scope"
          value={scope}
          onChange={e => setScope(e.target.value as 'tabs' | 'current-folder' | 'selected-folder')}
          className="workspace-field"
        >
          <option value="tabs">Open tabs</option>
          <option value="current-folder">Current folder</option>
          {selectedFolderPath && <option value="selected-folder">Selected folder</option>}
        </select>
        <button type="button" className="workspace-action search-close" data-testid="find-in-tabs-close-btn"
          title="Close (Esc)" aria-label="Close find and replace" onClick={onClose}><X size={16} /></button>
      </div>
      {scope !== 'tabs' && (
        <div className="search-filters">
          <label className="workspace-field">Include
            <input data-testid="find-in-tabs-include" value={includeGlobs} placeholder="*.ts, *.md"
              onChange={e => setIncludeGlobs(e.target.value)} />
          </label>
          <label className="workspace-field">Exclude
            <input data-testid="find-in-tabs-exclude" value={excludeGlobs} placeholder="dist/**"
              onChange={e => setExcludeGlobs(e.target.value)} />
          </label>
        </div>
      )}
      <div className="search-summary">
        {scope !== 'tabs' && folder && <span title={folder}>{folder}</span>}
        <span
          data-testid="find-in-tabs-summary"
          role="status"
        >
          {effectiveError
            ? `Invalid regex: ${effectiveError}`
            : searchQuery
            ? scope === 'tabs' && truncated
              ? `${MAX_FIND_IN_TABS_RESULTS}+ matches (showing the first ${MAX_FIND_IN_TABS_RESULTS})`
              : scope === 'tabs'
                ? `${effectiveMatches.length} match${effectiveMatches.length === 1 ? '' : 'es'} in ${matchesByTab.size} tab${matchesByTab.size === 1 ? '' : 's'}`
                : folderStatus ?? `${effectiveMatches.length} folder match${effectiveMatches.length === 1 ? '' : 'es'}`
            : scope === 'tabs'
              ? statusMessage ?? `Searching ${tabs.length} open tab${tabs.length === 1 ? '' : 's'}`
              : folderStatus ?? 'Choose a folder scope and enter a search.'}
        </span>

      </div>

      {/* Results list */}
      <div
        data-testid="find-in-tabs-results"
        className="search-results"
        style={{
          flexGrow: 1,
          overflowY: 'auto',
          padding: '6px 12px',
          fontSize: '12px',
        }}
      >
        {folderPreviews.length > 0 && (
          <div data-testid="folder-replace-preview">
            <div className="preview-header">
              <strong>{selectedFiles.length} of {folderPreviews.length} files selected</strong>
              <button
                type="button"
                data-testid="folder-replace-confirm"
                onClick={async () => {
                  if (!onReplaceInFolder) return;
                  setBusy(true);
                  setFolderPreviews([]);
                  setStatusMessage('Replacing…');
                  try {
                    setStatusMessage(await onReplaceInFolder(selectedFiles));
                    setRefresh(n => n + 1);
                  } finally {
                    setBusy(false);
                  }
                }}
                disabled={busy || !selectedFiles.length}
                className="workspace-action search-primary"
              >
                Replace Selected
              </button>
              <button
                type="button"
                data-testid="folder-replace-cancel"
                onClick={() => setFolderPreviews([])}
                className="workspace-action"
              >
                Cancel
              </button>
            </div>
            {folderPreviews.map(preview => (
              <label key={preview.filePath} className="preview-file" title={preview.filePath}>
                <input
                  type="checkbox"
                  checked={preview.selected}
                  disabled={!!preview.skipReason}
                  onChange={e => setFolderPreviews(prev => prev.map(item =>
                    item.filePath === preview.filePath ? { ...item, selected: e.target.checked } : item
                  ))}
                />
                <span>{preview.filePath}</span>
                <small>{preview.skipReason ?? `${preview.replacements} replacement${preview.replacements === 1 ? '' : 's'}`}</small>
                {!preview.skipReason && <code><del>{preview.before}</del><ins>{preview.after}</ins></code>}
              </label>
            ))}
          </div>
        )}
        {statusMessage && (
          <div
            data-testid="find-in-tabs-status"
            style={{ marginBottom: '6px', fontSize: '12px', opacity: 0.85 }}
          >
            {statusMessage}
          </div>
        )}
        {!searchQuery && !statusMessage && !folderStatus && (
          <div className="search-hint">
            <Search size={16} />{scope === 'tabs' ? 'Find text across open tabs' : 'Find text in this folder'}
          </div>
        )}
        {scope === 'tabs' && searchQuery && !effectiveError && effectiveMatches.length === 0 && (
          <div data-testid="find-in-tabs-empty" className="search-hint">
            No matches found across open tabs.
          </div>
        )}
        {!folderPreviews.length && Array.from(matchesByTab.entries()).map(([tabId, group]) => (
          <details open key={tabId} className="search-group" data-testid={`find-in-tabs-group-${tabId}`}>
            <summary title={group.filePath ?? group.tabTitle}>
              <ChevronRight size={14} /><FileText size={14} />
              <strong>{group.tabTitle}</strong><small>{group.items.length}</small>
              <span>{group.filePath?.slice(0, -group.tabTitle.length)}</span>
            </summary>
            {group.items.map((item, idx) => (
              <button type="button" className="search-hit"
                key={`${item.lineNumber}:${item.column}:${idx}`}
                data-testid={`find-in-tabs-match-${tabId}-${idx}`}
                onClick={async () => {
                  const error = await onSelectMatch(item);
                  if (error) setStatusMessage(error);
                }}
                title={item.lineText}
              >
                <span style={{ opacity: 0.6, minWidth: '56px', flexShrink: 0 }}>
                  {item.lineNumber}:{item.column}
                </span>
                <span>{item.column > 33 && '…'}{item.lineText.slice(Math.max(0, item.column - 33), item.column - 1)}<mark>{item.matchText}</mark>{item.lineText.slice(item.column - 1 + item.matchLength)}</span>
              </button>
            ))}
          </details>
        ))}
        {truncated && (
          <div data-testid="find-in-tabs-truncated" style={{ opacity: 0.7, padding: '4px 0' }}>
            Only the first {MAX_FIND_IN_TABS_RESULTS} matches are shown. Refine your search to narrow the results.
          </div>
        )}
      </div>
    </div>
  );
};

export default FindInTabsPanel;
