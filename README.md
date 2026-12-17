# AwapiEditor

[![CI](https://github.com/awapi/awapi-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/awapi/awapi-editor/actions/workflows/ci.yml)
[![Release Builds](https://github.com/awapi/awapi-editor/actions/workflows/release.yml/badge.svg)](https://github.com/awapi/awapi-editor/actions/workflows/release.yml)

AwapiEditor is a fast, cross-platform text editor for macOS, Windows, and Linux. It combines a Monaco editing experience with practical file management, split views, Git integration, previews, grids, and an integrated terminal.

![AwapiEditor Screenshot](docs/images/awapi_editor_screenshot.jpg)

## Start Editing

- Open files with `Cmd/Ctrl+O`, drag files into the window, or use **Quick Open** with `Cmd/Ctrl+Shift+E`.
- Open a folder in the Explorer to browse, expand, create, rename, reveal, and delete files.
- Create, duplicate, reorder, close, reopen, split, compare, or pop out tabs from the tab bar.
- Save with `Cmd/Ctrl+S`, Save As with `Cmd/Ctrl+Shift+S`, or Save All with `Cmd/Ctrl+Shift+Alt+S`.
- Unsaved buffers and layout state are restored after restart.

## Common Workflows

### Find and change text

Use `Cmd/Ctrl+F` to find, `Cmd/Ctrl+H` to replace, or `Cmd/Ctrl+Shift+F` to search open tabs or a folder. For folder replacements, choose **Preview changes**, review the affected files, then choose **Replace Selected**. Use `Ctrl+G` to jump to a line and column.

### Work with files and folders

Use the Explorer for project navigation and favorites. **Quick Open** searches open tabs, recent files, recent and favorite folders, and files in the current folder. Recent file and folder lists are maintained separately.

### Compare and inspect

Compare two open tabs in Diff View, open changes from Source Control, or use **Edit -> Compare with Clipboard** for a transient, read-only comparison with the active document.

### Preview documents and data

- Markdown and HTML documents can open in an embedded or popup preview.
- Mermaid fences render as diagrams.
- CSV and TSV files can switch between a spreadsheet grid and raw text.
- PNG, JPEG, GIF, and WebP files open in an image viewer; SVG files support code and image views.
- Raster image and SVG metadata is available in the status bar.

### Use Git

The Explorer reports repository state and the Source Control panel lists staged, unstaged, conflicted, and untracked changes. Supported workflows include diff, log, commit, stage, revert, branch, pull, and push actions.

### Work with the terminal

Toggle the integrated terminal with **Ctrl+`**. Open another session with **Ctrl+Shift+`**. **Open in External Terminal** from a tab or Explorer action starts in the file or folder location. Configure both shells and terminals in Preferences.

### Customize and lock content

Configure fonts, indentation, word wrap, minimap, line numbers, whitespace, and themes in Preferences. Per-tab read-only mode protects editing, grid changes, formatting, replace operations, and saving while keeping search, selection, and copying available.

## Status and Productivity

The status bar shows:

- Cursor line and column
- Selection size
- Unicode character count
- Word count
- Unsaved content size and on-disk size
- Line ending and language or encoding selectors
- Read-only state and whitespace settings
- Terminal visibility

See [Features & Roadmap](docs/features.md) for the complete capability guide and [the v0.6.0 tracker](docs/v0.6.0-todo.md) for implementation and verification status.

## Installation

### macOS

Install or update from Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/awapi/awapi-editor/main/scripts/install-macos.sh | bash
```

Or download the latest `.dmg` from [GitHub Releases](https://github.com/awapi/awapi-editor/releases). Because the app is ad-hoc signed, clear the quarantine attribute once if needed:

```bash
xattr -cr "/Applications/AwapiEditor.app"
```

### Windows

Download the `.msi` or `.exe` from [GitHub Releases](https://github.com/awapi/awapi-editor/releases). The app is not currently code-signed, so choose **More info -> Run anyway** if SmartScreen appears.

### Linux

Download an `.AppImage` and run it directly:

```bash
chmod +x AwapiEditor-*.AppImage
./AwapiEditor-*.AppImage
```

Or install a downloaded `.deb` package:

```bash
sudo dpkg -i AwapiEditor-*.deb
```

The integrated terminal requires glibc 2.34 or newer.

## Development

Prerequisites:

- Node.js 22 or newer
- pnpm 10 or newer

```bash
git clone https://github.com/awapi/awapi-editor.git
cd awapi-editor
pnpm install
pnpm run dev
```

Run verification:

```bash
pnpm run test
pnpm run typecheck
pnpm run build
```

## License

Licensed under the [Apache License 2.0](LICENSE).
