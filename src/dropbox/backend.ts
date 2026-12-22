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
 * Nothing the user taps waits for the network when it can be helped: the tree
 * comes from a local listing (listing.ts), notes and images from rev-keyed
 * caches, and Dropbox is asked in the background whether any of it moved on.
 * When it did, a FS_CHANGED event goes out and the app reacts exactly as the
 * desktop does to its file watcher.
 *
 * Search/backlinks/dataview run client-side over the same content cache; only
 * files whose rev changed are re-downloaded.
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
import { FS_CHANGED, UPLOAD_REFUSED } from "./events";
import * as dbx from "./client";
import * as listing from "./listing";
import * as media from "./media";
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

type CachedText = Omit<store.CachedRow, "pathLower">;
/** path_lower → downloaded content, reused until the rev changes. */
const contentCache = new Map<string, CachedText>();

/** path_lower → rev of notes opened from the cache and not yet confirmed. */
const unconfirmed = new Map<string, string>();

/** Note what we now know about a file, with its text when we have that. */
function remember(meta: dbx.FileMetadata, text?: string): void {
  const mtime = dbx.mtimeOf(meta);
  revCache.set(meta.path_lower, { rev: meta.rev, mtime });
  listing.put({ ...meta, ".tag": "file" });
  if (text !== undefined && isTextName(meta.name)) {
    unconfirmed.delete(meta.path_lower);
    const row = {
      rev: meta.rev,
      text,
      mtime,
      path: meta.path_display,
      size: meta.size,
      format: formats.get(meta.path_lower) ?? UTF8,
    };
    contentCache.set(meta.path_lower, row);
    void store.putFile({ pathLower: meta.path_lower, ...row });
  }
}

/** Drop the cached copy of a path and everything under it. */
function forget(pathLower: string): void {
  const prefix = `${pathLower}/`;
  for (const map of [revCache, contentCache, unconfirmed]) {
    for (const key of map.keys()) {
      if (key === pathLower || key.startsWith(prefix)) map.delete(key);
    }
  }
  void store.deletePrefix(pathLower);
}

listing.bind(
  (row) => void revCache.set(row.path_lower, { rev: row.rev, mtime: dbx.mtimeOf(row) }),
  forget,
);

const isFileMeta = (m: dbx.EntryMetadata | null): m is dbx.FileMetadata & { ".tag": "file" } =>
  m !== null && m[".tag"] !== "folder";

/** Tell the app about files that changed on Dropbox (see platform.ts). */
function announce(paths: string[]): void {
  if (paths.length) window.dispatchEvent(new CustomEvent(FS_CHANGED, { detail: paths }));
}

/** Catch the listing up and announce what other devices did. */
async function catchUp(l: listing.Listing): Promise<void> {
  const changed = new Set(await listing.sync(l));
  for (const [key, rev] of unconfirmed) {
    if (!key.startsWith(l.prefix)) continue;
    unconfirmed.delete(key);
    const row = l.rows.get(key);
    if (row?.[".tag"] === "file" && row.rev !== rev) changed.add(row.path_display);
  }
  announce([...changed]);
}

/** A cached answer was just given for `path`: check it behind the scenes. */
function confirm(path: string): void {
  const key = path.toLowerCase();
  const l = listing.covering(key);
  const check = async () => {
    if (l) return catchUp(l);
    const known = revCache.get(key)?.rev;
    const meta = await dbx.getMetadataOrNull(path);
    if (revCache.get(key)?.rev !== known) return; // saved in the meantime
    if (isFileMeta(meta)) {
      unconfirmed.delete(key);
      if (meta.rev === known) return;
      remember(meta);
    } else forget(key);
    announce([path]);
  };
  check().catch(() => {}); // offline: the cached copy is what there is
}

/** The cached text of a file, unless it is known to have changed since. */
async function cachedText(key: string): Promise<CachedText | null> {
  const row = contentCache.get(key) ?? (await store.getFile(key));
  if (!row?.format) return null; // how it is stored must be known to save it
  const known = revCache.get(key);
  return !known || known.rev === row.rev ? row : null;
}

