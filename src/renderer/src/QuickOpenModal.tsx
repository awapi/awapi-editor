import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from './theme/ThemeContext';
import { FileIcon, FolderIcon } from './FileIcon';
import { useDebouncedValue } from './useDebouncedValue';
import {
  buildQuickOpenItems,
  rankQuickOpenItems,
  QUICK_OPEN_MAX_RESULTS,
  type QuickOpenItem,
  type QuickOpenTabInput,
} from '../../shared/quickOpen';

interface QuickOpenModalProps {
  isOpen: boolean;
  tabs: readonly QuickOpenTabInput[];
  activeTabId: string | null;
  explorerFolderPath: string | null;
  favoriteFolders: readonly string[];
  onSelectTab: (tabId: string) => void;
  /** Returns an error message when the file cannot be opened, or null/void on success. */
  onSelectFile: (filePath: string) => Promise<string | null | void> | string | null | void;
  onSelectFolder: (dirPath: string) => void;
  onClose: () => void;
  onRestoreFallbackFocus?: () => void;
}

const PAGE_STEP = 10;
const QUERY_DEBOUNCE_MS = 40;

function renderHighlightedLabel(label: string, indices: readonly number[], accentColor: string): React.ReactNode {
  if (!indices.length) return label;
  const set = new Set(indices);
  const parts: React.ReactNode[] = [];
  let buf = '';
  let bufHighlighted = false;

  const flush = (key: number) => {
    if (!buf) return;
    if (bufHighlighted) {
      parts.push(
        <span key={key} style={{ color: accentColor, fontWeight: 700 }}>
          {buf}
        </span>,
      );
    } else {
      parts.push(<React.Fragment key={key}>{buf}</React.Fragment>);
    }
    buf = '';
  };

  for (let i = 0; i < label.length; i++) {
    const isHit = set.has(i);
    if (buf && isHit !== bufHighlighted) {
      flush(i);
    }
    bufHighlighted = isHit;
    buf += label[i];
  }
  flush(label.length);
  return parts;
}

