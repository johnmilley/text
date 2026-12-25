# Changelog

## 1.0.0 (unreleased)

Preview builds of this are numbered 0.9.x.

**The app is called text again.** Settings, themes, drafts, and window state
move over from `pt` the first time it runs; nothing is deleted. The `.rpm` and
`.deb` replace the `pt` package.

### New

- Open and work on a single file with no folder: `text file`, "open with…", or
  start a draft with `Alt+N` and save it somewhere later.
- **new** (first icon in the top bar, `Ctrl+Alt+N`) opens a fresh note in its
  own window, tied to no folder and no open window. It is also on the
  launcher: right-click text for "New note", or run `text --new-note`.
- **Print** a note on a printer: right-click it for "print…", use
  `Ctrl+Shift+Alt+P`, or find it in settings → help. It is laid out like the
  note's PDF. On Linux the preview has the printer, copies, page range,
  **two-sided**, colour and pages per side, and prints exactly the pages it
  shows; "system dialog…" is there for the rest. Elsewhere it is the system
  print dialog.
- PDF export and print open a **preview** first, with paper size, orientation,
  margins, page numbers, font, text size, line spacing, and whether `---`
  starts a new page. On Linux it shows the real pages. Choices are remembered,
  and either button works from either start.
- Web links in a PDF or on paper read as they do in the preview. The addresses
  can be printed after each link, or numbered and listed at the end.
- Long code lines wrap in PDFs and print instead of being cut off, and a folder
  PDF no longer ends on a blank page.
- **Undo survives leaving a file.** Reopen a note you had open earlier and it
  comes back where you left it, with its undo history, in either pane, for the
  last 30 files until you quit. If the text changed on disk meanwhile, it opens
  fresh.
- **Unsaved edits hold the note open.** If a note can't be saved (it changed on
  disk, or the write failed), opening another file in its place no longer drops
  the edits: the note stays, with the choice of which version to keep. The same
  goes for closing its tab, the split or the window, and for switching folders.
- Rearrange the top bar by dragging one icon onto another: they swap. Every
  icon in the group moves now (new, preview, write and settings too), and the
  list in settings swaps by drag as well.
- Text encodings and line endings are detected and kept. Before, a file that
  wasn't UTF-8 could not be opened on desktop, and was damaged by saving on
  the web.
- Terminal panel (``Ctrl+` ``) and "open in terminal" for your own.
- Source files: line numbers, completion, bracket matching, detected indents,
  no wrapping.
- Export a note as a PDF (`Ctrl+Alt+P`), written directly on Linux.
- Page breaks, visible in the editor and the preview.
- Footnote command, on the phone's ⌘ menu and in the format toolbar.
- Optional toolbar of markdown buttons above the editor.
- Phone key bar redesigned: a floating pill with find, previous/next, hide
  keyboard, undo/redo, and a ⌘ menu with command search.
- New icons: Material Symbols throughout, with their names underneath.
- Phone and web: much less waiting. The file list and notes you have opened
  before appear at once from the device, and changes from other devices are
  picked up in the background and when you return to the app.
- Phone and web: a pasted image shows immediately and uploads in the
  background, even if the app is closed before it finishes. Pasting works for
  images iOS doesn't hand over as files, for several photos at once, and for
  HEIC (saved as JPEG).
- Text typed while a slow save was still running could go unsaved. Fixed.
- Press and hold a file, folder, or tab on a phone for the menu a right-click
  gives: rename, delete, move, duplicate…

### Changed

- Buttons are 2× larger by default. Settings has the size, and can hide the
  names under the icons.
- File extensions show in tabs, titles, and the tree. Also a setting.
- Zen mode is now writing mode, with a button in the top bar.
- `text <file>` opens just that file; it used to adopt the file's folder.

### Fixed

- Text typed while another note, another tab, or a synced version of the open
  note was still loading could be lost. It is kept, and where it clashes with
  the version on disk you are asked. A quick switch could also put one note's
  text in another; and of two notes clicked in a row, the slower one won.
- **File history** keeps the version a save replaces, so a note's text from
  before the first edit, and from before a break, can be brought back. "Keep
  mine" over someone else's version keeps theirs in the history.
- Deleting a folder or file no longer closes an open note whose name merely
  starts the same.
- Search shows the results for what was typed last, and highlights the match
  in lines with accents or emoji before it.
- The tag list follows edits.
- With several windows open, a change in one folder no longer makes the others
  reload theirs, and a folder no window shows is no longer watched.
- The Linux program is about a third smaller.
- All open tabs come back on launch; before, only the last file did.
- Printing or exporting from a dark desktop no longer gives pale text.
- Footnotes render in the web build.
