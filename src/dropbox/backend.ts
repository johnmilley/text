/**
 * The web Backend: every file operation goes to the Dropbox HTTP API.
 * Paths are Dropbox paths ("/Notes/daily/2026-07-07.md"); the app's "root"
 * is a Dropbox folder path. "mtime" is Dropbox's server_modified in epoch
 * seconds — server-assigned, so it is a consistent clock across devices.
 *
 * Conflict safety: reads remember each file's rev; writeFile uploads in
 * "update <rev>" mode, which Dropbox applies atomically — if anything else
 * (1Writer, Drafts, another tab) changed the file since we read it, the
 * upload is rejected and the caller gets `conflict: true`, exactly like the
 * desktop mtime check but enforced server-side.
 *
 * Search/backlinks/dataview run client-side over a rev-keyed content cache:
 * one recursive folder listing tells us which files changed; only those are
 * re-downloaded.
 */

import type {
  Backend,
  Config,
  Entry,
  FileContent,
  Hit,
  ImageContent,
  NoteMeta,
  Theme,
  WindowInit,
  WriteResult,
} from "../api";
import * as dbx from "./client";
import * as store from "./store";
import { decode, encode, type Format, UTF8 } from "./encoding";
import { loadConfigLocal, saveConfigLocal } from "./config";
import { isMdName, parseNote } from "./notemeta";
import { renderPreview, setSingleLineBreaks } from "./render";
import { bundledThemes } from "./themes";

export { setSingleLineBreaks };
export * as auth from "./auth";

const SEARCH_MAX_BYTES = 4 * 1024 * 1024;
const NOTE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_RESULTS = 500;

// same visibility rules as the desktop tree (src-tauri/src/files.rs)
const TEXT_EXTENSIONS = new Set([
  "md", "markdown", "mdown", "txt", "text", "json", "yaml", "yml", "toml", "ini", "cfg",
  "conf", "csv", "tsv", "log", "tex", "bib", "org", "rst", "adoc", "html", "htm", "css",
  "js", "ts", "jsx", "tsx", "py", "rs", "sh", "bash", "zsh", "fish", "c", "h", "cpp",
  "hpp", "go", "rb", "lua", "sql", "xml", "svg", "env", "gitignore", "fountain",
]);
const MEDIA_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "tiff", "tif", // images
  "mp3", "wav", "ogg", "oga", "m4a", "flac", "opus", "aac", "weba", // audio
  "mp4", "m4v", "webm", "mov", "mkv", "ogv", // video
  "pdf",
]);

const extOf = (name: string): string | null => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : null;
};
// no byte-sniffing over HTTP: unknown extensions stay out of the web tree
const isTextName = (name: string): boolean => {
  const ext = extOf(name);
  return ext === null || TEXT_EXTENSIONS.has(ext);
};
const isVisibleFile = (name: string): boolean =>
  isTextName(name) || MEDIA_EXTENSIONS.has(extOf(name) ?? "");

