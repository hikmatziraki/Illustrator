/**
 * Local autosave in IndexedDB (Phase 1 crash recovery).
 * Everything stays in the browser — no server involved. Failures are
 * swallowed (private mode / quota / older Safari) so the editor keeps
 * working in-memory.
 */

const DB_NAME = "vector-studio";
const DOCS = "docs";
const FILES = "files";
const META = "meta";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES, { keyPath: "id" });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<void> | void) {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      Promise.resolve(fn(tx.objectStore(store))).catch(reject);
    });
  } catch {
    /* ignore — autosave must never break editing */
  } finally {
    db.close();
  }
}

export interface SavedDocRecord {
  id: string;
  docJson: string;
  fileName: string;
  savedAt: number;
}

/** Persist one document (+ its source file when available). */
export async function saveDocRecord(id: string, docJson: string, file: Blob | null, fileName: string): Promise<void> {
  const rec: SavedDocRecord = { id, docJson, fileName, savedAt: Date.now() };
  await withStore(DOCS, "readwrite", async (s) => { await promisify(s.put(rec)); });
  if (file) {
    try {
      await withStore(FILES, "readwrite", async (s) => { await promisify(s.put({ id, blob: file })); });
    } catch { /* blob store is best-effort */ }
  }
}

export async function deleteDocRecord(id: string): Promise<void> {
  await withStore(DOCS, "readwrite", async (s) => { await promisify(s.delete(id)); });
  await withStore(FILES, "readwrite", async (s) => { await promisify(s.delete(id)); });
}

export async function saveMetaValue(key: string, value: unknown): Promise<void> {
  await withStore(META, "readwrite", async (s) => { await promisify(s.put({ key, value })); });
}

export interface LoadedAutosave {
  docs: { record: SavedDocRecord; file: File | null }[];
  meta: Map<string, unknown>;
}

/** Load every autosaved document (+ source files) and meta values. */
export async function loadAutosave(): Promise<LoadedAutosave> {
  const docs: { record: SavedDocRecord; file: File | null }[] = [];
  const meta = new Map<string, unknown>();
  const db = await openDb();
  if (!db) return { docs, meta };
  try {
    const recs = await promisify(db.transaction(DOCS, "readonly").objectStore(DOCS).getAll()) as SavedDocRecord[];
    const metas = await promisify(db.transaction(META, "readonly").objectStore(META).getAll()) as { key: string; value: unknown }[];
    for (const m of metas) meta.set(m.key, m.value);
    for (const rec of recs.sort((a, b) => a.savedAt - b.savedAt)) {
      let file: File | null = null;
      try {
        const got = await promisify(db.transaction(FILES, "readonly").objectStore(FILES).get(rec.id)) as { blob: Blob } | undefined;
        if (got?.blob) file = new File([got.blob], rec.fileName || "image.png", { type: got.blob.type || "image/png" });
      } catch { /* file optional */ }
      docs.push({ record: rec, file });
    }
  } catch {
    /* corrupted autosave: start clean rather than crash */
  } finally {
    db.close();
  }
  return { docs, meta };
}
