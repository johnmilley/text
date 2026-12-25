import "./migrate"; // first: renames stored keys before any module reads them
import type { EditorState } from "@codemirror/state";
import { forgetLeftOff, renameLeftOff } from "./undomemory";
import * as api from "./api";
import * as platform from "./platform";
import {
  canReveal,
  closeCurrentWindow,
  initWindowChrome,
  isMainWindow,
  listenFsChanged,
  onDragDrop,
  openPath,
  openUrl,
  pickFile,
  pickFolder,
  pickSavePath,
  revealItemInDir,
  setFullscreen,
} from "./platform";
import { UPLOAD_REFUSED } from "./dropbox/events";
import { portable } from "./pasteimage";
import { webBootstrap } from "./webboot";
import "./fonts";
import { Editor, type NoteRef } from "./editor";
import { initMdKeyBar } from "./mdkeybar";
import { drawIcons, iconEl, setIcon } from "./icons";
import { onLongPress } from "./longpress";
import { dragSwap, swapIds, toolbarOrder } from "./toolbar";
import { FORMAT, footnote, insertPageBreak, type MdAction, TOOLBAR_GROUPS } from "./mdactions";
import { hideTerminal, initTerminal, newShell, refreshTerminal, showTerminal, terminalOpen } from "./terminal";
import { type Paper, paperSize, printDocument, writesPdfDirectly } from "./pdfexport";
import { previewDocument } from "./printpreview";
import { applyTheme, setButtonScale, setEditorFont, setEditorMargin, setFontSize, setLineWidth, setUiFontSize } from "./theme";
import {
  closeModal,
  confirmBox,
  infoBox,
  pick,
  type PickerItem,
  promptText,
  refreshPicker,
} from "./modal";
import { openSettings } from "./settings";
import { bumpPdfZoom, closePdfDoc, initPdfView, isPdfFile, openPdfDoc, resetPdfZoom } from "./pdf";
import {
  invalidateImage,
  isAudioFile,
  isVideoFile,
  isViewableImage,
  loadAudio,
  loadImage,
} from "./images";
import { comboCandidates } from "./keys";
import { initPreview, previewOn, refreshPreview, schedulePreview, setPreview } from "./preview";
import { DEMO_FILE, DEMO_NOTE } from "./demo";
import type { NoteMeta } from "./api";
import type { ContextItemSpec, ContextScope, HelpItemSpec, TextAPI } from "./mods/types";
import { MODS } from "./mods/registry";
import type { BlockRenderContext, BlockRenderRuntime } from "./blockrender";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) =>
  document.querySelector(sel) as T;

// ---------------------------------------------------------------- state

let config: api.Config;
let themes: api.Theme[] = [];
let root: string | null = null;
let tree: api.Entry[] = [];
let allFiles: { rel: string; path: string; conflicted: boolean }[] = [];
let notes: NoteRef[] = [];
/** every non-note file, for `[[` completion (name = full file name) */
let attachments: NoteRef[] = [];

let currentPath: string | null = null;
let currentMtime: number | null = null;
let viewingImage = false;
let viewingAudio = false;
let viewingPdf = false;
let tableMode = true; // csv/tsv files open as a table until toggled off
let dirty = false;
let saving: Promise<boolean> | null = null;
let autosaveTimer: number | undefined;
let searchTimer: number | undefined;

let editor: Editor;

// localStorage is shared between windows — only the main window persists
// its session (tabs, last file); spawned windows are ephemeral.
const isMain = isMainWindow();
/** Launched as `text <file>`: this window is for that file, so it leaves the
 * last session's tabs alone for the next plain launch. */
let oneOff = false;
/** Startup draws the tab strip before it has read the saved session; nothing
 * may be written back until then. */
let sessionRead = false;
const keepsSession = () => isMain && !oneOff && sessionRead;

const isMac = /Mac/i.test(navigator.platform);

const APP_VERSION = __APP_VERSION__;

/** Editor state stashed when a text-file tab is backgrounded. */
interface TabSnap {
  path: string;
  mtime: number; // disk mtime the snapshot was taken at (-1 = unknown)
  dirty: boolean; // snapshot holds unsaved edits (save failed/conflicted)
  state: EditorState;
  scrollTop: number;
}

/** A backgrounded split-pane tab's file + editor state (mirrors TabSnap). */
interface Pane2Snap {
  path: string;
  mtime: number | null;
  dirty: boolean;
  state: EditorState;
  scrollTop: number;
}

interface Tab {
  path: string | null; // null = empty tab (welcome screen)
  back: string[]; // per-tab nav history (Alt+← / Alt+→)
  fwd: string[];
  snap?: TabSnap;
  // whether this tab's markdown preview is open — restored when the tab
  // comes back to the foreground
  previewOn: boolean;
}

const blankTab = (path: string | null = null): Tab => ({
  path,
  back: [],
  fwd: [],
  previewOn: false,
});

/** A tab in the split pane's own tab strip (text files only). */
interface P2Tab {
  path: string | null; // null = empty tab
  snap?: Pane2Snap;
}

let tabs: Tab[] = [blankTab()];
let active = 0;
const tab = () => tabs[active];

// Reading a file takes time, and meanwhile the pane still shows the note being
// left: it can be typed in, and something else can be clicked. So every open
// takes a turn and gives up if a later one has started, and whatever was typed
// is stored before the text is replaced (see mayShow / letGo).
let openTurn = 0;
/** While a tab is coming up: the tab whose note the editor still shows. */
let leaving: Tab | null = null;
let activation: Promise<void> | null = null;
// the same for the split pane
let pane2Turn = 0;
let pane2Leaving: P2Tab | null = null;
let pane2Activation: Promise<void> | null = null;

// split pane: a second editor group beside (or below) the main pane, with its
// own tab strip. It is window-level — switching tabs in pane 1 leaves it be.
// Media views (image/audio/pdf) always open in pane 1; pane 2 holds text.
// `pane2*` below is the live state of pane 2's *active* tab; the others are
// parked as snapshots in pane2Tabs (like pane 1's TabSnap).
let split: "off" | "v" | "h" = "off";
let pane2Tabs: P2Tab[] = [];
let pane2Active = 0;
let focusedPane: 1 | 2 = 1;
let editor2: Editor | null = null;
let pane2Path: string | null = null;
let pane2Mtime: number | null = null;
let pane2Dirty = false;
let pane2Saving: Promise<boolean> | null = null;
let pane2SaveTimer: number | undefined;

const expanded = new Set<string>(
  JSON.parse(localStorage.getItem("text.expanded") ?? "[]"),
);

// ---------------------------------------------------------------- helpers

const rel = (path: string) =>
  root && (path === root || isInRoot(path)) ? path.slice(root.length).replace(/^[\\/]/, "") : path;

/** Is `path` the file or folder `target`, or something inside it? A bare
 * prefix test would take "/notes-old.md" for part of "/notes". */
const isWithin = (path: string | null, target: string) =>
  path !== null &&
  (path === target || (path.startsWith(target) && /[\\/]/.test(path.charAt(target.length))));

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Bytes → base64 in chunks (String.fromCharCode on a huge array overflows
 * the call stack). */
function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

const stem = (name: string) => name.replace(/\.[^.]+$/, "");

const isNote = (name: string) => /\.(md|markdown|mdown)$/i.test(name);

/** Which icon a file gets in the tree, so types read apart at a glance. */
function fileIconKind(name: string): string {
  if (isNote(name)) return "note";
  if (isPdfFile(name)) return "pdf";
  if (isViewableImage(name) || /\.svg$/i.test(name)) return "image";
  if (isAudioFile(name)) return "audio";
  if (isVideoFile(name)) return "video";
  if (isTable(name)) return "data";
  if (/\.([cm]?[jt]sx?|py|rs|go|[ch](pp|xx)?|cs|java|kts?|swift|rb|sh|bash|zsh|fish|css|scss|html?|vue|svelte|json|toml|ya?ml|xml|sql|lua|php|pl|r|jl|hs|zig|tex)$/i.test(name))
    return "code";
  return "file";
}

const isTable = (name: string) => /\.(csv|tsv)$/i.test(name);

// Windows paths arrive with backslashes
const parentOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")));

function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function flatten(entries: api.Entry[]) {
  allFiles = [];
  notes = [];
  attachments = [];
  const walk = (items: api.Entry[]) => {
    for (const item of items) {
      if (item.is_dir) {
        if (item.children) walk(item.children);
      } else {
        allFiles.push({
          rel: rel(item.path),
          path: item.path,
          conflicted: /conflicted copy/i.test(item.name),
        });
        if (isNote(item.name)) notes.push({ name: stem(item.name), path: item.path });
        else attachments.push({ name: item.name, path: item.path });
      }
    }
  };
  walk(entries);
}

// ---------------------------------------------------------------- issue bar

// the status bar at the bottom of the editor — only visible when something
// needs attention (save conflicts, failed operations, missing files)

const issueBar = $("#status");
const issueText = $("#status-text");
const issueActions = $("#status-actions");

function showIssue(text: string, actions: { label: string; run: () => void }[]) {
  issueText.textContent = text;
  issueActions.replaceChildren(
    ...actions.map(({ label, run }) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.addEventListener("click", () => {
        hideIssue();
        run();
      });
      return b;
    }),
  );
  issueBar.hidden = false;
}

const hideIssue = () => {
  issueBar.hidden = true;
};

// ---------------------------------------------------------------- title / table chip

const tableShown = () => !$("#table-view").hidden;

const isMarkdownishPath = (p: string): boolean => {
  const name = p.split("/").pop()!;
  return isNote(name) || /\.(txt|text)$/i.test(name) || !name.includes(".");
};

function updateStatus() {
  const shown = focusedPane === 2 && pane2Path ? pane2Path : currentPath;
  const shownName = shown && (rel(shown) === shown ? baseName(shown) : rel(shown));
  const title = shownName ? `${displayName(shownName)} — text` : "text";
  document.title = title;
  $("#titlebar-title").textContent = title;
  const tableBtn = $("#btn-table");
  tableBtn.hidden = !currentPath || !isTable(currentPath);
  tableBtn.textContent = tableShown() ? "edit as text" : "view as table";
  // unsaved-edits dot on the active tab, without rebuilding the tab bar
  document.querySelector("#tabs .tab.current")?.classList.toggle("dirty", dirty);

  // top-bar history + edit/preview, shown only with a note open
  const t = tab();
  const back = $<HTMLButtonElement>("#tb-back");
  const fwd = $<HTMLButtonElement>("#tb-fwd");
  back.hidden = fwd.hidden = !currentPath;
  back.disabled = !t.back.length;
  fwd.disabled = !t.fwd.length;
  const ev = $("#tb-editview");
  const canPreview = !!currentPath && isMarkdownishPath(currentPath);
  ev.hidden = !canPreview || !config.toolbar_preview;
  if (canPreview) {
    // the eye shows the preview; the pencil goes back to editing
    setIcon(ev.querySelector("[data-icon]")!, previewOn() ? "edit" : "preview");
    ev.querySelector(".btn-label")!.textContent = previewOn() ? "edit" : "preview";
    ev.title = previewOn() ? "Back to editing (Ctrl+Shift+M)" : "Preview (Ctrl+Shift+M)";
    ev.classList.toggle("active", previewOn());
  }
  $("#formatbar").hidden = !config.format_toolbar || !formatTarget() || isPhone();
  updateStatusBar();
}

/** The editor the markdown buttons act on, or null when what's in front isn't
 * prose (code, media, an empty tab). */
function formatTarget(): Editor | null {
  if (focusedPane === 2 && pane2Path) return isMarkdownishPath(pane2Path) ? activeEditor() : null;
  if (!currentPath || viewingImage || viewingAudio || viewingPdf) return null;
  return isMarkdownishPath(currentPath) ? editor : null;
}

const format = (action: MdAction) => {
  const ed = formatTarget();
  if (ed) action(ed.view);
};

function buildFormatBar() {
  $("#formatbar").replaceChildren(
    ...TOOLBAR_GROUPS.map((ids) => {
      const group = document.createElement("div");
      group.className = "fb-group";
      for (const id of ids) {
        const { icon, label, run } = FORMAT[id];
        const b = document.createElement("button");
        b.title = label;
        b.setAttribute("aria-label", label);
        const text = document.createElement("span");
        text.className = "btn-label";
        text.textContent = label;
        b.append(iconEl(icon), text);
        b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
        b.addEventListener("click", () => format(run));
        group.append(b);
      }
      return group;
    }),
  );
}

function toggleFormatBar() {
  config.format_toolbar = !config.format_toolbar;
  updateStatus();
  void api.saveConfig(config);
}

// ---------------------------------------------------------------- status bar

/**
 * The counters along the bottom edge (off by default; settings → status bar).
 *
 * Cursor position and the selection size come from `cursorStatus()` and are
 * cheap enough to refresh on every keystroke. The document word/character
 * count walks the whole buffer, so it is throttled — a long note would
 * otherwise pay for a full scan on every character typed.
 */
let docCountTimer: number | undefined;
let docCounts = { words: 0, chars: 0 };

function applyStatusBar() {
  $("#statusbar").hidden = !config.status_bar;
  if (config.status_bar) updateStatusBar();
}

function toggleStatusBar() {
  config.status_bar = !config.status_bar;
  applyStatusBar();
  void api.saveConfig(config);
}

function updateStatusBar() {
  if (!config.status_bar) return;
  const bar = $("#statusbar");
  const ed = activeEditor();
  const path = focusedPane === 2 && pane2Path ? pane2Path : currentPath;
  // nothing text-shaped in view (image/pdf/welcome) — keep the bar quiet
  if (!path || viewingImage || viewingAudio || viewingPdf) {
    $("#sb-counts").textContent = "";
    $("#sb-cursor").textContent = "";
    $("#sb-mode").hidden = $("#sb-format").hidden = true;
    return;
  }
  const cur = ed.cursorStatus();
  $("#sb-cursor").textContent = `ln ${cur.line}, col ${cur.col}`;

  // a selection is what you want counted while it exists
  if (cur.selChars) {
    $("#sb-counts").textContent =
      `${cur.selWords} word${cur.selWords === 1 ? "" : "s"} selected · ${cur.selChars} chars`;
  } else {
    $("#sb-counts").textContent =
      `${docCounts.words} word${docCounts.words === 1 ? "" : "s"} · ${docCounts.chars} chars`;
    window.clearTimeout(docCountTimer);
    docCountTimer = window.setTimeout(() => {
      docCounts = ed.docStatus();
      if (!ed.view.state.selection.main.empty) return;
      $("#sb-counts").textContent =
        `${docCounts.words} word${docCounts.words === 1 ? "" : "s"} · ${docCounts.chars} chars`;
    }, 200);
  }

  const fmt = fileFormats.get(path);
  $("#sb-format").hidden = !fmt;
  if (fmt) $("#sb-format").textContent = `${fmt.encoding} · ${fmt.eol}`;

  const mode = $<HTMLButtonElement>("#sb-mode");
  mode.hidden = !isMarkdownishPath(path);
  mode.textContent = config.live_preview ? "live" : "source";
  mode.classList.toggle("active", config.live_preview);
  bar.classList.toggle("dirty", focusedPane === 2 ? pane2Dirty : dirty);
}

// ---------------------------------------------------------------- encodings

/** path → how it is stored on disk, for the status bar and the picker. */
const fileFormats = new Map<string, { encoding: string; eol: string }>();

/** Every read of a document goes through here so its format is known. */
async function readDoc(path: string, encoding?: string): Promise<api.FileContent> {
  const file = await api.readFile(path, encoding);
  fileFormats.set(path, { encoding: file.encoding, eol: file.eol });
  return file;
}

/** A save had to leave the file's old encoding behind: say so once. */
function noteConversion(path: string, from: string | null) {
  if (!from) return;
  const fmt = fileFormats.get(path);
  if (fmt) fmt.encoding = "UTF-8";
  showIssue(`saved as UTF-8: this file now has characters ${from} can't hold`, [
    { label: "ok", run: hideIssue },
  ]);
}

const ENCODINGS = [
  "UTF-8", "UTF-8 BOM", "UTF-16LE", "UTF-16BE", "windows-1252", "ISO-8859-2", "ISO-8859-15",
  "windows-1250", "windows-1251", "windows-1253", "windows-1254", "windows-1255", "windows-1256",
  "KOI8-R", "KOI8-U", "macintosh", "Shift_JIS", "EUC-JP", "EUC-KR", "gb18030", "Big5",
];

/** Reopen the file as another encoding (when the guess was wrong), or choose
 * what it is saved as. */
async function pickFormat() {
  const second = focusedPane === 2 && !!pane2Path;
  const path = second ? pane2Path : currentPath;
  const fmt = path && fileFormats.get(path);
  if (!path || !fmt) return;
  const web = !platform.isTauri;
  const writable = web ? ENCODINGS.filter((e) => /^(UTF|windows|ISO|KOI8|mac)/.test(e)) : ENCODINGS;
  const chosen = await pick(
    [
      ...["LF", "CRLF"].filter((e) => e !== fmt.eol).map((e) => ({
        label: `use ${e} line endings`,
        detail: e === "LF" ? "Linux, macOS" : "Windows",
        value: `eol ${e}`,
      })),
      ...writable.filter((e) => e !== fmt.encoding).map((e) => ({ label: `save as ${e}`, value: `save ${e}` })),
      ...writable.map((e) => ({ label: `reopen as ${e}`, detail: "if the text looks wrong", value: `open ${e}` })),
    ],
    { placeholder: `${baseName(path)}: ${fmt.encoding}, ${fmt.eol}` },
  );
  if (!chosen) return;
  const [what, name] = [chosen.value.slice(0, chosen.value.indexOf(" ")), chosen.value.slice(chosen.value.indexOf(" ") + 1)];
  const flush = second ? savePane2 : save;
  try {
    if (what === "open") {
      let file: api.FileContent;
      do {
        if (!(await flush())) return; // rereading would drop unsaved edits
        file = await readDoc(path, name);
        if ((second ? pane2Path : currentPath) !== path) return;
      } while (second ? pane2Dirty : dirty);
      (second ? editor2! : editor).openDoc(file.content, path);
      if (second) pane2Mtime = file.mtime;
      else currentMtime = file.mtime;
    } else {
      await api.setFileFormat(path, what === "save" ? name : null, what === "eol" ? name : null);
      if (what === "save") fmt.encoding = name;
      else fmt.eol = name;
      await flush();
    }
  } catch (err) {
    showIssue(String(err), [{ label: "ok", run: hideIssue }]);
  }
  updateStatusBar();
}

// ---------------------------------------------------------------- file tree

const treeEl = $("#tree");
const entryByPath = new Map<string, api.Entry>();
const rowByPath = new Map<string, HTMLElement>();

function renderTree() {
  entryByPath.clear();
  rowByPath.clear();
  treeEl.replaceChildren(...tree.map((e) => renderEntry(e, 0)));
  for (const p of multiSel) if (!entryByPath.has(p)) multiSel.delete(p);
}

function renderEntry(entry: api.Entry, depth: number): HTMLElement {
  const row = document.createElement("div");
  row.className = "tree-row" + (entry.is_dir ? " dir" : "");
  row.style.paddingLeft = `${10 + depth * 14}px`;
  row.dataset.path = entry.path;
  if (entry.path === currentPath) row.classList.add("current");
  entryByPath.set(entry.path, entry);
  rowByPath.set(entry.path, row);

  if (multiSel.has(entry.path)) row.classList.add("multi-sel");
  row.appendChild(
    entry.is_dir
      ? iconEl(expanded.has(entry.path) ? "chevron-down" : "chevron-right", "tree-icon tree-caret")
      : iconEl(fileIconKind(entry.name), "tree-icon"),
  );

  const label = document.createElement("span");
  label.className = "tree-label";
  label.textContent = entry.is_dir ? entry.name : displayName(entry.name);
  row.appendChild(label);
  if (!entry.is_dir && /conflicted copy/i.test(entry.name)) {
    row.classList.add("conflicted");
    row.append(iconEl("warning", "tree-conflict"));
    row.title = "Dropbox conflicted copy";
  }

  const wrap = document.createElement("div");
  wrap.appendChild(row);

  if (entry.is_dir && expanded.has(entry.path) && entry.children) {
    for (const child of entry.children) wrap.appendChild(renderEntry(child, depth + 1));
  }
  return wrap;
}

/** Mark the open file in the tree without rebuilding it. */
function setCurrentRow(path: string | null) {
  for (const [p, row] of rowByPath) row.classList.toggle("current", p === path);
}

function entryAt(e: Event): api.Entry | undefined {
  const row = (e.target as HTMLElement).closest<HTMLElement>(".tree-row");
  return row?.dataset.path ? entryByPath.get(row.dataset.path) : undefined;
}

// Activate rows on mousedown, delegated from the container: it reacts a beat
// faster than click and survives the tree being re-rendered mid-press (a
// rebuild between mousedown and mouseup would otherwise swallow the click).
treeEl.addEventListener("mousedown", (e) => {
  if (e.button !== 0) return;
  const entry = entryAt(e);
  if (!entry) return;
  e.preventDefault();

  // Ctrl/Cmd+click: toggle multi-select membership (doesn't open/navigate).
  // Middle-click already covers "open in a new tab", so this is free to
  // repurpose for the multi-select gesture users expect from file managers.
  if (e.ctrlKey || e.metaKey) {
    multiSel.has(entry.path) ? multiSel.delete(entry.path) : multiSel.add(entry.path);
    setMultiSel(multiSel);
    multiAnchor = entry.path;
    return;
  }
  // Shift+click: range-select from the last touched row to this one.
  if (e.shiftKey && multiAnchor) {
    const paths = visibleTreePaths();
    const a = paths.indexOf(multiAnchor);
    const b = paths.indexOf(entry.path);
    if (a !== -1 && b !== -1) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setMultiSel(paths.slice(lo, hi + 1));
      return;
    }
  }

  // plain click: drop the multi-selection, unless the press landed on a row
  // that's already part of it — that keeps the group intact so the drag
  // below can pick up the whole selection instead of just this one row
  if (multiSel.size && !multiSel.has(entry.path)) setMultiSel([]);
  multiAnchor = entry.path;
  beginTreeDrag(entry, e); // arms a possible drag; activation below still runs
  if (entry.is_dir) {
    expanded.has(entry.path) ? expanded.delete(entry.path) : expanded.add(entry.path);
    localStorage.setItem("text.expanded", JSON.stringify([...expanded]));
    renderTree();
  } else {
    void openFile(entry.path);
  }
});
// middle-click a file → open it in a new tab
treeEl.addEventListener("auxclick", (e) => {
  if (e.button !== 1) return;
  const entry = entryAt(e);
  if (entry && !entry.is_dir) {
    e.preventDefault();
    void newTab(entry.path);
  }
});
treeEl.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const entry = entryAt(e);
  // right-clicking outside the current multi-selection replaces it, matching
  // most file managers — otherwise the bulk menu would silently act on a
  // stale set the user can no longer see highlighted
  if (entry && multiSel.size && !multiSel.has(entry.path)) setMultiSel([]);
  if (entry && multiSel.size > 1) showBulkContextMenu(e, [...multiSel]);
  else showContextMenu(e, entry);
});
onLongPress(treeEl);
onLongPress($("#tabs"));
onLongPress($("#pane2-tabs"));

// ------------------------------------------------------ tree keyboard nav
// Ctrl+E focuses the tree; arrows walk the visible rows, Enter opens (and
// returns focus to the editor), Escape bails out. No mouse required.

const persistExpanded = () =>
  localStorage.setItem("text.expanded", JSON.stringify([...expanded]));

/** Row paths in display order (rowByPath fills in render order). */
const visibleTreePaths = () => [...rowByPath.keys()];

