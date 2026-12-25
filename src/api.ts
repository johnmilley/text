import { invoke } from "@tauri-apps/api/core";

export interface Entry {
  name: string;
  path: string;
  is_dir: boolean;
  mtime: number;
  children: Entry[] | null;
}

export interface FileContent {
  content: string;
  mtime: number;
  /** what the file uses on disk ("UTF-8", "windows-1252", …); saves keep it */
  encoding: string;
  /** "LF", "CRLF", or "CR" */
  eol: string;
}

export interface WriteResult {
  mtime: number;
  conflict: boolean;
  /** the encoding the file had to leave for UTF-8, because the text now has
   * characters it can't hold */
  converted_from: string | null;
}

export interface Hit {
  path: string;
  line: number;
  text: string;
  /** every match on the line, as [start, end] offsets into `text` */
  matches: [number, number][];
}

/** How a folder search reads its query. All-false is the historical
 * behaviour: literal text, smart case, matching anywhere in a word. */
export interface SearchOpts {
  regex: boolean;
  /** force case sensitivity; otherwise smart case (uppercase in the query
   * makes it case-sensitive) */
  case_sensitive: boolean;
  whole_word: boolean;
}

/** One stored version of a file (see the history commands on Backend). */
export interface Version {
  /** unix seconds */
  ts: number;
  bytes: number;
}

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  colors: Record<string, string>;
  fonts: Record<string, string>;
  css: string | null;
}

export interface Config {
  theme: string;
  font_size: number;
  ui_font_size: number;
  editor_font: string;
  editor_margin: number;
  /** longest line in characters before text wraps; 0 = fill the window */
  line_width: number;
  line_numbers: boolean;
  highlight_line: boolean;
  vim_mode: boolean;
  /** render single newlines as line breaks in the preview (wysiwyg) */
  single_line_breaks: boolean;
  root: string | null;
  recent_roots: string[];
  pinned_roots: string[];
  daily_dir: string;
  image_dir: string;
  sidebar_width: number;
  sidebar_right: boolean;
  /** keep the file sidebar visible in writing mode */
  writing_sidebar: boolean;
  /** typewriter scrolling in writing mode */
  writing_typewriter: boolean;
  /** where the typewriter line sits: "top" (upper third) or "center" */
  typewriter_anchor: string;
  /** underline misspelled words in the editor (browser/OS dictionary) */
  spellcheck: boolean;
  /** hide markdown syntax except on the line being edited */
  live_preview: boolean;
  /** show words / characters / line:col along the bottom edge */
  status_bar: boolean;
  /** on desktop, preview replaces the editor pane instead of a side-by-side split */
  preview_replaces_editor: boolean;
  /** file name endings (.md, .txt) in tabs, the title, and the tree */
  show_extensions: boolean;
  /** UI button size: 1 = compact, 2 = default */
  button_scale: number;
  /** names under the icons */
  button_names: boolean;
  /** desktop row of markdown buttons above the editor */
  format_toolbar: boolean;
  /** terminal app for "open in terminal"; "" = first one installed */
  terminal: string;
  /** PDF page size: "letter", "a4", or "" to go by region */
  paper: string;
  toolbar_capture: boolean;
  toolbar_calendar: boolean;
  toolbar_corkboard: boolean;
  toolbar_scratchpad: boolean;
  toolbar_terminal: boolean;
  toolbar_preview: boolean;
  /** display order of the top-bar icons (ids are the buttons' ids minus `tb-`) */
  toolbar_order: string[];
  keys: Record<string, string>;
}

export interface ImageContent {
  base64: string;
  mtime: number;
}

export interface WindowInit {
  root: string | null;
  file: string | null;
  /** start a fresh draft that belongs to no folder (`text --new-note`) */
  draft?: boolean;
}

export interface TaskItem {
  text: string;
  done: boolean;
  line: number;
}

export interface NoteMeta {
  path: string;
  rel: string;
  name: string;
  mtime: number;
  tags: string[];
  fields: Record<string, string>;
  tasks: TaskItem[];
}

/**
 * The storage/data surface the app talks to. The desktop build binds this to
 * the Tauri/Rust backend (local filesystem); the mobile PWA build binds it to
 * a Dropbox adapter. `main.ts` only ever touches the re-exported functions at
 * the bottom of this file, so swapping backends never touches the editor.
 *
 * See MOD_API.md and the mobile roadmap in changes.txt.
 */
