/**
 * What is in a notes folder, kept locally so the UI never waits for Dropbox
 * to say so. One recursive list_folder fills it; after that a saved cursor
 * asks only "what changed since", and our own uploads, renames and deletes
 * are applied straight away. It is persisted, so a relaunch draws the tree
 * from disk and catches up in the background.
 *
 * Only a cache: file contents are guarded by revs (see writeFile), never by
 * this listing being up to date.
 */

import * as dbx from "./client";
import * as store from "./store";

export type FileRow = dbx.FileMetadata & { ".tag": "file" };
export type Row = FileRow | dbx.FolderMetadata;

export interface Listing {
  /** as the app writes it, "" for the Dropbox root */
  root: string;
  prefix: string; // "<root lowercased>/"
  rows: Map<string, Row>; // by path_lower
  cursor: string | null;
  loaded: Promise<void>;
  syncing: Promise<string[]> | null;
  syncedAt: number;
  saveTimer?: number;
}

const listings = new Map<string, Listing>();

/** The backend keeps its rev and content caches in step through these. */
let onFile: (row: FileRow) => void = () => {};
let onGone: (pathLower: string) => void = () => {};
export function bind(file: typeof onFile, gone: typeof onGone): void {
  onFile = file;
  onGone = gone;
}

const parentOf = (p: string): string => p.slice(0, p.lastIndexOf("/"));

/** Hidden files and folders stay out, except the corkboard's order files. */
function wanted(l: Listing, e: { path_lower: string }): boolean {
  if (!e.path_lower.startsWith(l.prefix)) return false; // the root itself
  const segs = e.path_lower.slice(l.prefix.length).split("/");
  const name = segs.pop()!;
  return !segs.some((s) => s.startsWith(".")) && (!name.startsWith(".") || name === ".corkboard");
}

/** Drop the response fields nothing here reads; thousands of rows add up. */
const slim = (e: dbx.EntryMetadata): Row => {
  const { name, path_display, path_lower } = e;
  if (e[".tag"] === "folder") return { ".tag": "folder", name, path_display, path_lower };
  const { rev, size, server_modified } = e;
  return { ".tag": "file", name, path_display, path_lower, rev, size, server_modified };
};

export function open(root: string): Listing {
  const key = root.toLowerCase();
  let l = listings.get(key);
  if (!l) {
    const fresh: Listing = {
      root,
      prefix: `${key}/`,
      rows: new Map(),
      cursor: null,
      loaded: Promise.resolve(),
      syncing: null,
      syncedAt: 0,
    };
    fresh.loaded = store.getListing(key).then((saved) => {
      if (!saved) return;
      fresh.cursor = saved.cursor;
      for (const row of saved.rows) {
        if (fresh.rows.has(row.path_lower)) continue; // written while loading
        fresh.rows.set(row.path_lower, row);
        if (row[".tag"] === "file") onFile(row);
      }
    });
    listings.set(key, (l = fresh));
  }
  return l;
}

/** The open listing that covers `pathLower`, if any. */
export const covering = (pathLower: string): Listing | undefined =>
  [...listings.values()].find((l) => pathLower.startsWith(l.prefix));

export const allLoaded = (): Promise<unknown> =>
  Promise.all([...listings.values()].map((l) => l.loaded));

function persist(l: Listing): void {
  window.clearTimeout(l.saveTimer);
  l.saveTimer = window.setTimeout(() => {
    if (l.cursor) {
      void store.setListing(l.root.toLowerCase(), { cursor: l.cursor, rows: [...l.rows.values()] });
    }
  }, 300);
}

// ------------------------------------------------------------ our own edits

/** When each path was last changed from here. A server answer that was asked
 * for before that moment has nothing newer to say about the path. */
let clock = 0;
const touched = new Map<string, number>();
export const touch = (pathLower: string): void => void touched.set(pathLower, ++clock);

function touchedSince(pathLower: string, asked: number): boolean {
  for (let p = pathLower; p; p = parentOf(p)) {
    if ((touched.get(p) ?? 0) > asked) return true;
  }
  return false;
}