let treeSel: string | null = null;

// Ctrl/Cmd+click toggles a row into this set, Shift+click range-selects from
// the last-touched row; a plain click (open/toggle) clears it. Bulk actions
// (move/copy/delete several at once) operate on this set — see
// showContextMenu's multi-row branch.
const multiSel = new Set<string>();
let multiAnchor: string | null = null;

function setMultiSel(paths: Iterable<string>) {
  const snapshot = [...paths]; // paths may alias multiSel itself — read it before clearing
  multiSel.clear();
  for (const p of snapshot) multiSel.add(p);
  for (const [p, row] of rowByPath) row.classList.toggle("multi-sel", multiSel.has(p));
}

function markTreeSel(path: string | null) {
  treeSel = path;
  for (const [p, row] of rowByPath) row.classList.toggle("kbd-sel", p === path);
  if (path) rowByPath.get(path)?.scrollIntoView({ block: "nearest" });
}

function focusTree() {
  showPane("files");
  const paths = visibleTreePaths();
  if (!paths.length) return;
  markTreeSel(
    treeSel && rowByPath.has(treeSel)
      ? treeSel
      : currentPath && rowByPath.has(currentPath)
        ? currentPath
        : paths[0],
  );
  treeEl.focus();
}

treeEl.addEventListener("keydown", (e) => {
  const paths = visibleTreePaths();
  if (!paths.length) return;
  const i = treeSel ? paths.indexOf(treeSel) : -1;
  const entry = treeSel ? entryByPath.get(treeSel) : undefined;
  const move = (to: number) =>
    markTreeSel(paths[Math.min(Math.max(to, 0), paths.length - 1)]);
  const setExpanded = (path: string, open: boolean) => {
    open ? expanded.add(path) : expanded.delete(path);
    persistExpanded();
    renderTree();
    markTreeSel(treeSel);
  };
  switch (e.key) {
    case "ArrowDown":
      e.preventDefault();
      move(i + 1);
      break;
    case "ArrowUp":
      e.preventDefault();
      move(i - 1);
      break;
    case "Home":
      e.preventDefault();
      move(0);
      break;
    case "End":
      e.preventDefault();
      move(paths.length - 1);
      break;
    case "ArrowRight":
      e.preventDefault();
      if (!entry) break;
      if (entry.is_dir && !expanded.has(entry.path)) setExpanded(entry.path, true);
      else if (entry.is_dir) move(i + 1); // already open — step inside
      break;
    case "ArrowLeft":
      e.preventDefault();
      if (entry?.is_dir && expanded.has(entry.path)) setExpanded(entry.path, false);
      else if (treeSel) {
        const parent = parentOf(treeSel);
        if (rowByPath.has(parent)) markTreeSel(parent);
      }
      break;
    case "Enter":
    case " ":
      e.preventDefault();
      if (!entry) break;
      if (entry.is_dir) setExpanded(entry.path, !expanded.has(entry.path));
      else void openFile(entry.path); // openFile hands focus to the editor
      break;
    case "Escape":
      e.preventDefault();
      markTreeSel(null);
      if (multiSel.size) setMultiSel([]);
      editor.focus();
      break;
  }
});
treeEl.addEventListener("blur", () => markTreeSel(null));

// Pointer-based drag to move tree entries between folders (HTML5 drag-and-drop
// is unreliable inside Tauri webviews when native file drop is enabled).
// Armed on every row mousedown; becomes a drag once the pointer travels a bit.
// Dragging a row that's part of the current multi-selection moves the whole
// selection together; dragging anything else moves just that one row.
function beginTreeDrag(entry: api.Entry, e: MouseEvent) {
  const startX = e.clientX;
  const startY = e.clientY;
  const wasExpanded = expanded.has(entry.path);
  const isGroup = multiSel.has(entry.path) && multiSel.size > 1;
  const groupPaths = isGroup ? [...multiSel] : [entry.path];
  let ghost: HTMLElement | null = null;
  let target: string | null = null;

  const setTarget = (t: string | null) => {
    document.querySelector(".drop-into")?.classList.remove("drop-into");
    target = t;
    if (t === null) return;
    (t === root ? treeEl : (rowByPath.get(t) ?? treeEl)).classList.add("drop-into");
  };

  // dir under the pointer: a dir row itself, a file row's parent, or the
  // tree background for the root — null when the move would be a no-op
  const targetAt = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y);
    if (!el || !root) return null;
    const row = el.closest<HTMLElement>(".tree-row");
    let dest: string | null = null;
    if (row?.dataset.path) {
      const over = entryByPath.get(row.dataset.path);
      if (over) dest = over.is_dir ? over.path : parentOf(over.path);
    } else if (el.closest("#pane-files")) {
      dest = root;
    }
    if (!dest) return null;
    if (isGroup) {
      // can't drop a selection into itself, one of its own members, or a
      // descendant of one of them; per-item already-there no-ops are quietly
      // skipped in movePaths rather than blocking the whole drop
      if (groupPaths.some((p) => dest === p || dest!.startsWith(p + "/"))) return null;
      if (groupPaths.every((p) => parentOf(p) === dest)) return null;
      return dest;
    }
    if (dest === parentOf(entry.path)) return null;
    if (dest === entry.path || dest.startsWith(entry.path + "/")) return null;
    return dest;
  };

  const move = (ev: MouseEvent) => {
    if (!ghost) {
      if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 6) return;
      // the arming mousedown already toggled a dir — put it back
      if (entry.is_dir && expanded.has(entry.path) !== wasExpanded) {
        wasExpanded ? expanded.add(entry.path) : expanded.delete(entry.path);
        localStorage.setItem("text.expanded", JSON.stringify([...expanded]));
        renderTree();
      }
      ghost = document.createElement("div");
      ghost.id = "drag-ghost";
      ghost.textContent = isGroup ? `${groupPaths.length} items` : entry.name;
      document.body.appendChild(ghost);
      document.body.classList.add("tree-dragging");
    }
    ghost.style.left = `${ev.clientX + 12}px`;
    ghost.style.top = `${ev.clientY + 8}px`;
    setTarget(targetAt(ev.clientX, ev.clientY));
  };

  const up = () => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    document.body.classList.remove("tree-dragging");
    const dest = target;
    setTarget(null);
    if (ghost && dest) void (isGroup ? movePaths(groupPaths, dest) : movePath(entry, dest));
    ghost?.remove();
  };

  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}

/** Core of a single move: rename on disk and keep the open tab/tree/split-pane
 * state pointed at the new path. Returns an error message, or null on success. */
async function movePathCore(entry: api.Entry, destDir: string): Promise<string | null> {
  const to = `${destDir}/${entry.name}`;
  try {
    await api.renamePath(entry.path, to);
    if (currentPath && (currentPath === entry.path || currentPath.startsWith(entry.path + "/"))) {
      currentPath = to + currentPath.slice(entry.path.length);
      rememberFile(currentPath);
    }
    remapTabs(entry.path, to);
    if (expanded.delete(entry.path)) {
      expanded.add(to);
      localStorage.setItem("text.expanded", JSON.stringify([...expanded]));
    }
    return null;
  } catch (err) {
    return `${entry.name}: ${err}`;
  }
}

async function movePath(entry: api.Entry, destDir: string) {
  const err = await movePathCore(entry, destDir);
  await refreshTree();
  setCurrentRow(currentPath);
  updateStatus();
  if (err) showIssue(`move failed: ${err}`, [{ label: "ok", run: hideIssue }]);
}

/** Move several paths into one destination folder (drag-and-drop of a
 * multi-selection, or the "move N items to…" context-menu action).
 * Per-item failures don't abort the rest. */
async function movePaths(paths: string[], destDir: string) {
  const errors: string[] = [];
  for (const path of paths) {
    const entry = entryByPath.get(path);
    if (!entry || parentOf(path) === destDir) continue; // already there
    const err = await movePathCore(entry, destDir);
    if (err) errors.push(err);
  }
  setMultiSel([]);
  await refreshTree();
  setCurrentRow(currentPath);
  updateStatus();
  if (errors.length) {
    showIssue(`${errors.length} item(s) failed to move — ${errors.join("; ")}`, [
      { label: "ok", run: hideIssue },
    ]);
  }
}

/** The last "copy" from the tree context menu, awaiting a paste. */
let copiedEntry: { path: string; name: string } | null = null;

async function pasteInto(destDir: string) {
  if (!copiedEntry) return;
  try {
    await api.copyPath(copiedEntry.path, destDir);
    await refreshTree();
  } catch (err) {
    showIssue(`paste failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

async function duplicateEntry(entry: api.Entry) {
  try {
    await api.copyPath(entry.path, parentOf(entry.path));
    await refreshTree();
  } catch (err) {
    showIssue(`duplicate failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

/** Build and show a context menu at the pointer. */
function openCtxMenu(e: MouseEvent, items: [string, () => void][]) {
  document.getElementById("ctx-menu")?.remove();
  if (!items.length) return;
  const menu = document.createElement("div");
  menu.id = "ctx-menu";
  const close = () => {
    menu.remove();
    document.removeEventListener("mousedown", outside, true);
    document.removeEventListener("touchstart", outside, true);
  };
  // a press anywhere else dismisses the menu. A finger's press does only
  // that: without preventDefault it would also open the row underneath.
  const outside = (ev: Event) => {
    if (menu.contains(ev.target as Node)) return;
    if (ev.type === "touchstart" && menu.isConnected && ev.cancelable) ev.preventDefault();
    close();
  };
  for (const [label, run] of items) {
    const item = document.createElement("div");
    item.textContent = label;
    // keep the focus where it is until the action decides
    item.addEventListener("mousedown", (ev) => ev.preventDefault());
    // click, so a finger can scroll a long menu without setting things off,
    // and a dialog the action opens never sees the tail end of the tap
    item.addEventListener("click", () => {
      close();
      run();
    });
    menu.appendChild(item);
  }
  document.body.appendChild(menu);
  // keep the menu on-screen: measure once attached, then shift it left/up if
  // it would spill past the viewport (e.g. right-clicking a row near the edge).
  const rect = menu.getBoundingClientRect();
  const margin = 4;
  const left = Math.max(margin, Math.min(e.clientX, window.innerWidth - rect.width - margin));
  const top = Math.max(margin, Math.min(e.clientY, window.innerHeight - rect.height - margin));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  document.addEventListener("mousedown", outside, true);
  document.addEventListener("touchstart", outside, { capture: true, passive: false });
}

/** Right-click menu for a tree row, or for the tree background (no entry). The
 * create/open actions stay pinned at the top; everything below them (including
 * mod-contributed items) is sorted alphabetically. */
function showContextMenu(e: MouseEvent, entry: api.Entry | undefined) {
  // the pinned top block: how you open/create things
  const top: [string, () => void][] = [];
  // the rest, shown alphabetically below the top block
  const rest: [string, () => void][] = [];
  if (entry) {
    if (entry.is_dir) {
      top.push(["new note inside", () => void newNote(entry.path)]);
      top.push(["new folder inside", () => void newFolder(entry.path)]);
    } else {
      top.push(["open in new tab", () => void newTab(entry.path)]);
      top.push([
        "open in new window",
        () => {
          if (root) void api.openWindow(root, entry.path).catch(() => {});
        },
      ]);
      if (!isPhone()) top.push(["open in split pane", () => void openInSplit(entry.path)]);
      rest.push(["move to…", () => void moveFileTo(entry.path)]);
      rest.push(["copy to folder…", () => void copyFileTo(entry.path)]);
      rest.push(["find references", () => void showReferences(entry.path)]);
    }
    rest.push(["rename", () => void renameEntry(entry)]);
    rest.push(["copy", () => (copiedEntry = { path: entry.path, name: entry.name })]);
    rest.push(["duplicate", () => void duplicateEntry(entry)]);
    if (copiedEntry) {
      const dest = entry.is_dir ? entry.path : parentOf(entry.path);
      rest.push([`paste "${copiedEntry.name}"`, () => void pasteInto(dest)]);
    }
    if (canReveal) {
      rest.push(["reveal in file manager", () => void revealItemInDir(entry.path)]);
      const dir = entry.is_dir ? entry.path : parentOf(entry.path);
      rest.push(["open in terminal", () => void openTerminalApp(dir)]);
      rest.push(["terminal panel here", () => void newShell(dir)]);
    }
    rest.push(["delete", () => void deleteEntry(entry)]);
  } else if (root) {
    top.push(["new note", () => void newNote()]);
    top.push(["new folder", () => void newFolder()]);
    if (copiedEntry) rest.push([`paste "${copiedEntry.name}"`, () => void pasteInto(root!)]);
    if (platform.isTauri) {
      rest.push(["open in terminal", () => void openTerminalApp(root!)]);
      rest.push(["terminal panel here", () => void newShell(root!)]);
    }
  }
  // mod-contributed items (see TextAPI.addContextMenuItem) join the sorted rest
  const scope: ContextScope | null = entry
    ? entry.is_dir
      ? "folder"
      : "file"
    : root
      ? "root"
      : null;
  if (scope) {
    const path = entry ? entry.path : root!;
    for (const item of modContextItems) {
      if (item.scope.includes(scope) && (!item.when || item.when({ scope, path }))) {
        rest.push([item.label, () => item.run({ scope, path })]);
      }
    }
  }
  rest.sort((a, b) => a[0].localeCompare(b[0]));
  openCtxMenu(e, [...top, ...rest]);
}

/** Right-click menu for a multi-selection (2+ rows). */
function showBulkContextMenu(e: MouseEvent, paths: string[]) {
  const n = paths.length;
  openCtxMenu(e, [
    [`move ${n} items to…`, () => void bulkMoveTo(paths)],
    [`copy ${n} items to folder…`, () => void bulkCopyTo(paths)],
    [`delete ${n} items`, () => void bulkDelete(paths)],
  ]);
}

// ---------------------------------------------------------------- mods

/** Registries the host-side TextAPI writes into; consumed by the context menu
 * (above) and init (below). See src/mods/types.ts and MOD_API.md. */
const modContextItems: ContextItemSpec[] = [];
const modStartupHooks: (() => void)[] = [];
const modHelpItems: HelpItemSpec[] = [];

/**
 * Every PDF export and print goes through the preview sheet first; from there
 * the user picks either output, whichever they started from. Resolves to a
 * line saying what happened, or `null` if they backed out.
 */
async function previewThenOutput(
  html: string,
  prefer: "pdf" | "print",
  name: string,
  opts?: { near?: string; paper?: Paper },
): Promise<string | null> {
  const choice = await previewDocument(html, {
    paper: opts?.paper ?? paperSize(config.paper),
    prefer,
  });
  if (!choice) return null;
  if (!writesPdfDirectly) {
    // the system dialog does both, with the printer's own options in it
    await printDocument(choice.html);
    return choice.action === "print"
      ? "sent to the printer"
      : "choose “Save as PDF” in the print dialog";
  }
  if (choice.action === "print") {
    if (!choice.job) {
      return (await api.printHtml(choice.html, choice.page)) ? "sent to the printer" : null;
    }
    const title = name.replace(/\.pdf$/i, "");
    await api.printPdf(choice.html, choice.page, { ...choice.job, title });
    const line = `sent to ${choice.job.printer}`;
    showIssue(line, [{ label: "ok", run: hideIssue }]);
    return line;
  }
  const near = opts?.near;
  const dir = near && !isDraft(near) ? parentOf(near) : (root ?? "");
  const file = `${name.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]/g, "-")}.pdf`;
  const dest = await pickSavePath("Export PDF", dir, file);
  if (!dest) return null;
  await api.exportPdf(choice.html, dest, choice.page);
  await refreshTree();
  showIssue(`saved ${baseName(dest)}`, [
    { label: "open", run: () => (hideIssue(), void newTab(dest)) },
    { label: "show in folder", run: () => (hideIssue(), void revealItemInDir(dest)) },
    { label: "ok", run: hideIssue },
  ]);
  return `saved ${dest}`;
}

/** Build the TextAPI a mod sees, backed by the app's own functions. */
function buildTextApi(): TextAPI {
  return {
    appVersion: APP_VERSION,
    currentRoot: () => root,
    config: () => config,
    registerCommand: (cmd) => {
      // every command lands in ACTIONS, so it shows up in the command palette
      // and the shortcut list and can be given a key in config.toml [keys].
      // A combo here is only the *default* binding; without one the command
      // is simply unbound until the user assigns something.
      ACTIONS.push({ id: cmd.id, combo: cmd.combo ?? "", what: cmd.title, run: cmd.run });
    },
    addContextMenuItem: (item) => modContextItems.push(item),
    registerBlockRenderer: (spec) =>
      blockRenderRuntime.specs.set(spec.lang.toLowerCase(), spec),
    addToolbarButton: (btn) => {
      // mod actions live in the file-browser's top toolbar as icon buttons
      const row = document.querySelector("#folder-row .row-actions");
      if (!row) return;
      const el = document.createElement("button");
      el.id = btn.id;
      if (btn.icon) {
        const icon = document.createElement("span");
        icon.className = "icon";
        icon.innerHTML = btn.icon;
        const name = document.createElement("span");
        name.className = "btn-label";
        name.textContent = btn.label;
        el.append(icon, name);
      } else el.textContent = btn.label;
      if (btn.title) el.title = btn.title;
      el.addEventListener("click", btn.run);
      row.appendChild(el);
    },
    addHelpItem: (item) => modHelpItems.push(item),
    onStartup: (fn) => modStartupHooks.push(fn),
    editor: {
      currentNote: () => {
        if (focusedPane === 2 && pane2Path) return pane2Path;
        if (!currentPath || viewingImage || viewingAudio || viewingPdf) return null;
        return currentPath;
      },
      insertAtCursor: (text) => {
        const ed = focusedPane === 2 && editor2 ? editor2 : editor;
        ed.insertAt(text);
      },
    },
    fs: {
      listTree: (r) => api.listTree(r),
      listTreeSorted: async (r) => {
        const t = await api.listTree(r);
        // corkboard orders are read for the open root (they're keyed by
        // absolute dir path, so a subfolder of it is covered too)
        const orders = await api.folderOrders(root ?? r).catch(() => ({}));
        sortTree(t, r, false, orders);
        return t;
      },
      readText: async (path) => {
        if (path === currentPath && dirty) await save();
        if (path === pane2Path && pane2Dirty) await savePane2();
        return (await api.readFile(path)).content;
      },
      readBase64: (path) => api.readBase64(path),
      // mod writes under the root refresh the sidebar themselves — the web
      // build has no fs watcher to do it (and on desktop the extra refresh
      // is a fingerprint no-op)
      writeText: async (path, content) => {
        await api.writeTextFile(path, content);
        if (isInRoot(path)) void refreshTree();
      },
      copyFile: (src, dest) => api.copyFile(src, dest),
      createDir: (path) => api.createDir(path),
      createFile: async (path) => {
        await api.createFile(path);
        if (isInRoot(path)) void refreshTree();
      },
      pickDirectory: (opts) => pickFolder(opts?.title ?? "Choose folder"),
      writeBinary: async (path, bytes) => {
        await api.overwriteBase64(path, bytesToBase64(bytes));
        if (isInRoot(path)) void refreshTree();
      },
    },
    render: {
      markdownToHtml: (text) => api.renderPreview(text),
      resolveImage: (target, fromNote) => imageResolver(() => fromNote)(target),
      paper: () => paperSize(config.paper),
    },
    notes: { collect: () => collectNotesCached() },
    openNote: (path, line) => openNote(path, line),
    http: (...args: Parameters<typeof fetch>) => fetch(...args),
    system: {
      compileLatex: (path) =>
        api.compileLatex(path).then((r) => ({ ok: r.ok, pdfPath: r.pdf_path, log: r.log })),
    },
    platform: { desktop: platform.isTauri },
    ui: {
      savePdf: (html, name, opts) => previewThenOutput(html, "pdf", name, opts),
      print: (html, opts) => previewThenOutput(html, "print", opts?.title ?? "document", opts),
      download: (name, bytes, mime) => {
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      info: (build) => infoBox(build),
      confirm: (message, okLabel = "OK") => confirmBox(message, okLabel),
      prompt: (label, initial) => promptText(label, initial),
      close: () => closeModal(),
    },
  };
}

/** Load build-time mods. Called early in init so any keybindable commands are
 * in ACTIONS before rebindKeys() runs. */
function loadMods() {
  const app = buildTextApi();
  for (const mod of MODS) {
    try {
      mod.activate(app);
    } catch (err) {
      console.error(`mod "${mod.id}" failed to activate:`, err);
    }
  }
}

// ------------------------------------------------------------- tree sorting

/** Per-folder manual orders from `.corkboard` files (the corkboard mod's
 * drag-to-reorder), refreshed with the tree. dir path → ordered names. */
let treeOrders: Record<string, string[]> = {};

/** Re-order the fetched tree in place. The backend hands us dirs-first,
 * name-ascending; that order stands, except inside the daily-notes folder
 * where date-shaped names (YYYY / MM / YYYY-MM-DD) show latest first, and in
 * folders with a corkboard order, which wins outright — the sidebar mirrors
 * the board, files and folders interleaved; names not on the board keep the
 * default order after them. */
function sortTree(
  entries: api.Entry[],
  dir: string,
  inDaily: boolean,
  orders: Record<string, string[]> = treeOrders,
) {
  const dailyPath = `${root}/${config.daily_dir}`;
  const dirs = entries.filter((e) => e.is_dir);
  const files = entries.filter((e) => !e.is_dir);
  const datish = (e: api.Entry) => /^\d[\d-]*$/.test(stem(e.name));
  if (inDaily) {
    for (const group of [dirs, files]) {
      group.sort((a, b) => (datish(a) && datish(b) ? b.name.localeCompare(a.name) : 0));
    }
  }
  entries.length = 0;
  entries.push(...dirs, ...files);
  const order = orders[dir];
  if (order) {
    const rank = new Map(order.map((n, i) => [n, i]));
    const r = (e: api.Entry) => rank.get(e.name) ?? order.length; // unlisted: after
    entries.sort((a, b) => r(a) - r(b)); // stable — ties keep the order set above
  }
  for (const d of dirs) {
    if (d.children) sortTree(d.children, d.path, inDaily || d.path === dailyPath, orders);
  }
}

let treeFingerprint = "";
/** Settles once the folder's files are known; until then nothing can be
 * looked up by name. */
let treeReady: Promise<unknown> = Promise.resolve();

async function refreshTree() {
  if (!root) return;
  tree = await api.listTree(root);
  try {
    treeOrders = await api.folderOrders(root);
  } catch {
    treeOrders = {}; // never let a bad .corkboard take the tree down
  }
  sortTree(tree, root, false);
  flatten(tree);
  // Skip the DOM rebuild when nothing structural changed (autosaves trip the
  // fs watcher constantly); rebuilding mid-interaction eats mouse presses.
  // mtime is excluded — it changes on every save; a reorder it causes under
  // "newest" still shows up as a position change.
  const fingerprint = JSON.stringify(tree, (k, v) => (k === "mtime" ? undefined : v));
  if (fingerprint === treeFingerprint) return;
  treeFingerprint = fingerprint;
  renderTree();
}

// ---------------------------------------------------------------- nav history

// history is per tab, like a browser: each tab remembers where it has been,
// and switching tabs doesn't record anything

/** Where a back/forward jump that is still loading is headed. */
let heading: string | null = null;

/** Push the file being left onto the active tab's back stack. Back/forward
 * jumps and tab switches don't come through here. */
function recordNav(opening: string) {
  heading = null;
  if (!currentPath || currentPath === opening) return;
  const t = tab();
  t.back.push(currentPath);
  if (t.back.length > 100) t.back.shift();
  t.fwd.length = 0;
}

/** Pop the nearest still-existing path; deleted/moved files are skipped. */
function popExisting(stack: string[]): string | undefined {
  let path: string | undefined;
  // the tree can only vouch for files under the root
  while ((path = stack.pop()) && isInRoot(path) && !allFiles.some((f) => f.path === path)) {}
  return path;
}

function navigate(from: string[], to: string[]) {
  if (activation) return; // this tab's own file isn't up yet
  const path = popExisting(from);
  if (!path) return;
  // a second press before the first has loaded continues from there
  const at = heading ?? currentPath;
  if (at) to.push(at);
  if (focusedPane !== 1) setFocusedPane(1); // history belongs to pane 1
  const before = currentPath;
  const turn = ++openTurn;
  heading = path;
  void openFile(path, turn).finally(() => {
    if (turn !== openTurn) return;
    heading = null;
    if (dirty && before && currentPath === before) {
      // held back by unsaved edits: the jump didn't happen
      to.pop();
      from.push(path);
    }
  });
}

const goBack = () => navigate(tab().back, tab().fwd);
const goForward = () => navigate(tab().fwd, tab().back);

// ---------------------------------------------------------------- tabs

/** A file name as the UI shows it: whole, or without a note's extension when
 * the user would rather go by the icons (settings → show extensions). */
const displayName = (name: string) =>
  config.show_extensions || !isNote(name) ? name : stem(name);

const tabName = (path: string) => displayName(baseName(path));

function renderTabs() {
  $("#tabs").replaceChildren(
    ...tabs.map((t, i) => {
      const el = document.createElement("div");
      el.className = "tab" + (i === active ? " current" : "");
      if (i === active && dirty) el.classList.add("dirty");
      // a file opened from outside the folder is a "visitor" — styled apart so
      // it's clear it isn't part of the tree
      if (t.path && isExternalPath(t.path)) el.classList.add("external");
      el.dataset.i = String(i);
      if (t.path) el.title = isExternalPath(t.path) ? t.path : rel(t.path);
      const label = document.createElement("span");
      label.className = "tab-label";
      label.textContent = t.path ? tabName(t.path) : "new tab";
      const close = document.createElement("button");
      close.className = "tab-close";
      close.append(iconEl("close"));
      close.setAttribute("aria-label", "Close tab");
      close.title = "Close tab (Ctrl+W)";
      close.addEventListener("mousedown", (e) => e.stopPropagation());
      close.addEventListener("click", () => void closeTab(i));
      if (el.classList.contains("external")) el.append(iconEl("external", "tab-external"));
      el.append(label, close);
      el.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        beginTabDrag(t, e); // arms a possible drag; the switch still happens
        if (i !== active) void switchTab(i);
      });
      el.addEventListener("auxclick", (e) => {
        if (e.button === 1) void closeTab(i);
      });
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        tabContextMenu(e, i);
      });
      return el;
    }),
  );
  persistTabs();
}