let hydrated: Promise<void> | null = null;
/** Load the persisted cache into memory once per session. */
const hydrate = (): Promise<void> =>
  (hydrated ??= store.loadAllFiles().then((rows) => {
    for (const { pathLower, ...row } of rows) {
      if (!contentCache.has(pathLower)) contentCache.set(pathLower, row);
    }
  }));

async function downloadStale(files: listing.FileRow[]): Promise<void> {
  const stale = files.filter((f) => contentCache.get(f.path_lower)?.rev !== f.rev);
  let next = 0;
  const worker = async () => {
    while (next < stale.length) {
      const f = stale[next++];
      const { resp, meta } = await dbx.download(f.path_lower);
      const buf = await resp.arrayBuffer();
      // saved from here while it was downloading: ours is newer
      if (contentCache.get(f.path_lower)?.rev === revCache.get(f.path_lower)?.rev) continue;
      const { text, format } = decode(buf);
      formats.set(meta.path_lower, format);
      remember(meta, text);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, stale.length) }, worker));
}

/** The current text of every searchable file under root. */
async function ensureTexts(root: string): Promise<CachedText[]> {
  const l = listing.open(norm(root));
  await Promise.all([l.loaded, hydrate()]);
  const offline = (e: unknown) => {
    // without a connection, search what is on the device
    if (!l.cursor || !(e instanceof TypeError)) throw e;
  };
  await catchUp(l).catch(offline);
  for (const key of contentCache.keys()) {
    if (key.startsWith(l.prefix) && !l.rows.has(key)) {
      contentCache.delete(key);
      void store.deleteFile(key);
    }
  }
  const files = [...l.rows.values()].filter(
    (e): e is listing.FileRow =>
      e[".tag"] === "file" &&
      isTextName(e.name) &&
      e.size <= SEARCH_MAX_BYTES &&
      !e.name.startsWith("."),
  );
  await downloadStale(files).catch(offline);
  return files.flatMap((f) => contentCache.get(f.path_lower) ?? []);
}

// ---------------------------------------------------------------- backend

async function writeFile(
  path: string,
  content: string,
  expectedMtime: number | null,
): Promise<WriteResult> {
  const p = norm(path);
  listing.touch(p.toLowerCase()); // a sync that overlaps this must not see it as foreign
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
      remember(meta); // so "reload from disk" fetches theirs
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
      if (isFileMeta(now)) remember(now); // so "reload from disk" fetches theirs
      else forget(p.toLowerCase());
      return {
        mtime: isFileMeta(now) ? dbx.mtimeOf(now) : 0,
        conflict: true,
        converted_from: null,
      };
    }
    // it may have arrived even though the answer didn't: trust nothing local
    revCache.delete(p.toLowerCase());
    contentCache.delete(p.toLowerCase());
    void store.deleteFile(p.toLowerCase());
    throw e;
  }
}

// --------------------------------------------------------- folder orders

/**
 * Per-folder manual orders (the corkboard mod's `.corkboard` files), dir
 * path → ordered names. The listing carries every `.corkboard`, so only ones
 * whose rev changed are downloaded.
 */
async function folderOrders(root: string): Promise<Record<string, string[]>> {
  const l = listing.open(norm(root));
  await l.loaded;
  const out: Record<string, string[]> = {};
  const read = async (m: listing.Row) => {
    if (m[".tag"] !== "file" || m.name !== ".corkboard") return;
    try {
      let text = (await cachedText(m.path_lower))?.text;
      if (text === undefined) {
        const { resp, meta } = await dbx.download(m.path_lower);
        text = await resp.text();
        remember(meta, text);
      }
      const names = (JSON.parse(text) as { order?: unknown }).order;
      const order = Array.isArray(names)
        ? names.filter((n): n is string => typeof n === "string")
        : [];
      // key by the same strings the tree uses: the root as passed in, or a
      // subfolder's path_display
      const top = `${parentOf(m.path_lower)}/` === l.prefix;
      if (order.length) out[top ? norm(root) : parentOf(m.path_display)] = order;
    } catch {
      // unreadable/malformed — treat as no order
    }
  };
  await Promise.all([...l.rows.values()].map(read));
  return out;
}

