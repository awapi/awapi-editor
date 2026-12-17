import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Lock, Search, X } from 'lucide-react';
import { PAGE_BYTES, type FilePage, type PagedFile } from '../../shared/largeFile';
import { ENCODING_LABEL } from '../../shared/encodings';
import { formatByteSize } from '../../shared/images';
import { useTheme } from './theme/ThemeContext';
import './WorkspaceTools.css';

interface Props {
  path: string;
  file: PagedFile;
  findRequest: number;
}

interface DisplayPage extends FilePage {
  index: number;
  bottom?: boolean;
  match?: { start: number; length: number; prefix: string };
}

export default function LargeFileView({ path, file, findRequest }: Props) {
  const { colors } = useTheme();
  const count = Math.ceil(file.size / PAGE_BYTES);
  const request = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLPreElement>(null);
  const [page, setPage] = useState<DisplayPage>();
  const [query, setQuery] = useState('');
  const [progress, setProgress] = useState<number>();
  const [message, setMessage] = useState('');
  const busy = progress !== undefined;
  const index = page?.index ?? 0;
  const match = page?.match;

  const cancel = () => {
    request.current++;
    setProgress(undefined);
    setMessage('Cancelled');
  };

  const load = React.useCallback(async (first: number, needle = '', from = 0, bottom = false) => {
    const id = ++request.current;
    setProgress(first);
    setMessage('');
    let tail = '';
    try {
      for (let i = first; i < count; i++) {
        const data = await window.electronAPI.readLargePage(path, file, i);
        if (request.current !== id) return;
        if (!needle) {
          setPage({ ...data, index: i, bottom });
          return;
        }
        const text = tail + data.text;
        const hit = text.indexOf(needle, i === first ? from : 0);
        if (hit >= 0) {
          const start = Math.max(0, hit - tail.length);
          const prefix = tail.slice(hit);
          setPage({ ...data, index: i, match: { start, length: needle.length - prefix.length, prefix } });
          return;
        }
        // Carry only the possible prefix of a match spanning the next page.
        const begin = Math.max(i === first ? from : 0, text.length - needle.length + 1);
        tail = text.slice(begin);
        setProgress(i + 1);
      }
      setMessage(first || from ? 'No more matches. Search again from the start.' : 'No matches');
      setPage(previous => previous && { ...previous, match: undefined });
    } catch (error) {
      if (request.current === id) setMessage(error instanceof Error ? error.message : 'Could not read file.');
    } finally {
      if (request.current === id) setProgress(undefined);
    }
  }, [count, file, path]);

  useEffect(() => {
    void load(0);
    return () => { request.current++; };
  }, [load]);
  useEffect(() => {
    if (findRequest) {
      input.current?.focus();
      input.current?.select();
    }
  }, [findRequest]);
  useEffect(() => {
    if (!viewport.current || !page) return;
    if (match) viewport.current.querySelector('mark')?.scrollIntoView?.({ block: 'center' });
    else viewport.current.scrollTop = page.bottom ? viewport.current.scrollHeight : 0;
  }, [page, match]);

  return (
    <section className="large-view" aria-label="Large file viewer" data-testid="large-file-view"
      style={{ color: colors.foreground, background: colors.background, '--accent': colors.tabBorder } as React.CSSProperties}>
      <header style={{ background: colors.tabBackground }}>
        <strong><Lock size={13} />Large file · Read-only</strong>
        <form className="workspace-field" onSubmit={event => {
          event.preventDefault();
          if (query && !busy) void load(match ? index : 0, query, match ? match.start + match.length : 0);
        }}>
          <Search size={14} />
          <input ref={input} value={query} placeholder="Search entire file" aria-label="Search entire file"
            title="Case-sensitive text search from the beginning of the file"
            maxLength={1024} onChange={event => {
              if (busy) cancel();
              setQuery(event.target.value);
              if (match) setPage(previous => previous && { ...previous, match: undefined });
              setMessage('');
            }} onKeyDown={event => { if (event.key === 'Escape' && busy) cancel(); }} />
          <button className="workspace-action" disabled={busy || !query}>{match ? 'Next' : 'Find'}</button>
        </form>
        <nav aria-label="Page navigation">
          {([
            ['First lines', ChevronsLeft, 0], ['Previous page', ChevronLeft, index - 1],
            ['Next page', ChevronRight, index + 1], ['Last lines', ChevronsRight, count - 1],
          ] as const).map(([label, Icon, target]) => (
            <button type="button" key={label} className="workspace-action" aria-label={label} title={label}
              disabled={busy || target < 0 || target >= count}
              onClick={() => void load(target, '', 0, label === 'Last lines')}>
              <Icon size={16} />
            </button>
          ))}
        </nav>
      </header>
      <div className="large-info" role="status">
        {busy ? <>
          <progress aria-label="File progress" value={progress} max={count} />
          {Math.floor(100 * progress / count)}%
          <button className="workspace-action" onClick={cancel}><X size={14} />Cancel</button>
        </> : <>{page && `Page ${index + 1} of ${count}`}{message && <output>{message}</output>}</>}
        <span>{ENCODING_LABEL[file.encoding]} · {formatByteSize(file.size)}</span>
      </div>
      <pre ref={viewport} tabIndex={0} aria-label="File contents" aria-busy={busy}>
        {page && match ? <>{page.text.slice(0, match.start)}<mark>{match.prefix}{page.text.slice(match.start, match.start + match.length)}</mark>{page.text.slice(match.start + match.length)}</> : page?.text}
      </pre>
    </section>
  );
}