const QuickOpenModal: React.FC<QuickOpenModalProps> = ({
  isOpen,
  tabs,
  activeTabId,
  explorerFolderPath,
  favoriteFolders,
  onSelectTab,
  onSelectFile,
  onSelectFolder,
  onClose,
  onRestoreFallbackFocus,
}) => {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, QUERY_DEBOUNCE_MS);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [recentFolders, setRecentFolders] = useState<string[]>([]);
  const [folderFiles, setFolderFiles] = useState<string[]>([]);
  const [isLoadingFolder, setIsLoadingFolder] = useState(false);
  const [folderTruncated, setFolderTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const requestIdRef = useRef(0);
  const wasOpenRef = useRef(false);

  // Capture previously focused element BEFORE moving focus to the search input.
  useLayoutEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const active = document.activeElement;
      previousFocusRef.current = active instanceof HTMLElement ? active : null;
      setQuery('');
      setSelectedIndex(0);
      setError(null);
      inputRef.current?.focus();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  useLayoutEffect(() => {
    setFolderFiles([]);
    setFolderTruncated(false);
    setSelectedIndex(0);
  }, [isOpen, explorerFolderPath]);

  // Fetch recent entries and recursively list current folder files with cancellation.
  useEffect(() => {
    if (!isOpen) return;

    let disposed = false;
    const reqId = ++requestIdRef.current;

    const loadRecents = async () => {
      try {
        const res = await window.electronAPI?.getRecentEntries?.();
        if (disposed || reqId !== requestIdRef.current || !res) return;
        setRecentFiles(Array.isArray(res.recentFiles) ? res.recentFiles : []);
        setRecentFolders(Array.isArray(res.recentFolders) ? res.recentFolders : []);
      } catch {
        if (!disposed && reqId === requestIdRef.current) {
          setRecentFiles([]);
          setRecentFolders([]);
        }
      }
    };

    void loadRecents();

    if (explorerFolderPath && window.electronAPI?.listQuickOpenFiles) {
      setIsLoadingFolder(true);
      void window.electronAPI
        .listQuickOpenFiles(explorerFolderPath, reqId)
        .then(res => {
          if (disposed || reqId !== requestIdRef.current) return;
          setIsLoadingFolder(false);
          if (res && res.ok && !res.cancelled) {
            setFolderFiles(res.files);
            setFolderTruncated(res.truncated);
          }
        })
        .catch(() => {
          if (!disposed && reqId === requestIdRef.current) {
            setIsLoadingFolder(false);
          }
        });
    } else {
      setIsLoadingFolder(false);
    }

    return () => {
      disposed = true;
      void window.electronAPI?.cancelQuickOpen?.(reqId);
    };
  }, [isOpen, explorerFolderPath]);

  const allItems = useMemo(
    () =>
      buildQuickOpenItems({
        tabs,
        recentFiles,
        folderFiles,
        favoriteFolders,
        recentFolders,
        workspaceRoot: explorerFolderPath,
      }),
    [tabs, recentFiles, folderFiles, favoriteFolders, recentFolders, explorerFolderPath],
  );

  const matches = useMemo(
    () => rankQuickOpenItems(allItems, debouncedQuery, QUICK_OPEN_MAX_RESULTS),
    [allItems, debouncedQuery],
  );

  // Reset highlight to first item when query changes.
  useEffect(() => {
    setSelectedIndex(0);
  }, [debouncedQuery]);

  const safeSelectedIndex = matches.length === 0 ? -1 : Math.min(selectedIndex, matches.length - 1);

  // Keep active option visible inside scrollable list.
  useEffect(() => {
    if (!isOpen || safeSelectedIndex < 0 || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-option-index="${safeSelectedIndex}"]`);
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen, safeSelectedIndex]);

  const closeAndRestoreFocus = () => {
    void window.electronAPI?.cancelQuickOpen?.(requestIdRef.current);
    onClose();
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && prev.isConnected && prev !== document.body && typeof prev.focus === 'function') {
      prev.focus();
    } else {
      onRestoreFallbackFocus?.();
    }
  };

  const activateItem = async (item: QuickOpenItem) => {
    setError(null);
    if (item.kind === 'tab' && item.tabId) {
      void window.electronAPI?.cancelQuickOpen?.(requestIdRef.current);
      onSelectTab(item.tabId);
      return;
    }
    if (item.kind === 'folder' && item.path) {
      void window.electronAPI?.cancelQuickOpen?.(requestIdRef.current);
      onSelectFolder(item.path);
      return;
    }
    if (item.kind === 'file' && item.path) {
      const errMsg = await onSelectFile(item.path);
      if (typeof errMsg === 'string' && errMsg) {
        setError(errMsg);
        return;
      }
      void window.electronAPI?.cancelQuickOpen?.(requestIdRef.current);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAndRestoreFocus();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      // A new query starts at the first match, even before the debounce fires.
      const target = query === debouncedQuery
        ? matches[safeSelectedIndex]
        : rankQuickOpenItems(allItems, query, QUICK_OPEN_MAX_RESULTS)[0];
      if (target) void activateItem(target.item);
      return;
    }

    if (matches.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev + 1) % matches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev - 1 + matches.length) % matches.length);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      setSelectedIndex(prev => Math.min(matches.length - 1, prev + PAGE_STEP));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      setSelectedIndex(prev => Math.max(0, prev - PAGE_STEP));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSelectedIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setSelectedIndex(matches.length - 1);
    }
  };

  if (!isOpen) return null;

  const activeOptionId = safeSelectedIndex >= 0 ? `quick-open-option-${safeSelectedIndex}` : undefined;

  return (
    <div
      data-testid="quick-open-backdrop"
      onClick={closeAndRestoreFocus}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10000,
        backgroundColor: 'rgba(0,0,0,0.4)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '10vh',
      }}
    >
      <div
        data-testid="quick-open-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Quick Open"
        onClick={e => e.stopPropagation()}
        style={{
          backgroundColor: colors.background,
          color: colors.foreground,
          border: `1px solid ${colors.tabHover}`,
          borderRadius: '6px',
          width: '620px',
          maxWidth: '92vw',
          boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ padding: '10px 12px', borderBottom: `1px solid ${colors.tabHover}` }}>
          <input
            ref={inputRef}
            data-testid="quick-open-input"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={true}
            aria-controls="quick-open-listbox"
            aria-activedescendant={activeOptionId}
            value={query}
            placeholder="Quick Open — type to search open tabs, recent files, folder files, or folders…"
            onChange={e => {
              setQuery(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={handleKeyDown}
            style={{
              width: '100%',
              padding: '7px 10px',
              fontSize: '13px',
              color: colors.foreground,
              backgroundColor: colors.tabHover,
              border: `1px solid ${colors.tabBorder}`,
              borderRadius: '4px',
              boxSizing: 'border-box',
              outline: 'none',
            }}
          />
          {error && (
            <div
              data-testid="quick-open-error"
              role="alert"
              style={{ marginTop: '6px', fontSize: '12px', color: '#e06c75' }}
            >
              {error}
            </div>
          )}
        </div>

        <div
          ref={listRef}
          id="quick-open-listbox"
          role="listbox"
          aria-label="Quick Open results"
          data-testid="quick-open-listbox"
          style={{
            maxHeight: '380px',
            overflowY: 'auto',
            padding: '4px 0',
          }}
        >
          {matches.length === 0 ? (
            <div
              data-testid="quick-open-empty"
              style={{ padding: '16px 14px', fontSize: '13px', opacity: 0.65, textAlign: 'center' }}
            >
              {isLoadingFolder ? 'Scanning folder…' : 'No matching tabs, files, or folders.'}
            </div>
          ) : (
            matches.map((match, idx) => {
              const { item, labelIndices } = match;
              const isSelected = idx === safeSelectedIndex;
              const isCurrentTab = item.kind === 'tab' && item.tabId === activeTabId;

              return (
                <div
                  key={item.id}
                  id={`quick-open-option-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  data-option-index={idx}
                  data-testid="quick-open-option"
                  data-source={item.source}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onMouseDown={e => {
                    // Prevent input blur before click fires.
                    e.preventDefault();
                  }}
                  onClick={() => void activateItem(item)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '6px 12px',
                    cursor: 'pointer',
                    backgroundColor: isSelected ? colors.tabHover : 'transparent',
                    borderLeft: isSelected ? `2px solid ${colors.tabBorder}` : '2px solid transparent',
                    fontSize: '13px',
                  }}
                >
                  {item.kind === 'folder' ? (
                    <FolderIcon name={item.label} size={15} />
                  ) : (
                    <FileIcon filename={item.label} size={15} />
                  )}

                  <span
                    style={{
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      flexShrink: 0,
                      maxWidth: '50%',
                    }}
                  >
                    {renderHighlightedLabel(item.label, labelIndices, colors.tabBorder)}
                    {item.isDirty && (
                      <span
                        title="Unsaved changes"
                        style={{ marginLeft: '5px', color: colors.tabBorder }}
                      >
                        ●
                      </span>
                    )}
                  </span>

                  {item.detail && (
                    <span
                      data-testid="quick-open-detail"
                      style={{
                        fontSize: '12px',
                        opacity: 0.6,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        flex: 1,
                        minWidth: 0,
                      }}
                      title={item.path ?? item.detail}
                    >
                      {item.detail}
                    </span>
                  )}

                  <span
                    style={{
                      marginLeft: 'auto',
                      fontSize: '11px',
                      opacity: 0.65,
                      whiteSpace: 'nowrap',
                      padding: '1px 6px',
                      borderRadius: '3px',
                      backgroundColor: colors.tabBackground,
                      flexShrink: 0,
                    }}
                  >
                    {isCurrentTab ? 'Active Tab' : item.sourceLabel}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '5px 12px',
            fontSize: '11px',
            opacity: 0.65,
            borderTop: `1px solid ${colors.tabHover}`,
          }}
        >
          <span>↑↓ navigate · Enter open · Esc close</span>
          <span>
            {isLoadingFolder
              ? 'Scanning folder…'
              : folderTruncated
                ? `${matches.length} shown (folder capped at 20,000 files)`
                : `${matches.length} ${matches.length === 1 ? 'result' : 'results'}`}
          </span>
        </div>
      </div>
    </div>
  );
};

export default QuickOpenModal;