/** "" for the Dropbox root, otherwise "/x/y" with no trailing slash. */
const norm = (p: string): string => {
  const s = p.trim().replace(/\/+$/, "");
  if (s === "" || s === "/") return "";
  return s.startsWith("/") ? s : `/${s}`;
};
const joinPath = (dir: string, name: string): string => `${norm(dir)}/${name}`;
const baseName = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const parentOf = (p: string): string => p.slice(0, p.lastIndexOf("/"));
const relTo = (root: string, path: string): string =>
  path.slice(norm(root).length).replace(/^\//, "");
const hasHiddenSegment = (rel: string): boolean =>
  rel.split("/").some((s) => s.startsWith("."));

// ------------------------------------------------------- rev/content cache

/** path_lower → last seen rev+mtime, so autosaves skip a metadata roundtrip. */
const revCache = new Map<string, { rev: string; mtime: number }>();

/** path_lower → how the file is stored, so uploads put it back that way. */
const formats = new Map<string, Format>();

/** Encode `text` the way `path` is stored. Text that has outgrown its old
 * encoding moves to UTF-8, and `convertedFrom` says what it was. */
function encodeFor(path: string, text: string): { body: BodyInit; convertedFrom: string | null } {
  const key = path.toLowerCase();
  const format = formats.get(key) ?? UTF8;
  const bytes = encode(text, format);
  if (bytes) return { body: bytes as BodyInit, convertedFrom: null };
  formats.set(key, { ...format, encoding: "UTF-8" });
  return { body: encode(text, formats.get(key)!)! as BodyInit, convertedFrom: format.encoding };
}

interface CachedText {
  rev: string;
  text: string;
  mtime: number;
  path: string; // display path
  size: number;
}
/** path_lower → downloaded content, reused until the rev changes. */
const contentCache = new Map<string, CachedText>();

function remember(meta: dbx.FileMetadata, text?: string): void {
  const mtime = dbx.mtimeOf(meta);
  revCache.set(meta.path_lower, { rev: meta.rev, mtime });
  if (text !== undefined && isTextName(meta.name)) {
    const row = {
      rev: meta.rev,
      text,
      mtime,
      path: meta.path_display,
      size: meta.size,
    };
    contentCache.set(meta.path_lower, row);
    void store.putFile({ pathLower: meta.path_lower, ...row });
  }
}

function forget(pathLower: string): void {
  // a rename/delete invalidates the path and everything under it
  const prefix = `${pathLower}/`;
  for (const map of [revCache, contentCache]) {
    for (const key of map.keys()) {
      if (key === pathLower || key.startsWith(prefix)) map.delete(key);
    }
  }
  void store.deletePrefix(pathLower);
}

const isFileMeta = (m: dbx.EntryMetadata | null): m is dbx.FileMetadata & { ".tag": "file" } =>
  m !== null && m[".tag"] !== "folder";

const cacheable = (rootN: string, e: dbx.DeltaMetadata): e is dbx.FileMetadata & { ".tag": "file" } =>
  e[".tag"] === "file" &&
  isTextName(e.name) &&
  e.size <= SEARCH_MAX_BYTES &&
  !hasHiddenSegment(relTo(rootN, e.path_display));

let hydrated: Promise<void> | null = null;
/** Load the persisted cache into memory once per session. */
const hydrate = (): Promise<void> =>
  (hydrated ??= store.loadAllFiles().then((rows) => {
    for (const r of rows) {
      if (!contentCache.has(r.pathLower)) {
        contentCache.set(r.pathLower, {
          rev: r.rev,
          text: r.text,
          mtime: r.mtime,
          path: r.path,
          size: r.size,
        });
      }
    }
  }));

async function downloadStale(files: (dbx.FileMetadata & { ".tag": "file" })[]): Promise<void> {
  const stale = files.filter((f) => contentCache.get(f.path_lower)?.rev !== f.rev);
  let next = 0;
  const worker = async () => {
    while (next < stale.length) {
      const f = stale[next++];
      const { resp, meta } = await dbx.download(f.path_lower);
      const { text, format } = decode(await resp.arrayBuffer());
      formats.set(meta.path_lower, format);
      remember(meta, text);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, stale.length) }, worker));
}

/**
 * Make the content cache current for every text file under root and return
 * them. Persisted rows (IndexedDB) survive reloads, and a saved list_folder
 * cursor turns "list the whole vault" into "what changed since last time" —
 * so after the first full sync, a search costs one delta call and only
 * changed files are re-downloaded.
 */
