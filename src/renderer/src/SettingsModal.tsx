import React, { useState, useEffect } from 'react';
import { useTheme } from './theme/ThemeContext';
import type { ThemeType, ThemeColors } from './theme/ThemeContext';
import type { TerminalChoice, TerminalChoices, TerminalPreference } from '../../shared/terminal';
import {
  DEFAULT_EDITOR_PREFERENCES,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  EDITOR_TAB_SIZE_MAX,
  EDITOR_TAB_SIZE_MIN,
  mergeEditorPreferences,
  normalizeEditorPreferences,
  validateFontFamilyInput,
  validateFontSizeInput,
  validateTabSizeInput,
  type EditorLineNumbersMode,
  type EditorPreferences,
  type EditorWhitespaceMode,
} from '../../shared/editorPreferences';
import { detectConsoleFonts, notifyTerminalFontChanged } from './terminalFonts';

const CUSTOM_OPTION = '__custom__';

interface TerminalPreferenceFieldProps {
  label: string;
  description: string;
  choices: TerminalChoice[];
  autoLabel: string | null;
  value: TerminalPreference;
  customPlaceholder: string;
  testId: string;
  colors: ThemeColors;
  onChange: (value: TerminalPreference) => void;
}

/**
 * Dropdown for a terminal preference: Automatic, a detected choice, or a
 * custom executable/app typed by the user (saved on blur or Enter).
 */
export const TerminalPreferenceField: React.FC<TerminalPreferenceFieldProps> = ({
  label,
  description,
  choices,
  autoLabel,
  value,
  customPlaceholder,
  testId,
  colors,
  onChange,
}) => {
  const isCustomValue = !!value && !choices.some(c => c.id === value);
  const [customMode, setCustomMode] = useState(isCustomValue);
  const [customText, setCustomText] = useState(isCustomValue ? value ?? '' : '');
  const selectValue = customMode ? CUSTOM_OPTION : value ?? '';

  const inputStyle: React.CSSProperties = {
    fontSize: '13px',
    padding: '5px 8px',
    borderRadius: '4px',
    border: `1px solid ${colors.tabHover}`,
    backgroundColor: colors.tabBackground,
    color: colors.foreground,
    width: '100%',
    boxSizing: 'border-box',
  };

  const commitCustom = () => {
    const trimmed = customText.trim();
    if (trimmed !== (value ?? '')) onChange(trimmed || null);
  };

  return (
    <div style={{ marginBottom: '12px' }}>
      <label htmlFor={testId} style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}>{label}</label>
      <select
        id={testId}
        data-testid={testId}
        value={selectValue}
        onChange={e => {
          const next = e.target.value;
          if (next === CUSTOM_OPTION) {
            setCustomMode(true);
            return;
          }
          setCustomMode(false);
          onChange(next || null);
        }}
        style={inputStyle}
      >
        <option value="">{autoLabel ? `Automatic (${autoLabel})` : 'Automatic'}</option>
        {choices.map(choice => (
          <option key={choice.id} value={choice.id} title={choice.detail}>
            {choice.label}
          </option>
        ))}
        <option value={CUSTOM_OPTION}>Custom…</option>
      </select>
      {customMode && (
        <input
          data-testid={`${testId}-custom`}
          type="text"
          value={customText}
          placeholder={customPlaceholder}
          onChange={e => setCustomText(e.target.value)}
          onBlur={commitCustom}
          onKeyDown={e => {
            if (e.key === 'Enter') commitCustom();
          }}
          style={{ ...inputStyle, marginTop: '6px', fontFamily: 'monospace', fontSize: '12px' }}
        />
      )}
      <p style={{ fontSize: '12px', opacity: 0.6, margin: '4px 0 0' }}>{description}</p>
    </div>
  );
};

function customExternalPlaceholder(platform: string): string {
  if (platform === 'darwin') return 'App name or path, e.g. Hyper or /Applications/Hyper.app';
  if (platform === 'win32') return 'Path to a terminal, e.g. C:\\Program Files\\Alacritty\\alacritty.exe';
  return 'Terminal command or path, e.g. foot';
}

function customShellPlaceholder(platform: string): string {
  if (platform === 'win32') return 'Path to a shell, e.g. C:\\msys64\\usr\\bin\\bash.exe';
  return 'Shell command or path, e.g. /opt/homebrew/bin/nu';
}

export type SettingsTabId = 'general' | 'editor' | 'appearance' | 'terminal';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: SettingsTabId;
}

