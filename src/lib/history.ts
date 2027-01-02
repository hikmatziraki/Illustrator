/**
 * Per-document undo/redo history. Entries contain both sides of a transaction,
 * so switching documents never changes another document's history.
 */

export interface HistoryState<T> {
  value: T;
  selection?: string[];
  settings?: unknown;
}

export interface HistoryEntry<T> {
  id: string;
  itemId: string;
  label: string;
  time: number;
  before: HistoryState<T>;
  after: HistoryState<T>;
}

export interface HistoryResult<T> {
  entry: HistoryEntry<T>;
  state: HistoryState<T>;
  direction: "undo" | "redo" | "jump";
}

export interface HistoryOptions {
  maxEntries?: number;
  maxBytes?: number;
  coalesceKey?: string;
  coalesceWindowMs?: number;
  now?: () => number;
  id?: () => string;
}

const cloneValue = <T,>(value: T): T => {
  if (value === null || typeof value !== "object") return value;
  try { return structuredClone(value); } catch { return value; }
};

const cloneState = <T,>(state: HistoryState<T>): HistoryState<T> => ({
  ...state,
  value: cloneValue(state.value),
  selection: state.selection ? [...state.selection] : undefined,
  settings: state.settings && typeof state.settings === "object" ? cloneValue(state.settings) : state.settings,
});

/** A bounded history with optional transaction coalescing. */
export class DocumentHistory<T> {
  private readonly past = new Map<string, HistoryEntry<T>[]>();
  private readonly future = new Map<string, HistoryEntry<T>[]>();
  private readonly current = new Map<string, HistoryState<T>>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly coalesceWindowMs: number;
  private readonly now: () => number;
  private readonly id: () => string;
  private lastCoalesce = new Map<string, { key: string; time: number }>();
  private sequence = 0;

  constructor(options: HistoryOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 100);
    this.maxBytes = Math.max(1024, options.maxBytes ?? 8 * 1024 * 1024);
    this.coalesceWindowMs = Math.max(0, options.coalesceWindowMs ?? 0);
    this.now = options.now ?? Date.now;
    this.id = options.id ?? (() => `h${++this.sequence}-${this.now().toString(36)}`);
  }

  record(itemId: string, label: string, before: HistoryState<T>, after: HistoryState<T>, coalesceKey?: string): HistoryEntry<T> {
    const time = this.now();
    const previous = this.lastCoalesce.get(itemId);
    const stack = this.past.get(itemId) ?? [];
    const shouldCoalesce = !!coalesceKey && this.coalesceWindowMs > 0 && previous?.key === coalesceKey && time - previous.time <= this.coalesceWindowMs && stack.length > 0;
    const entry: HistoryEntry<T> = shouldCoalesce
      ? { ...stack[stack.length - 1], after: cloneState(after), time }
      : { id: this.id(), itemId, label, time, before: cloneState(before), after: cloneState(after) };
    if (shouldCoalesce) stack[stack.length - 1] = entry;
    else stack.push(entry);
    this.trim(itemId, stack);
    this.past.set(itemId, stack);
    this.future.set(itemId, []);
    this.current.set(itemId, cloneState(after));
    this.lastCoalesce.set(itemId, coalesceKey ? { key: coalesceKey, time } : { key: "", time: 0 });
    return entry;
  }

  /** Replace the completed side of an asynchronous transaction (for example,
   * a crop edit whose worker trace finishes after the pointer release). */
  updateAfter(itemId: string, entryId: string, state: HistoryState<T>) {
    const update = (entries: HistoryEntry<T>[]) => entries.map((entry) =>
      entry.id === entryId ? { ...entry, after: cloneState(state) } : entry);
    this.past.set(itemId, update(this.past.get(itemId) ?? []));
    this.future.set(itemId, update(this.future.get(itemId) ?? []));
    this.current.set(itemId, cloneState(state));
  }
  setCurrent(itemId: string, state: HistoryState<T>) { this.current.set(itemId, cloneState(state)); }
  getCurrent(itemId: string): HistoryState<T> | undefined {
    const state = this.current.get(itemId);
    return state ? cloneState(state) : undefined;
  }

  undo(itemId: string): HistoryResult<T> | null {
    const stack = this.past.get(itemId) ?? [];
    const entry = stack.pop();
    if (!entry) return null;
    const future = this.future.get(itemId) ?? [];
    future.push(entry);
    this.future.set(itemId, future);
    this.past.set(itemId, stack);
    this.current.set(itemId, cloneState(entry.before));
    this.lastCoalesce.delete(itemId);
    return { entry, state: cloneState(entry.before), direction: "undo" };
  }

  redo(itemId: string): HistoryResult<T> | null {
    const stack = this.future.get(itemId) ?? [];
    const entry = stack.pop();
    if (!entry) return null;
    const past = this.past.get(itemId) ?? [];
    past.push(entry);
    this.past.set(itemId, past);
    this.future.set(itemId, stack);
    this.current.set(itemId, cloneState(entry.after));
    this.lastCoalesce.delete(itemId);
    return { entry, state: cloneState(entry.after), direction: "redo" };
  }

  /** Jump to a visible past entry. Returns the state before that transaction. */
  jump(itemId: string, index: number): HistoryResult<T> | null {
    const stack = this.past.get(itemId) ?? [];
    if (index < 0 || index >= stack.length) return null;
    const target = stack[index];
    const removed = stack.splice(index);
    const future = [...removed.slice(1).reverse(), target, ...(this.future.get(itemId) ?? [])];
    this.past.set(itemId, stack);
    this.future.set(itemId, future);
    this.current.set(itemId, cloneState(target.before));
    this.lastCoalesce.delete(itemId);
    return { entry: target, state: cloneState(target.before), direction: "jump" };
  }

  entries(itemId: string): HistoryEntry<T>[] { return [...(this.past.get(itemId) ?? [])]; }
  canUndo(itemId: string): boolean { return (this.past.get(itemId)?.length ?? 0) > 0; }
  canRedo(itemId: string): boolean { return (this.future.get(itemId)?.length ?? 0) > 0; }
  clear(itemId?: string) {
    if (itemId) { this.past.delete(itemId); this.future.delete(itemId); this.current.delete(itemId); this.lastCoalesce.delete(itemId); }
    else { this.past.clear(); this.future.clear(); this.current.clear(); this.lastCoalesce.clear(); }
  }

  private trim(itemId: string, stack: HistoryEntry<T>[]) {
    while (stack.length > this.maxEntries || (stack.length > 1 && this.bytes(stack) > this.maxBytes)) stack.shift();
  }
  private bytes(stack: HistoryEntry<T>[]): number {
    // JSON byte estimation is deliberately conservative and does not affect
    // history semantics; large documents are bounded even when counts are low.
    try { return JSON.stringify(stack).length; } catch { return Number.MAX_SAFE_INTEGER; }
  }
}
