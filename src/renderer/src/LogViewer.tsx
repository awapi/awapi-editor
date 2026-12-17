import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EncodingKind } from '../../shared/encodings';
import { LOG_CHUNK_BYTES } from '../../shared/log';
import { buttonStyle } from './buttonStyle';
import { filterLog, LogTail, severity } from './logTail';
import LogFilterWorker from './logFilter.worker?worker';
import { useTheme } from './theme/ThemeContext';

interface Props {
  path: string;
  encoding: EncodingKind;
  findRequest: number;
  onExtract?: (text: string) => void;
  onExit: () => Promise<void>;
}

export default function LogViewer({ path, encoding, findRequest, onExtract, onExit }: Props) {
  const { colors } = useTheme();
  const [tail] = useState(() => new LogTail());
  const [lines, setLines] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [include, setInclude] = useState('');
  const [exclude, setExclude] = useState('');
  const [regex, setRegex] = useState(false);
  const [notice, setNotice] = useState('');
  const [readError, setReadError] = useState('');
  const [exitError, setExitError] = useState('');
  const [exiting, setExiting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (paused) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let delay = 500;
      try {
        const chunk = await window.electronAPI.readLogChunk(path, tail.cursor);
        if (stopped) return;
        setReadError('');
        if (chunk.reset) setNotice(`File ${chunk.reset}.`);
        if (chunk.bytes.length || chunk.reset || !tail.cursor) setLines(tail.append(chunk, encoding));
        if (chunk.bytes.length === LOG_CHUNK_BYTES) delay = 50;
      } catch (error) {
        if (!stopped) setReadError(`Waiting for log: ${String(error)}`);
      }
      if (!stopped) timer = setTimeout(poll, delay);
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [path, encoding, paused, tail]);

  const query = useMemo(() => ({ lines, include, exclude }), [lines, include, exclude]);
  const [result, setResult] = useState<{ query: typeof query; matches?: string[]; error?: string }>();
  const usePattern = regex && !!(include || exclude);
  const filterWorker = useRef<Worker | null>(null);
  useEffect(() => () => {
    filterWorker.current?.terminate();
    filterWorker.current = null;
  }, [usePattern]);
  useEffect(() => {
    if (!usePattern) return;
    // Isolate expensive user patterns and terminate runaway backtracking.
    const worker = filterWorker.current ??= new LogFilterWorker();
    let running = true;
    const stop = () => {
      if (running) {
        worker.terminate();
        filterWorker.current = null;
      }
      running = false;
    };
    const finish = (data: { matches?: string[]; error?: string }) => {
      clearTimeout(timer);
      running = false;
      setResult({ query, ...data });
    };
    const timer = setTimeout(() => {
      stop();
      finish({ error: 'Regex timed out. Simplify the pattern.' });
    }, 400);
    worker.onmessage = event => finish(event.data);
    worker.onerror = event => {
      stop();
      finish({ error: event.message });
    };
    worker.postMessage(query);
    return () => { clearTimeout(timer); stop(); };
  }, [query, usePattern]);

  const matches = useMemo(() => usePattern ? result?.matches : filterLog(lines, include, exclude, false),
    [usePattern, result, lines, include, exclude]);
  const pending = usePattern && result?.query !== query;
  const filterError = usePattern && !pending && result?.error;
  useEffect(() => {
    if (autoScroll && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [matches, autoScroll]);
  useEffect(() => {
    if (findRequest) input.current?.focus();
  }, [findRequest]);

  return (
    <section className="large-view log-view" aria-label="Log viewer">
      <header style={{ background: colors.tabBackground }}>
        <button style={buttonStyle(colors)} onClick={() => setPaused(value => !value)}>{paused ? 'Resume' : 'Pause'}</button>
        <label><input type="checkbox" checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)} />Auto-scroll</label>
        <input ref={input} className="workspace-field" aria-label="Include" placeholder="Include" maxLength={512}
          value={include} onChange={e => setInclude(e.target.value)} />
        <input className="workspace-field" aria-label="Exclude" placeholder="Exclude" maxLength={512}
          value={exclude} onChange={e => setExclude(e.target.value)} />
        <label><input type="checkbox" checked={regex} onChange={e => setRegex(e.target.checked)} />Regex</label>
        {onExtract && <button style={buttonStyle(colors, true)} disabled={pending || !matches?.length}
          onClick={() => matches && onExtract(matches.join('\n'))}>Extract matches</button>}
        <button style={buttonStyle(colors)} disabled={exiting} onClick={async () => {
          setExiting(true);
          try { await onExit(); }
          catch (error) { setExitError(String(error)); setExiting(false); }
        }}>Exit log viewer</button>
      </header>
      <div className="large-info" role="status">
        {paused ? 'Paused' : 'Following'} · {pending ? 'Filtering…' : `${matches?.length ?? 0} of ${lines.length} lines`}
        {tail.clipped && ' · Recent tail only'} {notice}
      </div>
      {(filterError || readError || exitError) && <div role="alert">{filterError || readError || exitError}</div>}
      <pre ref={viewport} tabIndex={0} aria-label="Log lines">
        {matches?.map((line, i) => <span key={i} data-level={severity(line)}>{line}{'\n'}</span>)}
      </pre>
    </section>
  );
}