async function ensureTexts(root: string): Promise<CachedText[]> {
  const rootN = norm(root);
  await hydrate();

  const cursor = await store.getCursor(rootN.toLowerCase());
  let synced = false;
  if (cursor) {
    try {
      const delta = await dbx.listFolderContinue(cursor);
      for (const e of delta.entries) {
        if (e[".tag"] === "deleted") {
          contentCache.delete(e.path_lower);
          revCache.delete(e.path_lower);
          void store.deletePrefix(e.path_lower);
        }
      }
      await downloadStale(delta.entries.filter((e) => cacheable(rootN, e)));
      await store.setCursor(rootN.toLowerCase(), delta.cursor);
      synced = true;
    } catch {
      await store.clearCursor(rootN.toLowerCase()); // expired/invalid → full list
    }
  }
  if (!synced) {
    const { entries, cursor: fresh } = await dbx.listFolderFull(rootN, true);
    const wanted = entries.filter((e) => cacheable(rootN, e));
    // drop rows for files that no longer exist under this root
    const live = new Set(wanted.map((f) => f.path_lower));
    const prefix = `${rootN.toLowerCase()}/`;
    for (const key of contentCache.keys()) {
      if (key.startsWith(prefix) && !live.has(key)) {
        contentCache.delete(key);
        void store.deleteFile(key);
      }
    }
    await downloadStale(wanted);
    await store.setCursor(rootN.toLowerCase(), fresh);
  }

  const prefix = `${rootN.toLowerCase()}/`;
  const out: CachedText[] = [];
  for (const [key, row] of contentCache) {
    if (key.startsWith(prefix)) out.push(row);
  }
  return out;
}

// ---------------------------------------------------------------- backend

async function writeFile(
  path: string,
  content: string,
  expectedMtime: number | null,
): Promise<WriteResult> {
  const p = norm(path);
  const { body, convertedFrom } = encodeFor(p, content);
  let mode: dbx.UploadMode;
  const known = revCache.get(p.toLowerCase());
  if (expectedMtime === null) {
    mode = "overwrite";
  } else if (known && known.mtime === expectedMtime) {
    mode = { ".tag": "update", update: known.rev }; // atomic server-side check
  } else {
    const meta = await dbx.getMetadataOrNull(p);
    if (!isFileMeta(meta)) {
      mode = "add"; // deleted (or never existed) underneath us: (re)create
    } else if (dbx.mtimeOf(meta) !== expectedMtime) {
      return { mtime: dbx.mtimeOf(meta), conflict: true, converted_from: null };
    } else {
      mode = { ".tag": "update", update: meta.rev };
    }
  }
  try {
    const done = await dbx.upload(p, body, mode);
    remember(done, content);
    return { mtime: dbx.mtimeOf(done), conflict: false, converted_from: convertedFrom };
  } catch (e) {
    if (e instanceof dbx.DropboxError && dbx.hasTag(e.error, "conflict")) {
      const now = await dbx.getMetadataOrNull(p);
      return {
        mtime: isFileMeta(now) ? dbx.mtimeOf(now) : 0,
        conflict: true,
        converted_from: null,
      };
    }
    throw e;
  }
}

// --------------------------------------------------------- folder orders

/** `.corkboard` file metas seen by the last listTree, keyed by root. */
const corkMetas = new Map<string, (dbx.FileMetadata & { ".tag": "file" })[]>();
/** path_lower → parsed order, reused until the file's rev changes. */
const corkCache = new Map<string, { rev: string; order: string[] }>();

/**
 * Per-folder manual orders (the corkboard mod's `.corkboard` files), dir
 * path → ordered names. Piggybacks on listTree — the recursive listing
 * already reports every `.corkboard` — so only files whose rev changed are
 * downloaded. Call after listTree (refreshTree in main.ts does).
 */
async function folderOrders(root: string): Promise<Record<string, string[]>> {
  const rootN = norm(root);
  const out: Record<string, string[]> = {};
  for (const m of corkMetas.get(rootN.toLowerCase()) ?? []) {
    let hit = corkCache.get(m.path_lower);
    if (!hit || hit.rev !== m.rev) {
      hit = { rev: m.rev, order: [] };
      try {
        const parsed: unknown = JSON.parse(await (await dbx.download(m.path_lower)).resp.text());
        const names = (parsed as { order?: unknown }).order;
        if (Array.isArray(names)) {
          hit.order = names.filter((n): n is string => typeof n === "string");
        }
      } catch {
        // unreadable/malformed — treat as no order
      }
      corkCache.set(m.path_lower, hit);
    }
    if (hit.order.length) {
      // key by the same strings the tree uses: the root as passed in, or a
      // subfolder's path_display
      const parentLower = parentOf(m.path_lower);
      out[parentLower === rootN.toLowerCase() ? rootN : parentOf(m.path_display)] = hit.order;
    }
  }
  return out;
}

