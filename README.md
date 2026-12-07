# dsh-file-edit

A small pencil button in the DeepSeek Harness right-sidebar file preview: edit
the file in place, then save it through the Host.

The shipped preview is read-only by design. This plugin adds exactly one
control to it and nothing else — no file tree of its own, no source control, no
terminal, no overridden renderers.

## Why this instead of a full editor

There is a complete, excellent alternative in the ecosystem:
[`dsh-solution-explorer`](https://github.com/xiaoksio/dsh-solution-explorer),
which replaces the whole right column with a VS Code-style explorer, a
multi-tab editor with 15-language highlighting, and full Git integration.

This plugin is the opposite trade: 677 lines of plain JavaScript across two
files, no build step, no dependencies, one button. If you want syntax colours
while editing or need Git, use `solution-explorer`. If you want to fix a typo in
a Markdown file while the preview is open, this is lighter.

## Install

```sh
dsh plugin --profile web add github:brokensnow2/dsh-file-edit
```

Or from a local checkout:

```sh
dsh plugin --profile web add /path/to/dsh-file-edit
```

Then confirm the bundle is listed, and restart `dsh web` — the Host half loads at
startup:

```sh
dsh --profile web --dump-config | grep file-edit
```

> A git install adds the dependency but may not add the bundle to the profile.
> If the plugin does not appear after a restart, add `"dsh-file-edit"` to
> `dsh.profile.bundles` in your profile's `package.json`. Write that file as
> plain UTF-8 without a BOM — PowerShell 5.1's `Set-Content -Encoding UTF8`
> adds one, and DSH refuses to start on a manifest that begins with it.

## Use

Open any text file in the right sidebar. A pencil appears beside the preview's
own controls.

| Action | Key |
|---|---|
| Save | `Ctrl+S` / `Cmd+S` |
| Close | `Escape` (asks before discarding unsaved text) |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Shift+Z` — scoped to the editor |

The header shows `unsaved` while the text differs from what was loaded.

## What a save goes through

Three checks run on the Host before anything reaches disk:

1. **Connection authentication** — the route applies the same Host/Origin fence
   and signed browser-cookie check as the official `/api` channel, so a page
   from another origin cannot reach it even when it can reach the port.
2. **Workspace containment** — the target must resolve inside a live Session's
   working directory. The request carries no root; the Host owns it.
3. **Sandbox policy** — the Session's resolved policy supplies the writable
   roots, so a `read-only` Session cannot write through this button.

A save also carries the file version read when the editor opened. If the file
changed meanwhile, the write is refused instead of overwriting those changes.

## Limits

- Plain text area: no syntax colours, line numbers, or autocomplete while
  editing. The preview behind it keeps its colours.
- Saving replaces the whole file; there is no partial or per-hunk editing.
- Binary files are refused by the Host rather than corrupted.
- The overlay follows the right column by size. It does not follow a floating
  panel dragged far away from that column.

## Development

There is no build step. The package is plain ES modules:

- `index.js` — Host half: one route, `POST /file-edit/write`.
- `client.js` — browser half: the button, the overlay, the undo stack.

## License

MIT. See [LICENSE](LICENSE).