/** Show a pasted image in the tree, folder and all, before it is uploaded. */
function addPending(rows: Map<string, listing.Row>, prefix: string, p: media.Pending): void {
  let path = p.path;
  let lower = path.toLowerCase();
  if (!lower.startsWith(prefix) || rows.has(lower)) return;
  rows.set(lower, {
    ".tag": "file",
    name: baseName(path),
    path_display: path,
    path_lower: lower,
    rev: "",
    size: p.bytes.byteLength,
    server_modified: new Date(p.added).toISOString(),
  });
  while ((lower = parentOf(lower)).startsWith(prefix) && !rows.has(lower)) {
    path = parentOf(path);
    rows.set(lower, {
      ".tag": "folder",
      name: baseName(path),
      path_display: path,
      path_lower: lower,
    });
  }
}

/** The tree as last known, at once; what changed since follows as an event.
 * Only a folder never seen before has to be waited for. */
async function listTree(root: string): Promise<Entry[]> {
  const rootN = norm(root);
  const l = listing.open(rootN);
  await Promise.all([l.loaded, media.restore()]);
  if (l.cursor) void catchUp(l).catch(() => {});
  else await catchUp(l);

  const rows = new Map(l.rows);
  for (const p of media.waiting()) addPending(rows, l.prefix, p);

  const dirs = new Map<string, Entry>();
  const top: Entry = { name: "", path: rootN, is_dir: true, mtime: 0, children: [] };
  dirs.set(rootN.toLowerCase(), top);
  for (const e of rows.values()) {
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
  for (const e of rows.values()) {
    const parent = dirs.get(parentOf(e.path_lower));
    if (!parent || e.name.startsWith(".")) continue;
    if (e[".tag"] === "folder") {
      parent.children!.push(dirs.get(e.path_lower)!);
    } else if (isVisibleFile(e.name)) {
      parent.children!.push({
        name: e.name,
        path: e.path_display,
        is_dir: false,
        mtime: dbx.mtimeOf(e),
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

/** Upload pasted images that are still waiting. */
const sendPending = (): Promise<void> =>
  media.flush(
    (meta) => remember(meta),
    (path, why) =>
      window.dispatchEvent(new CustomEvent(UPLOAD_REFUSED, { detail: { path, why } })),
  );

/** Before a file operation Dropbox has to know about the files involved. */
async function settlePending(path: string): Promise<void> {
  const key = norm(path).toLowerCase();
  const involved = () =>
    [...media.waiting()].some((p) => `${p.path.toLowerCase()}/`.startsWith(`${key}/`));
  if (involved()) await sendPending();
  if (involved()) throw new Error("an image here is still waiting to upload");
}

/** An image's bytes: from the outbox, the cache, or Dropbox. */
async function readBytes(path: string): Promise<{ bytes: ArrayBuffer; mtime: number }> {
  const p = norm(path);
  const key = p.toLowerCase();
  await Promise.all([listing.allLoaded(), media.restore()]);
  const unsent = media.find(key);
  if (unsent) return { bytes: unsent.bytes, mtime: Math.floor(unsent.added / 1000) };
  const known = revCache.get(key);
  const hit = known && (await media.cached(known.rev));
  if (hit) return { bytes: hit, mtime: known.mtime };
  const { resp, meta } = await dbx.download(p);
  const bytes = await resp.arrayBuffer();
  remember(meta);
  void media.keep(meta.rev, bytes);
  return { bytes, mtime: dbx.mtimeOf(meta) };
}

/** Pasted image: usable at once, uploaded in the background. */
export async function queueImage(destDir: string, name: string, blob: Blob): Promise<string> {
  const path = joinPath(destDir, name);
  await media.add(path, await blob.arrayBuffer());
  void sendPending();
  return path;
}

let watched: string | null = null;

export const dropboxBackend: Backend = {
  listTree,
  folderOrders,
  writeFile,

  readFile: async (path, encoding) => {
    const key = norm(path).toLowerCase();
    // a chosen encoding needs the bytes; otherwise the cached text will do
    const hit = encoding ? null : await cachedText(key);
    if (hit) {
      contentCache.set(key, hit);
      revCache.set(key, { rev: hit.rev, mtime: hit.mtime });
      formats.set(key, hit.format!);
      unconfirmed.set(key, hit.rev);
      confirm(norm(path));
      return { content: hit.text, mtime: hit.mtime, ...hit.format! } satisfies FileContent;
    }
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
    const { bytes, mtime } = await readBytes(path);
    return { base64: b64FromBytes(bytes), mtime } satisfies ImageContent;
  },

  statMtime: async (path) => {
    const p = norm(path);
    const unsent = media.find(p.toLowerCase());
    if (unsent) return Math.floor(unsent.added / 1000);
    const known = revCache.get(p.toLowerCase());
    if (known) {
      confirm(p);
      return known.mtime;
    }
    const meta = await dbx.getMetadata(p);
    if (!isFileMeta(meta)) throw new Error(`${path} is a folder`);
    return dbx.mtimeOf(meta);
  },

  createFile: async (path) => {
    const key = norm(path).toLowerCase();
    if (listing.covering(key)?.rows.has(key)) throw new Error(`${path} already exists`);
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
    const key = norm(path).toLowerCase();
    if (listing.covering(key)?.rows.get(key)?.[".tag"] === "folder") return;
    try {
      const { metadata } = await dbx.rpc<{ metadata: dbx.FolderMetadata }>(
        "files/create_folder_v2",
        { path: norm(path), autorename: false },
      );
      listing.put({ ...metadata, ".tag": "folder" });
    } catch (e) {
      // mkdir -p semantics: an existing folder is fine
      if (e instanceof dbx.DropboxError && dbx.hasTag(e.error, "conflict")) return;
      throw e;
    }
  },

  renamePath: async (from, to) => {
    await settlePending(from);
    const { metadata } = await dbx.rpc<{ metadata: dbx.EntryMetadata }>("files/move_v2", {
      from_path: norm(from),
      to_path: norm(to),
      autorename: false,
    });
    const was = formats.get(norm(from).toLowerCase());
    if (was) formats.set(norm(to).toLowerCase(), was);
    forget(norm(from).toLowerCase());
    if (metadata[".tag"] === "file") remember(metadata);
    listing.move(norm(from).toLowerCase(), metadata);
  },

  copyPath: async (src, destDir) => {
    await settlePending(src);
    const res = await dbx.rpc<{ metadata: dbx.EntryMetadata }>("files/copy_v2", {
      from_path: norm(src),
      to_path: joinPath(destDir, baseName(norm(src))),
      autorename: true,
    });
    if (isFileMeta(res.metadata)) remember(res.metadata);
    else listing.put(res.metadata); // what is inside arrives with the next sync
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
    const key = norm(path).toLowerCase();
    if (media.find(key)) {
      await sendPending();
      if (media.find(key)) return media.discard(key); // never reached Dropbox
    } else await settlePending(path);
    await dbx.rpc("files/delete_v2", { path: norm(path) });
    forget(key);
    listing.remove(key);
  },

  readBase64: async (path) => b64FromBytes((await readBytes(path)).bytes),

  writeTextFile: async (path, content) => {
    listing.touch(norm(path).toLowerCase());
    remember(await dbx.upload(norm(path), encodeFor(norm(path), content).body, "overwrite"), content);
  },

  copyFile: async (src, dest) => {
    await settlePending(src);
    // desktop fs::copy overwrites; Dropbox copy won't, so clear the way first
    try {
      await dbx.rpc("files/delete_v2", { path: norm(dest) });
    } catch (e) {
      if (!(e instanceof dbx.DropboxError && dbx.hasTag(e.error, "not_found"))) throw e;
    }
    forget(norm(dest).toLowerCase());
    const { metadata } = await dbx.rpc<{ metadata: dbx.EntryMetadata }>("files/copy_v2", {
      from_path: norm(src),
      to_path: norm(dest),
      autorename: false,
    });
    if (isFileMeta(metadata)) remember(metadata);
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

  // Dropbox can't push to a web page, so look whenever the user comes back to
  // the app; opening a note or switching tabs checks as well (see confirm).
  watchRoot: async (root) => {
    const first = watched === null;
    watched = norm(root);
    void sendPending();
    if (!first) return;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      void catchUp(listing.open(watched!)).catch(() => {});
      void sendPending();
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
  },
};