async function listTree(root: string): Promise<Entry[]> {
  const rootN = norm(root);
  const entries = await dbx.listFolderAll(rootN, true);
  // remember the corkboard order files (hidden, so filtered out below) that
  // sit in *visible* folders — folderOrders reads them
  corkMetas.set(
    rootN.toLowerCase(),
    entries.filter(
      (e): e is dbx.FileMetadata & { ".tag": "file" } =>
        e[".tag"] === "file" &&
        e.name === ".corkboard" &&
        !hasHiddenSegment(relTo(rootN, parentOf(e.path_display))),
    ),
  );
  const dirs = new Map<string, Entry>();
  const top: Entry = { name: "", path: rootN, is_dir: true, mtime: 0, children: [] };
  dirs.set(rootN.toLowerCase(), top);
  // a recursive list_folder of "/x" includes "/x" itself — that's `top`,
  // not a child; keeping it would shadow top in the map and orphan the tree
  const visible = entries.filter(
    (e) =>
      e.path_lower !== rootN.toLowerCase() &&
      !hasHiddenSegment(relTo(rootN, e.path_display)),
  );
  for (const e of visible) {
    if (e[".tag"] === "folder") {
      dirs.set(e.path_lower, {
        name: e.name,
        path: e.path_display,
        is_dir: true,
        mtime: 0,
        children: [],
      });
    }
  }
  for (const e of visible) {
    const parent = dirs.get(parentOf(e.path_lower) || rootN.toLowerCase());
    if (!parent) continue; // parent under a hidden dir
    if (e[".tag"] === "folder") {
      parent.children!.push(dirs.get(e.path_lower)!);
    } else if (isVisibleFile(e.name)) {
      remember(e as dbx.FileMetadata);
      parent.children!.push({
        name: e.name,
        path: e.path_display,
        is_dir: false,
        mtime: dbx.mtimeOf(e as dbx.FileMetadata),
        children: null,
      });
    }
  }
  const sortTree = (list: Entry[]): Entry[] => {
    const key = (x: Entry) => x.name.toLowerCase();
    const dirsFirst = [
      ...list.filter((e) => e.is_dir).sort((a, b) => key(a).localeCompare(key(b))),
      ...list.filter((e) => !e.is_dir).sort((a, b) => key(a).localeCompare(key(b))),
    ];
    for (const d of dirsFirst) if (d.children) d.children = sortTree(d.children);
    return dirsFirst;
  };
  return sortTree(top.children!);
}

const b64FromBytes = (buf: ArrayBuffer): string => {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
};

const bytesFromB64 = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

/** `"<path>@<unix seconds>"` → Dropbox rev, filled in by listHistory so
 * readHistory can fetch the right revision. */
const revsByTs = new Map<string, string>();

