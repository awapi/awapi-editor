# AwapiEditor Features & Roadmap

AwapiEditor is designed around a simple philosophy: **deliver the speed, reliability, and everyday power of editors like Notepad++ without the menu bloat.**

---

## ✅ Current Features

### Tabs & Window Management
- **Multi-Tab Editing:** Open, create (`Cmd/Ctrl+N`), and switch between multiple documents.
- **Close & Reopen Closed Tabs:** Close the active tab with `Cmd/Ctrl+W` and reopen recently closed tabs in LIFO order with `Cmd/Ctrl+Shift+T` (or via the tab right-click menu).
- **Tab Reordering:** Drag and drop tabs to rearrange them; horizontally scroll the tab strip with the mouse wheel when many tabs are open.
- **Quick Tab Creation & Closing:** Click `+` or double-click empty space on the tab bar to create a new tab; middle-click any tab to close it.
- **Tab Context Menu:**
  - **Duplicate Tab:** Copy the active tab's current text (including unsaved edits), language, encoding, and line endings into an independent untitled tab (`File -> Duplicate Tab` or tab right-click menu). Saving the copy always prompts for a new path and never silently overwrites the original.
  - Close Tab (`Cmd/Ctrl+W`), Close Other Tabs, Close All Tabs (with unsaved-change protection), and Reopen Closed Tab (`Cmd/Ctrl+Shift+T`).
  - **Rename on Disk:** Rename the underlying file directly from the tab context menu.
  - **Tab Path Utilities:** **Copy Full Path**, **Copy Filename**, **Reveal in Finder / Explorer**, **Open in Integrated Terminal**, and **Open in External Terminal** directly from the tab context menu. Both terminal actions start in the file's folder, or in your home folder for unsaved tabs (see [Terminal](#terminal)).
  - **Split & Diff Actions:** **Open in Split View** and **Compare with Active Tab** directly from the tab context menu.
  - **Per-Tab Editor Theme:** Override the editor surface theme (`Light`, `Dark`, or `Use Default`) per tab independently of the global app theme.
  - **Pop Out to New Window (`Cmd/Ctrl+Shift+N`):** Detach any tab into its own standalone window and move it back to the main window (`Cmd/Ctrl+Shift+M`) at any time.
- **Always on Top (`View -> Always on Top`):** Pin the editor window (or any pop-out window) above other applications from the `View` menu or the tab-bar pin button (`📌`) for quick note-taking.
- **Side-by-Side Split & Diff View:** View and edit two tabs side-by-side (`Split View`) with a draggable divider (mouse drag, keyboard arrows, double-click to reset) or compare any two open tabs using Monaco's built-in side-by-side diff viewer (`Diff View`), with quick pane swapping and tab selection.