function persistTabs() {
  if (!keepsSession()) return;
  localStorage.setItem("text.tabs", JSON.stringify(tabs.map((t) => t.path)));
  localStorage.setItem("text.activeTab", String(active));
}

/** Keep the active tab's record in step with what's actually open. */
function syncTab() {
  const t = tab();
  if (t.path !== currentPath) {
    t.path = currentPath;
    t.snap = undefined;
  }
  renderTabs();
}

/** Park the active tab's editor state before switching away from it. The
 * snapshot keeps cursor, scroll, and undo history alive across switches. */
async function stashActiveTab() {
  if (dirty) await save(); // a conflict leaves it dirty — the snap carries it
  if (leaving) return parkTyped(); // the active tab never came up: nothing of it to park
  const t = tab();
  if (currentPath && t.path === currentPath && !viewingMedia()) t.snap = snapCurrent();
  leaving = t;
  await stashSecondary(t);
}

const viewingMedia = () => viewingImage || viewingAudio || viewingPdf;

const snapCurrent = (): TabSnap => ({
  path: currentPath!,
  mtime: currentMtime ?? -1,
  dirty,
  ...editor.snapshot(),
});

/** Bring the parked snapshot of the tab being left up to date with what was
 * typed since it was taken. */
function parkTyped() {
  const t = leaving;
  if (!t || !currentPath || t.path !== currentPath || viewingMedia()) return;
  if (t.snap?.state.doc !== editor.view.state.doc) t.snap = snapCurrent();
}

/** The pane is about to show something else, right now. */
function letGo() {
  parkTyped();
  leaving = null;
  window.clearTimeout(autosaveTimer); // it was for the note going away
}

/** Park the active tab's preview state before switching away. (The split
 * pane is window-level and is left alone.) */
async function stashSecondary(t: Tab) {
  t.previewOn = previewOn();
}

/** Close the preview and hand focus back to pane 1 — the clean baseline every
 * `activateTab` starts from. */
function teardownSecondary() {
  setPreview(false);
  setFocusedPane(1);
}

/** Bring back a tab's preview after its pane-1 content is live. */
async function restoreSecondary(t: Tab) {
  setPreview(t.previewOn); // renders against the now-current pane-1 note
}

/** Restore a split-pane snapshot, reconciling with the file on disk the same
 * way tryRestoreSnap does for pane 1. */
async function restorePane2Snap(s: Pane2Snap, turn: number): Promise<boolean> {
  const onDisk = await api.statMtime(s.path).catch(() => null);
  // disk moved on under us and we hold no unsaved edits — take disk
  if (!s.dirty && (onDisk === null || onDisk !== s.mtime)) return false;
  if (!(await mayShow2(turn))) return false;
  letGo2();
  pane2Path = s.path;
  pane2Mtime = s.dirty ? s.mtime : onDisk; // see tryRestoreSnap
  pane2Dirty = s.dirty;
  ensureEditor2().restoreSnapshot(s, s.path);
  if (s.dirty) pane2SaveTimer = window.setTimeout(() => void savePane2(), 900);
  return true;
}

/** Restore a stashed snapshot if it still matches the file on disk (or holds
 * unsaved edits, which always win — they're the freshest content). */
async function tryRestoreSnap(t: Tab, turn: number): Promise<boolean> {
  const s = t.snap;
  if (!s || !t.path || s.path !== t.path) return false;
  const onDisk = await api.statMtime(t.path).catch(() => null);
  if (!s.dirty && (onDisk === null || onDisk !== s.mtime)) return false;
  if (!(await mayShow(turn))) return false;
  letGo();
  hideIssue();
  hideImageView();
  hideAudioView();
  hidePdfView();
  editor.restoreSnapshot(s, t.path);
  currentPath = t.path;
  // unsaved edits keep the mtime they were based on, so that saving them over
  // a file that has changed since asks first
  currentMtime = s.dirty ? (s.mtime === -1 ? null : s.mtime) : onDisk;
  dirty = s.dirty;
  t.snap = undefined; // live again; stashActiveTab takes a new one
  if (s.dirty) scheduleAutosave();
  if (isTable(t.path) && tableMode) showTableView();
  else hideTableView();
  $("#welcome").style.display = "none";
  rememberFile(t.path);
  setCurrentRow(t.path);
  updateStatus();
  void refreshBacklinks();
  refreshPreview();
  editor.focus();
  return true;
}

/** Make the active tab's content live: restore its snapshot or open from
 * disk. Never records nav history. A later activation overtakes this one. */
async function activateTab() {
  const run = bringUpTab(++openTurn);
  activation = run;
  try {
    await run;
  } finally {
    if (activation === run) activation = null;
  }
}

async function bringUpTab(turn: number) {
  heading = null;
  leaving ??= blankTab(); // the tab was closed: nowhere to park what it held
  renderTabs();
  // start from a clean baseline, then restore this tab's own preview once its
  // pane-1 content is live (below)
  teardownSecondary();
  // whatever was unsaved went with the tab being left (stashActiveTab)
  dirty = false;
  window.clearTimeout(autosaveTimer);
  const t = tab();
  if (!t.path) {
    showEmptyTab();
  } else if (!(await tryRestoreSnap(t, turn))) {
    if (turn !== openTurn) return;
    await openFile(t.path, turn);
    if (turn !== openTurn) return;
    if (currentPath !== t.path) {
      // the file is gone (deleted/moved while backgrounded) — empty the tab
      t.path = null;
      t.snap = undefined;
      showEmptyTab();
      renderTabs();
    }
  }
  leaving = null;
  await restoreSecondary(t);
}

async function switchTab(i: number) {
  const t = tabs[i];
  if (i === active || !t) return;
  await stashActiveTab();
  if (!tabs.includes(t)) {
    // closed meanwhile: stay here
    if (!activation) tab().snap = undefined, leaving = null;
    return;
  }
  active = tabs.indexOf(t);
  await activateTab();
}

/** Open a new tab right of the active one, on `path` or empty. */
async function newTab(path?: string) {
  await stashActiveTab();
  tabs.splice(active + 1, 0, blankTab(path ?? null));
  active++;
  await activateTab();
}

/** Can tab `i` go away without losing edits? A background tab whose save
 * failed is brought forward first, so its prompt has something to refer to. */
async function canCloseTab(i: number): Promise<boolean> {
  while (activation) await activation;
  if (i !== active && tabs[i].snap?.dirty) await switchTab(i);
  return i !== active || canLeave();
}

/** The same for every tab but `spare`: stops at the first that can't go. */
async function canCloseTabs(spare?: Tab): Promise<boolean> {
  while (activation) await activation;
  if (tab() !== spare && !(await canLeave())) return false;
  for (;;) {
    const i = tabs.findIndex((t, j) => j !== active && t !== spare && t.snap?.dirty);
    if (i < 0) return true;
    if (!(await canCloseTab(i))) return false;
  }
}

async function closeTab(i: number) {
  const t = tabs[i];
  if (!t) return;
  // a failed/conflicted save keeps the tab open — closing would lose edits
  if (!(await canCloseTab(i))) return;
  i = tabs.indexOf(t);
  if (i < 0) return;
  const path = t.path;
  if (path && isDraft(path)) void api.discardEmptyDraft(path).catch(() => {});
  tabs.splice(i, 1);
  if (!tabs.length) {
    // last tab: every window keeps an empty tab — closing the window is the
    // window button's job, never a surprise side effect of closing a tab
    tabs.push(blankTab());
    active = 0;
    return activateTab();
  }
  if (i < active) {
    active--;
    renderTabs();
  } else if (i === active) {
    active = Math.min(i, tabs.length - 1);
    await activateTab();
  } else {
    renderTabs();
  }
}

async function closeOtherTabs(i: number) {
  const keep = tabs[i];
  if (!keep) return;
  if (!(await canCloseTabs(keep))) return;
  const wasActive = tabs[active] === keep;
  tabs = [keep];
  active = 0;
  if (wasActive) renderTabs();
  else await activateTab();
}

/** Move a tab into its own window (drag-out or the tab's context menu). */
async function detachTab(i: number) {
  const t = tabs[i];
  if (!t) return;
  if (!(await canCloseTab(i))) return;
  // moving the only tab out of a spawned window would leave it empty
  const emptiesSpawned = !isMain && tabs.length === 1;
  try {
    await api.openWindow(t.path && !isInRoot(t.path) ? null : root, t.path);
  } catch (err) {
    return showIssue(`new window failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
  if (emptiesSpawned) return closeCurrentWindow();
  await closeTab(i);
}

function newWindow() {
  api.openWindow(root, null).catch((err) => {
    showIssue(`new window failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  });
}

/** Rewrite tab and split-pane paths after `from` moved to `to`. */
function remapTabs(from: string, to: string) {
  for (const [path, fmt] of [...fileFormats]) {
    if (path === from || path.startsWith(from + "/")) fileFormats.set(to + path.slice(from.length), fmt);
  }
  const remap = (p: string | null) =>
    p && (p === from || p.startsWith(from + "/")) ? to + p.slice(from.length) : p;
  for (const t of tabs) {
    t.path = remap(t.path);
    if (t.snap) t.snap.path = remap(t.snap.path)!;
  }
  for (const t of pane2Tabs) {
    t.path = remap(t.path);
    if (t.snap) t.snap.path = remap(t.snap.path)!;
  }
  pane2Path = remap(pane2Path);
  editor.path = remap(editor.path);
  if (editor2) editor2.path = remap(editor2.path);
  renameLeftOff(from, to);
  renderTabs();
  if (split !== "off") renderPane2Tabs();
}

function tabContextMenu(e: MouseEvent, i: number) {
  const items: [string, () => void][] = [["close tab", () => void closeTab(i)]];
  if (tabs.length > 1) items.push(["close other tabs", () => void closeOtherTabs(i)]);
  if (canMoveToSplit(tabs[i].path)) items.push(["move to split pane", () => void moveTabToSplit(i)]);
  items.push(["move to new window", () => void detachTab(i)]);
  openCtxMenu(e, items);
}

/** Pointer-based tab drag: within the tab strip it reorders; released
 * anywhere outside the window it detaches the tab into a new window. */
function beginTabDrag(t: Tab, e: MouseEvent) {
  const startX = e.clientX;
  const startY = e.clientY;
  let ghost: HTMLElement | null = null;
  let dropAt: number | null = null;

  const clearMarkers = () => {
    document.querySelector(".tab.drop-before")?.classList.remove("drop-before");
    $("#tabbar").classList.remove("drop-end");
  };

  // insertion index under the pointer, or null when off the tab strip
  const indexAt = (x: number, y: number): number | null => {
    const bar = $("#tabbar").getBoundingClientRect();
    if (y < bar.top - 24 || y > bar.bottom + 24) return null;
    for (const el of document.querySelectorAll<HTMLElement>("#tabs .tab")) {
      const r = el.getBoundingClientRect();
      if (x < r.left + r.width / 2) return Number(el.dataset.i);
    }
    return tabs.length;
  };

  const move = (ev: MouseEvent) => {
    if (!ghost) {
      if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 6) return;
      ghost = document.createElement("div");
      ghost.id = "drag-ghost";
      ghost.textContent = t.path ? tabName(t.path) : "new tab";
      document.body.appendChild(ghost);
      document.body.classList.add("tree-dragging");
    }
    ghost.style.left = `${ev.clientX + 12}px`;
    ghost.style.top = `${ev.clientY + 8}px`;
    clearMarkers();
    dropAt = indexAt(ev.clientX, ev.clientY);
    if (dropAt === null) return;
    if (dropAt >= tabs.length) $("#tabbar").classList.add("drop-end");
    else
      document
        .querySelector(`#tabs .tab[data-i="${dropAt}"]`)
        ?.classList.add("drop-before");
  };

  const up = (ev: MouseEvent) => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    document.body.classList.remove("tree-dragging");
    clearMarkers();
    const dragged = !!ghost;
    ghost?.remove();
    if (!dragged) return;
    const i = tabs.indexOf(t);
    if (i < 0) return;
    // mouse events keep arriving while the button is held, so coordinates
    // outside the viewport mean the tab was dropped outside the window
    const outside =
      ev.clientX < 0 ||
      ev.clientY < 0 ||
      ev.clientX > window.innerWidth ||
      ev.clientY > window.innerHeight;
    if (outside) return void detachTab(i);
    // dropped on the split pane's tab strip: move it over there
    if (split !== "off" && overRect($("#pane2-bar"), ev)) return void moveTabToSplit(i);
    if (dropAt !== null) reorderTab(i, dropAt);
  };

  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}

function reorderTab(from: number, to: number) {
  if (to === from || to === from + 1) return; // dropping onto itself
  const current = tabs[active];
  const [moved] = tabs.splice(from, 1);
  tabs.splice(to > from ? to - 1 : to, 0, moved);
  active = tabs.indexOf(current);
  renderTabs();
}

// ---------------------------------------------------------------- split pane

function setFocusedPane(n: 1 | 2) {
  if (n === 2 && split === "off") n = 1;
  focusedPane = n;
  $("#pane2").classList.toggle("pane-focused", n === 2);
  $("#group1").classList.toggle("pane-focused", n === 1);
  setCurrentRow(n === 2 ? pane2Path : currentPath);
  updateStatus();
}

function ensureEditor2(): Editor {
  if (editor2) return editor2;
  editor2 = new Editor($("#editor2-host"), {
    onDocChanged: () => {
      if (!pane2Dirty) {
        pane2Dirty = true;
        renderPane2Tabs(); // show the unsaved dot
      }
      window.clearTimeout(pane2SaveTimer);
      pane2SaveTimer = window.setTimeout(() => void savePane2(), 900);
    },
    onStatus: () => {},
    onSave: () => void savePane2(),
    getNotes: () => notes,
    getAttachments: () => attachments,
    openWikilink, // focus is in pane 2 when clicked, so it routes back here
    openExternal: (url) => void openUrl(url),
    resolveImage: imageResolver(() => pane2Path),
    importImageBlob,
    ...pasteFallback,
    // history belongs to pane 1's tabs — navigate() moves focus back there
    onNavBack: goBack,
    onNavForward: goForward,
    blockRender: blockRenderRuntime,
  });
  editor2.setVim(config.vim_mode);
  editor2.setLineNumbers(config.line_numbers);
  editor2.setHighlightLine(config.highlight_line);
  editor2.setSpellcheck(config.spellcheck);
  return editor2;
}

const overRect = (el: HTMLElement, ev: MouseEvent) => {
  const r = el.getBoundingClientRect();
  return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
};

/** Pane 2 holds text files only, and never the file pane 1 is showing. */
const canMoveToSplit = (path: string | null): path is string =>
  !!path &&
  !isPhone() &&
  !isViewableImage(path) &&
  !isAudioFile(path) &&
  !isPdfFile(path) &&
  !isVideoFile(path);

async function cycleSplit() {
  if (isPhone()) return; // phones are single-pane — no side-by-side split
  await setSplit(split === "off" ? "v" : split === "v" ? "h" : "off");
}

async function setSplit(mode: "off" | "v" | "h") {
  if (mode === split) return;
  if (mode === "off") {
    if (await closeSplit()) editor.focus();
    return;
  }
  const opening = split === "off";
  split = mode;
  $("#content").classList.toggle("split-h", mode === "h");
  $("#pane2").hidden = false;
  ensureEditor2();
  if (opening) {
    if (!pane2Tabs.length) {
      pane2Tabs = [{ path: null }];
      pane2Active = 0;
      emptyPane2();
    }
    // focus the new pane so the next tree click / quick switch lands here
    setFocusedPane(2);
    editor2!.focus();
  }
  renderPane2Tabs();
}

/** Close the split pane and all of its tabs (flushing unsaved edits). False
 * if they could not be stored: the split stays open. */
async function closeSplit(): Promise<boolean> {
  if (!(await canClosePane2Tabs())) return false;
  pane2Turn++; // anything still loading into it is too late
  pane2Leaving = null;
  window.clearTimeout(pane2SaveTimer);
  split = "off";
  pane2Tabs = [];
  pane2Active = 0;
  pane2Path = null;
  pane2Mtime = null;
  pane2Dirty = false;
  editor2?.openDoc("", null); // lets go of the file, keeping its undo history
  $("#pane2").hidden = true;
  $("#content").classList.remove("split-h");
  setFocusedPane(1);
  persistPane2();
  return true;
}

function renderPane2Tabs() {
  const strip = $("#pane2-tabs");
  strip.replaceChildren(
    ...pane2Tabs.map((t, i) => {
      const el = document.createElement("div");
      el.className = "tab" + (i === pane2Active ? " current" : "");
      if (i === pane2Active && pane2Dirty) el.classList.add("dirty");
      if (t.path) el.title = isExternalPath(t.path) ? t.path : rel(t.path);
      const label = document.createElement("span");
      label.className = "tab-label";
      label.textContent = t.path ? tabName(t.path) : "new tab";
      const close = document.createElement("button");
      close.className = "tab-close";
      close.append(iconEl("close"));
      close.setAttribute("aria-label", "Close tab");
      close.title = "Close tab (Ctrl+W)";
      close.addEventListener("mousedown", (e) => e.stopPropagation());
      close.addEventListener("click", () => void closePane2Tab(i));
      el.append(label, close);
      el.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        setFocusedPane(2);
        if (i !== pane2Active) void switchPane2Tab(i);
        else editor2?.focus();
      });
      el.addEventListener("auxclick", (e) => {
        if (e.button === 1) void closePane2Tab(i);
      });
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const items: [string, () => void][] = [["close tab", () => void closePane2Tab(i)]];
        if (pane2Tabs.length > 1) items.push(["close other tabs", () => void closeOtherPane2Tabs(i)]);
        if (t.path) items.push(["move to main pane", () => void movePane2TabToMain(i)]);
        items.push(["close split", () => void setSplit("off")]);
        openCtxMenu(e, items);
      });
      return el;
    }),
  );
  strip.querySelector(".tab.current")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  persistPane2();
}

/** Main window only: remember the split (mode + its tabs) across launches. */
function persistPane2() {
  if (!keepsSession()) return;
  localStorage.setItem(
    "text.split",
    JSON.stringify({ mode: split, paths: pane2Tabs.map((t) => t.path), active: pane2Active }),
  );
}

/** Snapshot pane 2's active tab (flushing it to disk first). */
async function stashPane2Active() {
  if (pane2Dirty) await savePane2();
  if (pane2Leaving) return parkTyped2(); // see stashActiveTab
  const t = pane2Tabs[pane2Active];
  if (!t) return;
  t.path = pane2Path;
  t.snap = pane2Path && editor2 ? snapPane2() : undefined;
  pane2Leaving = t;
}

const snapPane2 = (): Pane2Snap => ({
  path: pane2Path!,
  mtime: pane2Mtime,
  dirty: pane2Dirty,
  ...editor2!.snapshot(),
});

/** parkTyped, letGo and mayShow for the split pane. */
function parkTyped2() {
  const t = pane2Leaving;
  if (!t || !editor2 || !pane2Path || t.path !== pane2Path) return;
  if (t.snap?.state.doc !== editor2.view.state.doc) t.snap = snapPane2();
}

function letGo2() {
  parkTyped2();
  pane2Leaving = null;
  window.clearTimeout(pane2SaveTimer);
}

async function mayShow2(turn: number): Promise<boolean> {
  while (pane2Dirty && pane2Path) {
    if (await canLeavePane2()) continue;
    if (!pane2Leaving) return false;
    parkTyped2();
    pane2Dirty = false;
  }
  return turn === pane2Turn;
}

/** Make pane 2's active tab live: its snapshot, the file from disk, or empty. */
async function activatePane2Tab() {
  const run = bringUpPane2Tab(++pane2Turn);
  pane2Activation = run;
  try {
    await run;
  } finally {
    if (pane2Activation === run) pane2Activation = null;
  }
}

async function bringUpPane2Tab(turn: number) {
  pane2Leaving ??= { path: null }; // see bringUpTab
  pane2Dirty = false; // whatever was unsaved is parked with the tab being left
  window.clearTimeout(pane2SaveTimer);
  const t = pane2Tabs[pane2Active];
  if (t?.path) {
    if (t.snap?.path === t.path && (await restorePane2Snap(t.snap, turn))) {
      t.snap = undefined; // live again
    } else {
      if (turn !== pane2Turn) return;
      const there = (await api.statMtime(t.path).catch(() => null)) !== null;
      if (turn !== pane2Turn) return;
      const shown = there && (await loadPane2(t.path, turn));
      if (turn !== pane2Turn) return;
      t.snap = undefined;
      if (!shown) t.path = null; // deleted or moved while parked
    }
  }
  if (!t?.path) {
    letGo2();
    emptyPane2();
  }
  renderPane2Tabs();
  if (focusedPane === 2) setFocusedPane(2); // title, tree row, status follow
}

