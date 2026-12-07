# Edit in preview

Adds one small pencil button to the right-sidebar file preview, and nothing else.

## What it does

Open a text file in the right sidebar as usual. A pencil button appears in the
preview header beside the shipped controls. Selecting it opens an editor over
the preview area itself, with **Close** and **Save**.

- `Ctrl+S` / `Cmd+S` saves.
- `Escape` closes without saving.
- Closing returns the read-only preview unchanged, showing the text you saved.
- The header reports `unsaved` while the text differs from what was loaded, and
  `saved` once a save succeeds.

## How a save is checked

Every save passes three checks on the Host before anything is written:

1. **Connection authentication.** The route applies the same Host/Origin fence
   and signed browser-cookie check as the official API channel, so a page from
   another origin cannot reach it even when it can reach the port.
2. **Workspace containment.** The target must resolve inside a live Session's
   working directory. The request carries no root; the Host owns it.
3. **Sandbox policy.** The Session's resolved sandbox policy supplies the
   writable roots, so a `read-only` Session cannot write through this button.

A save also carries the file version loaded when the editor opened. If the file
changed on disk in the meantime, the write is refused instead of overwriting
those changes, and the editor reports that the file changed.

The Host decides which Session owns a file: it uses the id the browser sends
when that id names a live Session, and otherwise picks the Session whose working
directory contains the path.

## Limitations

- The editor is a plain text area: no syntax colours, line numbers, or
  autocomplete while editing. The preview behind it keeps its colours.
- Saving replaces the whole file. There is no partial or per-hunk editing.
- Binary files are refused by the Host rather than corrupted.
- Two editor windows open on the same file both hold the version they loaded;
  the second save is refused and the first wins.
- The overlay follows the right column by size; it does not follow a floating
  panel dragged far from that column.

## Uninstalling

Disabling or removing the bundle removes the button and the overlay; the preview
and every file it shows are unaffected.