### Terminal
- **Integrated Terminal (`` Ctrl+` ``):** A bottom panel running real shells (via `node-pty`, ConPTY on Windows). Toggle it with `` Ctrl+` `` on every platform, the status-bar terminal button, or `View -> Toggle Terminal`. Opening an empty panel starts a shell in the active file's folder (or your home folder for unsaved tabs).
  - **Multiple Sessions:** Add terminals with `` Ctrl+Shift+` `` (on every platform), `View -> New Terminal`, or `+`; each starts in the active file's folder (home folder for unsaved tabs). Switch between them in the panel header, and close them with `×`. Shells that exit cleanly close their session; failures stay open showing the exit code.
  - **Resizable & Persistent:** Drag the panel's top edge to resize; the height is remembered. Hiding the panel keeps sessions and scrollback.
  - **Copy & Paste:** macOS uses `Cmd+C` / `Cmd+V`. On Windows and Linux, `Ctrl+Shift+C` / `Ctrl+Shift+V` always work, `Ctrl+C` copies when text is selected (otherwise it interrupts the running command), and `Ctrl+V` pastes on Windows.
  - **Linux Requirements:** The integrated terminal needs glibc 2.34+ (Ubuntu 22.04+, Linux Mint 21+, Debian 12+). On older systems the editor still runs and the panel shows that the terminal is unavailable; **Open in External Terminal** keeps working.
- **External Terminal:** **Open in External Terminal** (tab context menu) launches a separate terminal application in the file's folder (your home folder for unsaved tabs).
- **Terminal Preferences:** Choose both in **Preferences -> Terminal**. Each setting offers **Automatic**, the options detected on your machine, or a **Custom…** path.
  - **Integrated terminal shell:** Automatic uses `$SHELL` on macOS/Linux (as a login shell on macOS so your `PATH` is loaded) and PowerShell 7 → Windows PowerShell → Command Prompt on Windows. Detected options include the shells in `/etc/shells`, and on Windows PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, and WSL.
  - **External terminal:** Automatic uses Terminal on macOS; Windows Terminal → PowerShell 7 → Windows PowerShell → Command Prompt on Windows; and `$TERMINAL`, then the system default (`x-terminal-emulator`, launched as the real terminal it points to, e.g. GNOME Terminal on Ubuntu 24.04 / Linux Mint or Ptyxis on Ubuntu 25.10), then the first installed of GNOME Terminal, Ptyxis, GNOME Console, Konsole, Xfce Terminal, MATE Terminal, Tilix, Ghostty, WezTerm, Alacritty, kitty, and XTerm on Linux. Detected macOS options include iTerm2, Warp, and Ghostty.

### Session Persistence & Crash-Safe Backups

- **Named workspaces:** Click the workspace name on the tab bar to open the dropdown. Your existing session starts as **Default**. Choose **New workspace**, enter a name and select **Create**. Click a workspace name to switch, or press Escape or click outside to dismiss the list. Each workspace remembers tabs, drafts, active editor, explorer folders, favorites and split layout. Close pop-out editors before switching. Use **Rename** or **Delete** beside a name. Only inactive workspaces can be deleted, after confirmation. Deletion removes the list entry only; source files and recovery backups are kept. New workspaces store backups under `workspaces/<id>/session/` in the configured backup folder.
- **Automatic Session, Layout & Reading Position Restore:** Reopens your previous tabs, active tab, main window bounds and maximized state (recentering automatically if a previous monitor was unplugged), File Explorer sidebar width and expanded folders per root, split/diff pane layout and divider proportions, and per-document cursor and scroll positions (clamped safely if a file was shortened on disk). Clean saved files are re-read fresh from disk.
- **Unsaved File Backups:** Unsaved and modified tabs are backed up as individual text files under `session/unsaved/` inside `~/Documents/AwapiEditor/Backups` (configurable in **Preferences**). After 800 ms of inactivity, the editor writes drafts before replacing `session/session.json` and its `.bak` copy. A forced exit can lose edits since the last completed backup. Existing 0.5.6 sessions are read directly.
- **Session recovery:** If metadata is damaged, the editor tries the backup copy and can open unmatched drafts as unsaved tabs. Missing files are not replaced with empty documents. If a partial restore pauses backups, save your work separately, close the editor and copy the entire session folder before repairing storage or moving the damaged folder aside. Restart to resume backups. If a write fails, check free space and permissions; the editor retries on the next edit or close.
- **Smart Dirty State Tracking:** Automatically clears the dirty indicator (`*`) if you undo edits back to the last saved state on disk.

### File Operations

- **Log viewer:** Open a saved text file (including a paged large file) and click **Log viewer** on the tab bar. Save any edits first. The read-only view starts with the last 128 KiB and follows appends, highlighting severity. **Pause** stops reading; **Resume** catches up. Toggle **Auto-scroll** independently. Use **Include** and **Exclude** for case-insensitive text or enable **Regex** for patterns. `Cmd/Ctrl+F` focuses Include. **Extract matches** copies the visible matching lines into a new unsaved tab, never the source. The viewer retains up to 2,000 lines or 262,144 characters, whichever comes first. It retries missing files and resets on rotation or truncation. **Exit log viewer** reopens the latest disk contents.
- **Open, Multi-File Open & Save:** Native Open (`Cmd/Ctrl+O`, supporting multi-file selection; files that can't be read are skipped and listed in an error dialog), Save (`Cmd/Ctrl+S`), Save As (`Cmd/Ctrl+Shift+S`), and Save All (`Cmd/Ctrl+Shift+Alt+S`). Open File and Open Folder share a remembered starting directory (falling back to the system default if deleted), while Save As remembers untitled save locations separately and prefers an existing document's own path.
- **Open Recent Files & Folders:** `File -> Open Recent` submenu tracking the 10 most recently opened/saved files and a separate list of the 10 most recently opened folders (newest first, with automatic pruning of unavailable entries and independent `Clear Recent Files` and `Clear Recent Folders` actions that leave favorite folders untouched).
- **Quick Open (`Cmd/Ctrl+Shift+E`):** Fuzzy-match across open tabs, recent files, files in the current Explorer folder, favorite folders, and recent folders from `File -> Quick Open…`. Shows shortest distinguishing paths for duplicate filenames, deduplicates entries across sources, supports full keyboard navigation (`↑`/`↓`/`PageUp`/`PageDown`/`Home`/`End`/`Enter`), cancels stale folder scans, and restores focus on `Escape` without overriding Print (`Cmd/Ctrl+P`) or Monaco commands.
- **Find in Folders:** Search open tabs or the current/selected Explorer folder with case, whole-word, and regex options plus include/exclude globs. Folder scans skip binary files and ignored directories, avoid symlink loops, tolerate unreadable files, cancel stale scans, and use live open-tab buffers.
- **Folder Replace Preview:** Choose **Preview changes** to see the first changed line and replacement count for each file. Deselect files before choosing **Replace Selected**, or cancel without writing. The panel reports successful, skipped, and failed writes. Locked or unsaved buffers and externally changed files are skipped.
- **Explorer Filter:** Filter by filename while retaining matching ancestor folders. The filter shows a match count. Press Escape or use the clear button to restore the previous expansion state and scroll position.
- **Large text files:** The editor checks disk size before loading. From 20 MB to below 50 MB, files open as editable plain text without full-document metrics, rich previews, minimap or wrapping. At 50 MB and above, files open in a **read-only** viewer. Use the arrow controls for the previous/next page or jump straight to the first/last lines. `Cmd/Ctrl+F` focuses a case-sensitive literal search across pages. Use **Next** to continue or **Cancel** to stop. Paged files are excluded from bulk search and replace, duplication, Save and Save As. If the file changes on disk, close and reopen it. Thresholds use decimal bytes; see [large-file measurements](performance-baseline.md#large-file-mode-verification-031).
- **External File Change Detection:** Watches open files on disk, in the main window and in pop-out windows. Clean tabs reload automatically when the file changes. Tabs with unsaved changes ask before reloading. If the file is deleted, the tab is marked unsaved. A reload keeps the tab's encoding unless the file on disk no longer fits it (for example, a BOM was added), and then the tab switches to the new encoding.
- **Drag & Drop:** Drag one or more files from the OS file manager directly into the window to open them in tabs.
- **OS "Open With", Windows Explorer Context Menu & CLI Support:** Open files or folders passed via command-line arguments, macOS Finder / Windows Explorer "Open With", or the **Edit with AwapiEditor** Windows Explorer right-click menu on files and folders (registered automatically by the Windows installer, removed on uninstall, and toggleable anytime in **Preferences**), routing to the existing window via single-instance lock.
- **Print & Print Preview:** Native printing (`Cmd/Ctrl+P`) and HTML Print Preview (`Cmd/Ctrl+Shift+P`).

### Explorer and Source Control
- **File Explorer:** Open folders, expand nested directories, browse favorites and recent folders, create files and folders, rename or delete entries, reveal files in the operating system, and open files or integrated/external terminals from project paths.
- **Git State:** Repository status is reflected in the Explorer and watched for working-tree changes.
- **Source Control Panel:** View branch and upstream state plus staged, unstaged, conflicted, and untracked changes. Open diffs, stage or revert changes, inspect commit history and details, switch branches, and run commit, pull, push, and related Git actions.

### Previews and Special Views
- **Markdown and HTML Preview:** Open embedded or popup previews for Markdown and HTML tabs. Markdown supports live rendering and Mermaid fences; preview windows can keep their own scroll position.
- **CSV and TSV Grid:** Edit delimited files in a spreadsheet-style grid or switch to the raw text editor. Grid actions include cell editing, undo/redo, row and column operations, sorting, and read-only protection.
- **JSON Tree and Operations:** Text shows only the editor. Tree shows a full-width interactive tree. Split shows both side by side, initially 50/50. Drag the divider or focus it and use the arrow keys to resize. In Split, select a row to highlight its source or move the editor cursor to reveal the matching row. Search reveals matching keys and values inside collapsed branches; Escape restores the tree. Copy a selected key, value, JSON, or JSON path from the footer. Format, minify, validate, recursive key sort, and string escape/unescape operations preserve array order, duplicate keys, and large-number text where possible.
- **Image Viewer:** Raster images display with fit/manual zoom; SVG files can switch between rendered image and XML code views. The status bar reports image format and dimensions where available.
- **Diagram Preview:** Mermaid source can render into a separate diagram preview and support source/result navigation.
- **Read-only Comparison:** Git diffs and clipboard comparisons use a read-only Monaco diff viewer with side-by-side or inline layouts.

### Editing & View Controls
- **Monaco Editor Engine:** Syntax highlighting, minimap, bracket matching, multi-cursor editing, and Command Palette (`F1`).
- **50+ Languages Supported:** Automatic language detection from file extensions (plus `Dockerfile`), with a searchable status-bar selector to override the language per tab.
- **Character Encoding Support:** Auto-detects and displays common encodings (`UTF-8`, `UTF-8 with BOM`, `UTF-16 LE`, `UTF-16 BE` — with or without a BOM — and `ISO-8859-1`) per tab. Click the encoding in the status bar to choose one of two actions:
  - **Reopen with Encoding** reads the file from disk again using the encoding you pick. Use it when a file was detected wrongly.
  - **Save with Encoding** saves the file in the encoding you pick.

  Before saving, the editor warns you if some characters can't be stored in the chosen encoding (for example `€` in ISO-8859-1), because they would be saved as `?`.
- **Line Ending Control (`LF` / `CRLF`):** Auto-detects line endings when opening files, normalizes in memory, and lets you switch between Unix (`LF`) and Windows (`CRLF`) per tab from the status bar.
- **Find, Replace & Format:** Built-in Find (`Cmd/Ctrl+F`), Replace (`Cmd/Ctrl+H`), **Find in All Open Tabs** (`Cmd/Ctrl+Shift+F`, with multi-tab search & replace and a clickable results panel), and Format Document (`Shift+Alt+F`).
- **Go to Line (`Ctrl+G`):** Jump directly to any line (or `line:column`) from the `Edit` menu, shortcut, or by clicking `Ln X, Col Y` in the status bar. Uses the Control key on every platform (matching Monaco), so `Cmd+G` remains *Find Next* on macOS.
- **Insert UUID (`Edit -> Insert UUID`):** Insert a random UUID v4 at the cursor or replace the selected text. Undo once to restore the previous text. Read-only documents are unchanged.
- **Line & Text Operations (`Edit -> Line & Text Operations`):** Sort lines ascending/descending, remove duplicate lines, remove empty lines, trim trailing whitespace, and convert selection/document to `UPPERCASE` or `lowercase`. The document's final newline stays at the end.
- **Word Wrap & Whitespace/EOL Toggles:** Quick toolbar and `View` menu toggles for Word Wrap and Show Whitespace & EOL (`¶`), persisted globally across windows.
- **Editor Preferences (`Preferences -> Editor`):** Configure font family (detected monospace fonts or custom CSS font stack), font size (`8–40 px`), tab width (`1–16`), indentation style (Spaces vs Tabs), word wrap, minimap, line numbers (`On`, `Off`, `Relative`), and whitespace rendering (`None`, `Boundary`, `Selection`, `Trailing`, `All`), with inline validation, **Reset to Defaults**, and live updates across normal, split, diff, and pop-out editors.
- **Per-Window Zoom:** Zoom In (`Cmd/Ctrl+=` or `Cmd/Ctrl++`), Zoom Out (`Cmd/Ctrl+-`), and Reset Zoom (`Cmd/Ctrl+0`), tracked independently per window.
- **Getting Started & Quick Guide:** Built-in `Help -> Getting Started & Help…` modal (and `?` button in the top-right toolbar) with a high-level overview of opening files, drag & drop, the `awed` CLI command, tabs, split/diff views, CSV grid editing, and terminals.
- **Keyboard Shortcuts Reference (`Shift+F1`):** Built-in `Help -> Keyboard Shortcuts…` cheat-sheet modal plus hover tooltips on tab controls. (`Cmd/Ctrl+/` is left to Monaco's *Toggle Line Comment*.)
- **Live Status Bar Metrics:** Displays cursor position (`Ln`, `Col`), selection summary (`Sel lines, chars`), total character count (`Chars`), line ending, and language, plus a terminal button that toggles the [integrated terminal](#terminal).
- **Word Count and File Size:** Displays Unicode-aware word and character counts plus encoded buffer size. For dirty disk-backed files, the status bar distinguishes unsaved content bytes from on-disk bytes.
- **Themes:** Global Dark and Light themes (synced with the native OS title bar) configurable in **Preferences** (`Cmd/Ctrl+,`).
- **Update Notifier:** Checks GitHub Releases on startup (and manually via `Help -> Check for Updates…`) and notifies when a newer version is available.

---

## 🗺️ Planned Features (Core Roadmap)

Implementation status and acceptance criteria are maintained in [v0.6.0-todo.md](v0.6.0-todo.md). This page documents capabilities and workflows without duplicating completion status.