export const dropboxBackend: Backend = {
  listTree,
  folderOrders,
  writeFile,

  readFile: async (path, encoding) => {
    const { resp, meta } = await dbx.download(norm(path));
    const { text: content, format } = decode(await resp.arrayBuffer(), encoding);
    formats.set(norm(path).toLowerCase(), format);
    remember(meta, content);
    return { content, mtime: dbx.mtimeOf(meta), ...format } satisfies FileContent;
  },

  setFileFormat: async (path, encoding, eol) => {
    const key = norm(path).toLowerCase();
    const was = formats.get(key) ?? UTF8;
    formats.set(key, {
      encoding: encoding ?? was.encoding,
      eol: (eol as Format["eol"] | null) ?? was.eol,
    });
  },

  newDraft: async (name, root) => {
    const dir = `${norm(root ?? "")}/drafts`;
    const meta = await dbx.upload(`${dir}/${name}`, "", "add", true);
    remember(meta, "");
    return meta.path_display;
  },

  discardEmptyDraft: async (path) => {
    const meta = await dbx.getMetadataOrNull(norm(path));
    if (!isFileMeta(meta) || meta.size > 0) return;
    await dropboxBackend.trashPath(path);
  },

  // Dropbox has no overwriting move; the save dialog never offers one here
  moveFile: (from, to) => dropboxBackend.renamePath(from, to),

  readImage: async (path) => {
    const { resp, meta } = await dbx.download(norm(path));
    remember(meta);
    return {
      base64: b64FromBytes(await resp.arrayBuffer()),
      mtime: dbx.mtimeOf(meta),
    } satisfies ImageContent;
  },

  statMtime: async (path) => {
    const meta = await dbx.getMetadata(norm(path));
    if (!isFileMeta(meta)) throw new Error(`${path} is a folder`);
    return dbx.mtimeOf(meta);
  },

  createFile: async (path) => {
    try {
      remember(await dbx.upload(norm(path), "", "add"), "");
    } catch (e) {
      if (e instanceof dbx.DropboxError && dbx.hasTag(e.error, "conflict")) {
        throw new Error(`${path} already exists`);
      }
      throw e;
    }
  },

  createDir: async (path) => {
    try {
      await dbx.rpc("files/create_folder_v2", { path: norm(path), autorename: false });
    } catch (e) {
      // mkdir -p semantics: an existing folder is fine
      if (e instanceof dbx.DropboxError && dbx.hasTag(e.error, "conflict")) return;
      throw e;
    }
  },

  renamePath: async (from, to) => {
    await dbx.rpc("files/move_v2", {
      from_path: norm(from),
      to_path: norm(to),
      autorename: false,
    });
    const was = formats.get(norm(from).toLowerCase());
    if (was) formats.set(norm(to).toLowerCase(), was);
    forget(norm(from).toLowerCase());
  },

  copyPath: async (src, destDir) => {
    const res = await dbx.rpc<{ metadata: dbx.EntryMetadata }>("files/copy_v2", {
      from_path: norm(src),
      to_path: joinPath(destDir, baseName(norm(src))),
      autorename: true,
    });
    return res.metadata.path_display;
  },

  overwriteBase64: async (path, base64) => {
    remember(await dbx.upload(norm(path), bytesFromB64(base64), "overwrite"));
  },

  importFile: () => {
    // takes a local filesystem path — meaningless in a browser
    throw new Error("importFile is desktop-only");
  },

  writeBase64: async (destDir, name, base64) => {
    const meta = await dbx.upload(joinPath(destDir, name), bytesFromB64(base64), "add", true);
    remember(meta);
    return meta.path_display;
  },

  trashPath: async (path) => {
    // delete_v2 goes to Dropbox's trash — recoverable for 30 days, like the
    // desktop's native trash
    await dbx.rpc("files/delete_v2", { path: norm(path) });
    forget(norm(path).toLowerCase());
  },

  readBase64: async (path) => {
    const { resp, meta } = await dbx.download(norm(path));
    remember(meta);
    return b64FromBytes(await resp.arrayBuffer());
  },

  writeTextFile: async (path, content) => {
    remember(await dbx.upload(norm(path), encodeFor(norm(path), content).body, "overwrite"), content);
  },

  copyFile: async (src, dest) => {
    // desktop fs::copy overwrites; Dropbox copy won't, so clear the way first
    try {
      await dbx.rpc("files/delete_v2", { path: norm(dest) });
    } catch (e) {
      if (!(e instanceof dbx.DropboxError && dbx.hasTag(e.error, "not_found"))) throw e;
    }
    await dbx.rpc("files/copy_v2", {
      from_path: norm(src),
      to_path: norm(dest),
      autorename: false,
    });
  },

  searchText: async (root, query, opts) => {
    if (!query.trim()) return [];
    // smartcase: case-insensitive unless the query has an uppercase letter,
    // or the caller asked for case sensitivity outright
    const ci = !opts?.case_sensitive && !/\p{Lu}/u.test(query);
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let body = opts?.regex ? query : escaped;
    if (opts?.whole_word) body = `\\b(?:${body})\\b`;
    let re: RegExp;
    try {
      re = new RegExp(body, ci ? "gui" : "gu");
    } catch {
      // a half-typed regex is normal during an incremental search
      throw new Error("bad pattern");
    }
    const hits: Hit[] = [];
    for (const file of await ensureTexts(root)) {
      const lines = file.text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        // one row per line carrying every match on it
        const matches: [number, number][] = [];
        re.lastIndex = 0;
        for (const m of lines[i].matchAll(re)) {
          if (m.index >= 400) break;
          matches.push([m.index, Math.min(m.index + m[0].length, 400)]);
          if (m[0].length === 0) break; // an empty match would never advance
        }
        if (!matches.length) continue;
        hits.push({ path: file.path, line: i + 1, text: lines[i].slice(0, 400), matches });
        if (hits.length >= MAX_RESULTS) return hits;
      }
    }
    return hits;
  },

  /**
   * Version history from Dropbox's own file revisions — no snapshots of our
   * own to write, prune, or sync. `snapshotFile` is therefore a no-op that
   * reports "nothing recorded": every save already becomes a revision.
   */
  snapshotFile: async () => false,

  listHistory: async (path) => {
    try {
      const res = await dbx.rpc<{ entries: { rev: string; server_modified: string; size: number }[] }>(
        "files/list_revisions",
        { path: norm(path), mode: "path", limit: 40 },
      );
      // ts doubles as the rev handle: readHistory looks the rev back up, so
      // the Backend interface stays a plain number for both builds
      return res.entries.map((e) => {
        const ts = Math.floor(Date.parse(e.server_modified) / 1000);
        revsByTs.set(`${path}@${ts}`, e.rev);
        return { ts, bytes: e.size };
      });
    } catch {
      return []; // a file with no revisions yet, or no permission
    }
  },

  readHistory: async (path, ts) => {
    const rev = revsByTs.get(`${path}@${ts}`);
    if (!rev) throw new Error("that version is no longer listed");
    const { resp } = await dbx.download(`rev:${rev}`);
    return decode(await resp.arrayBuffer()).text;
  },

  findBacklinks: async (root, target) => {
    if (!target.trim()) return [];
    const escaped = target.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`\\[\\[${escaped}\\s*([|#][^\\]]*)?\\]\\]`, "i");
    const hits: Hit[] = [];
    for (const file of await ensureTexts(root)) {
      const lines = file.text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const m = pattern.exec(lines[i]);
        if (!m) continue;
        hits.push({
          path: file.path,
          line: i + 1,
          text: lines[i].slice(0, 400),
          matches: [[m.index, Math.min(m.index + m[0].length, 400)]],
        });
        if (hits.length >= MAX_RESULTS) return hits;
      }
    }
    return hits;
  },

  collectNotes: async (root) => {
    const out: NoteMeta[] = [];
    for (const file of await ensureTexts(root)) {
      const name = baseName(file.path);
      if (!isMdName(name) || file.size > NOTE_MAX_BYTES) continue;
      const { fields, tags, tasks } = parseNote(file.text);
      out.push({
        path: file.path,
        rel: relTo(root, file.path),
        name: name.replace(/\.[^.]*$/, ""),
        mtime: file.mtime,
        tags,
        fields,
        tasks,
      });
    }
    return out;
  },

  openWindow: async (root, file) => {
    const url = new URL(location.origin + location.pathname);
    if (root) url.searchParams.set("root", root);
    if (file) url.searchParams.set("file", file);
    window.open(url.toString(), "_blank");
  },

  windowInitParams: async (): Promise<WindowInit | null> => {
    const params = new URLSearchParams(location.search);
    const root = params.get("root");
    const file = params.get("file");
    return root || file ? { root, file } : null;
  },

  renderPreview: async (text) => renderPreview(text),

  listThemes: async (): Promise<Theme[]> => bundledThemes(),
  themesDirPath: async () => "", // no themes folder on the web — bundled only

  loadConfig: async (): Promise<Config> => loadConfigLocal(),
  saveConfig: async (config) => saveConfigLocal(config),

  watchRoot: async () => {
    // no push notifications over HTTP; the rev checks in ensureTexts and
    // writeFile keep us consistent. (Phase 3 could poll list_folder cursors.)
  },
};