async function switchPane2Tab(i: number) {
  const t = pane2Tabs[i];
  if (i === pane2Active || !t) return;
  await stashPane2Active();
  if (!pane2Tabs.includes(t)) {
    if (!pane2Activation) pane2Tabs[pane2Active].snap = undefined, pane2Leaving = null;
    return; // closed meanwhile
  }
  pane2Active = pane2Tabs.indexOf(t);
  await activatePane2Tab();
  setFocusedPane(2);
  editor2?.focus();
}

/** A new tab in the split pane (opening the split if needed). */
async function newPane2Tab(path?: string) {
  if (split === "off") {
    if (isPhone()) return;
    await setSplit("v");
    if (path) await openInPane2(path);
    return;
  }
  await stashPane2Active();
  pane2Tabs.splice(pane2Active + 1, 0, { path: null });
  pane2Active++;
  await activatePane2Tab();
  if (path) await openInPane2(path);
  setFocusedPane(2);
  editor2?.focus();
}

/** canCloseTab and canCloseTabs for the split pane. */
async function canClosePane2Tab(i: number): Promise<boolean> {
  while (pane2Activation) await pane2Activation;
  if (i !== pane2Active && pane2Tabs[i].snap?.dirty) await switchPane2Tab(i);
  return i !== pane2Active || canLeavePane2();
}

async function canClosePane2Tabs(spare?: P2Tab): Promise<boolean> {
  while (pane2Activation) await pane2Activation;
  if (pane2Tabs[pane2Active] !== spare && !(await canLeavePane2())) return false;
  for (;;) {
    const i = pane2Tabs.findIndex((t, j) => j !== pane2Active && t !== spare && t.snap?.dirty);
    if (i < 0) return true;
    if (!(await canClosePane2Tab(i))) return false;
  }
}

async function closePane2Tab(i: number) {
  const t = pane2Tabs[i];
  if (!t) return;
  if (!(await canClosePane2Tab(i))) return;
  i = pane2Tabs.indexOf(t);
  if (i < 0) return;
  if (pane2Tabs.length === 1) {
    // the last tab closes the split itself
    await setSplit("off");
    return;
  }
  pane2Tabs.splice(i, 1);
  if (i < pane2Active) {
    pane2Active--;
    renderPane2Tabs();
  } else if (i === pane2Active) {
    pane2Active = Math.min(i, pane2Tabs.length - 1);
    await activatePane2Tab();
  } else {
    renderPane2Tabs();
  }
}

async function closeOtherPane2Tabs(i: number) {
  const keep = pane2Tabs[i];
  if (!keep || !(await canClosePane2Tabs(keep))) return;
  if (pane2Tabs[pane2Active] !== keep) {
    await stashPane2Active();
    pane2Tabs = [keep];
    pane2Active = 0;
    await activatePane2Tab();
  } else {
    pane2Tabs = [keep];
    pane2Active = 0;
    renderPane2Tabs();
  }
}

/** Hand a pane-1 tab's file over to the split pane (context menu / drag). */
async function moveTabToSplit(i: number) {
  const path = tabs[i]?.path;
  if (!canMoveToSplit(path)) return;
  if (!(await canCloseTab(i))) return;
  await closeTab(i); // frees the file — pane 2 never mirrors pane 1's file
  const existing = pane2Tabs.findIndex((t) => t.path === path);
  if (existing >= 0) return switchPane2Tab(existing);
  // reuse an empty active pane-2 tab rather than stacking a blank one
  if (split !== "off" && !pane2Path) await openInPane2(path);
  else await newPane2Tab(path);
}

/** Hand a split-pane tab's file back to the main pane as a new tab. */
async function movePane2TabToMain(i: number) {
  const path = pane2Tabs[i]?.path;
  if (!path) return;
  if (!(await canClosePane2Tab(i))) return;
  await closePane2Tab(i);
  setFocusedPane(1);
  const existing = tabs.findIndex((t) => t.path === path);
  if (existing >= 0) await switchTab(existing);
  else await newTab(path);
}

/** Read `path` from disk into pane 2's editor (the active pane-2 tab). False
 * leaves the pane as it was: unreadable, overtaken, or held by edits that
 * can't be saved. */
async function loadPane2(path: string, turn: number): Promise<boolean> {
  try {
    let file: api.FileContent;
    do {
      if (!(await mayShow2(turn))) return false;
      file = await readDoc(path);
      if (turn !== pane2Turn) return false;
    } while (pane2Dirty && pane2Path); // typed meanwhile: store that first
    letGo2();
    pane2Path = path;
    pane2Mtime = file.mtime;
    pane2Dirty = false;
    ensureEditor2().openDoc(file.content, path);
    return true;
  } catch (err) {
    if (turn === pane2Turn) showIssue(String(err), [{ label: "ok", run: hideIssue }]);
    return false;
  }
}

/** Open a text file in the split pane (full editing + autosave): focus its
 * tab if one already has it, else load it into the active pane-2 tab. */
async function openInPane2(path: string) {
  if (path === currentPath) {
    // already open in the main pane — don't edit one file in two views
    setFocusedPane(1);
    editor.focus();
    return;
  }
  const existing = pane2Tabs.findIndex((t) => t.path === path);
  if (existing >= 0 && existing !== pane2Active) return switchPane2Tab(existing);
  while (pane2Activation) await pane2Activation;
  const turn = ++pane2Turn;
  if (!(await mayShow2(turn))) return;
  hideIssue();
  if (!pane2Tabs.length) {
    pane2Tabs = [{ path: null }];
    pane2Active = 0;
  }
  if (await loadPane2(path, turn)) {
    pane2Tabs[pane2Active] = { path };
    renderPane2Tabs();
    setFocusedPane(2);
    editor2!.focus();
  }
}

/** Open `path` in the split pane, creating the split if it's off. */
async function openInSplit(path: string) {
  if (split === "off") await setSplit("v");
  setFocusedPane(2);
  await openInPane2(path);
}

/** Bring back last session's split (main window, desktop only). */
async function restoreSplit() {
  if (!isMain || isPhone()) return;
  let saved: { mode?: string; paths?: (string | null)[]; active?: number } = {};
  try {
    saved = JSON.parse(localStorage.getItem("text.split") ?? "{}");
  } catch {
    return;
  }
  if (saved.mode !== "v" && saved.mode !== "h") return;
  const paths = (saved.paths ?? []).filter((p) => p !== currentPath);
  pane2Tabs = (paths.length ? paths : [null]).map((path) => ({ path }));
  pane2Active = Math.min(Math.max(saved.active ?? 0, 0), pane2Tabs.length - 1);
  split = saved.mode;
  $("#content").classList.toggle("split-h", split === "h");
  $("#pane2").hidden = false;
  ensureEditor2();
  await activatePane2Tab();
  setFocusedPane(1);
}

/** Move `path` into a chosen subfolder of the open root (or back to the root),
 * keeping any open tab/editor pointed at it. */
/** Copy a file into ANY folder via the native picker — the way to hand a note
 * to another text window (its fs-watcher shows the copy immediately), or to
 * anywhere else on disk. Complements "move to…", which stays inside the root. */
