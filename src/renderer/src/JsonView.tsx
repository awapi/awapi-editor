import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, CircleAlert, Copy, Search, X } from 'lucide-react';
import type { ThemeColors } from './theme/ThemeContext';
import { parseJson, serializeJson, type JsonNode } from '../../shared/jsonTools';
import './JsonView.css';

export type JsonViewMode = 'text' | 'tree' | 'split';
type Entry = Extract<JsonNode, { kind: 'object' }>['entries'][number];

export function jsonPathKey(path: string, key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

interface JsonViewProps {
  content: string;
  mode: JsonViewMode;
  readOnly?: boolean;
  onChange: (content: string) => void;
  colors: ThemeColors;
  editorRange?: { start: number; end: number };
  onSelectNode?: (node: JsonNode) => void;
  onSelectKey?: (entry: Entry) => void;
}

function matchingNodes(root: JsonNode, needle: string) {
  const visible = new Set<JsonNode>();
  function visit(node: JsonNode, key: string) {
    let matches = key.toLowerCase().includes(needle);
    if (node.kind === 'object') {
      for (const entry of node.entries) matches = visit(entry.value, entry.key) || matches;
    } else if (node.kind === 'array') {
      node.items.forEach((item, index) => { matches = visit(item, `[${index}]`) || matches; });
    } else {
      matches ||= (node.kind === 'string' ? node.value : node.raw).toLowerCase().includes(needle);
    }
    if (matches) visible.add(node);
    return matches;
  }
  visit(root, '$');
  return visible;
}

interface TreeProps {
  node: JsonNode;
  path: string;
  label: string;
  entry?: Entry;
  depth: number;
  visible?: Set<JsonNode>;
  expansion: Map<string, boolean>;
  onToggle: (path: string, expanded: boolean) => void;
  selectedStart?: number;
  onSelect: (node: JsonNode, label: string, entry?: Entry) => void;
}

function JsonTreeNode({ node, path, label, entry, depth, visible, expansion, onToggle, selectedStart, onSelect }: TreeProps) {
  const expanded = visible ? true : expansion.get(path) ?? depth < 3;
  const children = node.kind === 'object' ? node.entries : node.kind === 'array' ? node.items : null;
  const childProps = { depth: depth + 1, visible, expansion, onToggle, selectedStart, onSelect };
  const display = node.kind === 'object' ? `{${node.entries.length}}`
    : node.kind === 'array' ? `[${node.items.length}]` : node.raw;
  return (
    <>
      <div className="json-row" data-selected={selectedStart === node.start}
        style={{ paddingLeft: `min(${6 + depth * 16}px, 40%)` }}>
        {children?.length && !visible ? (
          <button type="button" className="json-toggle" aria-expanded={expanded}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${path}`} onClick={() => onToggle(path, !expanded)}>
            <ChevronRight size={14} />
          </button>
        ) : <span className="json-toggle" />}
        <button type="button" className="json-item" data-testid={`json-key-${path}`}
          title={`${path}  ${display}`} aria-pressed={selectedStart === node.start}
          onClick={() => onSelect({ ...node, path }, label, entry)}>
          <span className="json-label">{label || '""'}{!children && ':'}</span>
          <span className={`json-value json-${node.kind}`}>{display}</span>
        </button>
      </div>
      {expanded && node.kind === 'object' && node.entries.map(child =>
        (!visible || visible.has(child.value)) && (
          <JsonTreeNode {...childProps} key={child.keyStart} node={child.value} entry={child}
            label={child.key} path={jsonPathKey(path, child.key)} />
        ))}
      {expanded && node.kind === 'array' && node.items.map((item, index) =>
        (!visible || visible.has(item)) && (
          <JsonTreeNode {...childProps} key={index} node={item} label={`[${index}]`} path={`${path}[${index}]`} />
        ))}
    </>
  );
}

const JsonView: React.FC<JsonViewProps> = ({ content, colors, editorRange, onSelectNode, onSelectKey }) => {
  const parsed = useMemo(() => parseJson(content), [content]);
  const [selection, setSelection] = useState<{ node: JsonNode; label: string }>();
  const [search, setSearch] = useState('');
  const [expansion, setExpansion] = useState(new Map<string, boolean>());
  const [feedback, setFeedback] = useState('');
  const rowsRef = React.useRef<HTMLDivElement>(null);
  const needle = search.trim().toLowerCase();
  const visible = useMemo(() => parsed.value && needle ? matchingNodes(parsed.value, needle) : undefined,
    [parsed, needle]);
  useEffect(() => { setSelection(undefined); }, [content, needle]);
  useEffect(() => {
    if (!editorRange || !parsed.value) return;
    const { start, end } = editorRange;
    let node = parsed.value;
    let label = '$';
    let path = '$';
    const ancestors: string[] = [];
    while (node.kind === 'object' || node.kind === 'array') {
      const contains = (from: number, to: number) => from <= start && start < to && end <= to;
      if (node.kind === 'object') {
        const entry = node.entries.find(item => contains(item.keyStart, item.value.end));
        if (!entry) break;
        ancestors.push(path);
        label = entry.key;
        path = jsonPathKey(path, label);
        node = entry.value;
      } else {
        const index = node.items.findIndex(item => contains(item.start, item.end));
        if (index < 0) break;
        ancestors.push(path);
        label = `[${index}]`;
        path += label;
        node = node.items[index];
      }
    }
    if (visible && !visible.has(node)) return;
    if (!visible) {
      setExpansion(previous => {
        const next = new Map(previous);
        ancestors.forEach(parent => next.set(parent, true));
        return next;
      });
    }
    setSelection({ node: { ...node, path }, label });
  }, [editorRange, parsed, visible]);
  useEffect(() => {
    if (selection) rowsRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selection]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 1600);
    return () => clearTimeout(timer);
  }, [feedback]);

  const copySelected = async (kind: 'Key' | 'Value' | 'JSON' | 'Path') => {
    if (!selection) return;
    const { node, label } = selection;
    const text = kind === 'Key' ? label : kind === 'Path' ? node.path
      : kind === 'Value' && node.kind === 'string' ? node.value : serializeJson(node, 2);
    try {
      await window.electronAPI.copyToClipboard(text);
      setFeedback(`${kind} copied`);
    } catch (error) {
      console.error('JSON clipboard write failed', error);
      setFeedback('Copy failed');
    }
  };

  return (
    <section className="json-ui json-tree" aria-label="JSON tree" data-testid="json-tree-view"
      style={{ background: colors.background, color: colors.foreground, '--json-accent': colors.tabBorder } as React.CSSProperties}>
      {!parsed.value ? (
        <div className="json-error" role="alert" data-testid="json-error">
          <CircleAlert size={16} />
          <div>Invalid JSON at line {parsed.error?.line}, column {parsed.error?.column}: {parsed.error?.message}</div>
        </div>
      ) : (
        <>
          <div className="json-search">
            <Search size={14} />
            <input data-testid="json-key-value-search" value={search} aria-label="Search keys and values"
              placeholder="Search keys and values" onChange={e => setSearch(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') setSearch(''); }} />
            {search && <button type="button" aria-label="Clear search" onClick={() => setSearch('')}><X size={14} /></button>}
          </div>
          <div className="json-rows" ref={rowsRef}>
            {visible?.size === 0 ? <p role="status">No matching keys or values</p> : (
              <JsonTreeNode node={parsed.value} path="$" label="$" depth={0} visible={visible}
                expansion={expansion} onToggle={(path, expanded) => setExpansion(new Map(expansion).set(path, expanded))}
                selectedStart={selection?.node.start} onSelect={(node, label, entry) => {
                  setSelection({ node, label });
                  setFeedback('');
                  if (entry) onSelectKey?.(entry);
                  onSelectNode?.(node);
                }} />
            )}
          </div>
          {selection && (
            <footer className="json-selection" data-testid="json-copy-actions" style={{ background: colors.tabBackground }}>
              <code title={selection.node.path}>{selection.node.path}</code>
              <div role="group" aria-label="Copy selection">
                <Copy size={13} />
                {(['Key', 'Value', 'JSON', 'Path'] as const).map(kind => {
                  const title = kind === 'Path' ? 'Copy JSON Path' : `Copy ${kind}`;
                  return <button type="button" key={kind} aria-label={title} title={title}
                    onClick={() => copySelected(kind)}>{kind}</button>;
                })}
                <span role="status">{feedback}</span>
              </div>
            </footer>
          )}
        </>
      )}
    </section>
  );
};

export default JsonView;
