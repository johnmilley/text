/**
 * IndexedDB persistence for the Dropbox content cache: downloaded note text
 * keyed by path (rev-stamped) plus the folder listing and its list_folder
 * cursor per root. Reloads then start from disk and ask Dropbox only for what
 * changed since the cursor — instead of re-downloading the vault. Everything degrades to
 * memory-only when IndexedDB is unavailable (private browsing).
 */

const DB = "text-dropbox";
const FILES = "files"; // pathLower → CachedRow
const KV = "kv"; // "tree:<root>" → SavedListing

import type { Format } from "./encoding";
import type { Row } from "./listing";

export interface CachedRow {
  pathLower: string;
  rev: string;
  text: string;
  mtime: number;
  path: string; // display path
  size: number;
  /** missing on rows written before 1.0 */
  format?: Format;
}

export interface SavedListing {
  cursor: string;
  rows: Row[];
}

let dbp: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  dbp ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(FILES, { keyPath: "pathLower" });
        req.result.createObjectStore(KV);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
}

/** Run `fn` in a transaction; swallow failures (cache only, never truth). */
async function tx(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => void,
): Promise<void> {
  const d = await db();
  if (!d) return;
  await new Promise<void>((resolve) => {
    try {
      const t = d.transaction(store, mode);
      fn(t.objectStore(store));
      t.oncomplete = () => resolve();
      t.onerror = () => resolve();
      t.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadAllFiles(): Promise<CachedRow[]> {
  const d = await db();
  if (!d) return [];
  return new Promise((resolve) => {
    try {
      const req = d.transaction(FILES, "readonly").objectStore(FILES).getAll();
      req.onsuccess = () => resolve(req.result as CachedRow[]);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export const putFile = (row: CachedRow): Promise<void> =>
  tx(FILES, "readwrite", (s) => s.put(row));

export const deleteFile = (pathLower: string): Promise<void> =>
  tx(FILES, "readwrite", (s) => s.delete(pathLower));

/** Delete a path and everything under it (rename/trash of a folder). */
export const deletePrefix = (pathLower: string): Promise<void> =>
  tx(FILES, "readwrite", (s) => {
    s.delete(pathLower);
    // IDBKeyRange over "<p>/" … "<p>/￿" catches every descendant
    s.delete(IDBKeyRange.bound(`${pathLower}/`, `${pathLower}/￿`));
  });

async function get<T>(store: string, key: string): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const req = d.transaction(store, "readonly").objectStore(store).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export const getFile = (pathLower: string): Promise<CachedRow | null> => get(FILES, pathLower);

export const getListing = (root: string): Promise<SavedListing | null> => get(KV, `tree:${root}`);

export const setListing = (root: string, listing: SavedListing): Promise<void> =>
  tx(KV, "readwrite", (s) => s.put(listing, `tree:${root}`));
