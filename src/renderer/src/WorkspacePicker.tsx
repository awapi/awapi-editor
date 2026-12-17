import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, Layers, Plus } from 'lucide-react';
import type { WorkspaceList, WorkspaceRequest } from '../../shared/workspaces';
import { buttonStyle } from './buttonStyle';
import { useTheme } from './theme/ThemeContext';

interface Props {
  ready: boolean;
  onSwitch: (from: string, id: string) => Promise<void>;
}

type Edit = { action: 'create' } | { action: 'rename' | 'delete'; id: string; name: string };

export default function WorkspacePicker({ ready, onSwitch }: Props) {
  const { colors } = useTheme();
  const [list, setList] = useState<WorkspaceList>();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = list?.items.find(item => item.id === list.activeId);
  const secondary = buttonStyle(colors);
  const primary = buttonStyle(colors, true);
  const compact = { ...secondary, padding: '4px 8px', fontSize: '12px' };

  useEffect(() => {
    void window.electronAPI.manageWorkspaces({ action: 'list' }).then(setList, reason => setError(String(reason)));
  }, []);

  const begin = (next: Edit | null) => {
    if (busy) return;
    if (list) setError('');
    setName(next?.action === 'rename' ? next.name : '');
    setEdit(next);
  };

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!edit) return;
    const request: WorkspaceRequest = edit.action === 'create' ? { action: 'create', name }
      : edit.action === 'rename' ? { action: 'rename', id: edit.id, name }
      : { action: 'delete', id: edit.id };
    void run(async () => {
      setList(await window.electronAPI.manageWorkspaces(request));
      setEdit(null);
    });
  };

  return (
    <>
      <button type="button" className="workspace-action workspace-picker" aria-label="Manage workspaces"
        aria-haspopup="dialog" popoverTarget="workspace-menu" title={`Workspaces: ${active?.name ?? error}`}
        onClick={() => begin(null)}>
        <Layers size={14} /><span>{active?.name ?? 'Workspaces'}</span><ChevronDown size={13} />
      </button>
      <div id="workspace-menu" popover="auto" role="dialog" aria-labelledby="workspace-title"
        className="workspace-menu" style={{ background: colors.background, color: colors.foreground }}>
        <header>
          <strong id="workspace-title">Workspaces</strong>
          {!edit && <button type="button" style={primary} disabled={busy || !list} onClick={() => begin({ action: 'create' })}>
            <Plus size={14} />New workspace
          </button>}
        </header>
        {edit ? (
          <form onSubmit={submit}>
            {edit.action === 'delete' ? (
              <span>Delete “{edit.name}” from the workspace list? Source files and recovery backups will be kept.</span>
            ) : (
              <label>
                {edit.action === 'create' ? 'New workspace name' : 'Rename workspace'}
                <input className="workspace-field" aria-label="Workspace name" autoFocus required maxLength={80}
                  value={name} disabled={busy} onFocus={event => event.target.select()}
                  onChange={event => setName(event.target.value)} />
              </label>
            )}
            <footer>
              <button type="button" style={secondary} disabled={busy} onClick={() => begin(null)}>Cancel</button>
              <button type="submit" style={primary} disabled={busy || (edit.action !== 'delete' && !name.trim())}>
                {{ create: 'Create', rename: 'Save name', delete: 'Delete workspace' }[edit.action]}
              </button>
            </footer>
          </form>
        ) : (
          <>
            {list?.items.map(item => (
              <div className="workspace-entry" key={item.id}>
                <button type="button" className="workspace-name" title={item.name}
                  aria-current={item === active ? 'true' : undefined}
                  disabled={busy || !ready || item === active}
                  onClick={() => void run(() => onSwitch(list.activeId, item.id))}>
                  {item === active && <Check size={15} />}<span>{item.name}</span>
                </button>
                <button type="button" style={compact} aria-label={`Rename ${item.name}`} disabled={busy}
                  onClick={() => begin({ action: 'rename', ...item })}>Rename</button>
                <button type="button" style={compact} aria-label={`Delete ${item.name}`} disabled={busy || item === active}
                  title={item === active ? 'Switch to another workspace before deleting this one' : undefined}
                  onClick={() => begin({ action: 'delete', ...item })}>Delete</button>
              </div>
            ))}
            {!ready && <p>Switching requires session backups to be ready.</p>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </>
  );
}