/** Record a file or folder we just wrote, and any folder that made. */
export function put(entry: dbx.EntryMetadata): void {
  touch(entry.path_lower);
  for (const l of listings.values()) {
    if (!wanted(l, entry)) continue;
    l.rows.set(entry.path_lower, slim(entry));
    let lower = parentOf(entry.path_lower);
    let display = parentOf(entry.path_display);
    while (lower.startsWith(l.prefix) && !l.rows.has(lower)) {
      const name = display.slice(display.lastIndexOf("/") + 1);
      l.rows.set(lower, { ".tag": "folder", name, path_display: display, path_lower: lower });
      lower = parentOf(lower);
      display = parentOf(display);
    }
    persist(l);
  }
}

/** Remove a path and everything under it; returns the files that went. */
function drop(l: Listing, pathLower: string): FileRow[] {
  const gone: FileRow[] = [];
  const under = `${pathLower}/`;
  for (const [key, row] of l.rows) {
    if (key !== pathLower && !key.startsWith(under)) continue;
    l.rows.delete(key);
    if (row[".tag"] === "file") gone.push(row);
  }
  return gone;
}

export function remove(pathLower: string): void {
  touch(pathLower);
  for (const l of listings.values()) if (drop(l, pathLower).length || l.cursor) persist(l);
}

/** A rename or move. `to` is the new top entry as Dropbox reported it. */
export function move(fromLower: string, to: dbx.EntryMetadata): void {
  const inside: Row[] = [];
  for (const l of listings.values()) {
    for (const [key, row] of l.rows) if (key.startsWith(`${fromLower}/`)) inside.push(row);
  }
  remove(fromLower);
  put(to);
  for (const row of inside) {
    const moved = {
      ...row,
      path_lower: to.path_lower + row.path_lower.slice(fromLower.length),
      path_display: to.path_display + row.path_display.slice(fromLower.length),
    };
    put(moved);
    if (moved[".tag"] === "file") onFile(moved);
  }
}

// ----------------------------------------------------------------- syncing

const FRESH_MS = 2000;

/**
 * Catch up with Dropbox. Resolves to the paths of files other devices
 * changed, added or removed. Calls that come close together share one request.
 */
export function sync(l: Listing): Promise<string[]> {
  if (l.syncing) return l.syncing;
  if (l.cursor && Date.now() - l.syncedAt < FRESH_MS) return Promise.resolve([]);
  const run = l.loaded
    .then(() => pull(l))
    .finally(() => {
      l.syncing = null;
    });
  return (l.syncing = run);
}

async function pull(l: Listing): Promise<string[]> {
  const asked = clock;
  let entries: dbx.DeltaMetadata[] | null = null;
  let cursor = "";
  if (l.cursor) {
    try {
      ({ entries, cursor } = await dbx.listFolderContinue(l.cursor));
    } catch (e) {
      // an expired or rejected cursor means a full listing; being offline or
      // rate-limited doesn't
      if (!(e instanceof dbx.DropboxError) || (e.status !== 409 && e.status !== 400)) throw e;
    }
  }
  const changed: string[] = [];
  if (!entries) {
    const full = await dbx.listFolderFull(l.root, true);
    ({ entries, cursor } = full);
    const live = new Set(full.entries.map((e) => e.path_lower));
    for (const [key, row] of [...l.rows]) {
      if (live.has(key) || touchedSince(key, asked)) continue;
      l.rows.delete(key);
      if (row[".tag"] !== "file") continue;
      changed.push(row.path_display);
      onGone(key);
    }
  }
  for (const e of entries) {
    if (touchedSince(e.path_lower, asked)) continue;
    if (e[".tag"] === "deleted") {
      for (const row of drop(l, e.path_lower)) {
        changed.push(row.path_display);
        onGone(row.path_lower);
      }
      continue;
    }
    if (!wanted(l, e)) continue;
    const was = l.rows.get(e.path_lower);
    const row = slim(e);
    l.rows.set(e.path_lower, row);
    if (row[".tag"] === "file") {
      onFile(row);
      if (was?.[".tag"] !== "file" || was.rev !== row.rev) changed.push(row.path_display);
    } else if (!was) {
      changed.push(row.path_display);
    }
  }
  l.cursor = cursor;
  l.syncedAt = Date.now();
  persist(l);
  return changed;
}