export interface Backend {
  listTree(root: string): Promise<Entry[]>;
  /** Per-folder manual orders — the `.corkboard` files the corkboard mod
   * writes, as dir path → ordered entry names. The sidebar tree applies them
   * (see sortTree in main.ts). Call after listTree: the Dropbox adapter
   * discovers the files during that listing. */
  folderOrders(root: string): Promise<Record<string, string[]>>;
  /** `encoding` overrides the detected one ("reopen with encoding"). */
  readFile(path: string, encoding?: string): Promise<FileContent>;
  /** Change how `path` is written from the next save on. */
  setFileFormat(path: string, encoding: string | null, eol: string | null): Promise<void>;
  /** Start an empty file for writing that has no home yet; returns its path.
   * Desktop keeps drafts beside the config, the web build in `drafts/`. */
  newDraft(name: string, root: string | null): Promise<string>;
  /** Remove `path` if it is a draft nothing was written in. */
  discardEmptyDraft(path: string): Promise<void>;
  /** Move to an exact path the user picked, replacing what is there. */
  moveFile(from: string, to: string): Promise<void>;
  readImage(path: string): Promise<ImageContent>;
  writeFile(path: string, content: string, expectedMtime: number | null): Promise<WriteResult>;
  statMtime(path: string): Promise<number>;
  createFile(path: string): Promise<void>;
  createDir(path: string): Promise<void>;
  renamePath(from: string, to: string): Promise<void>;
  copyPath(src: string, destDir: string): Promise<string>;
  overwriteBase64(path: string, base64: string): Promise<void>;
  importFile(src: string, destDir: string): Promise<string>;
  writeBase64(destDir: string, name: string, base64: string): Promise<string>;
  trashPath(path: string): Promise<void>;
  readBase64(path: string): Promise<string>;
  writeTextFile(path: string, content: string): Promise<void>;
  copyFile(src: string, dest: string): Promise<void>;
  searchText(root: string, query: string, opts?: SearchOpts): Promise<Hit[]>;
  /**
   * Local version history, so an accidental delete that autosaved is not the
   * end of the note. Desktop keeps its own throttled snapshots outside the
   * notes folder; the web build reads Dropbox's own file revisions, which are
   * strictly better (server-side, and they predate the app).
   *
   * A save keeps the version it overwrites by itself. `snapshotFile` is for
   * text about to be replaced some other way (a reload from disk); it is
   * advisory, and may decline (too soon, unchanged).
   */
  snapshotFile(path: string, content: string): Promise<boolean>;
  listHistory(path: string): Promise<Version[]>;
  readHistory(path: string, ts: number): Promise<string>;
  findBacklinks(root: string, target: string): Promise<Hit[]>;
  openWindow(root: string | null, file: string | null): Promise<void>;
  windowInitParams(): Promise<WindowInit | null>;
  collectNotes(root: string): Promise<NoteMeta[]>;
  renderPreview(text: string): Promise<string>;
  listThemes(): Promise<Theme[]>;
  themesDirPath(): Promise<string>;
  loadConfig(): Promise<Config>;
  saveConfig(config: Config): Promise<void>;
  watchRoot(root: string): Promise<void>;
}

/**
 * Whether single newlines render as <br> (wysiwyg). Config-driven and set by
 * the app (see setSingleLineBreaks), so every render path — preview, SSG, PDF,
 * mods — honours it without threading the flag through each caller.
 */
let singleLineBreaks = false;
export const setSingleLineBreaks = (v: boolean) => {
  singleLineBreaks = v;
  if (!isTauri) void dropbox().then((m) => m.setSingleLineBreaks(v));
};

