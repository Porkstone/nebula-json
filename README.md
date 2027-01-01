# Nebula JSON

View and edit JSON files as a tree, as text, or both side by side. Runs on Windows, macOS and Linux. Everything stays on your computer: no account, telemetry or uploads.

![Nebula JSON showing a file as a tree and as text](docs/images/dark.png)

## What it does

- **Tree editing.** Change values, rename keys, add, duplicate, reorder, sort and delete, with full undo.
- **Text editing.** Syntax colours, folding, find and replace, and errors marked as you type.
- **Careful with your data.** Tree edits change only the characters they need to. Large integers, `1.0`, key order, comments and formatting stay as they were. Encoding (UTF-8, BOM, UTF-16) and line endings are kept on save.
- **Find** any key or value, including inside collapsed branches.
- **Format, minify and re-indent** without altering values.
- **Comments and trailing commas** (JSONC) are accepted, with a warning that strict parsers reject them. Duplicate keys are flagged too.
- **Safe saving.** It asks before discarding edits or overwriting a file another program changed.
- Several files in tabs, drag and drop, and light, dark or system appearance.

Files can be up to 50 MB.

## Install

Download the file for your system from the [latest release](https://github.com/Porkstone/nebula-json/releases/latest). The builds are not signed by a paid certificate, so Windows and macOS show a warning the first time.

| System | File | Notes |
| --- | --- | --- |
| Windows 10 or later, x64 | `windows-x64.exe` | If SmartScreen appears, choose **More info**, then **Run anyway**. |
| macOS, Apple silicon | `macos-arm64.dmg` | Open it once, then choose **Open Anyway** in System Settings > Privacy & Security. |
| macOS, Intel | `macos-x64.dmg` | As above. |
| Debian, Ubuntu | `linux-amd64.deb` | `sudo apt install ./nebula-json-*.deb` |
| Other Linux, x64 | `linux-x86_64.AppImage` | Make it executable, then run it. |

On Windows you can also use [Chocolatey](https://community.chocolatey.org/packages/nebula-json), once the package has passed review:

```powershell
choco install nebula-json
```

To open a file from a file manager, use **Open with**. Your default JSON app is not changed.

## Keyboard

On macOS use ⌘ instead of Ctrl and ⌥ instead of Alt.

| Keys | Action |
| --- | --- |
| Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S, Ctrl+W | New, open, save, save as, close tab |
| Ctrl+1, Ctrl+2, Ctrl+3 | Tree, split, text |
| Ctrl+F | Find in the pane you are using |
| Shift+Alt+F | Format |
| Arrow keys, Enter, F2 | In the tree: move, edit the value, rename the key |
| Insert, Delete, Ctrl+D | Add, delete, duplicate |
| Alt+Up, Alt+Down | Move an entry |

On Windows and Linux, press Alt to show the menu bar.

## Develop

Requires Node.js 22.12 or later and pnpm.

```sh
pnpm install
pnpm dev          # run with live reload
pnpm test         # unit tests
pnpm build && pnpm test:e2e   # end-to-end tests in the real app
pnpm dist         # build installers for this system into release/
```

Set `NEBULA_TEST_EXECUTABLE` to run the end-to-end tests against a packaged app.

- `src/json.ts`: parsing and every edit, as pure functions on text
- `src/workspace.ts`: tabs, saving, undo and selection
- `electron/`: windows, files, menus and the preload bridge. The page is sandboxed and can only reach files the user opened.

## Release

1. Update `version` in `package.json`, commit, and push a matching tag such as `v1.0.1`. CI builds and tests every platform, then publishes the GitHub release.
2. Run `pwsh scripts/update-chocolatey.ps1` to point the package at that release, then commit and push. The Chocolatey workflow installs and uninstalls the package on a clean machine.
3. Push the tested `.nupkg` from that workflow with `choco push --source https://push.chocolatey.org/`.

## Licence

[MIT](LICENSE)