async function copyFileTo(path: string) {
  const dest = await pickFolder(`copy "${path.split("/").pop()}" to folder`);
  if (!dest) return;
  try {
    await api.copyPath(path, dest);
    if (dest === root || isInRoot(dest)) await refreshTree();
  } catch (err) {
    showIssue(`copy failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

/** Every folder path in the open tree, depth-first. */
function allDirPaths(): string[] {
  const dirs: string[] = [];
  const walk = (entries: api.Entry[]) => {
    for (const e of entries) {
      if (e.is_dir) {
        dirs.push(e.path);
        if (e.children) walk(e.children);
      }
    }
  };
  walk(tree);
  return dirs;
}

async function moveFileTo(path: string) {
  if (!root) return;
  const name = path.split("/").pop()!;
  const here = parentOf(path);
  const items: PickerItem[] = [
    { label: "(folder root)", detail: root, value: root },
    ...allDirPaths().map((d) => ({ label: rel(d), detail: d, value: d })),
  ].filter((it) => it.value !== here); // no-op moves hidden
  if (items.length === 0) {
    return showIssue("no other folder to move into", [{ label: "ok", run: hideIssue }]);
  }
  const chosen = await pick(items, { placeholder: `move "${name}" to…` });
  if (!chosen) return;
  const to = `${chosen.value}/${name}`;
  try {
    await api.renamePath(path, to);
  } catch (err) {
    return showIssue(`move failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
  if (currentPath === path) {
    currentPath = to;
    rememberFile(to);
  }
  remapTabs(path, to);
  await refreshTree();
  setCurrentRow(currentPath);
  refocusTree(to);
  updateStatus();
}

/** Move every selected path into one chosen folder, in a single picker
 * round-trip. Individual failures (e.g. a name collision) don't abort the
 * rest — they're collected and reported together. */
async function bulkMoveTo(paths: string[]) {
  if (!root) return;
  const items: PickerItem[] = [
    { label: "(folder root)", detail: root, value: root },
    ...allDirPaths().map((d) => ({ label: rel(d), detail: d, value: d })),
  ].filter(
    // hide any destination that IS one of the selected items, or nested
    // inside one — you can't move a folder into itself or its own child
    (it) => !paths.includes(it.value) && !paths.some((p) => it.value.startsWith(p + "/")),
  );
  if (items.length === 0) {
    return showIssue("no other folder to move into", [{ label: "ok", run: hideIssue }]);
  }
  const chosen = await pick(items, { placeholder: `move ${paths.length} items to…` });
  if (!chosen) return;
  await movePaths(paths, chosen.value);
}

/** Copy every selected path into one folder anywhere on disk (native picker),
 * same as "copy to folder…" but for the whole selection at once. */
async function bulkCopyTo(paths: string[]) {
  const dest = await pickFolder(`copy ${paths.length} items to folder`);
  if (!dest) return;
  const errors: string[] = [];
  for (const path of paths) {
    try {
      await api.copyPath(path, dest);
    } catch (err) {
      errors.push(`${path.split("/").pop()}: ${err}`);
    }
  }
  if (dest === root || isInRoot(dest)) await refreshTree();
  if (errors.length) {
    showIssue(`${errors.length} item(s) failed to copy — ${errors.join("; ")}`, [
      { label: "ok", run: hideIssue },
    ]);
  }
}

async function bulkDelete(paths: string[]) {
  const ok = await confirmBox(`move ${paths.length} items to trash?`, "Trash them");
  if (!ok) return;
  const errors: string[] = [];
  for (const path of paths) {
    try {
      await api.trashPath(path);
      if (isWithin(currentPath, path)) closeCurrent();
      if (isWithin(pane2Path, path)) emptyPane2();
      forgetLeftOff(path);
    } catch (err) {
      errors.push(`${path.split("/").pop()}: ${err}`);
    }
  }
  setMultiSel([]);
  await refreshTree();
  if (errors.length) {
    showIssue(`${errors.length} item(s) failed to delete — ${errors.join("; ")}`, [
      { label: "ok", run: hideIssue },
    ]);
  }
}

async function savePane2(): Promise<boolean> {
  const waited = pane2Saving !== null; // see save()
  while (pane2Saving) await pane2Saving;
  if (waited && !pane2Dirty) return true;
  if (!pane2Path || !editor2) return true;
  const run = writePane2(pane2Path, editor2);
  pane2Saving = run;
  try {
    return await run;
  } finally {
    pane2Saving = null;
  }
}

async function writePane2(path: string, ed: Editor): Promise<boolean> {
  const doc = ed.view.state.doc;
  try {
    const result = await api.writeFile(path, ed.text, pane2Mtime);
    if (pane2Path !== path) return !result.conflict; // closed meanwhile
    if (result.conflict) {
      showIssue("the split-pane file changed on disk while you were editing it", [
        {
          label: "overwrite with mine",
          run: () => {
            pane2Mtime = null;
            void savePane2();
          },
        },
        { label: "reload from disk", run: takeTheirs2 },
      ]);
      return false;
    }
    pane2Mtime = result.mtime;
    noteConversion(path, result.converted_from);
    if (!platform.isTauri) invalidateNotesMeta(); // see writeCurrent
    if (ed.view.state.doc !== doc) {
      window.clearTimeout(pane2SaveTimer);
      pane2SaveTimer = window.setTimeout(() => void savePane2(), 900);
    } else if (pane2Dirty) {
      pane2Dirty = false;
      renderPane2Tabs(); // clear the unsaved dot
    }
    if (path === configFilePath) await applyConfigFromDisk();
    return true;
  } catch (err) {
    showIssue(`save failed (split pane): ${err}`, [
      { label: "ok", run: hideIssue },
      {
        label: "discard my edits",
        run: takeTheirs2,
      },
    ]);
    return false;
  }
}

async function reloadPane2(): Promise<void> {
  const path = pane2Path;
  if (!path || !editor2) return;
  const doc = editor2.view.state.doc;
  const file = await readDoc(path);
  if (pane2Path !== path) return;
  // typed while it was being read: look again, which asks if need be
  if (editor2.view.state.doc !== doc) return pane2FsChanged();
  void api.snapshotFile(path, editor2.text).catch(() => {}); // see checkOpenFile
  pane2Mtime = file.mtime;
  editor2.replaceContent(file.content);
  pane2Dirty = false; // see onFsChanged
  window.clearTimeout(pane2SaveTimer);
  renderPane2Tabs();
}

/** Give up what pane 2 holds for the version on disk. */
function takeTheirs2() {
  pane2Dirty = false; // even if the file can't be read back
  window.clearTimeout(pane2SaveTimer);
  void reloadPane2().catch((e) => showIssue(String(e), [{ label: "ok", run: hideIssue }]));
}

function emptyPane2() {
  const t = pane2Leaving ?? pane2Tabs[pane2Active]; // see closeCurrent
  pane2Leaving = null;
  pane2Path = null;
  pane2Mtime = null;
  pane2Dirty = false;
  editor2?.openDoc("", null);
  if (t) {
    t.path = null;
    t.snap = undefined;
  }
  if (split !== "off") renderPane2Tabs();
}

/** External change handling for the split pane (mirrors the main pane). */
async function pane2FsChanged(): Promise<void> {
  while (pane2Saving) await pane2Saving; // our own write isn't news
  const path = pane2Path;
  if (!path || !editor2) return;
  let onDisk: number | null;
  try {
    onDisk = await api.statMtime(path);
    if (pane2Path !== path) return;
  } catch {
    if (pane2Path !== path) return;
    showIssue("the split-pane file was deleted or moved on disk", [
      {
        label: "keep my copy (re-save)",
        run: () => {
          pane2Mtime = null;
          void savePane2();
        },
      },
      { label: "close it", run: emptyPane2 },
    ]);
    return;
  }
  if (pane2Mtime !== null && onDisk === pane2Mtime) return;
  if (!pane2Dirty) await reloadPane2();
  else
    showIssue("the split-pane file changed on disk and you have unsaved edits", [
      {
        label: "keep mine (overwrites)",
        run: () => {
          pane2Mtime = null;
          void savePane2();
        },
      },
      { label: "take theirs", run: takeTheirs2 },
    ]);
}

// ---------------------------------------------------------------- open/save

/** Only the main window owns the cross-launch "last file" fallback. */
function rememberFile(path: string) {
  if (!isMain) return;
  if (keepsSession()) localStorage.setItem("text.lastFile", path);
  localStorage.setItem("text.recentFiles", JSON.stringify(pushRecent(path)));
}

/** Most-recent-first list of recently opened files (for the quick switcher). */
function recentFiles(): string[] {
  try {
    return JSON.parse(localStorage.getItem("text.recentFiles") ?? "[]");
  } catch {
    return [];
  }
}
function pushRecent(path: string): string[] {
  return [path, ...recentFiles().filter((p) => p !== path)].slice(0, 20);
}

/** Does the pane hold edits that aren't on disk? */
const unsaved = () => dirty && currentPath !== null && !viewingMedia();

/** Store the open note before something replaces it in this pane. False means
 * it couldn't be (changed on disk, write failed): stay put, with the prompt
 * save() put up, because the editor holds the only copy of those edits. */
async function canLeave(): Promise<boolean> {
  if (!unsaved()) return true;
  if ((await save()) || !dirty) return true;
  closeSidebarDrawer(); // on a phone it would cover the prompt
  return false;
}

/** Store all that was typed, then say whether the open that took `turn` may
 * put its file up. When a tab switch can't store it, the tab being left keeps
 * it, so a switch is only ever stopped by a later one. */
async function mayShow(turn: number): Promise<boolean> {
  while (unsaved()) {
    if (await canLeave()) continue; // still unsaved if typed in during the save
    if (!leaving) return false;
    parkTyped();
    dirty = false;
  }
  return turn === openTurn;
}

/** canLeave for the split pane. */
async function canLeavePane2(): Promise<boolean> {
  return !pane2Dirty || (await savePane2()) || !pane2Dirty;
}

/** Open `path` where it belongs. `turn` is for back/forward and tab switches,
 * which have already taken theirs and don't count as navigation. */
async function openFile(path: string, turn?: number) {
  // video never opens in-app — straight handoff to the system player (no
  // tab, no pane focus change, nothing in the editor moves)
  if (isVideoFile(path)) return openVideo(path);
  if (split !== "off") {
    // a file already showing in the split pane: focus it instead of opening
    // the same document in two editors
    if (path === pane2Path && !pane2Activation) {
      pane2Turn++; // instead of anything still loading there
      setFocusedPane(2);
      editor2?.focus();
      return;
    }
    const inSplitTab = pane2Tabs.findIndex((t) => t.path === path);
    if (inSplitTab >= 0) return switchPane2Tab(inSplitTab);
    // text files land in whichever pane has focus; media always in pane 1
    if (
      focusedPane === 2 &&
      !isViewableImage(path) &&
      !isAudioFile(path) &&
      !isPdfFile(path)
    ) {
      return openInPane2(path);
    }
    if (focusedPane !== 1) setFocusedPane(1);
  }
  if (isViewableImage(path)) return openImage(path, turn);
  if (isAudioFile(path)) return openAudio(path, turn);
  if (isPdfFile(path)) return openPdf(path, turn);
  refsTarget = null; // opening a note returns the links pane to its backlinks
  const jump = turn !== undefined;
  turn ??= await takeTurn();
  if (!(await mayShow(turn))) return;
  hideIssue();
  try {
    let file: api.FileContent;
    do {
      if (!(await mayShow(turn))) return;
      file = await readDoc(path);
      if (turn !== openTurn) return;
    } while (unsaved()); // typed meanwhile: store that first
    letGo();
    if (!jump) recordNav(path);
    currentPath = path;
    currentMtime = file.mtime;
    dirty = false;
    hideImageView();
    hideAudioView();
    hidePdfView();
    editor.openDoc(file.content, path);
    if (isTable(path) && tableMode) showTableView();
    else hideTableView();
    $("#welcome").style.display = "none";
    rememberFile(path);
    setCurrentRow(path);
    syncTab();
    updateStatus();
    void refreshBacklinks();
    refreshPreview();
    closeSidebarDrawer();
    editor.focus();
  } catch (err) {
    openFailed(err, turn);
  }
}

/** A tab that is still coming up goes first, so that this open replaces its
 * file and not the one the pane happens to show yet. */
async function takeTurn(): Promise<number> {
  while (activation) await activation;
  heading = null;
  return ++openTurn;
}

function openFailed(err: unknown, turn: number) {
  if (turn === openTurn) showIssue(String(err), [{ label: "ok", run: hideIssue }]);
}

async function openImage(path: string, turn?: number) {
  const jump = turn !== undefined;
  turn ??= await takeTurn();
  if (!(await mayShow(turn))) return;
  hideIssue();
  try {
    const src = await loadImage(path);
    // tracked so watcher events that aren't real edits don't reload the view
    const mtime = await api.statMtime(path).catch(() => null);
    if (!(await mayShow(turn))) return;
    letGo();
    if (!jump) recordNav(path);
    currentPath = path;
    currentMtime = mtime;
    dirty = false;
    viewingImage = true;
    hideTableView();
    hideAudioView();
    hidePdfView();
    resetImageTools();
    const img = $<HTMLImageElement>("#image-view img");
    img.src = src;
    $("#image-view").hidden = false;
    $("#welcome").style.display = "none";
    rememberFile(path);
    setCurrentRow(path);
    syncTab();
    updateStatus();
    void refreshBacklinks();
    refreshPreview();
  } catch (err) {
    openFailed(err, turn);
  }
}

function hideImageView() {
  viewingImage = false;
  $("#image-view").hidden = true;
}

async function openAudio(path: string, turn?: number) {
  const jump = turn !== undefined;
  turn ??= await takeTurn();
  if (!(await mayShow(turn))) return;
  hideIssue();
  try {
    const mtime = await api.statMtime(path); // also confirms the file exists
    const src = await loadAudio(path);
    if (!(await mayShow(turn))) return;
    letGo();
    if (!jump) recordNav(path);
    currentPath = path;
    currentMtime = mtime;
    dirty = false;
    viewingAudio = true;
    hideTableView();
    hideImageView();
    hidePdfView();
    $("#audio-name").textContent = path.split("/").pop() ?? path;
    const audio = $<HTMLAudioElement>("#audio-view audio");
    audio.onerror = () => {
      const code = audio.error ? ` (media error ${audio.error.code})` : "";
      const hint = isMac ? "" : " — a GStreamer codec for this format may be missing";
      showIssue(`playback failed${code}${hint}`, [
        { label: "open in system player", run: () => void openPath(path) },
      ]);
    };
    audio.src = src;
    $("#audio-view").hidden = false;
    $("#welcome").style.display = "none";
    rememberFile(path);
    setCurrentRow(path);
    syncTab();
    updateStatus();
    void refreshBacklinks();
    refreshPreview();
  } catch (err) {
    openFailed(err, turn);
  }
}

function hideAudioView() {
  viewingAudio = false;
  const audio = $<HTMLAudioElement>("#audio-view audio");
  audio.pause();
  $("#audio-view").hidden = true;
}

/** Video goes straight to the system player. In-app playback on Linux is
 * software-decoded (WebKitGTK has no hardware path on this stack) and
 * GStreamer demuxer bugs can abort the whole web process, window and all. */
async function openVideo(path: string) {
  try {
    await api.statMtime(path); // confirms the file exists
    await openPath(path);
  } catch (err) {
    showIssue(String(err), [{ label: "ok", run: hideIssue }]);
  }
}

async function openPdf(path: string, turn?: number) {
  const jump = turn !== undefined;
  turn ??= await takeTurn();
  if (!(await mayShow(turn))) return;
  hideIssue();
  try {
    const mtime = await api.statMtime(path); // also confirms the file exists
    if (turn !== openTurn) return;
    await openPdfDoc(path);
    if (!(await mayShow(turn))) {
      if (turn === openTurn) closePdfDoc(); // it stays behind the unsaved note
      return;
    }
    letGo();
    if (!jump) recordNav(path);
    currentPath = path;
    currentMtime = mtime;
    dirty = false;
    viewingPdf = true;
    hideTableView();
    hideImageView();
    hideAudioView();
    $("#welcome").style.display = "none";
    rememberFile(path);
    setCurrentRow(path);
    syncTab();
    updateStatus();
    void refreshBacklinks();
    refreshPreview();
  } catch (err) {
    openFailed(err, turn);
  }
}

function hidePdfView() {
  viewingPdf = false;
  closePdfDoc();
}

// ---------------------------------------------------------------- image tools

let imgRotation = 0; // degrees, multiples of 90
let imgScale = 1;
let imgPanX = 0; // screen-px pan offset, only meaningful while zoomed in
let imgPanY = 0;

function imageEdited() {
  return imgRotation % 360 !== 0 || imgScale !== 1;
}

function resetImageTools() {
  imgRotation = 0;
  imgScale = 1;
  imgPanX = imgPanY = 0;
  applyImageTools();
}

function applyImageTools() {
  const img = $<HTMLImageElement>("#image-view img");
  // panning only applies while zoomed in; collapse it back otherwise
  if (imgScale <= 1) imgPanX = imgPanY = 0;
  // translate is in screen space so it goes before rotate/scale
  const parts: string[] = [];
  if (imgPanX || imgPanY) parts.push(`translate(${imgPanX}px, ${imgPanY}px)`);
  if (imgRotation) parts.push(`rotate(${imgRotation}deg)`);
  if (imgScale !== 1) parts.push(`scale(${imgScale})`);
  img.style.transform = parts.join(" ");
  img.classList.toggle("pannable", imgScale > 1);
  $("#img-scale").textContent = `${Math.round(imgScale * 100)}%`;
  const edited = imageEdited();
  $("#img-reset").hidden = !edited;
  $("#img-save-copy").hidden = !edited;
  // canvas can only re-encode png/jpeg faithfully — other formats get a copy
  const overwritable = /\.(png|jpe?g)$/i.test(currentPath ?? "");
  $("#img-overwrite").hidden = !edited || !overwritable;
}

/** Render the current rotation/scale to base64 in the file's own format
 * (or PNG for formats canvas can't encode). Returns [base64, extension]. */
function renderEditedImage(): [string, string] {
  const img = $<HTMLImageElement>("#image-view img");
  const w = Math.max(1, Math.round(img.naturalWidth * imgScale));
  const h = Math.max(1, Math.round(img.naturalHeight * imgScale));
  const swap = imgRotation % 180 !== 0;
  const canvas = document.createElement("canvas");
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((imgRotation * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  const jpeg = /\.jpe?g$/i.test(currentPath ?? "");
  const url = canvas.toDataURL(jpeg ? "image/jpeg" : "image/png", 0.92);
  return [url.split(",", 2)[1], jpeg ? "jpg" : "png"];
}

async function saveImageCopy() {
  if (!currentPath) return;
  try {
    const [b64, ext] = renderEditedImage();
    const name = currentPath.split("/").pop()!;
    const saved = await api.writeBase64(
      parentOf(currentPath),
      `${stem(name)} edited.${ext}`,
      b64,
    );
    await refreshTree();
    await openImage(saved);
  } catch (err) {
    showIssue(`save failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

async function overwriteImage() {
  if (!currentPath) return;
  const path = currentPath;
  const ok = await confirmBox(
    `overwrite "${path.split("/").pop()}" with the edited version?`,
    "Overwrite",
  );
  if (!ok) return;
  try {
    const [b64] = renderEditedImage();
    await api.overwriteBase64(path, b64);
    invalidateImage(path);
    await openImage(path);
  } catch (err) {
    showIssue(`overwrite failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

// ---------------------------------------------------------------- table view

/** Parse comma/tab-separated text, honoring quoted fields. */
function parseDsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') (field += '"'), i++;
      else inQuotes = false;
    } else if (c === '"' && field === "") {
      inQuotes = true;
    } else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      (row = []), (field = "");
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const TABLE_MAX_ROWS = 2000;

function renderTableView() {
  if (!currentPath) return;
  const rows = parseDsv(editor.text, /\.tsv$/i.test(currentPath) ? "\t" : ",");
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const table = document.createElement("table");
  for (const [i, r] of rows.slice(0, TABLE_MAX_ROWS).entries()) {
    const tr = document.createElement("tr");
    for (let c = 0; c < cols; c++) {
      const cell = document.createElement(i === 0 ? "th" : "td");
      cell.textContent = r[c] ?? "";
      tr.appendChild(cell);
    }
    table.appendChild(tr);
  }
  const view = $("#table-view");
  view.replaceChildren(table);
  if (rows.length > TABLE_MAX_ROWS) {
    const note = document.createElement("div");
    note.className = "table-note";
    note.textContent = `showing the first ${TABLE_MAX_ROWS} of ${rows.length} rows — switch to text for the rest`;
    view.prepend(note);
  }
}

function showTableView() {
  renderTableView();
  $("#table-view").hidden = false;
}

function hideTableView() {
  $("#table-view").hidden = true;
}

// ---------------------------------------------------------------- quick capture

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Today's daily-note path, mirroring the daily mod's layout
 * (daily_dir/YYYY/MM/YYYY-MM-DD.md). */
function todayNotePath(d = new Date()): string {
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const dir = config.daily_dir.replace(/^\/+|\/+$/g, "");
  return `${root}/${dir}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;
}

/** "Jul 8, 9:31 AM" — the capture timestamp. */
const captureStamp = (d = new Date()): string =>
  d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Drafts-style quick capture: open (creating if needed) today's daily note and
 * append a blank line + timestamped bullet at the end, leaving the caret after
 * "Jul 8, 9:31 AM: " with the keyboard up, ready to type.
 */
async function quickCapture(): Promise<void> {
  if (!root) return;
  const path = todayNotePath();
  const date = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
  await api.createDir(path.slice(0, path.lastIndexOf("/")));
  try {
    await api.createFile(path); // throws if it already exists
    await api.writeTextFile(path, `# ${date}\n\n`);
  } catch {
    // already there — leave its content alone
  }
  if (currentPath !== path) await openFile(path);
  if (currentPath !== path) return; // open failed (issue already shown)

  const view = editor.view;
  const text = view.state.doc.toString();
  // ensure exactly one blank line between existing content and the stamp
  const trailingNls = /\n*$/.exec(text)?.[0].length ?? 0;
  const lead = text.length === 0 ? "" : "\n".repeat(Math.max(0, 2 - trailingNls));
  const insert = `${lead}${captureStamp()}: `;
  const at = view.state.doc.length;
  view.dispatch({
    changes: { from: at, insert },
    selection: { anchor: at + insert.length },
    scrollIntoView: true,
  });
  view.focus();
}

// ------------------------------------------------------------- scratchpad
// A single always-there file (scratchpad.md at the root) for text you don't
// want to lose but don't want to stop and file properly yet — unlike quick
// capture, opening it doesn't switch your tab or lose your place; it's a
// small popover you jot into and dismiss.

function scratchpadPath(): string | null {
  return root ? `${root}/scratchpad.md` : null;
}

function openScratchpad() {
  const path = scratchpadPath();
  if (!path) return;
  infoBox((box) => {
    box.classList.add("scratchpad-box");
    const caption = document.createElement("div");
    caption.className = "modal-caption";
    caption.textContent = "scratchpad — quick text you don't want to forget, file it properly later";
    const ta = document.createElement("textarea");
    ta.className = "scratchpad-textarea";
    ta.placeholder = "jot it down…";
    const actions = document.createElement("div");
    actions.className = "modal-buttons";
    const openBtn = document.createElement("button");
    openBtn.textContent = "open as note";
    openBtn.addEventListener("click", () => {
      closeModal();
      void openFile(path);
    });
    actions.appendChild(openBtn);
    box.append(caption, ta, actions);

    let loaded = false;
    let saveTimer: number | undefined;
    const flush = () => {
      if (!loaded) return; // never overwrite the file with an empty draft we haven't loaded yet
      window.clearTimeout(saveTimer);
      void api.writeTextFile(path, ta.value);
    };
    ta.addEventListener("input", () => {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(flush, 400);
    });
    // Escape/click-outside removes the textarea from the DOM, which fires a
    // native blur first — catches drafts the debounce hadn't flushed yet.
    ta.addEventListener("blur", flush);

    void api
      .readFile(path)
      .then(({ content }) => {
        ta.value = content;
      })
      .catch(() => {
        // no scratchpad.md yet — start blank, first save creates it
      })
      .finally(() => {
        loaded = true;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
  });
}

async function save(): Promise<boolean> {
  // over a slow connection the user can type, or leave, while a save is still
  // running: let it finish, then save what it missed
  const waited = saving !== null;
  while (saving) await saving;
  if (waited && !dirty) return true;
  if (!currentPath || viewingImage || viewingAudio || viewingPdf) return true;
  const run = writeCurrent(currentPath);
  saving = run;
  try {
    return await run;
  } finally {
    saving = null;
  }
}

async function writeCurrent(path: string): Promise<boolean> {
  const doc = editor.view.state.doc;
  try {
    const result = await api.writeFile(path, editor.text, currentMtime);
    if (currentPath !== path) return !result.conflict; // closed meanwhile
    if (result.conflict) {
      showIssue("this file changed on disk while you were editing it", [
        {
          label: "overwrite with mine",
          run: () => {
            currentMtime = null;
            void save();
          },
        },
        {
          label: "reload from disk",
          run: () => {
            dirty = false;
            void openFile(path);
          },
        },
      ]);
      return false;
    }
    currentMtime = result.mtime;
    if (editor.view.state.doc === doc) dirty = false;
    else scheduleAutosave(); // typed during the save: that part isn't stored yet
    noteConversion(path, result.converted_from);
    if (!platform.isTauri) invalidateNotesMeta(); // no watcher to report our own save
    if (path === configFilePath) await applyConfigFromDisk();
    updateStatus();
    return true;
  } catch (err) {
    showIssue(`save failed: ${err}`, [
      { label: "ok", run: hideIssue },
      {
        label: "discard my edits", // the way out when it can't be saved at all
        run: () => {
          dirty = false;
          void openFile(path);
        },
      },
    ]);
    return false;
  }
}

function scheduleAutosave() {
  window.clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(() => void save(), 900);
}

// ---------------------------------------------------------------- external changes

/** `where` is the folder whose watcher saw it. Every window hears about every
 * watched folder; another window's is only of interest if a file of it is open
 * here too. */
async function onFsChanged(paths: string[], where: string | null = root) {
  if (where === root) {
    await refreshTree();
    invalidateNotesMeta();
  }
  for (const p of paths) invalidateImage(p);
  if (pane2Path && paths.includes(pane2Path)) await pane2FsChanged();
  if (currentPath && paths.includes(currentPath)) await checkOpenFile(currentPath);
}

/** Compare the main pane's file with the one on disk; take that, or ask. The
 * pane can be typed in or move on during every wait here. */
async function checkOpenFile(path: string): Promise<void> {
  while (saving) await saving; // our own write isn't news
  if (currentPath !== path) return;
  let onDisk: number;
  try {
    onDisk = await api.statMtime(path);
    if (currentPath !== path) return;
  } catch {
    if (currentPath !== path) return;
    if (viewingMedia()) {
      const kind = viewingAudio ? "audio file" : viewingPdf ? "PDF" : "image";
      showIssue(`this ${kind} was deleted or moved on disk`, [
        { label: "close it", run: closeCurrent },
      ]);
      return;
    }
    // the open file was deleted or moved externally
    showIssue("this file was deleted or moved on disk", [
      { label: "keep my copy (re-save)", run: () => ((currentMtime = null), void save()) },
      { label: "close it", run: closeCurrent },
    ]);
    return;
  }
  // only a real content change reloads the view — spurious events would
  // reset the image tools / restart playback / lose the reading position
  if (currentMtime !== null && onDisk === currentMtime) return;
  if (viewingMedia()) {
    await (viewingAudio ? openAudio : viewingPdf ? openPdf : openImage)(path);
  } else if (!dirty) {
    const doc = editor.view.state.doc;
    const file = await readDoc(path);
    if (currentPath !== path) return;
    // typed while it was being read: look again, which asks if need be
    if (editor.view.state.doc !== doc) return checkOpenFile(path);
    // what the other version replaces may be nowhere else
    void api.snapshotFile(path, editor.text).catch(() => {});
    currentMtime = file.mtime;
    editor.replaceContent(file.content);
    dirty = false; // that wasn't the user typing: nothing to write back
    window.clearTimeout(autosaveTimer);
    updateStatus();
  } else {
    showIssue("this file changed on disk and you have unsaved edits", [
      {
        label: "keep mine (overwrites)",
        run: () => ((currentMtime = null), void save()),
      },
      {
        label: "take theirs",
        run: () => {
          dirty = false;
          void openFile(path);
        },
      },
    ]);
  }
}

// curated shortcuts shown inline on the new-tab page, so they're absorbed
// passively over time. (action id, label) — combos come from the live config.
const WELCOME_KEYS: [string, string][] = [
  ["loose_note", "new note, own window"],
  ["new_note", "new note"],
  ["quick_switch", "quick switch"],
  ["search", "search everywhere"],
  ["open_file", "open a file"],
  ["new_tab", "new tab"],
  ["writing_mode", "writing mode"],
  ["config", "settings"],
  ["shortcuts", "all shortcuts"],
];

/** (Re)build the new-tab / welcome screen shown whenever a tab has no file.
 * Context-aware: with no folder open it offers open-folder / open-file; with a
 * folder open it adds quick actions, recent files, and a shortcut cheatsheet.
 * A `_newtab.md` at the folder root overrides the body with rendered markdown. */
async function renderWelcome() {
  const host = $("#welcome");

  // custom new-tab page: a _newtab.md at the folder root, rendered as markdown
  const custom = root && allFiles.find((f) => f.rel === "_newtab.md");
  if (custom) {
    try {
      const { content } = await api.readFile(custom.path);
      const html = await api.renderPreview(content);
      const box = document.createElement("div");
      box.className = "welcome-box welcome-custom";
      box.innerHTML = html;
      host.replaceChildren(box);
      return;
    } catch {
      // unreadable — fall through to the default screen
    }
  }

  const box = document.createElement("div");
  box.className = "welcome-box";
  const h1 = document.createElement("h1");
  h1.textContent = "text";
  const tag = document.createElement("p");
  tag.textContent = root ? baseName(root) : "plain text, one file or a whole folder";
  box.append(h1, tag);

  // primary actions
  const actions = document.createElement("div");
  actions.className = "welcome-actions";
  const btn = (label: string, run: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.addEventListener("click", run);
    actions.appendChild(b);
  };
  if (platform.isTauri && !isPhone()) btn("new note, own window", () => void looseNote());
  if (root) {
    btn("new note", () => void newNote());
    btn("quick note", () => void newDraft());
    btn("open file", () => void openLooseFile());
    btn("switch folder", () => void switchFolder());
  } else {
    btn("start writing", () => void newDraft());
    btn("open file", () => void openLooseFile());
    btn("open folder", () => void chooseFolder());
  }
  box.appendChild(actions);

  // recent files: the open folder's and any drafts, or with no folder open,
  // wherever they are
  const recents = recentFiles()
    .filter((p) => p !== currentPath && (!root || isDraft(p) || allFiles.some((f) => f.path === p)))
    .slice(0, 6);
  if (recents.length) {
    const head = document.createElement("p");
    head.className = "welcome-sub";
    head.textContent = "recent";
    const list = document.createElement("div");
    list.className = "welcome-recent";
    for (const p of recents) {
      const a = document.createElement("button");
      a.className = "welcome-file";
      a.append(iconEl(fileIconKind(baseName(p))), tabName(p));
      a.title = rel(p);
      a.addEventListener("click", () => void openFile(p));
      list.appendChild(a);
    }
    box.append(head, list);
  }

  // shortcut cheatsheet — combos reflect any rebindings
  const keys = document.createElement("div");
  keys.className = "welcome-keys-grid";
  for (const [id, label] of WELCOME_KEYS) {
    const a = ACTIONS.find((x) => x.id === id);
    if (!a) continue;
    const kbd = document.createElement("kbd");
    kbd.textContent = prettyCombo(effectiveCombo(a));
    const span = document.createElement("span");
    span.textContent = label;
    keys.append(kbd, span);
  }
  box.appendChild(keys);

  host.replaceChildren(box);
}

/** Clear the live views without touching the tab record. */
function showEmptyTab() {
  letGo();
  currentPath = null;
  currentMtime = null;
  dirty = false;
  hideImageView();
  hideAudioView();
  hidePdfView();
  hideTableView();
  editor.openDoc("", null);
  $("#welcome").style.display = "";
  void renderWelcome();
  setCurrentRow(null);
  updateStatus();
  refreshPreview();
}

/** Close the open file: the active tab becomes an empty tab. */
function closeCurrent() {
  const t = leaving ?? tab(); // the active tab's own file may still be loading
  leaving = null;
  showEmptyTab();
  t.path = null;
  t.snap = undefined;
  renderTabs();
}

// ---------------------------------------------------------------- create/rename/delete

/** Files "quick note" made that haven't been given a place yet. On the web
 * they are ordinary files in the folder's drafts/, already where they belong. */
const isDraft = (path: string) =>
  platform.isTauri ? parentOf(path) === draftsDir : /\/drafts\/draft [\d-]+[^/]*\.md$/.test(path);
let draftsDir = "";

/** Start writing at once: no name, no folder, no dialog. The draft is a real
 * file from the first keystroke; "save as" gives it a name and a home. */
async function newDraft() {
  try {
    const path = await api.newDraft(`draft ${timestamp().slice(0, 15)}.md`, root);
    if (!platform.isTauri) await refreshTree();
    if (currentPath || inPane2()) {
      if (inPane2()) setFocusedPane(1);
      await newTab(path);
    } else await openFile(path);
  } catch (err) {
    showIssue(`could not start a draft: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

/** Put the open file somewhere else: a draft moves there, anything else is
 * copied, and the tab follows either way. */
async function saveAs() {
  if (inPane2()) setFocusedPane(1);
  if (!currentPath) return;
  if (dirty && !(await save())) return;
  const from = currentPath;
  // offer the first line of a draft as its name
  const first = editor.text.split("\n").find((l) => l.trim()) ?? "";
  const title = first.replace(/^[#>\s*-]+/, "").replace(/[\\/:*?"<>|#[\]]/g, "").trim().slice(0, 60);
  const suggested = isDraft(from) && title ? `${title}.md` : baseName(from);
  const to = await pickSavePath("Save as", root ?? parentOf(from), suggested);
  if (!to || to === from) return;
  try {
    if (isDraft(from)) {
      await api.moveFile(from, to);
      currentPath = to;
      remapTabs(from, to);
    } else {
      await api.copyFile(from, to);
      currentPath = to;
      tab().path = to;
      editor.path = to;
    }
    await readDoc(to); // what it is stored as, under its new name
    currentMtime = await api.statMtime(to);
    rememberFile(to);
    await refreshTree();
    renderTabs();
    setCurrentRow(to);
    updateStatus();
  } catch (err) {
    showIssue(`save as failed: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

/** A note on its own: a fresh draft in a new window, tied to no folder and
 * no window that's already open ("save as" gives it a home later). Where
 * there are no real windows (phone, web) it starts the draft right here. */
async function looseNote() {
  if (!platform.isTauri || isPhone()) return newDraft();
  try {
    const path = await api.newDraft(`draft ${timestamp().slice(0, 15)}.md`, null);
    await api.openWindow(null, path);
  } catch (err) {
    showIssue(`could not start a new note: ${err}`, [{ label: "ok", run: hideIssue }]);
  }
}

async function newNote(dir?: string) {
  if (!root) return newDraft(); // nowhere to ask about yet
  const name = await promptText("new note name", "");
  if (!name) return;
  const file = name.includes(".") ? name : `${name}.md`;
  const path = `${dir ?? root}/${file}`;
  try {
    await api.createFile(path);
    await refreshTree();
    await openFile(path);
  } catch (err) {
    showIssue(String(err), [{ label: "ok", run: hideIssue }]);
  }
}

async function newFolder(dir?: string) {
  if (!root) return;
  const name = await promptText("new folder name", "");
  if (!name) return;
  await api.createDir(`${dir ?? root}/${name}`);
  await refreshTree();
}

/** Rename whatever's selected: the highlighted tree row, else the open file. */
function renameSelected() {
  const path = treeSel ?? currentPath;
  const entry = path ? entryByPath.get(path) : undefined;
  if (entry) void renameEntry(entry);
}

function moveSelected() {
  const path = treeSel ?? currentPath;
  if (path) void moveFileTo(path);
}

/** Return keyboard focus to the file tree after a browser-driven file op
 * (rename/move), selecting `path` if its row is visible, so arrow-key
 * navigation continues instead of dropping to the body. */
function refocusTree(path: string | null) {
  showPane("files");
  if (path && rowByPath.has(path)) markTreeSel(path);
  treeEl.focus();
}

async function renameEntry(entry: api.Entry) {
  const name = await promptText("rename to", entry.name);
  if (!name || name === entry.name) return;
  const parent = entry.path.slice(0, entry.path.length - entry.name.length);
  const to = parent + name;
  try {
    await api.renamePath(entry.path, to);
    if (currentPath && (currentPath === entry.path || currentPath.startsWith(entry.path + "/"))) {
      currentPath = to + currentPath.slice(entry.path.length);
      rememberFile(currentPath);
    }
    remapTabs(entry.path, to);
    await refreshTree();
    setCurrentRow(currentPath);
    refocusTree(to);
    updateStatus();
  } catch (err) {
    showIssue(String(err), [{ label: "ok", run: hideIssue }]);
  }
}

async function deleteEntry(entry: api.Entry) {
  const ok = await confirmBox(`move "${entry.name}" to trash?`, "Trash it");
  if (!ok) return;
  await api.trashPath(entry.path);
  if (isWithin(currentPath, entry.path)) closeCurrent();
  if (isWithin(pane2Path, entry.path)) emptyPane2();
  forgetLeftOff(entry.path);
  await refreshTree();
}

// ---------------------------------------------------------------- switcher / wikilinks

/** The editor the quick switcher's `#`/heading jumps should act on. */
const activeEditor = () => (focusedPane === 2 && editor2 ? editor2 : editor);

/** Headings in the focused pane's note, in document order. Fenced code is
 * skipped so a `# comment` inside a shell block never lands in the outline. */
function currentHeadings(): { label: string; line: number }[] {
  const path = focusedPane === 2 && pane2Path ? pane2Path : currentPath;
  if (!path || !isMarkdownishPath(path)) return [];
  const out: { label: string; line: number }[] = [];
  let fence: string | null = null;
  const lines = activeEditor().text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(text);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (text.trimStart().startsWith(fence)) fence = null;
      continue;
    }
    if (fence) continue;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(text);
    if (!m) continue;
    // indent by level so the outline reads as a tree in a flat list
    out.push({ label: "  ".repeat(m[1].length - 1) + m[2], line: i + 1 });
  }
  return out;
}

/** Tag → note count across the folder, from the same `collectNotes` index the
 * dataview mod queries. Cached; refreshed in the background when the picker
 * asks for it, because `PickerMode.items()` cannot await. */
let tagIndex: { tag: string; count: number }[] = [];
let tagIndexFrom: Promise<NoteMeta[]> | null = null; // the metadata it was built from
let tagIndexReady = false;

function refreshTagIndex() {
  if (!root) return;
  const from = collectNotesCached(); // a new promise once any note has changed
  if (from === tagIndexFrom) return;
  tagIndexFrom = from;
  void from.then((notes) => {
    if (from !== tagIndexFrom) return;
    const counts = new Map<string, number>();
    for (const note of notes) {
      for (const tag of new Set(note.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    tagIndex = [...counts]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    tagIndexReady = true;
    refreshPicker(); // the `@` list may be on screen with stale rows
  });
}

/**
 * One picker, four lists. Plain text matches file names; `>` runs any command
 * in ACTIONS (including the ones mods registered without a shortcut), `#`
 * jumps to a heading in the open note, `@` searches the folder for a tag.
 * `initial` seeds the input — Ctrl+Shift+P is just this opened at `">"`.
 */
async function quickSwitch(initial = "") {
  const byPath = new Map(allFiles.map((f) => [f.path, f] as const));
  // empty query shows recent files; typing matches the whole folder
  const recents = recentFiles()
    .filter((p) => p !== currentPath && (byPath.has(p) || !root || isDraft(p)))
    .map((p) => ({ label: byPath.get(p)?.rel ?? baseName(p), value: p }));
  refreshTagIndex();
  const chosen = await pick(
    root ? allFiles.map((f) => ({ label: f.rel, value: f.path })) : recents,
    {
      placeholder: "open note…",
      emptyItems: recents,
      ...(root
        ? { freeTextHint: "new note", onFreeText: (text: string) => void createAndOpen(text) }
        : {}),
      initialQuery: initial,
      modes: [
        {
          prefix: ">",
          name: "commands",
          placeholder: "run a command…",
          items: () =>
            ACTIONS.map((a) => ({
              label: a.what,
              detail: prettyCombo(effectiveCombo(a)),
              value: a.id,
            })),
        },
        {
          prefix: "#",
          name: "headings",
          placeholder: "jump to a heading…",
          items: () =>
            currentHeadings().map((h) => ({ label: h.label, value: String(h.line) })),
        },
        {
          prefix: "@",
          name: "tags",
          placeholder: tagIndexReady ? "find a tag…" : "indexing tags…",
          items: () =>
            tagIndex.map((t) => ({
              label: "#" + t.tag,
              detail: `${t.count} note${t.count === 1 ? "" : "s"}`,
              value: t.tag,
            })),
        },
      ],
    },
  );
  if (!chosen) return;
  if (chosen.mode === ">") {
    ACTIONS.find((a) => a.id === chosen.value)?.run();
  } else if (chosen.mode === "#") {
    activeEditor().jumpToLine(Number(chosen.value));
  } else if (chosen.mode === "@") {
    showPane("search");
    const box = $<HTMLInputElement>("#search-input");
    box.value = "#" + chosen.value;
    void runSearch();
  } else {
    void openFile(chosen.value);
  }
}

async function createAndOpen(name: string) {
  if (!root) return;
  const file = name.includes(".") ? name : `${name}.md`;
  const path = `${root}/${file}`;
  try {
    await api.createFile(path);
  } catch {
    // already exists — just open it
  }
  await refreshTree();
  await openFile(path);
}

/**
 * Browse the versions kept for the open note and put one back.
 *
 * Restoring is an ordinary edit — it goes through the editor, so Ctrl+Z undoes
 * it and the next autosave writes it out. Nothing is destroyed by looking.
 */
async function fileHistory() {
  const path = focusedPane === 2 && pane2Path ? pane2Path : currentPath;
  if (!path) return void infoBox((box) => {
    const msg = document.createElement("div");
    msg.className = "modal-caption";
    msg.textContent = "no file open";
    box.appendChild(msg);
  });
  const versions = await api.listHistory(path).catch(() => []);
  if (!versions.length) {
    return void infoBox((box) => {
      const msg = document.createElement("div");
      msg.className = "modal-caption";
      msg.textContent = platform.isTauri
        ? "no versions saved yet — one is kept every couple of minutes as you edit"
        : "Dropbox has no earlier revisions of this file";
      box.appendChild(msg);
    });
  }
  const chosen = await pick(
    versions.map((v) => ({
      label: describeAge(v.ts),
      detail: `${new Date(v.ts * 1000).toLocaleString()} · ${v.bytes} bytes`,
      value: String(v.ts),
    })),
    { placeholder: `versions of ${rel(path)}…` },
  );
  if (!chosen) return;
  const text = await api.readHistory(path, Number(chosen.value)).catch(() => null);
  if (text === null) {
    return void infoBox((box) => {
      const msg = document.createElement("div");
      msg.className = "modal-caption";
      msg.textContent = "that version could not be read";
      box.appendChild(msg);
    });
  }
  const ed = focusedPane === 2 && editor2 ? editor2 : editor;
  if (ed.text === text) {
    showIssue("that version is identical to what's open", []);
    return;
  }
  ed.replaceContent(text);
  showIssue(`restored the version from ${describeAge(Number(chosen.value))} — Ctrl+Z undoes it`, []);
}

/** "4 minutes ago", "yesterday" — the label people actually scan for. */
function describeAge(ts: number): string {
  const secs = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (secs < 90) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

function openWikilink(target: string) {
  const hit = notes.find((n) => n.name.toLowerCase() === target.toLowerCase());
  if (hit) return void openFile(hit.path);
  // non-note targets like [[photo.png]] — match by file name
  const file = allFiles.find(
    (f) => f.path.split("/").pop()!.toLowerCase() === target.toLowerCase(),
  );
  if (file) return void openFile(file.path);
  void createAndOpen(target);
}

// ---------------------------------------------------------------- image embeds

/** Collapse `.` and `..` segments so relative links match tree paths. */
function normalizePath(p: string): string {
  const abs = p.startsWith("/");
  const parts: string[] = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return (abs ? "/" : "") + parts.join("/");
}

/** Resolve an embed target to an img src: URLs pass through; local paths are
 * tried relative to the pane's open file, then the root, then by bare file
 * name. `getBase` supplies the pane's current file (one resolver per pane). */
const imageResolver = (getBase: () => string | null) => async (
  target: string,
): Promise<string | null> => {
  if (/^(https?:|data:)/i.test(target)) return target;
  let t = target;
  try {
    t = decodeURIComponent(target);
  } catch {
    // not URI-encoded — use as-is
  }
  const baseFile = getBase();
  await treeReady; // at launch the note is up before the folder is read
  const dir = baseFile ? parentOf(baseFile) : root;
  if (dir === null) return null;
  const candidates = t.startsWith("/") ? [t] : [`${dir}/${t}`, ...(root ? [`${root}/${t}`] : [])];
  for (const c of candidates) {
    const path = normalizePath(c);
    if (allFiles.some((f) => f.path === path)) return loadImage(path).catch(() => null);
  }
  const base = t.split("/").pop()!.toLowerCase();
  const hit = allFiles.find((f) => f.path.split("/").pop()!.toLowerCase() === base);
  if (hit) return loadImage(hit.path).catch(() => null);
  // not in the index (deep tree, fresh file, excluded folder) — try disk anyway
  for (const c of candidates) {
    const src = await loadImage(normalizePath(c)).catch(() => null);
    if (src) return src;
  }
  return null;
};

// ---------------------------------------------------------------- image import

/** Where dropped/pasted images land (config.image_dir, relative to root). */
function imageDestDir(): string | null {
  const open = inPane2() && pane2Path ? pane2Path : currentPath;
  if (open && platform.isTauri && isDraft(open)) {
    showIssue("save this draft somewhere first, so its images have a place to go", [
      { label: "save as…", run: () => void saveAs() },
      { label: "cancel", run: hideIssue },
    ]);
    return null;
  }
  // a file opened by itself keeps its images beside it
  if (!root || (open && !isInRoot(open))) return open && parentOf(open);
  const sub = config.image_dir.replace(/^\/+|\/+$/g, "");
  return sub ? `${root}/${sub}` : root;
}

const blobToBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve((r.result as string).split(",", 2)[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

function timestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${today()}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** Save a pasted clipboard image into the notes folder; returns the file
 * name to embed, or null. */
async function importImageBlob(blob: Blob): Promise<string | null> {
  const dest = imageDestDir();
  if (!dest) return null;
  try {
    if (!platform.isTauri) blob = await portable(blob);
    const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/\+.*$/, "");
    const name = pastedName(ext);
    const path = platform.isTauri
      ? await api.writeBase64(dest, name, await blobToBase64(blob))
      : await api.queueImage(dest, name, blob);
    await refreshTree();
    return path.split("/").pop()!;
  } catch (err) {
    showIssue(`image paste failed: ${err}`, [{ label: "ok", run: hideIssue }]);
    return null;
  }
}

/** A name no other pasted image has: several can land in the same second. */
function pastedName(ext: string): string {
  const stamp = `pasted-${timestamp()}`;
  const taken = (name: string) => allFiles.some((f) => baseName(f.path) === name);
  let name = `${stamp}.${ext}`;
  for (let n = 2; taken(name); n++) name = `${stamp}-${n}.${ext}`;
  return name;
}

/** Desktop paste fallback: WebKitGTK hands the editor an empty paste event
 * for clipboard images, so read the image from the native clipboard. */
async function importNativeImage(): Promise<string | null> {
  try {
    const b64 = await api.readClipboardImage();
    const dest = b64 && imageDestDir();
    if (!dest) return null;
    const path = await api.writeBase64(dest, `pasted-${timestamp()}.png`, b64);
    await refreshTree();
    return path.split("/").pop()!;
  } catch (err) {
    showIssue(`image paste failed: ${err}`, [{ label: "ok", run: hideIssue }]);
    return null;
  }
}

/** What the editor tries when a paste event has no image file in it. */
const pasteFallback = platform.isTauri
  ? { importNativeImage }
  : {
      onPasteFailed: () =>
        showIssue("there was nothing to paste, or this app isn't allowed to read it", [
          { label: "ok", run: hideIssue },
        ]),
    };

/** Native file drop: copy the file into the assets folder (config.image_dir)
 * and, when dropped on an open note, insert an embed at the drop point. Images
 * embed inline; any other file (pdf, zip, …) becomes an `![[name]]` attachment
 * link (see render.rs / preview_embed_html). */
async function handleFileDrop(paths: string[], position: { x: number; y: number }) {
  const media = (p: string) => isViewableImage(p) || isAudioFile(p) || isPdfFile(p) || isVideoFile(p);
  if (!root) {
    // no folder to import into: a dropped document opens, an image embeds
    for (const p of paths.filter((p) => !media(p) || !currentPath)) {
      await (currentPath ? newTab(p) : openFile(p));
    }
    paths = paths.filter((p) => media(p) && p !== currentPath);
    if (!paths.length) return;
  }
  const scale = window.devicePixelRatio || 1;
  const x = position.x / scale;
  const y = position.y / scale;
  const overEditor = !!document.elementFromPoint(x, y)?.closest("#editor-host");
  for (const src of paths) {
    try {
      // already inside the notes folder — embed it without copying
      const dest = isInRoot(src) ? null : imageDestDir();
      if (!dest && !isInRoot(src)) return;
      const path = dest ? await api.importFile(src, dest) : src;
      await refreshTree();
      if (overEditor && currentPath && isNote(currentPath) && !viewingImage && !tableShown()) {
        editor.insertAt(`![[${path.split("/").pop()!}]]\n`, { x, y });
      }
    } catch (err) {
      showIssue(`import failed: ${err}`, [{ label: "ok", run: hideIssue }]);
    }
  }
}

// ---------------------------------------------------------------- sidebar panes

function showPane(tab: "files" | "search" | "links") {
  for (const b of document.querySelectorAll<HTMLElement>("#sidebar-tabs button")) {
    b.classList.toggle("active", b.dataset.tab === tab);
  }
  $("#pane-files").classList.toggle("active", tab === "files");
  $("#pane-search").classList.toggle("active", tab === "search");
  $("#pane-links").classList.toggle("active", tab === "links");
  if (tab === "search") $("#search-input").focus();
  if (tab === "links") void refreshBacklinks();
}

/** Both backends stop collecting at this many hits (search.rs / dropbox
 * backend.ts share the number) — a full list says so rather than quietly
 * looking complete. */
const SEARCH_CAP = 500;

function renderHits(container: HTMLElement, hits: api.Hit[], empty: string) {
  if (!hits.length) {
    const div = document.createElement("div");
    div.className = "hit-empty";
    div.textContent = empty;
    container.replaceChildren(div);
    return;
  }
  const files = new Set(hits.map((h) => h.path)).size;
  const found = hits.reduce((n, h) => n + h.matches.length, 0);
  const plural = (n: number, word: string) =>
    `${n} ${n === 1 ? word : word.endsWith("h") ? word + "es" : word + "s"}`;
  const tally = document.createElement("div");
  tally.className = "hit-tally";
  tally.textContent =
    hits.length >= SEARCH_CAP
      ? `first ${plural(found, "match")} in ${plural(files, "file")} — narrow the search`
      : `${plural(found, "match")} on ${plural(hits.length, "line")} in ${plural(files, "file")}`;
  container.replaceChildren(
    tally,
    ...hits.map((hit) => {
      const row = document.createElement("div");
      row.className = "hit-row";
      const where = document.createElement("div");
      where.className = "hit-where";
      where.textContent = `${rel(hit.path)}:${hit.line}`;
      const text = document.createElement("div");
      text.className = "hit-text";
      // every match on the line is highlighted, not just the first
      let cursor = 0;
      hit.matches.forEach(([start, end], i) => {
        const before = hit.text.slice(cursor, start);
        // only the run before the *first* match is trimmed — that's the one
        // that can push the match off the right of a narrow sidebar
        text.append(i === 0 && before.length > 80 ? "…" + before.slice(-80) : before);
        const mark = document.createElement("mark");
        mark.textContent = hit.text.slice(start, end);
        text.append(mark);
        cursor = end;
      });
      text.append(hit.text.slice(cursor));
      row.append(where, text);
      row.addEventListener("click", async () => {
        await openFile(hit.path);
        if (currentPath === hit.path) editor.jumpToLine(hit.line);
      });
      return row;
    }),
  );
}

/** Search modifiers, persisted for the session (they're a per-query mood,
 * not a preference worth writing to config.toml). */
const searchOpts: api.SearchOpts = {
  regex: false,
  case_sensitive: false,
  whole_word: false,
};

function initSearchOpts() {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#search-opts button")) {
    const key = btn.dataset.opt as keyof api.SearchOpts;
    btn.addEventListener("click", () => {
      searchOpts[key] = !searchOpts[key];
      btn.classList.toggle("active", searchOpts[key]);
      btn.setAttribute("aria-pressed", String(searchOpts[key]));
      void runSearch();
      $("#search-input").focus();
    });
  }
}

// answers can come back out of order: only the latest question's is shown
let searchTurn = 0;
let linksTurn = 0;

async function runSearch() {
  const turn = ++searchTurn;
  if (!root) return;
  const query = $<HTMLInputElement>("#search-input").value;
  if (!query.trim()) {
    $("#search-results").replaceChildren();
    return;
  }
  let hits: api.Hit[];
  try {
    hits = await api.searchText(root, query, searchOpts);
  } catch {
    if (turn !== searchTurn) return;
    // half-typed regex — say so instead of blanking the pane
    renderHits($("#search-results"), [], "incomplete pattern");
    return;
  }
  if (turn === searchTurn) renderHits($("#search-results"), hits, "no matches");
}

/** When set, the links pane shows references to this file (incl. non-note
 * media like pdfs/video) instead of the open note's backlinks. */
let refsTarget: string | null = null;

async function refreshBacklinks() {
  if (!$("#pane-links").classList.contains("active")) return;
  const turn = ++linksTurn;
  if (refsTarget) {
    $("#backlinks-title").textContent = `references to ${refsTarget}`;
    const hits = root ? await api.findBacklinks(root, refsTarget) : [];
    if (turn !== linksTurn) return;
    renderHits($("#backlinks-results"), hits, "nothing references this file");
    return;
  }
  if (!root || !currentPath || !isNote(currentPath)) {
    $("#backlinks-title").textContent = "no note open";
    $("#backlinks-results").replaceChildren();
    return;
  }
  const name = stem(currentPath.split("/").pop()!);
  $("#backlinks-title").textContent = `links to [[${name}]]`;
  const hits = await api.findBacklinks(root, name);
  if (turn !== linksTurn) return;
  renderHits($("#backlinks-results"), hits.filter((h) => h.path !== currentPath),
    "nothing links here yet");
}

/** Show, in the links pane, every note that embeds or links to `path` by name
 * — useful for media (pdf/video/etc.) you can't open to see its backlinks. */
function showReferences(path: string) {
  const base = path.split("/").pop() ?? path;
  // notes are linked by stem ([[note]]); media is embedded with its
  // extension (![[lecture.pdf]])
  refsTarget = isNote(base) ? stem(base) : base;
  showPane("links");
}

// ---------------------------------------------------------------- theme / config

async function pickTheme() {
  themes = await api.listThemes();
  const current = themes.find((t) => t.id === config.theme);
  // light themes first, then dark — so the two groups read separately
  const grouped = [...themes].sort(
    (a, b) => Number(a.dark) - Number(b.dark) || a.name.localeCompare(b.name),
  );
  const chosen = await pick(
    grouped.map((t) => ({
      label: t.name,
      detail: `${t.dark ? "dark" : "light"} · ${t.id}`,
      value: t.id,
    })),
    {
      placeholder: "theme… (type light / dark to filter)",
      // live preview while arrowing / hovering (never on open)
      onHighlight: (item) => {
        const theme = themes.find((t) => t.id === item?.value);
        if (theme) applyTheme(theme);
      },
    },
  );
  if (!chosen) {
    if (current) applyTheme(current); // cancelled — put the theme back
    return;
  }
  const theme = themes.find((t) => t.id === chosen.value);
  if (theme) applyTheme(theme);
  config.theme = chosen.value;
  await api.saveConfig(config);
}

// ---------------------------------------------------------------- editor font

/** A tasteful shortlist of typing fonts. `bundled` families ship with the
 * app (see fonts.ts) and are always available; the rest degrade gracefully
 * when not installed — `probe` is the family name used to detect that. */
const EDITOR_FONTS: { label: string; kind: string; stack: string; probe?: string; bundled?: boolean }[] = [
  { label: "theme default", kind: "", stack: "" },
  { label: "system monospace", kind: "mono", stack: "ui-monospace, monospace" },
  { label: "iA Writer Mono", kind: "mono", stack: "'iA Writer Mono', ui-monospace, monospace", bundled: true },
  { label: "iA Writer Duo", kind: "duospace", stack: "'iA Writer Duo', ui-monospace, monospace", bundled: true },
  { label: "JetBrains Mono", kind: "mono", stack: "'JetBrains Mono', 'JetBrains Mono Variable', ui-monospace, monospace", bundled: true },
  { label: "IBM Plex Mono", kind: "mono", stack: "'IBM Plex Mono', ui-monospace, monospace", bundled: true },
  { label: "Iosevka", kind: "mono", stack: "'Iosevka', 'Iosevka Fixed', ui-monospace, monospace" },
  { label: "Fira Code", kind: "mono", stack: "'Fira Code', 'Fira Code Variable', ui-monospace, monospace", bundled: true },
  { label: "system sans", kind: "sans", stack: "system-ui, sans-serif" },
  {
    label: "iA Writer Quattro",
    kind: "quattro — nearly proportional",
    stack: "'iA Writer Quattro', system-ui, sans-serif",
    bundled: true,
  },
  { label: "Inter", kind: "sans", stack: "'Inter', 'Inter Variable', system-ui, sans-serif", bundled: true },
  { label: "IBM Plex Sans", kind: "sans", stack: "'IBM Plex Sans', system-ui, sans-serif", bundled: true },
  {
    label: "Atkinson Hyperlegible",
    kind: "sans",
    stack: "'Atkinson Hyperlegible', 'Atkinson Hyperlegible Next', system-ui, sans-serif",
    bundled: true,
  },
  { label: "Cantarell", kind: "sans", stack: "'Cantarell', system-ui, sans-serif" },
  {
    label: "Charter",
    kind: "serif",
    stack: "'Charter', 'Bitstream Charter', 'Georgia', 'Liberation Serif', serif",
    probe: "Bitstream Charter",
  },
  {
    label: "Source Serif",
    kind: "serif",
    stack: "'Source Serif 4', 'Source Serif 4 Variable', 'Source Serif Pro', 'Georgia', serif",
    probe: "Source Serif 4",
    bundled: true,
  },
  {
    label: "Literata",
    kind: "serif",
    stack: "'Literata', 'Literata Variable', 'Charter', 'Bitstream Charter', serif",
    bundled: true,
  },
];

async function pickEditorFont() {
  const detail = (f: (typeof EDITOR_FONTS)[number]) => {
    if (!f.kind) return "follows the theme";
    if (f.bundled || f.label.startsWith("system")) return f.kind;
    const have = document.fonts.check(`16px "${f.probe ?? f.label}"`);
    return have ? f.kind : `${f.kind} · not installed, uses fallback`;
  };
  const before = config.editor_font;
  const chosen = await pick(
    EDITOR_FONTS.map((f) => ({ label: f.label, detail: detail(f), value: f.stack })),
    {
      placeholder: "editor font…",
      // live preview while arrowing through the list
      onHighlight: (item) => setEditorFont(item ? item.value : before),
    },
  );
  setEditorFont(chosen ? chosen.value : before);
  if (!chosen) return;
  config.editor_font = chosen.value;
  await api.saveConfig(config);
}

// ---------------------------------------------------------------- writing mode

// fullscreen with everything but the words put away: a centered column in a
// slightly larger font, and typewriter scrolling
let writing = false;

/** Push the live writing-mode state and its settings onto the DOM and editors.
 * Called when toggling it and when its settings change while it is on. */
function applyWriting() {
  const anchor: "top" | "center" = config.typewriter_anchor === "center" ? "center" : "top";
  const tw = writing && config.writing_typewriter;
  document.body.classList.toggle("writing", writing);
  document.body.classList.toggle("writing-tw", tw);
  document.body.classList.toggle("writing-tw-top", tw && anchor === "top");
  document.body.classList.toggle("writing-sidebar", writing && config.writing_sidebar);
  editor.setTypewriter(tw, anchor);
  editor2?.setTypewriter(tw, anchor);
}

// In writing mode the toolbar floats over the page and shows only while the
// mouse moves, fading out once it rests (unless the pointer is on it).
const WRITING_CHROME_IDLE_MS = 1800;
let writingChromeTimer: number | undefined;
let lastPointer = { x: -1, y: -1 };

function hideWritingChrome() {
  window.clearTimeout(writingChromeTimer);
  writingChromeTimer = undefined;
  // keep it up while the pointer rests on it, or a toolbar button has focus
  const onBar = document.querySelector("#titlebar:hover, #formatbar:hover, #titlebar:focus-within, #formatbar:focus-within");
  if (writing && onBar) {
    writingChromeTimer = window.setTimeout(hideWritingChrome, WRITING_CHROME_IDLE_MS);
    return;
  }
  document.body.classList.remove("writing-chrome");
}

function wakeWritingChrome(e: MouseEvent) {
  if (!writing) return;
  // a scroll under a still mouse can fire mousemove too: only real movement counts
  if (e.clientX === lastPointer.x && e.clientY === lastPointer.y) return;
  lastPointer = { x: e.clientX, y: e.clientY };
  document.body.classList.add("writing-chrome");
  window.clearTimeout(writingChromeTimer);
  writingChromeTimer = window.setTimeout(hideWritingChrome, WRITING_CHROME_IDLE_MS);
}

async function toggleWriting() {
  writing = !writing;
  if (!writing) hideWritingChrome();
  // nothing to write in yet: start something
  if (writing && !currentPath && !inPane2()) await newDraft();
  if (writing && previewOn()) setPreview(false);
  applyWriting();
  updateStatus();
  activeEditor().focus();
  try {
    await setFullscreen(writing);
  } catch {
    // fullscreen unavailable: writing mode still applies in the window
  }
}

// ---------------------------------------------------------------- terminal

/** Where a terminal should start: beside the open file when it isn't part of
 * the folder, else the folder itself. */
function terminalDir(): string | null {
  const open = inPane2() && pane2Path ? pane2Path : currentPath;
  if (open && !isInRoot(open) && !isDraft(open)) return parentOf(open);
  return root;
}

/** Open the user's own terminal app (settings → files → terminal). */
async function openTerminalApp(dir: string | null = terminalDir()) {
  if (!platform.isTauri) return;
  try {
    await api.openTerminal(dir ?? "", config.terminal);
  } catch (err) {
    showIssue(String(err), [{ label: "ok", run: hideIssue }]);
  }
}

function toggleTerminal() {
  if (!platform.isTauri) return;
  if (terminalOpen()) hideTerminal();
  else void showTerminal(terminalDir());
}

// ------------------------------------------------- block renderers (mod-driven)

/** Cached note metadata for block renderers (e.g. dataview); refetched after
 * fs changes. */
let notesMeta: Promise<NoteMeta[]> | null = null;
const blockInvalidateSubs = new Set<() => void>();
let blockInvalidateTimer: number | undefined;

function invalidateNotesMeta() {
  notesMeta = null;
  // fs events arrive in bursts (autosave) — tell the widgets once it settles
  window.clearTimeout(blockInvalidateTimer);
  blockInvalidateTimer = window.setTimeout(() => {
    for (const cb of blockInvalidateSubs) cb();
  }, 500);
}

const collectNotesCached = (): Promise<NoteMeta[]> => {
  if (!root) return Promise.resolve([]);
  if (!notesMeta) notesMeta = api.collectNotes(root).catch(() => []);
  return notesMeta;
};

/** Runtime the editor's block-render extension reads; mods add renderers
 * through TextAPI.registerBlockRenderer. */
const blockRenderRuntime: BlockRenderRuntime = {
  specs: new Map(),
  onInvalidate: (cb) => {
    blockInvalidateSubs.add(cb);
    return () => void blockInvalidateSubs.delete(cb);
  },
};

function openNote(path: string, line?: number) {
  void openFile(path).then(() => {
    if (line && currentPath === path) editor.jumpToLine(line);
  });
}

/** Render mod block widgets (dataview, …) into the preview pane in place of
 * their fenced-code blocks — the same renderers the editor uses. Returns a
 * disposer the preview runs before its next render to tear the widgets down. */
function renderPreviewBlocks(root: HTMLElement): () => void {
  const cleanups: Array<() => void> = [];
  for (const code of root.querySelectorAll<HTMLElement>("pre > code[class*='language-']")) {
    const lang = /language-([\w-]+)/.exec(code.className)?.[1]?.toLowerCase();
    const spec = lang ? blockRenderRuntime.specs.get(lang) : undefined;
    if (!spec) continue;
    const box = document.createElement("div");
    box.className = "block-widget";
    const ctx: BlockRenderContext = {
      el: box,
      source: code.textContent ?? "",
      rerender: false,
      onInvalidate: blockRenderRuntime.onInvalidate,
      requestMeasure: () => {},
    };
    const cleanup = spec.render(ctx);
    if (cleanup) cleanups.push(cleanup);
    code.parentElement!.replaceWith(box);
  }
  return () => {
    for (const c of cleanups) c();
  };
}

// ---------------------------------------------------------------- preview

/** Open a relative link target ("dir/note.md") clicked in the preview. */
function openRelTarget(target: string) {
  let t = target;
  try {
    t = decodeURIComponent(target);
  } catch {
    // not URI-encoded — use as-is
  }
  const dir = currentPath ? parentOf(currentPath) : root;
  // a file opened by itself: follow the link on disk
  if (!root || (currentPath && !isInRoot(currentPath))) {
    return void newTab(normalizePath(t.startsWith("/") ? t : `${dir}/${t}`));
  }
  const candidates = t.startsWith("/") ? [t] : [`${dir}/${t}`, `${root}/${t}`];
  for (const c of candidates) {
    const p = normalizePath(c);
    if (allFiles.some((f) => f.path === p)) return void openFile(p);
  }
  const base = t.split("/").pop()!.toLowerCase();
  const hit = allFiles.find((f) => f.path.split("/").pop()!.toLowerCase() === base);
  if (hit) void openFile(hit.path);
}

const togglePreview = () => {
  setPreview(!previewOn());
  updateStatus(); // refresh the top-bar edit/preview icon
};

// ---------------------------------------------------------------- demo note

/** Write the bundled markdown reference into the folder (once) and open it
 * with the preview beside it — a live side-by-side comparison. */
async function openDemoNote() {
  if (!root) return;
  closeModal(); // settings panel stays open otherwise
  const path = `${root}/${DEMO_FILE}`;
  if (!allFiles.some((f) => f.path === path)) {
    try {
      await api.createFile(path).catch(() => {});
      await api.writeFile(path, DEMO_NOTE, null);
      await refreshTree();
    } catch (err) {
      return showIssue(`could not create the reference note: ${err}`, [
        { label: "ok", run: hideIssue },
      ]);
    }
  }
  await openFile(path);
  setPreview(true);
}

let configFilePath = "";
let configSaveTimer: number | undefined;

function scheduleConfigSave() {
  window.clearTimeout(configSaveTimer);
  configSaveTimer = window.setTimeout(() => void api.saveConfig(config), 400);
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function bumpEditorFont(delta: number) {
  config.font_size = clamp(config.font_size + delta, 9, 40);
  setFontSize(config.font_size);
  scheduleConfigSave();
}

function bumpUiFont(delta: number) {
  config.ui_font_size = clamp(config.ui_font_size + delta, 9, 28);
  setUiFontSize(config.ui_font_size);
  scheduleConfigSave();
}

async function applyConfigFromDisk() {
  config = await api.loadConfig();
  rebindKeys();
  setFontSize(config.font_size);
  setUiFontSize(config.ui_font_size);
  setEditorFont(config.editor_font);
  setEditorMargin(config.editor_margin);
  setLineWidth(config.line_width);
  editor.setVim(config.vim_mode);
  editor2?.setVim(config.vim_mode);
  api.setSingleLineBreaks(config.single_line_breaks);
  applyEditorView();
  applyPreviewMode();
  applyToolbar();
  applyChrome();
  $("#sidebar").style.width = `${config.sidebar_width}px`;
  applySidebarSide();
  themes = await api.listThemes();
  const theme = themes.find((t) => t.id === config.theme) ?? themes[0];
  if (theme) applyTheme(theme);
  refreshTerminal();
}

/** Button size, names, and file names throughout the chrome. */
function applyChrome() {
  setButtonScale(config.button_scale);
  document.body.classList.toggle("btn-labels", config.button_names);
  renderTree();
  renderTabs();
  if (split !== "off") renderPane2Tabs();
  updateStatus();
}

async function openConfig() {
  closeModal(); // settings panel stays open otherwise, hiding the editor
  await api.saveConfig(config); // make sure the file exists with current values
  await openFile(configFilePath);
}

/** Move the sidebar to the configured edge (left by default, right if set). */
function applySidebarSide() {
  $("#app").classList.toggle("sidebar-right", config.sidebar_right);
}

/** Line numbers + current-line highlight + spellcheck, applied to both editors. */
function applyEditorView() {
  editor.setLineNumbers(config.line_numbers);
  editor.setHighlightLine(config.highlight_line);
  editor.setSpellcheck(config.spellcheck);
  editor.setLivePreview(config.live_preview);
  editor2?.setLineNumbers(config.line_numbers);
  editor2?.setHighlightLine(config.highlight_line);
  editor2?.setSpellcheck(config.spellcheck);
  editor2?.setLivePreview(config.live_preview);
  applyStatusBar();
}

/** Live preview on/off for both panes, persisted like any other setting.
 * Bound to Ctrl+Shift+L because it's a per-note reflex, not a preference you
 * set once — the same key toggles it back. */
function toggleLivePreview() {
  config.live_preview = !config.live_preview;
  applyEditorView();
  void api.saveConfig(config);
}

/** On desktop, let preview replace the editor pane instead of splitting beside
 * it — the same single-pane behaviour phones always use (see the `body.web`
 * rule in styles.css this mirrors). */
function applyPreviewMode() {
  document.body.classList.toggle("preview-replaces-editor", config.preview_replaces_editor);
}

/** Show/hide the optional top-bar icons per config, in the configured order
 * (every icon in the group can be moved; back/forward/writing mode/settings
 * can't be hidden). The edit/preview icon has its
 * own visibility logic in updateStatus (it also depends on whether the
 * current file is previewable), so just refresh that here. */
function applyToolbar() {
  $("#tb-capture").hidden = !config.toolbar_capture;
  $("#tb-calendar").hidden = !config.toolbar_calendar;
  $("#tb-corkboard").hidden = !config.toolbar_corkboard;
  $("#tb-scratchpad").hidden = !config.toolbar_scratchpad;
  $("#tb-terminal").hidden = !config.toolbar_terminal || !platform.isTauri;
  const bar = $("#titlebar-actions");
  for (const id of toolbarOrder(config.toolbar_order)) bar.appendChild($(`#tb-${id}`));
  updateStatus();
}

/** The settings panel (Ctrl+,) — a friendly face over config.toml. */
function openSettingsPanel() {
  openSettings({
    config,
    save: scheduleConfigSave,
    applyFontSizes: () => {
      setFontSize(config.font_size);
      setUiFontSize(config.ui_font_size);
    },
    applyMargin: () => setEditorMargin(config.editor_margin),
    applyLineWidth: () => setLineWidth(config.line_width),
    applyVim: () => {
      editor.setVim(config.vim_mode);
      editor2?.setVim(config.vim_mode);
    },
    applySingleLineBreaks: () => {
      api.setSingleLineBreaks(config.single_line_breaks);
      refreshPreview(); // re-render the open preview with the new break behaviour
    },
    applyEditorView,
    applySidebarSide,
    applyPreviewMode,
    applyToolbar,
    applyWriting,
    desktop: platform.isTauri,
    applyChrome,
    openDemo: () => void openDemoNote(),
    appVersion: APP_VERSION,
    helpItems: modHelpItems,
    pickTheme: () => void pickTheme(),
    pickFont: () => void pickEditorFont(),
    openConfigFile: () => void openConfig(),
    fontLabel: () =>
      EDITOR_FONTS.find((f) => f.stack === config.editor_font)?.label ??
      (config.editor_font ? "custom" : "theme default"),
    // grouped in sheet order, each carrying its section title
    actions: SHORTCUT_GROUPS.flatMap(([gid, section]) =>
      ACTIONS.filter((a) => (a.group ?? "more") === gid).map(({ id, combo, what }) => ({ id, combo, what, section })),
    ),
    effectiveCombo: (id) => effectiveCombo(ACTIONS.find((a) => a.id === id)!),
    setKey: (id, combo) => {
      if (combo === null) delete config.keys[id];
      else config.keys[id] = combo;
      rebindKeys();
      scheduleConfigSave();
    },
    isOverridden: (id) => {
      const a = ACTIONS.find((x) => x.id === id)!;
      return effectiveCombo(a) !== normalizeCombo(a.combo);
    },
    prettyCombo,
  });
}

// ---------------------------------------------------------------- root folder

/** Point the window at a notes folder. Callers decide what to open next
 * (session restore, a handed-over file, or the first note). */
async function openRoot(path: string) {
  const switching = root !== null && root !== path;
  if (switching && !((await canCloseTabs()) && (await canClosePane2Tabs()))) return;
  if (switching) openTurn++; // a file still loading belongs to the old folder
  root = path;
  document.body.classList.remove("no-folder");
  $("#folder-name").textContent = baseName(path);
  if (switching) {
    tabs = [blankTab()];
    active = 0;
    teardownSecondary(); // a new folder starts with no split/preview carried over
    await closeSplit();
    closeCurrent();
  }
  const ready = refreshTree();
  treeReady = ready.catch(() => {});
  invalidateNotesMeta();
  if (!currentPath) void renderWelcome(); // empty screen reflects the new folder
  // watcher setup and the config write don't gate anything the user sees —
  // don't make the first file wait on them (the watcher walk alone can take
  // a while on a big vault)
  void api.watchRoot(path).catch((err) => console.error("watch_root failed:", err));
  const recents = [path, ...config.recent_roots.filter((r) => r !== path)].slice(0, 10);
  if (config.root !== path || recents.join("\n") !== config.recent_roots.join("\n")) {
    config.root = path;
    config.recent_roots = recents;
    void api.saveConfig(config);
  }
  await ready;
}

async function openFirstFile() {
  // prefer a note sitting at the folder root over one buried in a subdirectory
  const rootNote = notes.find((n) => !rel(n.path).includes("/"));
  if (rootNote) return void openFile(rootNote.path);
  const rootFile = allFiles.find((f) => !f.rel.includes("/"));
  if (rootFile) return void openFile(rootFile.path);
  if (notes.length) await openFile(notes[0].path);
  else if (allFiles.length) await openFile(allFiles[0].path);
}

/** Re-open the main window's tabs from the previous session. Runs before the
 * tree has loaded, so the last file appears without waiting for the full vault
 * walk: tabs open optimistically (activateTab empties one whose file is gone)
 * and init prunes the rest against the tree once it arrives. */
async function restoreSession() {
  sessionRead = true; // everything below reads before anything here writes
  let saved: (string | null)[] = [];
  try {
    saved = JSON.parse(localStorage.getItem("text.tabs") ?? "[]");
  } catch {
    // unreadable — start fresh
  }
  // drop video tabs from older sessions — restoring one would launch the
  // system player at startup (videos no longer open in-app)
  let paths = saved.filter((p): p is string => !!p && !isVideoFile(p));
  if (!paths.length) {
    const last = localStorage.getItem("text.lastFile");
    paths = last && !isVideoFile(last) ? [last] : [];
  }
  if (!paths.length) return;
  tabs = paths.map((p) => blankTab(p));
  active = Math.min(
    Math.max(Number(localStorage.getItem("text.activeTab")) || 0, 0),
    tabs.length - 1,
  );
  await activateTab();
  await restoreSplit();
}

/** Drop background tabs whose files vanished while the app was closed —
 * runs once the tree is in (the active tab already emptied itself if its
 * open failed). Visitor tabs (outside the root) stay: the tree can't vouch
 * for them either way. */
function pruneDeadTabs() {
  const gone = (t: Tab) =>
    !!t.path && !isExternalPath(t.path) && !allFiles.some((f) => f.path === t.path);
  if (!tabs.some(gone)) return;
  const current = tabs[active];
  tabs = tabs.filter((t) => t === current || !gone(t));
  active = tabs.indexOf(current);
  renderTabs();
}

async function chooseFolder() {
  const chosen = await pickFolder("Open notes folder");
  if (chosen === null) return;
  await openRoot(chosen);
  if (!currentPath) await openFirstFile();
}

/** Open any file from disk into a tab, leaving the open folder as-is. The file
 * need not live under that folder — read_file/write_file work on any path, so
 * this is the "plain notepad" half of the app. A file outside the folder opens
 * as a visitor tab (styled apart in renderTabs) and never joins the tree. With
 * a folder open it lands in a new tab; with none, it opens standalone. */
async function openLooseFile() {
  const chosen = await pickFile("Open file");
  if (chosen === null) return;
  if (root) await newTab(chosen);
  else await openFile(chosen);
}

/** Is `path` outside the currently open folder (a visitor)? */
const isExternalPath = (path: string) => !!root && !isInRoot(path);
const isInRoot = (path: string) => {
  const dir = root?.replace(/[\\/]+$/, "");
  return dir !== undefined && path.startsWith(dir) && /[\\/]/.test(path.charAt(dir.length));
};

/** Quick switcher over recently opened folders (personal / work / projects).
 * Pinned folders sort to the top and persist even after they age out of the
 * recent history; each row carries an inline pin/unpin toggle. */
async function switchFolder() {
  const pinned = config.pinned_roots;
  const folderRow = (r: string) => ({
    label: r.split("/").pop() || r,
    detail: r === root ? `${r} (current)` : r,
    value: r,
    actionLabel: pinned.includes(r) ? "unpin" : "pin",
    actionTitle: pinned.includes(r) ? "Remove from pinned" : "Keep at the top of this list",
  });
  // pinned first (in pin order), then recents that aren't already pinned
  const build = (): PickerItem[] => {
    const rows: PickerItem[] = [
      ...config.pinned_roots.map(folderRow),
      ...config.recent_roots.filter((r) => !config.pinned_roots.includes(r)).map(folderRow),
    ];
    rows.push({ label: "browse…", detail: "pick another folder", value: "" });
    return rows;
  };
  const items = build();
  const chosen = await pick(items, {
    placeholder: "switch folder…",
    onAction: (item) => {
      if (!item.value) return;
      const i = config.pinned_roots.indexOf(item.value);
      if (i >= 0) config.pinned_roots.splice(i, 1);
      else config.pinned_roots.push(item.value);
      void api.saveConfig(config);
      // rebuild the rows in place so the picker's re-render reflects the change
      items.splice(0, items.length, ...build());
    },
  });
  if (!chosen) return;
  if (!chosen.value) return void chooseFolder();
  if (chosen.value !== root) {
    await openRoot(chosen.value);
    if (!currentPath) await openFirstFile();
  }
}

// ---------------------------------------------------------------- keybindings

/** Sections of the shortcut sheet (Ctrl+/) and the settings shortcuts tab,
 * in display order. Mod commands without a group land in "more". */
const SHORTCUT_GROUPS = [
  ["notes", "notes & files"],
  ["go", "find & jump"],
  ["format", "formatting"],
  ["edit", "editing"],
  ["view", "view"],
  ["layout", "tabs, panes & windows"],
  ["app", "settings & help"],
  ["more", "more (mods)"],
] as const;
type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number][0];

/** App-level actions, their default combos, and help descriptions. The
 * effective combo comes from config.toml's [keys] (documented there). */
const ACTIONS: { id: string; group?: ShortcutGroup; combo: string; what: string; run: () => void }[] = [
  { id: "quick_switch", group: "go", combo: "ctrl+p", what: "quick switch / new note", run: () => void quickSwitch() },
  { id: "command_palette", group: "go", combo: "ctrl+shift+p", what: "command palette (all commands)", run: () => void quickSwitch(">") },
  { id: "outline", group: "go", combo: "alt+g", what: "outline — jump to a heading", run: () => void quickSwitch("#") },
  { id: "new_note", group: "notes", combo: "ctrl+n", what: "new note", run: () => void newNote() },
  { id: "new_draft", group: "notes", combo: "alt+n", what: "quick note — start writing, name it later", run: () => void newDraft() },
  { id: "save_as", group: "notes", combo: "shift+alt+s", what: "save as… (gives a draft its name and place)", run: () => void saveAs() },
  { id: "quick_capture", group: "notes", combo: "ctrl+shift+j", what: "quick capture into today's daily note", run: () => void quickCapture() },
  { id: "scratchpad", group: "notes", combo: "alt+s", what: "scratchpad (quick text, file it properly later)", run: openScratchpad },
  { id: "new_folder", group: "notes", combo: "ctrl+shift+n", what: "new folder", run: () => void newFolder() },
  { id: "open_folder", group: "notes", combo: "ctrl+o", what: "open / switch folder…", run: () => void switchFolder() },
  { id: "open_file", group: "notes", combo: "alt+o", what: "open a single file", run: () => void openLooseFile() },
  { id: "switch_folder", group: "notes", combo: "ctrl+shift+o", what: "switch between recent folders", run: () => void switchFolder() },
  { id: "search", group: "go", combo: "ctrl+shift+f", what: "search everywhere", run: () => showPane("search") },
  { id: "backlinks", group: "go", combo: "ctrl+shift+b", what: "backlinks", run: () => showPane("links") },
  { id: "theme", group: "view", combo: "ctrl+shift+t", what: "switch theme", run: () => void pickTheme() },
  { id: "editor_font", group: "view", combo: "ctrl+shift+e", what: "editor font", run: () => void pickEditorFont() },
  { id: "config", group: "app", combo: "ctrl+,", what: "settings", run: () => openSettingsPanel() },
  { id: "shortcuts", group: "app", combo: "ctrl+/", what: "this list", run: () => showShortcuts() },
  { id: "toggle_sidebar", group: "layout", combo: "ctrl+\\", what: "toggle sidebar", run: () => toggleSidebar() },
  // tab commands act on whichever pane has focus (each has its own strip)
  { id: "new_tab", group: "layout", combo: "ctrl+t", what: "new tab", run: () => void (inPane2() ? newPane2Tab() : newTab()) },
  { id: "close_tab", group: "layout", combo: "ctrl+w", what: "close tab", run: () => void (inPane2() ? closePane2Tab(pane2Active) : closeTab(active)) },
  { id: "next_tab", group: "layout", combo: "ctrl+tab", what: "next tab", run: () => void cycleTab(1) },
  { id: "prev_tab", group: "layout", combo: "ctrl+shift+tab", what: "previous tab", run: () => void cycleTab(-1) },
  { id: "new_window", group: "layout", combo: "ctrl+alt+n", what: "new window", run: newWindow },
  // after new_window so it wins ctrl+alt+n where an old config left new_window there
  { id: "loose_note", group: "notes", combo: "ctrl+alt+n", what: "new note in its own window (no folder)", run: () => void looseNote() },
  { id: "split", group: "layout", combo: "ctrl+shift+\\", what: "split editor (vertical → horizontal → off)", run: () => void cycleSplit() },
  { id: "preview", group: "view", combo: "ctrl+shift+m", what: "markdown preview (rendered, beside the editor)", run: togglePreview },
  { id: "live_preview", group: "view", combo: "ctrl+shift+l", what: "live preview (hide markdown syntax off the cursor line)", run: toggleLivePreview },
  { id: "status_bar", group: "view", combo: "", what: "status bar (words / characters / line:col)", run: toggleStatusBar },
  { id: "file_history", group: "notes", combo: "ctrl+shift+h", what: "file history — restore an earlier version", run: () => void fileHistory() },
  { id: "nav_back", group: "go", combo: "ctrl+[", what: "back through opened files", run: () => goBack() },
  { id: "nav_forward", group: "go", combo: "ctrl+]", what: "forward through opened files", run: () => goForward() },
  { id: "focus_tree", group: "go", combo: "ctrl+e", what: "focus file tree (arrows move, enter opens, esc returns)", run: focusTree },
  { id: "move_file", group: "notes", combo: "ctrl+m", what: "move the selected file/folder to another folder", run: moveSelected },
  { id: "writing_mode", group: "view", combo: "alt+z", what: "writing mode — just the words (also F11)", run: () => void toggleWriting() },
  { id: "footnote", group: "format", combo: "ctrl+alt+f", what: "footnote — add one, or jump back from its entry", run: () => format(footnote) },
  { id: "page_break", group: "format", combo: "ctrl+alt+enter", what: "page break (for PDF and print)", run: () => format(insertPageBreak) },
  { id: "format_toolbar", group: "view", combo: "", what: "format toolbar (markdown buttons above the editor)", run: toggleFormatBar },
  { id: "file_format", group: "notes", combo: "", what: "encoding and line endings…", run: () => void pickFormat() },
  ...(platform.isTauri
    ? [
        { id: "terminal", group: "layout" as const, combo: "ctrl+`", what: "terminal panel", run: toggleTerminal },
        { id: "open_terminal", group: "layout" as const, combo: "ctrl+shift+`", what: "open in your terminal app", run: () => void openTerminalApp() },
      ]
    : []),
];

function inPane2() {
  return split !== "off" && focusedPane === 2;
}

function cycleTab(step: 1 | -1) {
  if (inPane2()) {
    const n = pane2Tabs.length;
    return switchPane2Tab((pane2Active + step + n) % n);
  }
  return switchTab((active + step + tabs.length) % tabs.length);
}

/** Normalize "Ctrl + Shift+F" → "ctrl+shift+f" with canonical modifier order. */
function normalizeCombo(binding: string): string | null {
  let key = "";
  const mods = { ctrl: false, shift: false, alt: false };
  for (const part of binding.toLowerCase().split("+")) {
    const p = part.trim();
    if (!p) continue;
    if (p === "ctrl" || p === "cmd" || p === "meta" || p === "mod") mods.ctrl = true;
    else if (p === "shift") mods.shift = true;
    else if (p === "alt") mods.alt = true;
    else key = p;
  }
  if (binding.endsWith("+") && !key) key = "+"; // the literal plus key
  if (!key) return null;
  return `${mods.ctrl ? "ctrl+" : ""}${mods.shift ? "shift+" : ""}${mods.alt ? "alt+" : ""}${key}`;
}

/** The combo an action actually answers to: the [keys] override, else its
 * default, else "" for a command that is deliberately unbound. */
const effectiveCombo = (a: (typeof ACTIONS)[number]) =>
  normalizeCombo(config?.keys?.[a.id] ?? a.combo) ?? normalizeCombo(a.combo) ?? "";

let boundKeys = new Map<string, () => void>();

function rebindKeys() {
  boundKeys = new Map(
    ACTIONS.filter((a) => effectiveCombo(a)).map((a) => [effectiveCombo(a), a.run]),
  );
}

const prettyCombo = (combo: string) =>
  !combo
    ? ""
    : combo
    .split("+")
    .map((p) => {
      // "ctrl" in a combo means Cmd on macOS (matching is ctrlKey || metaKey)
      if (isMac && p === "ctrl") return "Cmd";
      if (isMac && p === "alt") return "Option";
      return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
    })
    .join("+");

// ---------------------------------------------------------------- shortcuts help

/** Fixed keys (not rebindable) that join the app actions in their sections. */
const FIXED_SHORTCUTS: Partial<Record<ShortcutGroup, [string, string][]>> = {
  format: [
    ["Ctrl+B", "bold"],
    ["Ctrl+I", "italic"],
    ["Ctrl+Shift+X", "strikethrough"],
    ["Ctrl+K", "insert markdown link"],
    ["` with text selected", "wrap as inline code"],
    ["Ctrl+1 … Ctrl+6", "heading level 1–6 (repeat to clear)"],
  ],
  edit: [
    ["Ctrl+S", "save (autosave is on anyway)"],
    ["Ctrl+F", "find in note"],
    ["Ctrl+Shift+Enter", "open a blank line above"],
    ["click a [ ]", "toggle checkbox"],
    ["Tab / Shift+Tab", "table: next / previous cell (auto-formats)"],
    ["Enter", "table: row below (on an empty last row: leave the table)"],
  ],
  go: [
    ["Ctrl+Enter", "open wikilink under cursor"],
    ["Ctrl+click", "follow wikilink, or open URL in browser"],
    ...(isMac ? [] : ([["Alt+← / Alt+→", "back / forward through opened files"]] as [string, string][])),
  ],
  view: [
    ["Ctrl+= / Ctrl+-", "editor font size (zooms an image or PDF instead)"],
    ["Ctrl+Shift+= / Ctrl+Shift+-", "UI font size"],
    ["Ctrl+0", "reset font sizes (or image/PDF zoom)"],
  ],
};

/** Mac shows Cmd/Option where the fixed list says Ctrl/Alt. */
const macKeys = (combo: string) =>
  isMac ? combo.replace(/\bCtrl\b/g, "Cmd").replace(/\bAlt\b/g, "Option") : combo;

/** Every shortcut that has a key, by section: rebindable app actions first
 * (live [keys] config), then that section's fixed keys. Unbound commands are
 * left out here — they're in the command palette and settings → shortcuts. */
function shortcutSections(): { title: string; rows: [string, string][] }[] {
  return SHORTCUT_GROUPS.map(([id, title]) => ({
    title,
    rows: [
      ...ACTIONS.filter((a) => (a.group ?? "more") === id && effectiveCombo(a)).map(
        (a): [string, string] => [prettyCombo(effectiveCombo(a)), a.what],
      ),
      ...(FIXED_SHORTCUTS[id] ?? []).map(([k, w]): [string, string] => [macKeys(k), w]),
    ],
  })).filter((sec) => sec.rows.length);
}

function showShortcuts() {
  infoBox((box) => {
    box.classList.add("keys-box");
    const filter = document.createElement("input");
    filter.className = "modal-input";
    filter.placeholder = "keyboard shortcuts — type to filter…";
    filter.spellcheck = false;
    const cols = document.createElement("div");
    cols.className = "keys-cols";
    const foot = document.createElement("div");
    foot.className = "keys-foot";
    foot.textContent = `change any of these in settings → shortcuts (${prettyCombo("ctrl+,")})`;

    const render = () => {
      const q = filter.value.trim().toLowerCase();
      cols.replaceChildren();
      for (const sec of shortcutSections()) {
        const rows = q
          ? sec.rows.filter(([k, w]) => `${k} ${w} ${sec.title}`.toLowerCase().includes(q))
          : sec.rows;
        if (!rows.length) continue;
        const block = document.createElement("section");
        block.className = "keys-block";
        const head = document.createElement("h3");
        head.textContent = sec.title;
        const grid = document.createElement("div");
        grid.className = "keys-grid";
        for (const [combo, what] of rows) {
          const kbd = document.createElement("kbd");
          kbd.textContent = combo;
          const desc = document.createElement("span");
          desc.textContent = what;
          grid.append(kbd, desc);
        }
        block.append(head, grid);
        cols.appendChild(block);
      }
      if (!cols.childElementCount) {
        const none = document.createElement("div");
        none.className = "keys-none";
        none.textContent = "no matching shortcuts";
        cols.appendChild(none);
      }
    };
    filter.addEventListener("input", render);
    filter.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && filter.value) {
        e.stopPropagation();
        filter.value = "";
        render();
      }
    });
    render();
    box.append(filter, cols, foot);
    filter.focus();
  });
}

// ---------------------------------------------------------------- keyboard

function onKeydown(e: KeyboardEvent) {
  const mod = e.ctrlKey || e.metaKey;
  // keys typed into the terminal are the shell's, except the one that hides it
  if ((e.target as HTMLElement).closest?.("#terminal-host") && e.key !== "F11") {
    if (isTerminalKey(e)) {
      e.preventDefault();
      toggleTerminal();
    }
    return;
  }
  if (e.key === "F11") {
    e.preventDefault();
    return void toggleWriting();
  }
  // F2 renames the selected tree row (or the open file). Skip when a modal
  // input/select has focus; the editor is a contenteditable div, so rename
  // still works while editing.
  if (e.key === "F2" && !mod && !e.altKey) {
    const tag = (document.activeElement as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    e.preventDefault();
    return renameSelected();
  }
  // Alt+arrows: back/forward. The editor keymap handles these itself when
  // focused (defaultPrevented) — this catches them everywhere else. On
  // macOS Option+arrows stay word motion; nav is Cmd+[ / Cmd+] there.
  if (!isMac && e.altKey && !mod && !e.shiftKey && !e.defaultPrevented) {
    if (e.key === "ArrowLeft") return (e.preventDefault(), goBack());
    if (e.key === "ArrowRight") return (e.preventDefault(), goForward());
  }
  if (!mod && !e.altKey) {
    if (e.key === "Escape") closeModal();
    return;
  }
  const run = (fn: () => void) => {
    e.preventDefault();
    fn();
  };
  // Ctrl+= / Ctrl+- (fixed): zoom the image or PDF when one is open,
  // otherwise the editor font; Ctrl+Shift+= / Ctrl+Shift+- the UI font.
  // Ctrl+0 resets whichever applies. Matched on e.code so they work
  // regardless of layout and shift state.
  if (mod && (e.code === "Equal" || e.code === "Minus" || e.code === "NumpadAdd" || e.code === "NumpadSubtract")) {
    const delta = e.code === "Equal" || e.code === "NumpadAdd" ? 1 : -1;
    return run(() => {
      if (!e.shiftKey && viewingImage) {
        imgScale = Math.min(4, Math.max(0.1, Math.round((imgScale + delta * 0.1) * 10) / 10));
        applyImageTools();
      } else if (!e.shiftKey && viewingPdf) {
        bumpPdfZoom(delta * 0.1);
      } else if (e.shiftKey) {
        bumpUiFont(delta);
      } else {
        bumpEditorFont(delta);
      }
    });
  }
  if (mod && e.code === "Digit0" && !e.shiftKey) {
    return run(() => {
      if (viewingImage) {
        imgScale = 1;
        applyImageTools();
      } else if (viewingPdf) {
        resetPdfZoom();
      } else {
        bumpEditorFont(15 - config.font_size);
        bumpUiFont(13 - config.ui_font_size);
      }
    });
  }
  // configurable app shortcuts — the editor keeps anything it already
  // handled. Both the typed key and the physical (unshifted) key are tried,
  // so e.g. ctrl+shift+\ matches even where Shift+\ types "|".
  if (e.defaultPrevented) return;
  for (const combo of comboCandidates(e)) {
    const action = boundKeys.get(combo);
    if (action) return run(action);
  }
}

const isTerminalKey = (e: KeyboardEvent) =>
  comboCandidates(e).some((combo) => boundKeys.get(combo) === toggleTerminal);

function toggleSidebar() {
  if (!root) return void chooseFolder(); // nothing to show without a folder
  const sb = $("#sidebar");
  const hidden = sb.style.display === "none";
  sb.style.display = hidden ? "" : "none";
  $("#resizer").style.display = hidden ? "" : "none";
}

/** Narrow web screens show the sidebar as a drawer over the editor. */
const isPhone = () => !platform.isTauri && window.matchMedia("(max-width: 700px)").matches;

/** On a phone the drawer closes once it has served its purpose. */
function closeSidebarDrawer() {
  if (!isPhone()) return;
  $("#sidebar").style.display = "none";
  $("#resizer").style.display = "none";
}

// ---------------------------------------------------------------- resizer

function initResizer() {
  const resizer = $("#resizer");
  const sidebar = $("#sidebar");
  resizer.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => {
      // on the right, the sidebar grows as the cursor moves toward the edge
      const x = config.sidebar_right ? window.innerWidth - ev.clientX : ev.clientX;
      const w = Math.min(Math.max(x, 160), 480);
      sidebar.style.width = `${w}px`;
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      config.sidebar_width = sidebar.offsetWidth;
      void api.saveConfig(config);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
}

// ---------------------------------------------------------------- init

async function init() {
  // web build: finish OAuth or show the connect screen before anything else
  if (!platform.isTauri && !(await webBootstrap())) return;

  config = await api.loadConfig();
  const themesDir = await api.themesDirPath();
  configFilePath = themesDir.replace(/themes$/, "config.toml");
  draftsDir = themesDir.replace(/themes$/, "drafts");
  document.body.classList.add("no-folder"); // until openRoot
  document.body.classList.toggle("desktop", platform.isTauri);
  drawIcons();
  buildFormatBar();

  editor = new Editor($("#editor-host"), {
    onDocChanged: () => {
      dirty = true;
      updateStatus();
      scheduleAutosave();
      schedulePreview();
      if (tableShown()) renderTableView(); // external reload while in table view
    },
    onStatus: updateStatus,
    onSave: () => void save(),
    getNotes: () => notes,
    getAttachments: () => attachments,
    openWikilink,
    openExternal: (url) => void openUrl(url),
    resolveImage: imageResolver(() => currentPath),
    importImageBlob,
    ...pasteFallback,
    onNavBack: goBack,
    onNavForward: goForward,
    blockRender: blockRenderRuntime,
  });

  initPreview(
    {
      getText: () => editor.text,
      getPath: () => currentPath,
      isMarkdownish: (p) => {
        const name = p.split("/").pop()!;
        return isNote(name) || /\.(txt|text)$/i.test(name) || !name.includes(".");
      },
      resolveImage: imageResolver(() => currentPath),
      openWikilink,
      openRelPath: openRelTarget,
      openExternal: (url) => void openUrl(url),
      renderBlocks: renderPreviewBlocks,
    },
    () => {
      setPreview(false);
      updateStatus(); // keep the top-bar edit/preview icon in sync
    },
  );

  // load mods before applyConfigFromDisk → rebindKeys, so their keybindable
  // commands are in ACTIONS in time
  loadMods();

  await applyConfigFromDisk();

  // macOS: native decorations with overlay traffic lights replace the custom
  // window buttons and resize grips (see tauri.macos.conf.json / windows.rs)
  if (isMac) document.body.classList.add("macos");

  // phones start with the drawer closed; ◧ in the titlebar opens it
  closeSidebarDrawer();

  // top-bar actions — same icons on desktop and phone. calendar comes from the
  // daily-notes mod, so look it up in ACTIONS at click time (registered by
  // loadMods() above).
  $("#tb-back").addEventListener("click", goBack);
  $("#tb-fwd").addEventListener("click", goForward);
  $("#tb-editview").addEventListener("click", togglePreview);
  $("#tb-loose-note").addEventListener("click", () => void looseNote());
  // drag a top-bar icon onto another to swap them
  dragSwap($("#titlebar-actions"), "button", (from, to) => {
    config.toolbar_order = toolbarOrder(config.toolbar_order);
    swapIds(config.toolbar_order, from.id.replace(/^tb-/, ""), to.id.replace(/^tb-/, ""));
    applyToolbar();
    scheduleConfigSave();
  });
  $("#tb-capture").addEventListener("click", () => void quickCapture());
  $("#tb-calendar").addEventListener("click", () => ACTIONS.find((a) => a.id === "calendar")?.run());
  $("#tb-corkboard").addEventListener("click", () => ACTIONS.find((a) => a.id === "corkboard")?.run());
  $("#tb-scratchpad").addEventListener("click", () => openScratchpad());
  $("#tb-terminal").addEventListener("click", toggleTerminal);
  $("#tb-writing").addEventListener("click", () => void toggleWriting());
  document.addEventListener("mousemove", wakeWritingChrome, { passive: true });
  $("#writing-exit").addEventListener("click", () => void toggleWriting());
  $("#sb-mode").addEventListener("click", toggleLivePreview);
  $("#sb-format").addEventListener("click", () => void pickFormat());
  if (platform.isTauri) {
    initTerminal({
      cwd: terminalDir,
      onHide: () => activeEditor().focus(),
      isToggleKey: isTerminalKey,
    });
  }
  $("#tb-settings").addEventListener("click", () => openSettingsPanel());
  $("#tb-settings").addEventListener("contextmenu", (e) => {
    e.preventDefault();
    void openConfig(); // right-click opens the raw config.toml
  });

  if (!platform.isTauri) {
    // markdown accessory bar over the soft keyboard, with a contextual
    // "open →" for following the [[wikilink]] under the caret
    initMdKeyBar({
      activeView: () => (focusedPane === 2 && editor2 ? editor2.view : editor.view),
      openWikilink,
      newDocument: () => void (root ? newNote() : newDraft()),
      commands: () => ACTIONS.map((a) => ({ label: a.what, run: a.run })),
      enabled: () => window.matchMedia("(pointer: coarse)").matches,
    });
  }

  // titlebar buttons + resize grips on desktop; body.web + unload-flush on web
  initWindowChrome({
    isDirty: () => dirty || pane2Dirty || [...tabs, ...pane2Tabs].some((t) => t.snap?.dirty),
    canClose: async () => (await canCloseTabs()) && (await canClosePane2Tabs()),
    save: async () => {
      if (dirty) await save();
      if (pane2Dirty) await savePane2();
    },
  });
  // also flush when the window loses focus — covers app quits that skip
  // close-requested (macOS Cmd+Q) and just plain switching away
  window.addEventListener("blur", () => {
    if (dirty) void save();
    if (pane2Dirty) void savePane2();
  });
  // only the open folder is watched: a file from elsewhere is checked for
  // outside changes when the window comes back to the front
  window.addEventListener("focus", () => {
    const loose = [currentPath, pane2Path].filter((p): p is string => !!p && !isInRoot(p));
    if (loose.length && platform.isTauri) void onFsChanged(loose, null);
  });

  $("#folder-name").addEventListener("click", () => void switchFolder());
  $("#btn-new-note").addEventListener("click", () => void newNote());
  $("#btn-new-folder").addEventListener("click", () => void newFolder());

  $("#img-rot-l").addEventListener("click", () => {
    imgRotation = (imgRotation + 270) % 360;
    applyImageTools();
  });
  $("#img-rot-r").addEventListener("click", () => {
    imgRotation = (imgRotation + 90) % 360;
    applyImageTools();
  });
  $("#img-shrink").addEventListener("click", () => {
    imgScale = Math.max(0.1, Math.round((imgScale - 0.1) * 10) / 10);
    applyImageTools();
  });
  $("#img-grow").addEventListener("click", () => {
    imgScale = Math.min(4, Math.round((imgScale + 0.1) * 10) / 10);
    applyImageTools();
  });
  $("#img-reset").addEventListener("click", resetImageTools);
  $("#img-save-copy").addEventListener("click", () => void saveImageCopy());
  $("#img-overwrite").addEventListener("click", () => void overwriteImage());

  // drag to pan when zoomed in. The pan is clamped to roughly the extent the
  // scaled image overflows its stage, so it can't be flung off-screen.
  {
    const stageEl = $("#image-stage");
    const imgEl = $<HTMLImageElement>("#image-view img");
    let dragging = false;
    let startX = 0;
    let startY = 0;
    const clampPan = () => {
      const stageRect = stageEl.getBoundingClientRect();
      // base (unzoomed) rendered size = scaled rect divided by current scale
      const baseW = imgEl.offsetWidth;
      const baseH = imgEl.offsetHeight;
      const overflowX = Math.max(0, (baseW * imgScale - stageRect.width) / 2 + 24);
      const overflowY = Math.max(0, (baseH * imgScale - stageRect.height) / 2 + 24);
      imgPanX = Math.min(overflowX, Math.max(-overflowX, imgPanX));
      imgPanY = Math.min(overflowY, Math.max(-overflowY, imgPanY));
    };
    imgEl.addEventListener("pointerdown", (e) => {
      if (imgScale <= 1 || e.button !== 0) return;
      dragging = true;
      startX = e.clientX - imgPanX;
      startY = e.clientY - imgPanY;
      imgEl.setPointerCapture(e.pointerId);
      imgEl.classList.add("panning");
      e.preventDefault();
    });
    imgEl.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      imgPanX = e.clientX - startX;
      imgPanY = e.clientY - startY;
      clampPan();
      applyImageTools();
    });
    const endDrag = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      imgEl.classList.remove("panning");
      if (imgEl.hasPointerCapture(e.pointerId)) imgEl.releasePointerCapture(e.pointerId);
    };
    imgEl.addEventListener("pointerup", endDrag);
    imgEl.addEventListener("pointercancel", endDrag);
  }
  $("#btn-collapse").addEventListener("click", () => {
    expanded.clear();
    localStorage.setItem("text.expanded", "[]");
    renderTree();
  });
  $("#btn-sidebar").addEventListener("click", toggleSidebar);
  $("#btn-table").addEventListener("click", () => {
    tableMode = !tableShown();
    if (tableMode) showTableView();
    else (hideTableView(), editor.focus());
    updateStatus();
  });
  $("#tab-new").addEventListener("click", () => void newTab());
  $("#pane2-close").addEventListener("click", () => void setSplit("off"));
  $("#pane2-new").addEventListener("click", () => void newPane2Tab());
  // focus follows the pane the user interacts with
  $("#group1").addEventListener("mousedown", () => setFocusedPane(1), true);
  $("#pane2").addEventListener("mousedown", () => setFocusedPane(2), true);
  $("#group1").addEventListener("focusin", () => setFocusedPane(1));
  $("#pane2").addEventListener("focusin", () => setFocusedPane(2));
  for (const b of document.querySelectorAll<HTMLElement>("#sidebar-tabs button")) {
    b.addEventListener("click", () => showPane(b.dataset.tab as never));
  }
  $<HTMLInputElement>("#search-input").addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void runSearch(), 250);
  });
  window.addEventListener("keydown", onKeydown);
  // images (editor embeds, preview, image viewer) otherwise fall through to
  // the webview's native context menu (save/copy/open in new tab) — it's not
  // wired to anything useful here and just outs the app as a webview
  window.addEventListener("contextmenu", (e) => {
    if ((e.target as HTMLElement).closest("img")) e.preventDefault();
  });
  initResizer();
  initSearchOpts();
  initPdfView();
  // wheel zooms images, like a standalone image viewer
  $("#image-stage").addEventListener(
    "wheel",
    (e) => {
      if (!viewingImage) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.1 : -0.1;
      imgScale = Math.min(4, Math.max(0.1, Math.round((imgScale + step) * 10) / 10));
      applyImageTools();
    },
    { passive: false },
  );

  await listenFsChanged((paths, where) => void onFsChanged(paths, where));
  if (!platform.isTauri) {
    // a save that failed for want of a connection
    window.addEventListener("online", () => {
      if (dirty) void save();
      if (pane2Dirty) void savePane2();
    });
    window.addEventListener(UPLOAD_REFUSED, (e) => {
      const { path, why } = (e as CustomEvent<{ path: string; why: string }>).detail;
      showIssue(`${baseName(path)} is only on this device, Dropbox refused it: ${why}`, [
        { label: "ok", run: hideIssue },
      ]);
    });
  }
  await onDragDrop((paths, position) => void handleFileDrop(paths, position));

  renderTabs();
  void renderWelcome(); // context-aware new-tab screen (rebuilt once a file opens)

  // init params come from the backend: CLI args for the main window
  // (`text <file|dir>`), or the hand-over to new-window / detached tabs.
  // without params, the main window restores its previous session.
  const params = await api.windowInitParams().catch(() => null);
  // `text <file>`, "open with…", a detached loose tab: that file and nothing
  // else. No folder is opened or adopted.
  // `text --new-note` / the launcher's "New note": a fresh draft, no folder
  if (params?.draft) {
    oneOff = true;
    try {
      const path = await api.newDraft(`draft ${timestamp().slice(0, 15)}.md`, null);
      await openFile(path);
    } catch (err) {
      showIssue(`could not start a new note: ${err}`, [{ label: "ok", run: hideIssue }]);
    }
  } else if (params?.file && !params.root) {
    oneOff = true;
    await api.createFile(params.file).catch(() => {}); // `text newnote.md`
    await openFile(params.file);
  }
  const startRoot = oneOff ? null : (params?.root ?? config.root);
  if (startRoot) {
    try {
      // the full vault walk (and watcher setup) runs while the first file
      // opens — on a big folder the walk is most of the old launch delay
      const rootReady = openRoot(startRoot);
      rootReady.catch(() => {}); // awaited below; don't surface it twice
      if (params?.file) {
        await api.createFile(params.file).catch(() => {}); // `text newnote.md`
        await openFile(params.file);
        await rootReady;
        await refreshTree(); // the created file may postdate the walk
      } else if (isMain && !params) {
        await restoreSession(); // opens the last tabs without the tree
        await rootReady;
        pruneDeadTabs();
        if (!currentPath) await openFirstFile(); // nothing restorable
      } else {
        await rootReady;
        await openFirstFile();
      }
    } catch {
      // the folder is gone (unmounted drive, renamed) — back to the welcome
      // screen, without an issue bar left over from optimistic tab opens
      config.root = null;
      root = null;
      document.body.classList.add("no-folder");
      hideIssue();
      if (!currentPath) void renderWelcome();
    }
  } else if (isMain && !oneOff) {
    await restoreSession(); // loose files and drafts from last time
  }
  sessionRead = true; // `text <folder>` skips the restore

  // app is ready (root opened) — let mods run their startup work
  for (const fn of modStartupHooks) {
    try {
      fn();
    } catch (err) {
      console.error("mod startup hook failed:", err);
    }
  }

  // launched from a home-screen "Quick capture" shortcut
  // (…/text/?action=capture): drop straight into today's note. The param is
  // left in the URL so every launch of that icon captures again.
  if (root && new URLSearchParams(location.search).get("action") === "capture") {
    void quickCapture();
  }
}

window.addEventListener("DOMContentLoaded", () => void init());