/** The desktop backend: every call is a Tauri command into the Rust core. */
const tauriBackend: Backend = {
  listTree: (root) => invoke<Entry[]>("list_tree", { root }),
  folderOrders: (root) => invoke<Record<string, string[]>>("folder_orders", { root }),
  readFile: (path, encoding) => invoke<FileContent>("read_file", { path, encoding }),
  setFileFormat: (path, encoding, eol) =>
    invoke<void>("set_file_format", { path, encoding, eol }),
  newDraft: (name) => invoke<string>("new_draft", { name }),
  discardEmptyDraft: (path) => invoke<void>("discard_empty_draft", { path }),
  moveFile: (from, to) => invoke<void>("move_file", { from, to }),
  readImage: (path) => invoke<ImageContent>("read_image", { path }),
  writeFile: (path, content, expectedMtime) =>
    invoke<WriteResult>("write_file", { path, content, expectedMtime }),
  statMtime: (path) => invoke<number>("stat_mtime", { path }),
  createFile: (path) => invoke<void>("create_file", { path }),
  createDir: (path) => invoke<void>("create_dir", { path }),
  renamePath: (from, to) => invoke<void>("rename_path", { from, to }),
  copyPath: (src, destDir) => invoke<string>("copy_path", { src, destDir }),
  overwriteBase64: (path, base64) => invoke<void>("overwrite_base64", { path, base64 }),
  importFile: (src, destDir) => invoke<string>("import_file", { src, destDir }),
  writeBase64: (destDir, name, base64) =>
    invoke<string>("write_base64", { destDir, name, base64 }),
  trashPath: (path) => invoke<void>("trash_path", { path }),
  readBase64: (path) => invoke<string>("read_base64", { path }),
  writeTextFile: (path, content) => invoke<void>("write_text_file", { path, content }),
  copyFile: (src, dest) => invoke<void>("copy_file", { src, dest }),
  searchText: (root, query, opts) => invoke<Hit[]>("search_text", { root, query, opts }),
  snapshotFile: (path, content) => invoke<boolean>("snapshot_file", { path, content }),
  listHistory: (path) => invoke<Version[]>("list_history", { path }),
  readHistory: (path, ts) => invoke<string>("read_history", { path, ts }),
  findBacklinks: (root, target) => invoke<Hit[]>("find_backlinks", { root, target }),
  openWindow: (root, file) => invoke<void>("open_window", { root, file }),
  windowInitParams: () => invoke<WindowInit | null>("window_init_params"),
  collectNotes: (root) => invoke<NoteMeta[]>("collect_notes", { root }),
  renderPreview: (text) => invoke<string>("render_preview", { text, singleLineBreaks }),
  listThemes: () => invoke<Theme[]>("list_themes"),
  themesDirPath: () => invoke<string>("themes_dir_path"),
  loadConfig: () => invoke<Config>("load_config"),
  saveConfig: (config) => invoke<void>("save_config", { config }),
  watchRoot: (root) => invoke<void>("watch_root", { root }),
};

/**
 * The mobile/PWA backend: the Dropbox adapter (src/dropbox/). Loaded lazily
 * via dynamic import so the desktop app never pulls the Dropbox client or
 * the client-side markdown renderer into its startup path. Every Backend
 * method is async, so resolving the module inside each call is transparent.
 */
const dropbox = () => import("./dropbox/backend");
const webBackend = new Proxy({} as Backend, {
  get:
    (_target, method: keyof Backend) =>
    (...args: unknown[]) =>
      dropbox().then((m) =>
        (m.dropboxBackend[method] as (...a: unknown[]) => unknown)(...args),
      ),
});

/** Tauri v2 injects this on the window; its absence means a plain browser. */
export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const backend: Backend = isTauri ? tauriBackend : webBackend;

export const listTree = (root: string) => backend.listTree(root);
export const folderOrders = (root: string) => backend.folderOrders(root);
export const readFile = (path: string, encoding?: string) => backend.readFile(path, encoding);
export const setFileFormat = (path: string, encoding: string | null, eol: string | null) =>
  backend.setFileFormat(path, encoding, eol);
export const newDraft = (name: string, root: string | null) => backend.newDraft(name, root);
export const discardEmptyDraft = (path: string) => backend.discardEmptyDraft(path);
export const moveFile = (from: string, to: string) => backend.moveFile(from, to);
export const readImage = (path: string) => backend.readImage(path);
export const writeFile = (path: string, content: string, expectedMtime: number | null) =>
  backend.writeFile(path, content, expectedMtime);
export const statMtime = (path: string) => backend.statMtime(path);
export const createFile = (path: string) => backend.createFile(path);
export const createDir = (path: string) => backend.createDir(path);
export const renamePath = (from: string, to: string) => backend.renamePath(from, to);
export const copyPath = (src: string, destDir: string) => backend.copyPath(src, destDir);
export const overwriteBase64 = (path: string, base64: string) =>
  backend.overwriteBase64(path, base64);
export const importFile = (src: string, destDir: string) => backend.importFile(src, destDir);
export const writeBase64 = (destDir: string, name: string, base64: string) =>
  backend.writeBase64(destDir, name, base64);
/** Web only: store a pasted image and return its path right away; the upload
 * happens in the background and survives the app being closed. */
export const queueImage = (destDir: string, name: string, blob: Blob): Promise<string> =>
  dropbox().then((m) => m.queueImage(destDir, name, blob));