const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, initialTab = 'general' }) => {
  const { colors, currentTheme, setTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [sessionDir, setSessionDir] = useState<string | null>(null);
  const [defaultDir, setDefaultDir] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [terminalChoices, setTerminalChoices] = useState<TerminalChoices | null>(null);
  const [externalTerminal, setExternalTerminal] = useState<TerminalPreference>(null);
  const [integratedShell, setIntegratedShell] = useState<TerminalPreference>(null);
  const [terminalFont, setTerminalFont] = useState<string | null>(null);
  const [consoleFonts, setConsoleFonts] = useState<string[]>([]);
  const [editorPrefs, setEditorPrefs] = useState<EditorPreferences>(() => ({ ...DEFAULT_EDITOR_PREFERENCES }));
  const [fontSizeInput, setFontSizeInput] = useState<string>(String(DEFAULT_EDITOR_PREFERENCES.fontSize));
  const [fontSizeError, setFontSizeError] = useState<string | null>(null);
  const [tabSizeInput, setTabSizeInput] = useState<string>(String(DEFAULT_EDITOR_PREFERENCES.tabSize));
  const [tabSizeError, setTabSizeError] = useState<string | null>(null);
  const [fontFamilyCustomMode, setFontFamilyCustomMode] = useState<boolean>(false);
  const [fontFamilyCustomInput, setFontFamilyCustomInput] = useState<string>('');
  const [fontFamilyError, setFontFamilyError] = useState<string | null>(null);
  const [contextMenuSupported, setContextMenuSupported] = useState(false);
  const [contextMenuEnabled, setContextMenuEnabled] = useState(false);
  const [contextMenuBusy, setContextMenuBusy] = useState(false);
  const [contextMenuError, setContextMenuError] = useState<string | null>(null);
  const [cliCommandSupported, setCliCommandSupported] = useState(false);
  const [cliCommandEnabled, setCliCommandEnabled] = useState(false);
  const [cliCommandPath, setCliCommandPath] = useState<string | null>(null);
  const [cliCommandBusy, setCliCommandBusy] = useState(false);
  const [cliCommandError, setCliCommandError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    const w = window as any;
    if (!w.electronAPI) return;

    setLoading(true);
    setContextMenuError(null);
    setCliCommandError(null);
    setFontSizeError(null);
    setTabSizeError(null);
    setFontFamilyError(null);
    let cancelled = false;
    Promise.all([
      w.electronAPI.loadSettings() as Promise<{
        sessionDir: string | null;
        externalTerminal?: TerminalPreference;
        integratedShell?: TerminalPreference;
        terminalFont?: string | null;
        editorPreferences?: Partial<EditorPreferences>;
      }>,
      w.electronAPI.getDefaultSessionDir() as Promise<string>,
      (w.electronAPI.getTerminalChoices?.() as Promise<TerminalChoices> | undefined)?.catch(() => null) ?? null,
      detectConsoleFonts().catch(() => [] as string[]),
      (w.electronAPI.getContextMenuStatus?.() as Promise<{ supported: boolean; enabled: boolean }> | undefined)?.catch(
        () => null,
      ) ?? null,
      (
        w.electronAPI.getCliCommandStatus?.() as
          | Promise<{ supported: boolean; enabled: boolean; commandPath: string | null }>
          | undefined
      )?.catch(() => null) ?? null,
    ]).then(([settings, defDir, choices, fonts, ctxMenu, cliStatus]) => {
      if (cancelled) return;
      setSessionDir(settings.sessionDir);
      setExternalTerminal(settings.externalTerminal ?? null);
      setIntegratedShell(settings.integratedShell ?? null);
      setTerminalFont(settings.terminalFont ?? null);
      setDefaultDir(defDir);
      setTerminalChoices(choices);
      setConsoleFonts(fonts);
      const loadedEditorPrefs = normalizeEditorPreferences(settings.editorPreferences);
      setEditorPrefs(loadedEditorPrefs);
      setFontSizeInput(String(loadedEditorPrefs.fontSize));
      setTabSizeInput(String(loadedEditorPrefs.tabSize));
      const isCustomFont = Boolean(loadedEditorPrefs.fontFamily && !fonts.includes(loadedEditorPrefs.fontFamily));
      setFontFamilyCustomMode(isCustomFont);
      setFontFamilyCustomInput(loadedEditorPrefs.fontFamily ?? '');
      setContextMenuSupported(Boolean(ctxMenu?.supported));
      setContextMenuEnabled(Boolean(ctxMenu?.enabled));
      setCliCommandSupported(Boolean(cliStatus?.supported));
      setCliCommandEnabled(Boolean(cliStatus?.enabled));
      setCliCommandPath(cliStatus?.commandPath ?? null);
      setLoading(false);
    }).catch(() => {
      if (!cancelled) setLoading(false);
    });

    const unsubscribe =
      typeof w.electronAPI.onEditorPreferencesChanged === 'function'
        ? w.electronAPI.onEditorPreferencesChanged((next: EditorPreferences) => {
            if (cancelled) return;
            const normalized = normalizeEditorPreferences(next);
            setEditorPrefs(normalized);
            setFontSizeInput(String(normalized.fontSize));
            setTabSizeInput(String(normalized.tabSize));
          })
        : undefined;

    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const w = window as any;
  const resolvedDir = sessionDir || defaultDir;

  const handleChangeDir = async () => {
    if (!w.electronAPI) return;
    const picked = await w.electronAPI.openDirDialog() as string | null;
    if (!picked) return;
    await w.electronAPI.saveSettings({ sessionDir: picked, theme: currentTheme });
    setSessionDir(picked);
  };

  const handleResetDefault = async () => {
    if (!w.electronAPI) return;
    await w.electronAPI.saveSettings({ sessionDir: null, theme: currentTheme });
    setSessionDir(null);
  };

  const handleThemeChange = async (theme: ThemeType) => {
    setTheme(theme);
    if (w.electronAPI) {
      await w.electronAPI.saveSettings({ sessionDir, theme });
    }
  };

  const handleExternalTerminalChange = async (value: TerminalPreference) => {
    setExternalTerminal(value);
    await w.electronAPI?.saveSettings({ externalTerminal: value });
  };

  const handleIntegratedShellChange = async (value: TerminalPreference) => {
    setIntegratedShell(value);
    await w.electronAPI?.saveSettings({ integratedShell: value });
  };

  const handleTerminalFontChange = async (value: string | null) => {
    setTerminalFont(value);
    notifyTerminalFontChanged(value);
    await w.electronAPI?.saveSettings({ terminalFont: value });
  };

  const commitEditorPrefsPatch = async (patch: Partial<EditorPreferences>) => {
    const next = mergeEditorPreferences(editorPrefs, patch);
    setEditorPrefs(next);
    if (typeof w.electronAPI?.setEditorPreferences === 'function') {
      const saved = await w.electronAPI.setEditorPreferences(patch);
      if (saved) setEditorPrefs(normalizeEditorPreferences(saved));
    } else if (typeof w.electronAPI?.saveSettings === 'function') {
      await w.electronAPI.saveSettings({ editorPreferences: next });
    }
  };

  const handleEditorFontSizeChange = (raw: string) => {
    setFontSizeInput(raw);
    const result = validateFontSizeInput(raw);
    if (!result.ok) {
      setFontSizeError(result.error);
      return;
    }
    setFontSizeError(null);
    void commitEditorPrefsPatch({ fontSize: result.value });
  };

  const handleEditorTabSizeChange = (raw: string) => {
    setTabSizeInput(raw);
    const result = validateTabSizeInput(raw);
    if (!result.ok) {
      setTabSizeError(result.error);
      return;
    }
    setTabSizeError(null);
    void commitEditorPrefsPatch({ tabSize: result.value });
  };

  const handleEditorFontFamilySelect = (selected: string) => {
    if (selected === CUSTOM_OPTION) {
      setFontFamilyCustomMode(true);
      setFontFamilyCustomInput(editorPrefs.fontFamily ?? '');
      setFontFamilyError(null);
      return;
    }
    setFontFamilyCustomMode(false);
    setFontFamilyError(null);
    const nextFont = selected || null;
    setFontFamilyCustomInput(nextFont ?? '');
    void commitEditorPrefsPatch({ fontFamily: nextFont });
  };

  const commitCustomEditorFontFamily = (raw: string) => {
    const result = validateFontFamilyInput(raw);
    if (!result.ok) {
      setFontFamilyError(result.error);
      return;
    }
    setFontFamilyError(null);
    if (result.value !== editorPrefs.fontFamily) {
      void commitEditorPrefsPatch({ fontFamily: result.value });
    }
  };

  const handleResetEditorPrefs = async () => {
    const defaults: EditorPreferences = { ...DEFAULT_EDITOR_PREFERENCES };
    setEditorPrefs(defaults);
    setFontSizeInput(String(defaults.fontSize));
    setTabSizeInput(String(defaults.tabSize));
    setFontSizeError(null);
    setTabSizeError(null);
    setFontFamilyError(null);
    setFontFamilyCustomMode(false);
    setFontFamilyCustomInput('');
    if (typeof w.electronAPI?.resetEditorPreferences === 'function') {
      const saved = await w.electronAPI.resetEditorPreferences();
      if (saved) setEditorPrefs(normalizeEditorPreferences(saved));
    } else if (typeof w.electronAPI?.saveSettings === 'function') {
      await w.electronAPI.saveSettings({ editorPreferences: defaults });
    }
  };

  const editorFontSelectValue = fontFamilyCustomMode
    ? CUSTOM_OPTION
    : editorPrefs.fontFamily ?? '';

  const fontOptions =
    terminalFont && !consoleFonts.includes(terminalFont)
      ? [terminalFont, ...consoleFonts]
      : consoleFonts;

  const handleOpenInExplorer = async () => {
    if (!w.electronAPI) return;
    await w.electronAPI.openInExplorer(resolvedDir);
  };

  const handleToggleContextMenu = async (nextEnabled: boolean) => {
    if (!w.electronAPI?.setContextMenuEnabled || contextMenuBusy) return;
    setContextMenuBusy(true);
    setContextMenuError(null);
    try {
      const res = await w.electronAPI.setContextMenuEnabled(nextEnabled);
      setContextMenuEnabled(Boolean(res.enabled));
      if (!res.ok) {
        setContextMenuError(res.error || 'Could not update Windows Explorer context menu.');
      }
    } catch (err) {
      setContextMenuError(err instanceof Error ? err.message : 'Could not update Windows Explorer context menu.');
    } finally {
      setContextMenuBusy(false);
    }
  };

  const handleToggleCliCommand = async (nextEnabled: boolean) => {
    if (!w.electronAPI?.setCliCommandEnabled || cliCommandBusy) return;
    setCliCommandBusy(true);
    setCliCommandError(null);
    try {
      const res = await w.electronAPI.setCliCommandEnabled(nextEnabled);
      setCliCommandEnabled(Boolean(res.enabled));
      if (res.commandPath !== undefined) {
        setCliCommandPath(res.commandPath);
      }
      if (!res.ok) {
        setCliCommandError(res.error || 'Could not update the "awed" CLI command.');
      }
    } catch (err) {
      setCliCommandError(err instanceof Error ? err.message : 'Could not update the "awed" CLI command.');
    } finally {
      setCliCommandBusy(false);
    }
  };

  // Overlay
  const overlayStyle: React.CSSProperties = {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  };

  const modalStyle: React.CSSProperties = {
    backgroundColor: colors.background,
    color: colors.foreground,
    border: `1px solid ${colors.tabHover}`,
    borderRadius: '8px',
    padding: '24px',
    minWidth: '480px',
    maxWidth: '640px',
    width: '90%',
    maxHeight: '90vh',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
  };

  // Fixed height for the tab content area so switching tabs (e.g. the taller
  // Terminal tab vs. the shorter Appearance tab) doesn't resize/reposition the modal.
  const TAB_CONTENT_HEIGHT = '400px';

  const tabContentStyle: React.CSSProperties = {
    height: TAB_CONTENT_HEIGHT,
    maxHeight: 'calc(90vh - 160px)',
    overflowY: 'auto',
  };

  const labelStyle: React.CSSProperties = {
    fontSize: '11px',
    textTransform: 'uppercase',
    letterSpacing: '0.08em',
    opacity: 0.6,
    marginBottom: '6px',
  };

  const pathBoxStyle: React.CSSProperties = {
    fontFamily: 'monospace',
    fontSize: '12px',
    padding: '8px 10px',
    backgroundColor: colors.tabBackground,
    border: `1px solid ${colors.tabHover}`,
    borderRadius: '4px',
    flex: '1 1 auto',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: colors.foreground,
    cursor: 'default',
    userSelect: 'text',
  };

  const btnStyle = (primary = false): React.CSSProperties => ({
    padding: '6px 14px',
    borderRadius: '4px',
    border: `1px solid ${colors.tabBorder}`,
    backgroundColor: primary ? colors.tabBorder : colors.tabBackground,
    color: primary ? '#fff' : colors.foreground,
    cursor: 'pointer',
    fontSize: '13px',
    flexShrink: 0,
    whiteSpace: 'nowrap',
  });

  const groupCardStyle: React.CSSProperties = {
    border: `1px solid ${colors.tabHover}`,
    borderRadius: '6px',
    padding: '14px 16px',
    marginBottom: '16px',
    backgroundColor: colors.tabBackground,
  };

  const inputInCardStyle: React.CSSProperties = {
    fontSize: '13px',
    padding: '5px 8px',
    borderRadius: '4px',
    border: `1px solid ${colors.tabHover}`,
    backgroundColor: colors.background,
    color: colors.foreground,
    width: '100%',
    boxSizing: 'border-box',
  };

  const themeOptions: { value: ThemeType; label: string }[] = [
    { value: 'dark', label: 'Dark' },
    { value: 'light', label: 'Light' },
  ];

  const tabs: { id: SettingsTabId; label: string }[] = [
    { id: 'general', label: 'General' },
    { id: 'editor', label: 'Editor' },
    { id: 'appearance', label: 'Appearance' },
    ...(terminalChoices ? [{ id: 'terminal' as const, label: 'Terminal' }] : []),
  ];

  const resolvedActiveTab: SettingsTabId =
    activeTab === 'terminal' && !terminalChoices ? 'general' : activeTab;

  return (
    <div style={overlayStyle} data-testid="settings-overlay">
      <div style={modalStyle} onClick={e => e.stopPropagation()} data-testid="settings-modal">
        <h2 style={{ margin: '0 0 14px', fontSize: '16px', fontWeight: 600 }}>Preferences</h2>

        {loading ? (
          <p style={{ opacity: 0.6 }}>Loading…</p>
        ) : (
          <>
            {/* Tab Bar */}
            <div
              role="tablist"
              aria-label="Preferences sections"
              data-testid="settings-tabs"
              style={{
                display: 'flex',
                gap: '4px',
                borderBottom: `1px solid ${colors.tabHover}`,
                marginBottom: '18px',
                flexShrink: 0,
              }}
            >
              {tabs.map(tab => {
                const isActive = resolvedActiveTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    id={`settings-tab-${tab.id}`}
                    aria-selected={isActive}
                    aria-controls={`settings-panel-${tab.id}`}
                    data-testid={`settings-tab-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      padding: '8px 16px',
                      fontSize: '13px',
                      fontWeight: isActive ? 600 : 400,
                      color: colors.foreground,
                      opacity: isActive ? 1 : 0.7,
                      backgroundColor: 'transparent',
                      border: 'none',
                      borderBottom: isActive
                        ? `2px solid ${colors.tabBorder}`
                        : '2px solid transparent',
                      marginBottom: '-1px',
                      cursor: 'pointer',
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Tab Content (fixed height so switching tabs doesn't resize the modal) */}
            <div style={tabContentStyle} data-testid="settings-tab-content">
            {/* General Tab */}
            {resolvedActiveTab === 'general' && (
              <div
                role="tabpanel"
                id="settings-panel-general"
                aria-labelledby="settings-tab-general"
                data-testid="settings-general-section"
              >
                <div style={groupCardStyle} data-testid="settings-group-backup-folder">
                  <div style={labelStyle}>Backup Folder (Unsaved Files)</div>
                  <p style={{ fontSize: '12px', opacity: 0.7, margin: '0 0 10px' }}>
                    Unsaved files are backed up here in individual files for easy recovery. Open tabs and session state are restored on next launch.
                    {sessionDir === null && (
                      <span style={{ marginLeft: 4, opacity: 0.55 }}>(default: ~/Documents/AwapiEditor/Backups)</span>
                    )}
                  </p>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: sessionDir !== null ? '8px' : '0' }}>
                    <span
                      title={resolvedDir}
                      style={{ ...pathBoxStyle, backgroundColor: colors.background }}
                      data-testid="session-dir-path"
                    >
                      {resolvedDir}
                    </span>
                    <button style={btnStyle()} onClick={handleChangeDir} data-testid="change-dir-btn">
                      Change…
                    </button>
                    <button style={btnStyle()} onClick={handleOpenInExplorer} data-testid="open-explorer-btn">
                      Open
                    </button>
                  </div>
                  {sessionDir !== null && (
                    <button
                      style={{ ...btnStyle(), fontSize: '12px', padding: '4px 10px' }}
                      onClick={handleResetDefault}
                      data-testid="reset-default-btn"
                    >
                      Reset to Default
                    </button>
                  )}
                </div>

                {contextMenuSupported && (
                  <div style={groupCardStyle} data-testid="settings-group-context-menu">
                    <div style={labelStyle}>Windows Explorer</div>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '13px',
                        cursor: contextMenuBusy ? 'default' : 'pointer',
                        userSelect: 'none',
                      }}
                    >
                      <input
                        type="checkbox"
                        data-testid="settings-context-menu-checkbox"
                        checked={contextMenuEnabled}
                        disabled={contextMenuBusy}
                        onChange={e => void handleToggleContextMenu(e.target.checked)}
                      />
                      <span>Show &ldquo;Edit with AwapiEditor&rdquo; in Windows Explorer context menu</span>
                    </label>
                    <p style={{ fontSize: '12px', opacity: 0.6, margin: '6px 0 0' }}>
                      Adds an &ldquo;Edit with AwapiEditor&rdquo; item when right-clicking any file or folder in File Explorer.
                    </p>
                    {contextMenuError && (
                      <p
                        data-testid="settings-context-menu-error"
                        style={{ fontSize: '12px', color: '#f87171', margin: '6px 0 0' }}
                      >
                        {contextMenuError}
                      </p>
                    )}
                  </div>
                )}

                {cliCommandSupported && (
                  <div style={groupCardStyle} data-testid="settings-group-cli-command">
                    <div style={labelStyle}>Command Line (CLI)</div>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '13px',
                        cursor: cliCommandBusy ? 'default' : 'pointer',
                        userSelect: 'none',
                      }}
                    >
                      <input
                        type="checkbox"
                        data-testid="settings-cli-command-checkbox"
                        checked={cliCommandEnabled}
                        disabled={cliCommandBusy}
                        onChange={e => void handleToggleCliCommand(e.target.checked)}
                      />
                      <span>Enable &ldquo;awed&rdquo; command in terminal</span>
                    </label>
                    <p style={{ fontSize: '12px', opacity: 0.6, margin: '6px 0 0' }}>
                      Open files from any terminal with <code style={{ fontFamily: 'monospace' }}>awed filename.txt</code>.
                      {cliCommandPath ? ` Installed at ${cliCommandPath}.` : ''}
                    </p>
                    {cliCommandError && (
                      <p
                        data-testid="settings-cli-command-error"
                        style={{ fontSize: '12px', color: '#f87171', margin: '6px 0 0' }}
                      >
                        {cliCommandError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Editor Tab */}
            {resolvedActiveTab === 'editor' && (
              <div
                role="tabpanel"
                id="settings-panel-editor"
                aria-labelledby="settings-tab-editor"
                data-testid="settings-editor-section"
              >
                <div style={groupCardStyle} data-testid="settings-group-editor-font">
                  <div style={labelStyle}>Font</div>
                  <div style={{ marginBottom: '12px' }}>
                    <label
                      htmlFor="settings-editor-font-family-select"
                      style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                    >
                      Font family
                    </label>
                    <select
                      id="settings-editor-font-family-select"
                      data-testid="settings-editor-font-family-select"
                      value={editorFontSelectValue}
                      onChange={e => handleEditorFontFamilySelect(e.target.value)}
                      style={inputInCardStyle}
                    >
                      <option value="">Default</option>
                      {consoleFonts.map(font => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                      <option value={CUSTOM_OPTION}>Custom…</option>
                    </select>
                    {fontFamilyCustomMode && (
                      <input
                        data-testid="settings-editor-font-family-custom"
                        type="text"
                        value={fontFamilyCustomInput}
                        placeholder="e.g. JetBrains Mono, Consolas, monospace"
                        onChange={e => {
                          setFontFamilyCustomInput(e.target.value);
                          if (fontFamilyError && validateFontFamilyInput(e.target.value).ok) {
                            setFontFamilyError(null);
                          }
                        }}
                        onBlur={e => commitCustomEditorFontFamily(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') commitCustomEditorFontFamily(fontFamilyCustomInput);
                        }}
                        style={{ ...inputInCardStyle, marginTop: '6px', fontFamily: 'monospace', fontSize: '12px' }}
                      />
                    )}
                    {fontFamilyError && (
                      <p
                        data-testid="settings-editor-font-family-error"
                        style={{ fontSize: '12px', color: '#f87171', margin: '4px 0 0' }}
                      >
                        {fontFamilyError}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="settings-editor-font-size"
                      style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                    >
                      Font size (px)
                    </label>
                    <input
                      id="settings-editor-font-size"
                      data-testid="settings-editor-font-size"
                      type="number"
                      min={EDITOR_FONT_SIZE_MIN}
                      max={EDITOR_FONT_SIZE_MAX}
                      step={1}
                      value={fontSizeInput}
                      onChange={e => handleEditorFontSizeChange(e.target.value)}
                      style={{ ...inputInCardStyle, width: '110px' }}
                    />
                    {fontSizeError && (
                      <p
                        data-testid="settings-editor-font-size-error"
                        style={{ fontSize: '12px', color: '#f87171', margin: '4px 0 0' }}
                      >
                        {fontSizeError}
                      </p>
                    )}
                  </div>
                </div>

                <div style={groupCardStyle} data-testid="settings-group-editor-indentation">
                  <div style={labelStyle}>Indentation</div>
                  <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                    <div style={{ flex: '0 0 120px' }}>
                      <label
                        htmlFor="settings-editor-tab-size"
                        style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                      >
                        Tab width
                      </label>
                      <input
                        id="settings-editor-tab-size"
                        data-testid="settings-editor-tab-size"
                        type="number"
                        min={EDITOR_TAB_SIZE_MIN}
                        max={EDITOR_TAB_SIZE_MAX}
                        step={1}
                        value={tabSizeInput}
                        onChange={e => handleEditorTabSizeChange(e.target.value)}
                        style={inputInCardStyle}
                      />
                    </div>
                    <div style={{ flex: '1 1 160px' }}>
                      <label
                        htmlFor="settings-editor-insert-spaces"
                        style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                      >
                        Indent using
                      </label>
                      <select
                        id="settings-editor-insert-spaces"
                        data-testid="settings-editor-insert-spaces"
                        value={editorPrefs.insertSpaces ? 'spaces' : 'tabs'}
                        onChange={e => void commitEditorPrefsPatch({ insertSpaces: e.target.value === 'spaces' })}
                        style={inputInCardStyle}
                      >
                        <option value="spaces">Spaces</option>
                        <option value="tabs">Tabs</option>
                      </select>
                    </div>
                  </div>
                  {tabSizeError && (
                    <p
                      data-testid="settings-editor-tab-size-error"
                      style={{ fontSize: '12px', color: '#f87171', margin: '6px 0 0' }}
                    >
                      {tabSizeError}
                    </p>
                  )}
                </div>

                <div style={groupCardStyle} data-testid="settings-group-editor-display">
                  <div style={labelStyle}>Display</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '12px' }}>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '13px',
                        cursor: 'pointer',
                        userSelect: 'none',
                      }}
                    >
                      <input
                        type="checkbox"
                        data-testid="settings-editor-word-wrap"
                        checked={editorPrefs.wordWrap}
                        onChange={e => void commitEditorPrefsPatch({ wordWrap: e.target.checked })}
                      />
                      <span>Word wrap</span>
                    </label>
                  </div>

                  <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                    <div style={{ flex: '1 1 160px' }}>
                      <label
                        htmlFor="settings-editor-minimap"
                        style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                      >
                        Minimap
                      </label>
                      <select
                        id="settings-editor-minimap"
                        data-testid="settings-editor-minimap"
                        value={editorPrefs.minimap === null ? 'default' : editorPrefs.minimap ? 'on' : 'off'}
                        onChange={e => {
                          const val = e.target.value;
                          const minimap = val === 'default' ? null : val === 'on';
                          void commitEditorPrefsPatch({ minimap });
                        }}
                        style={inputInCardStyle}
                      >
                        <option value="default">Default (single &amp; pop-out)</option>
                        <option value="on">On (normal, split &amp; pop-out)</option>
                        <option value="off">Off</option>
                      </select>
                    </div>
                    <div style={{ flex: '1 1 160px' }}>
                      <label
                        htmlFor="settings-editor-line-numbers"
                        style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                      >
                        Line numbers
                      </label>
                      <select
                        id="settings-editor-line-numbers"
                        data-testid="settings-editor-line-numbers"
                        value={editorPrefs.lineNumbers}
                        onChange={e =>
                          void commitEditorPrefsPatch({ lineNumbers: e.target.value as EditorLineNumbersMode })
                        }
                        style={inputInCardStyle}
                      >
                        <option value="on">On</option>
                        <option value="off">Off</option>
                        <option value="relative">Relative</option>
                      </select>
                    </div>
                    <div style={{ flex: '1 1 160px' }}>
                      <label
                        htmlFor="settings-editor-render-whitespace"
                        style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                      >
                        Render whitespace
                      </label>
                      <select
                        id="settings-editor-render-whitespace"
                        data-testid="settings-editor-render-whitespace"
                        value={editorPrefs.renderWhitespace}
                        onChange={e =>
                          void commitEditorPrefsPatch({ renderWhitespace: e.target.value as EditorWhitespaceMode })
                        }
                        style={inputInCardStyle}
                      >
                        <option value="none">None</option>
                        <option value="boundary">Boundary</option>
                        <option value="selection">Selection</option>
                        <option value="trailing">Trailing</option>
                        <option value="all">All</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    data-testid="settings-editor-reset-btn"
                    style={btnStyle()}
                    onClick={() => void handleResetEditorPrefs()}
                  >
                    Reset to Defaults
                  </button>
                </div>
              </div>
            )}

            {/* Appearance Tab */}
            {resolvedActiveTab === 'appearance' && (
              <div
                role="tabpanel"
                id="settings-panel-appearance"
                aria-labelledby="settings-tab-appearance"
                data-testid="settings-appearance-section"
              >
                <div style={groupCardStyle} data-testid="settings-group-theme">
                  <div style={labelStyle}>Theme</div>
                  <p style={{ fontSize: '12px', opacity: 0.7, margin: '0 0 10px' }}>
                    Choose the color theme for the editor interface and syntax highlighting.
                  </p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {themeOptions.map(opt => (
                      <button
                        key={opt.value}
                        data-testid={`theme-btn-${opt.value}`}
                        aria-pressed={currentTheme === opt.value}
                        onClick={() => handleThemeChange(opt.value)}
                        style={{
                          ...btnStyle(currentTheme === opt.value),
                          minWidth: '72px',
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Terminal Tab */}
            {resolvedActiveTab === 'terminal' && terminalChoices && (
              <div
                role="tabpanel"
                id="settings-panel-terminal"
                aria-labelledby="settings-tab-terminal"
                data-testid="settings-terminal-section"
              >
                <div style={groupCardStyle} data-testid="settings-group-integrated-terminal">
                  <div style={labelStyle}>Integrated Terminal</div>
                  <TerminalPreferenceField
                    label="Integrated terminal shell"
                    description="Shell used by the terminal panel (Ctrl+`). Applies to new terminals."
                    choices={terminalChoices.shells}
                    autoLabel={terminalChoices.autoShell}
                    value={integratedShell}
                    customPlaceholder={customShellPlaceholder(terminalChoices.platform)}
                    testId="settings-integrated-shell"
                    colors={{ ...colors, tabBackground: colors.background }}
                    onChange={handleIntegratedShellChange}
                  />
                  <div>
                    <label htmlFor="settings-terminal-font" style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}>
                      Integrated terminal font
                    </label>
                    <select
                      id="settings-terminal-font"
                      data-testid="settings-terminal-font"
                      value={terminalFont ?? ''}
                      onChange={e => void handleTerminalFontChange(e.target.value || null)}
                      style={inputInCardStyle}
                    >
                      <option value="">Default</option>
                      {fontOptions.map(font => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                    </select>
                    <p style={{ fontSize: '12px', opacity: 0.6, margin: '4px 0 0' }}>
                      Console (fixed-width) font used by the integrated terminal. Pick a Nerd Font or Powerline font for prompt icons.
                    </p>
                  </div>
                </div>

                <div style={groupCardStyle} data-testid="settings-group-external-terminal">
                  <div style={labelStyle}>External Terminal</div>
                  <div style={{ marginBottom: '-12px' }}>
                    <TerminalPreferenceField
                      label="External terminal"
                      description={'Application used by \u201cOpen in External Terminal\u201d in the tab menu.'}
                      choices={terminalChoices.externalTerminals}
                      autoLabel={terminalChoices.autoExternalTerminal}
                      value={externalTerminal}
                      customPlaceholder={customExternalPlaceholder(terminalChoices.platform)}
                      testId="settings-external-terminal"
                      colors={{ ...colors, tabBackground: colors.background }}
                      onChange={handleExternalTerminalChange}
                    />
                  </div>
                </div>
              </div>
            )}
            </div>
          </>
        )}

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', borderTop: `1px solid ${colors.tabHover}`, paddingTop: '16px', flexShrink: 0 }}>
          <button style={btnStyle(true)} onClick={onClose} data-testid="settings-close-btn">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
