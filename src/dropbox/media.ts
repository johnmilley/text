/**
 * Pictures on the phone: kept once downloaded, and shown the moment they are
 * pasted.
 *
 * - Downloaded images sit in Cache Storage under their Dropbox rev. A rev
 *   never changes meaning, so a hit is always right.
 * - Pasted images go into an outbox (IndexedDB) and upload in the background.
 *   iOS suspends the app at will; whatever didn't make it is sent the next
 *   time the app is open and online.
 */

import * as dbx from "./client";

// ------------------------------------------------------------- downloaded

const CACHE = "text-media-v1";
const KEEP = 150; // images
const MAX_BYTES = 25 * 1024 * 1024;

const keyFor = (rev: string): string => new URL(`media/${rev}`, location.href).href;

export async function cached(rev: string): Promise<ArrayBuffer | null> {
  try {
    const hit = await (await caches.open(CACHE)).match(keyFor(rev));
    return hit ? await hit.arrayBuffer() : null;
  } catch {
    return null; // no Cache Storage (private browsing, plain http)
  }
}

export async function keep(rev: string, bytes: ArrayBuffer): Promise<void> {
  if (bytes.byteLength > MAX_BYTES) return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(keyFor(rev), new Response(bytes));
    const keys = await cache.keys(); // oldest first
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) await cache.delete(old);
  } catch {
    // full or unavailable: it just downloads again
  }
}

// ----------------------------------------------------------------- outbox

export interface Pending {
  path: string;
  bytes: ArrayBuffer;
  added: number; // ms
}

const pending = new Map<string, Pending>(); // by path_lower
export const waiting = (): Iterable<Pending> => pending.values();
export const find = (pathLower: string): Pending | undefined => pending.get(pathLower);

// a database of its own: adding a store to the notes cache would need a
// version upgrade, which another open tab can block
let dbp: Promise<IDBDatabase | null> | null = null;
const db = (): Promise<IDBDatabase | null> =>
  (dbp ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open("text-dropbox-outbox", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("uploads", { keyPath: "path" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const t = d.transaction("uploads", mode);
      const req = fn(t.objectStore("uploads"));
      t.oncomplete = () => resolve(req.result);
      t.onerror = t.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let restored: Promise<void> | null = null;
/** Pick up what an earlier session left unsent. */
export const restore = (): Promise<void> =>
  (restored ??= tx("readonly", (s) => s.getAll() as IDBRequest<Pending[]>).then((rows) => {
    for (const row of rows ?? []) {
      const key = row.path.toLowerCase();
      if (!pending.has(key)) pending.set(key, row);
    }
  }));

export async function add(path: string, bytes: ArrayBuffer): Promise<void> {
  const row = { path, bytes, added: Date.now() };
  pending.set(path.toLowerCase(), row);
  await tx("readwrite", (s) => s.put(row));
}

export async function discard(pathLower: string): Promise<void> {
  const row = pending.get(pathLower);
  if (!row) return;
  pending.delete(pathLower);
  await tx("readwrite", (s) => s.delete(row.path));
}

let sending: Promise<void> | null = null;
let retryTimer: number | undefined;

/**
 * Send everything waiting, one at a time. `done` runs for each file that
 * lands. Never rejects: what fails stays in the outbox. `refused` hears about
 * a failure that retrying won't fix (Dropbox is full, no permission).
 */
export function flush(
  done: (meta: dbx.FileMetadata) => void,
  refused: (path: string, why: string) => void,
): Promise<void> {
  return (sending ??= (async () => {
    await restore();
    const tried = new Set<string>();
    for (;;) {
      const next = [...pending].find(([key]) => !tried.has(key));
      if (!next) return;
      const [key, row] = next;
      tried.add(key);
      try {
        // "add" with the same bytes twice is not a conflict, so a retry after
        // a lost response doesn't leave a second copy
        const meta = await dbx.upload(row.path, row.bytes, "add", true);
        await keep(meta.rev, row.bytes);
        done(meta);
        await discard(key);
      } catch (e) {
        if (e instanceof dbx.DropboxError && e.status < 500 && e.status !== 429) {
          refused(row.path, e.message);
          continue;
        }
        window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => void flush(done, refused), 20_000);
        return;
      }
    }
  })().finally(() => {
    sending = null;
  }));
}
