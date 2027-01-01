/** Local-first IndexedDB persistence with explicit recovery errors. */
import { parseDoc } from "./doc";

const DB_NAME = "vector-studio";
const DB_VERSION = 2;
const DOCS = "docs";
const FILES = "files";
const META = "meta";
const BACKUPS = "backups";

export type StorageIssueCode = "unavailable" | "quota" | "corrupt" | "interrupted";
export interface StorageIssue { code: StorageIssueCode; message: string; id?: string }
export class LocalStorageError extends Error {
  constructor(public readonly code: StorageIssueCode, message: string, public readonly id?: string) {
    super(message); this.name = "LocalStorageError";
  }
}

function asStorageError(error: unknown, id?: string): LocalStorageError {
  if (error instanceof LocalStorageError) return error;
  const name = error instanceof DOMException ? error.name : (error as { name?: string })?.name;
  if (name === "QuotaExceededError") return new LocalStorageError("quota", "Browser storage is full. Export a backup and free space.", id);
  if (name === "AbortError") return new LocalStorageError("interrupted", "The storage operation was interrupted. Your previous saved data was retained.", id);
  return new LocalStorageError("unavailable", error instanceof Error ? error.message : "Local browser storage is unavailable.", id);
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES, { keyPath: "id" });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "key" });
        if (!db.objectStoreNames.contains(BACKUPS)) db.createObjectStore(BACKUPS, { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(asStorageError(req.error));
      req.onblocked = () => reject(new LocalStorageError("interrupted", "Another tab is upgrading local storage. Close other Vector Studio tabs and retry."));
    } catch (error) { reject(asStorageError(error)); }
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new DOMException("Transaction aborted", "AbortError"));
  });
  // A request can fail before its caller awaits this promise. Mark the
  // rejection as observed without changing the promise callers still receive.
  done.catch(() => { /* the operation's caller reports the storage error */ });
  return done;
}

async function withStores(names: string[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => Promise<void>): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(names, mode);
    const done = transactionDone(tx);
    try { await fn(tx); await done; }
    catch (error) {
      try { tx.abort(); } catch { /* already completed/aborted */ }
      // Always observe the completion promise. Otherwise an abort caused by
      // a request failure can become an unhandled rejection and hide the
      // original quota/interruption error from the caller.
      try { await done; } catch { /* preserve the original operation error */ }
      throw asStorageError(error);
    }
  } finally { db.close(); }
}

export interface SavedDocRecord {
  id: string;
  docJson: string;
  fileName: string;
  savedAt: number;
}

/** Persist one document and its optional source atomically. */
export async function saveDocRecord(id: string, docJson: string, file: Blob | null, fileName: string, backup = false): Promise<void> {
  // Validate before writing so a corrupt in-memory document cannot replace a
  // good autosave.
  if (!parseDoc(docJson)) throw new LocalStorageError("corrupt", "Refusing to save an invalid document.", id);
  const rec: SavedDocRecord = { id, docJson, fileName, savedAt: Date.now() };
  const stores = backup ? [DOCS, FILES, BACKUPS] : [DOCS, FILES];
  await withStores(stores, "readwrite", async (tx) => {
    const previous = backup ? await request(tx.objectStore(DOCS).get(id)) as SavedDocRecord | undefined : undefined;
    if (backup && previous) {
      tx.objectStore(BACKUPS).put({
        key: `${id}:${previous.savedAt}`, id, docJson: previous.docJson,
        fileName: previous.fileName, savedAt: previous.savedAt,
      });
    }
    tx.objectStore(DOCS).put(rec);
    if (file) tx.objectStore(FILES).put({ id, blob: file });
    else tx.objectStore(FILES).delete(id);
    // Requests are intentionally issued before awaiting transaction completion.
    await Promise.resolve();
  });
}

export async function deleteDocRecord(id: string): Promise<void> {
  await withStores([DOCS, FILES], "readwrite", async (tx) => {
    tx.objectStore(DOCS).delete(id);
    tx.objectStore(FILES).delete(id);
    await Promise.resolve();
  });
}

export async function saveMetaValue(key: string, value: unknown): Promise<void> {
  await withStores([META], "readwrite", async (tx) => {
    tx.objectStore(META).put({ key, value });
    await Promise.resolve();
  });
}

export interface LoadedAutosave {
  docs: { record: SavedDocRecord; file: File | null }[];
  meta: Map<string, unknown>;
  issues: StorageIssue[];
}

/** Load valid autosaves and report corrupt records instead of hiding them. */
export async function loadAutosave(): Promise<LoadedAutosave> {
  const docs: LoadedAutosave["docs"] = [];
  const meta = new Map<string, unknown>();
  const issues: StorageIssue[] = [];
  let db: IDBDatabase;
  try { db = await openDb(); }
  catch (error) {
    const issue = asStorageError(error);
    issues.push({ code: issue.code, message: issue.message });
    return { docs, meta, issues };
  }
  try {
    const tx = db.transaction([DOCS, FILES, META], "readonly");
    const done = transactionDone(tx);
    const [records, files, metas] = await Promise.all([
      request(tx.objectStore(DOCS).getAll()) as Promise<SavedDocRecord[]>,
      request(tx.objectStore(FILES).getAll()) as Promise<{ id: string; blob: Blob }[]>,
      request(tx.objectStore(META).getAll()) as Promise<{ key: string; value: unknown }[]>,
    ]);
    await done;
    const fileById = new Map(files.map((file) => [file.id, file.blob]));
    for (const record of records.sort((a, b) => a.savedAt - b.savedAt)) {
      if (!record || typeof record.id !== "string" || typeof record.docJson !== "string" || !parseDoc(record.docJson)) {
        issues.push({ code: "corrupt", id: record?.id, message: `Saved document ${record?.id ?? "unknown"} is corrupt and was not restored.` });
        continue;
      }
      const blob = fileById.get(record.id);
      const file = blob ? new File([blob], record.fileName || "image.png", { type: blob.type || "image/png" }) : null;
      docs.push({ record, file });
    }
    for (const item of metas) if (item && typeof item.key === "string") meta.set(item.key, item.value);
  } catch (error) {
    const issue = asStorageError(error);
    issues.push({ code: issue.code, message: issue.message });
  } finally { db.close(); }
  return { docs, meta, issues };
}

export interface BackupRecord extends SavedDocRecord { key: string }

/** List retained manual-save backups, newest first. */
export async function listBackups(id: string): Promise<BackupRecord[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(BACKUPS, "readonly");
    const done = transactionDone(tx);
    const records = await request(tx.objectStore(BACKUPS).getAll()) as BackupRecord[];
    await done;
    return records.filter((record) => record.id === id).sort((a, b) => b.savedAt - a.savedAt);
  } finally { db.close(); }
}
