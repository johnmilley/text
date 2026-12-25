# text

A plain text and markdown editor that opens one file or a whole folder and
gets out of the way. Desktop app (Tauri 2: Rust backend, CodeMirror 6 frontend, no framework)
and a web/PWA build of the same frontend backed by Dropbox.

**This app — and this README — were written by an LLM.** If you're new to
that: a large language model is a neural network trained on a huge amount of
text to predict what comes next; trained further to follow instructions, it
can plan, write, and debug software. This project was built by giving one
(Claude, made by Anthropic) a terminal — it wrote the Rust and TypeScript,
ran the builds, and fixed its own bugs, with a human directing and reviewing.

## Installing

**Desktop** — grab an installer from
[Releases](https://github.com/johnmilley/text/releases):
`.rpm` / `.deb` / `.AppImage` (Linux), `.dmg` (macOS), `.msi` (Windows).
Start writing, open a file, or point it at a folder — your notes are ordinary
`.md` files in ordinary directories, nothing is imported or locked in.
Upgrading from `pt` (its name up to 0.3) brings your settings along. On macOS, `Cmd`
plays the `Ctrl` role in every shortcut.

**Web / phone** — <https://johnmilley.github.io/text/> is the same editor in
a browser, storing notes in your Dropbox (OAuth, static files, no server —
threat model in [docs/SECURITY.md](docs/SECURITY.md)). Add it to your home
screen for an installable PWA with a quick-capture shortcut; phones get a
single-pane layout with an edit/preview toggle and a key bar above the
on-screen keyboard (find, undo, and a ⌘ menu of formatting and commands).

**From source** — Rust + Node, plus on Linux the Tauri system libraries
(Fedora: `webkit2gtk4.1-devel openssl-devel libappindicator-gtk3-devel
librsvg2-devel dbus-devel`):

```sh
npm install
npm run tauri dev      # run
npm run tauri build    # installers land in src-tauri/target/release/bundle/
npm test               # drives the interface in headless Chromium
```

From a terminal: `text` reopens the last session, `text notes.md` opens (or
creates) that file by itself, `text ~/dir` opens that folder. On Wayland the binary
disables WebKitGTK's DMA-BUF renderer (crashes on some compositor/driver
combos); `WEBKIT_DISABLE_DMABUF_RENDERER=0` overrides.

## Features

- **Writing mode** — `Alt+Z`, F11, or the feather: fullscreen, centered, just
  the words.
- **One file or a folder** — a file opened on its own shows nothing about
  folders. `Alt+N` starts a draft with no name and no dialog, saved from the
  first keystroke; `Shift+Alt+S` gives it a home later.
- **Any plain text** — encodings are detected (UTF-8, UTF-16, Windows and ISO
  code pages, Shift_JIS, EUC, Big5, GB18030) and kept on save, as are line
  endings. The status bar shows both and changes them.
- **Code** — syntax highlighting for 100+ languages, line numbers, bracket
  matching, the file's own indentation. ``Ctrl+` `` opens a terminal panel;
  ``Ctrl+Shift+` `` or a right-click opens your own terminal app there.
- **PDF** — `Ctrl+Alt+P` exports the open note. `Ctrl+Alt+Enter` adds a page
  break you can see in the editor and the preview. A preview offers paper,
  orientation, margins, page numbers, font, spacing and how links print. Linux
  writes the file directly; elsewhere it goes through the print dialog.
- **Print** — `Ctrl+Shift+Alt+P`. On Linux the preview has the printer's
  options too: copies, page range, two-sided, colour, pages per side.
- **Footnotes** — `Ctrl+Alt+F` adds the next number and its entry at the end.

- **Editing** — GFM markdown with live styling: tables (Tab/Enter navigate
  cells and auto-format the pipes), clickable task lists, foldable headings,
  `[[wikilinks]]` with autocomplete across the folder (Ctrl+Enter or
  Ctrl+Click follows, creating the note if missing), Mermaid diagrams
  rendered in place, optional vim mode. `Ctrl+Shift+M` opens a rendered
  preview beside the editor.
- **Live preview** — `Ctrl+Shift+L` hides the markdown syntax on every line
  but the one you're editing: headings lose their `#`, `**bold**` is just
  bold, tasks become real checkboxes, tables render (click a cell to edit it),
  images and `dataview`/`mermaid` blocks replace their source, and frontmatter
  folds to a chip. Move the caret onto
  a line and its source comes straight back. The file on disk never changes —
  it's decoration, not a different format — so turning it off leaves plain
  markdown source with every marker visible. On by default.