export const trashPath = (path: string) => backend.trashPath(path);

// generic filesystem primitives for mods (see src/mods/types.ts, MOD_API.md)
export const readBase64 = (path: string) => backend.readBase64(path);
export const writeTextFile = (path: string, content: string) =>
  backend.writeTextFile(path, content);
export const copyFile = (src: string, dest: string) => backend.copyFile(src, dest);
export const searchText = (root: string, query: string, opts?: SearchOpts) =>
  backend.searchText(root, query, opts);
export const findBacklinks = (root: string, target: string) =>
  backend.findBacklinks(root, target);
export const snapshotFile = (path: string, content: string) =>
  backend.snapshotFile(path, content);
export const listHistory = (path: string) => backend.listHistory(path);
export const readHistory = (path: string, ts: number) => backend.readHistory(path, ts);

export const openWindow = (root: string | null, file: string | null) =>
  backend.openWindow(root, file);
export const windowInitParams = () => backend.windowInitParams();

export interface LatexResult {
  ok: boolean;
  pdf_path: string;
  log: string;
}

/** Desktop-only: compiles a .tex file with the system's pdflatex. No web
 * equivalent (no filesystem/process access in the browser), so this bypasses
 * the Backend abstraction rather than needing a no-op on the web side. */
export const compileLatex = (path: string): Promise<LatexResult> =>
  isTauri
    ? invoke<LatexResult>("compile_latex", { path })
    : Promise.reject(new Error("LaTeX compiling needs the desktop app"));

/** Desktop-only: open the user's terminal app in `dir`. */
export const openTerminal = (dir: string, terminal: string) =>
  invoke<void>("open_terminal", { dir, terminal });

/** The sheet a document is laid out on (src-tauri/src/pdf.rs `Page`). */
export interface SheetSpec {
  paper: string;
  /** millimetres, all round */
  margin: number;
  landscape: boolean;
  numbers: "none" | "page" | "total";
}
export interface Printer {
  name: string;
  default: boolean;
}
export type Sides = "one-sided" | "two-sided-long-edge" | "two-sided-short-edge";
export interface PrinterFeatures {
  duplex: boolean;
  /** the printer's own default */
  sides: Sides | "";
  color: boolean;
}
export interface PrintJob {
  printer: string;
  title: string;
  copies: number;
  sides: Sides | "";
  /** "1-3,5", or "" for all */
  pages: string;
  perSide: number;
  gray: boolean;
}

/** Linux desktop only: lay `html` out straight into a PDF file. */
export const exportPdf = (html: string, dest: string, page: SheetSpec) =>
  invoke<void>("export_pdf", { html, dest, page });
/** Linux desktop: the PDF `exportPdf` would write, as bytes (for a preview). */
export const previewPdf = async (html: string, page: SheetSpec) =>
  new Uint8Array(await invoke<ArrayBuffer>("preview_pdf", { html, page }));
/** Linux desktop: send the PDF `exportPdf` would write to a printer. */
export const printPdf = (html: string, page: SheetSpec, job: PrintJob) =>
  invoke<void>("print_pdf", { html, page, job });
/** Linux desktop: the system print dialog for a document. `false` if cancelled. */
export const printHtml = (html: string, page: SheetSpec) =>
  invoke<boolean>("print_html", { html, page });
export const listPrinters = () => invoke<Printer[]>("list_printers");
export const printerFeatures = (name: string) =>
  invoke<PrinterFeatures>("printer_features", { name });

/** Desktop-only: the clipboard's image as base64 PNG, or null when the
 * clipboard holds no image. WebKitGTK's paste events don't reliably carry
 * image data, so the editor falls back to this. On the web the paste event
 * itself is the only clipboard access — resolves null there. */
export const readClipboardImage = (): Promise<string | null> =>
  isTauri ? invoke<string | null>("read_clipboard_image") : Promise.resolve(null);

/** Note metadata (frontmatter, tags, tasks) for dataview query blocks. */
export const collectNotes = (root: string) => backend.collectNotes(root);

/** Markdown → preview HTML (wikilinks/embeds left for the app to resolve). */
export const renderPreview = (text: string) => backend.renderPreview(text);

export const listThemes = () => backend.listThemes();
export const themesDirPath = () => backend.themesDirPath();
export const loadConfig = () => backend.loadConfig();
export const saveConfig = (config: Config) => backend.saveConfig(config);
export const watchRoot = (root: string) => backend.watchRoot(root);