- **Command palette** — `Ctrl+P` is one picker with four lists: files by
  default, `>` for every command in the app (mods included), `#` to jump to
  a heading in the open note, `@` to find a tag. `Ctrl+Shift+P` opens
  straight into commands, `Alt+G` into the outline.
- **Daily notes** — a calendar (`Ctrl+Shift+C`) marks and opens daily notes
  (`daily/YYYY/MM/YYYY-MM-DD.md`) and shows "on this day" entries from past
  years. Quick capture (`Ctrl+Shift+J`, or the pencil in the top bar)
  appends a timestamped line to today's note from anywhere.
- **Search** — `Ctrl+P` fuzzy-switches files (type a new name to create),
  `Ctrl+Shift+F` greps the folder — match case, whole word and regex toggles,
  every match on a line highlighted, and a count of what was found —
  `Ctrl+Shift+B` lists backlinks to the open note.
- **File history** — `Ctrl+Shift+H` lists earlier versions of the open note
  and puts one back as an ordinary, undoable edit. On desktop a version is
  kept every couple of minutes as you edit, outside the notes folder so it
  never syncs; on the web the list is Dropbox's own file revisions.
- **Dataview** — a ` ```dataview ` block renders a live list/table/task
  roll-up of your notes (a subset of the Obsidian plugin):
  [docs/DATAVIEW.md](docs/DATAVIEW.md).
- **Export** — `Ctrl+Shift+S` turns the folder (or one note) into a
  textbook-style document: standalone HTML with the folder tree as a table
  of contents, or one PDF. Wikilinks, embeds, and Mermaid
  diagrams survive the trip ([docs/EXPORT_STYLE.md](docs/EXPORT_STYLE.md)).
- **Manuscript compile** — `Ctrl+Alt+B` (or right-click a folder →
  *compile manuscript…*) turns a book folder into a Word file in standard
  manuscript format (cover page with contact block and word count,
  double-spaced, `Surname / TITLE / page` header, each chapter on a new page),
  an EPUB, print-ready PDF pages, or one Markdown file. It follows the
  sidebar order — corkboard arrangement included. Each note in the folder is
  a chapter; each subfolder is a chapter whose notes are its scenes. Names
  starting with `_`, notes with `compile: false` frontmatter, and
  `<!-- -->` / `%% %%` comments are left out. Untick chapters in the dialog to
  skip them; settings are kept in the folder's `.manuscript.json`.
- **Tabs, splits, windows** — each tab keeps its own history, cursor, and
  undo; `Ctrl+Shift+\` splits the editor into a second pane with its own
  tabs (drag a tab onto it to move it across); drag a tab out of the window to
  detach it. Windows are independent (even different folders) and sync
  through the file watcher.
- **Beyond markdown** — images view inline and in a viewer (rotate, zoom,
  pan; paste a screenshot and it's saved and embedded), audio plays in-app,
  CSV/TSV render as tables, PDFs open in a viewer with selectable text.
- **Sync-safe** — writes are atomic (temp file + rename), external changes
  reload clean buffers silently, and a file edited both on disk and in the
  editor prompts keep-mine/take-theirs. Dropbox `(conflicted copy)` files
  are flagged in the tree. Autosave ~1s after you stop typing.
- **Themes** — 30+ built-in, one TOML file each in `~/.config/text/themes/`;
  copy one and edit it, or add a `.css` beside it for anything the tokens
  miss ([docs/THEMES.md](docs/THEMES.md)). A dozen curated editor fonts
  (all SIL OFL) ship inside the app.
- **Mods** — export, dataview, daily notes, and TOC generation aren't built
  in; they're mods under `src/mods/`, written against a small JS API
  (commands, toolbar buttons, block renderers, filesystem access). Write
  your own: [MOD_API.md](MOD_API.md).

## Configuration

`Ctrl+,` opens settings: theme and font with live preview, sizes, margins,
line width, button size, names under icons, format toolbar, live preview, status bar,
vim mode, daily/image folders, and every shortcut (click a binding, press new keys). It persists to `~/.config/text/config.toml`,
which stays hand-editable and documents every field in its comment header.

## Shortcuts

`Ctrl+/` shows this list in-app; the app-level block is rebindable in
settings or `[keys]` in config.toml.

| Key | Action |
| --- | --- |
| `Ctrl+P` | quick switcher — `>` commands, `#` headings, `@` tags (type a new name + Enter to create) |
| `Ctrl+Shift+P` | command palette |
| `Alt+G` | outline — jump to a heading |
| `Ctrl+N` | new note |
| `Alt+N` / `Shift+Alt+S` | quick draft / save as |
| `Ctrl+Shift+J` | quick capture into today's daily note |
| `Ctrl+Shift+C` | calendar |
| `Ctrl+S` | save now (autosave runs anyway) |
| `Ctrl+F` / `Ctrl+Shift+F` | find in file / search the folder |
| `Ctrl+Shift+B` | backlinks to the open note |
| `Ctrl+Shift+H` | file history — restore an earlier version |
| `Ctrl+Shift+M` | rendered preview beside the editor |
| `Ctrl+Shift+L` | live preview (hide markdown syntax off the cursor line) |
| `Ctrl+Shift+S` | export the folder (HTML / PDF) |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+Shift+X` | bold / italic / strikethrough |
| `Ctrl+1` … `Ctrl+6` | heading level (again clears it) |
| `Ctrl+K` | markdown link from the selection |
| `Ctrl+Alt+F` | footnote |
| `Ctrl+Alt+Enter` | page break |
| `Ctrl+Alt+P` | export the note as a PDF |
| ``Ctrl+` `` / ``Ctrl+Shift+` `` | terminal panel / your terminal app |
| `Ctrl+Enter` or `Ctrl+Click` | follow `[[wikilink]]` (creates if missing) |
| `Ctrl+[` / `Ctrl+]` (also `Alt+←` / `Alt+→`) | back / forward through opened files (per tab) |
| `Ctrl+T` / `Ctrl+W` | new / close tab (middle-click a file opens a tab) |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | next / previous tab |
| `Ctrl+Shift+N` / `Ctrl+Alt+N` | new folder / new window |
| `Ctrl+Shift+\` | split editor (vertical → horizontal → off) — the split has its own tabs; drag a tab onto it or right-click → "move to split pane" |
| `Alt+Z` or `F11` | writing mode: fullscreen, centered column, typewriter scroll |
| `Ctrl+E` | focus the file tree |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | editor font size (`+Shift` for UI font; `0` resets) |
| `Ctrl+Shift+T` / `Ctrl+Shift+E` | theme / editor font picker (live preview) |
| `Ctrl+,` | settings |
| `Ctrl+O` / `Ctrl+Shift+O` | open a folder / switch recent folders |
| `Ctrl+/` | shortcut reference |
| `Ctrl+\` | toggle sidebar |

## Code map

```
src-tauri/src/     Rust backend: files.rs (atomic writes, conflicts),
                   encoding.rs, terminal.rs, pdf.rs, migrate.rs (from pt),
                   search.rs (cached grep), history.rs (version snapshots),
                   watch.rs, windows.rs, themes.rs, config.rs,
                   render.rs (markdown → HTML)
src/               frontend (vanilla TS): main.ts (app shell), editor.ts
                   (CodeMirror 6), tables.ts, settings.ts, mdstyle.ts
                   (syntax styling), livepreview.ts (syntax hiding),
                   mdactions.ts (formatting commands), mdkeybar.ts (phone
                   key bar), terminal.ts, icons/, pdf.ts, theme.ts, dropbox/ (web backend)
src/mods/          the extension system + reference mods
                   (ssg, dataview, daily, toc) — see MOD_API.md
```

MIT licensed. Icons: Material Symbols, [THIRD_PARTY_ICONS.md](THIRD_PARTY_ICONS.md).
