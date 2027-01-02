"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { TopBar, StatusBar, Modal, type Tool, type PanelTab } from "../src/components/chrome";
import Artboard, { type ArtboardHandle } from "../src/components/Artboard";
import { TracePanel, LayersPanel, ExportPanel, QueueBar, PropertiesPanel, AlignPanel, ArtboardsPanel, HistoryPanel, type ExportPanelOptions } from "../src/components/panels";
import { AppearancePanel } from "../src/components/appearance-panels";
import { TypographyPanel } from "../src/components/typography-panel";
import { DocumentSetupDialog, type DocumentSetupConfig } from "../src/components/document-setup";
import {
  ContextBar, DocumentTabs, ToolRail, PanelRail, MobileHeader, MobileMenu,
} from "../src/components/workspace";
import { IconPanels, IconX } from "../src/components/icons";
import { dictionaries, isRtl, type Lang } from "../src/lib/i18n";
import { artboardLongSide, defaultTraceSettings, normalizeTraceSettings } from "../src/lib/presets";
import { computeImagePlacement } from "../src/lib/trace";
import { buildSvg, artboardBackgroundLayer, countAnchors, splitSubpaths, translatePathD, slicePathByLine, pathContainsPoint, pathBBox, isBackgroundLayer, backgroundPathKeys, normalizeColor, reverseSubpathD } from "../src/lib/svg";
import type { SelfieSegmentation as SelfieSegmentationCtor } from "@mediapipe/selfie_segmentation";
import {
  docFromResult, blankDoc, docToView, cloneDoc, serializeDoc, parseDoc, docPathCount,
  deletePaths, movePaths, transformDocPaths, duplicatePaths, replacePaths, recolorPaths,
  setPathsLocked, setPathsVisible, updateLayer, moveLayer, arrangePaths, alignPaths,
  distributePaths, pathsBBox, activeArtboard, addArtboard, duplicateArtboard,
  deleteArtboard, addGuide, moveGuide, deleteGuide, findPath, presetSizePx,
  ARTBOARD_PRESETS, addLayer, deleteLayer, duplicateLayer,
  updatePathStyles, replacePathD, replacePathGeometry, insertPath, setTextStyle, updateTextStyle, buildIsolatedDoc, commitIsolatedDoc,
  createGradient, updateGradient, applyGradient, updateSourceImagePlacement,
  type Doc, type DocArtboard, type DocPath, type GroupNode, type AlignMode, type ArrangeMode, type DrawStyle, type PathStylePatch, type GradientDraft, type SourceImagePlacement,
} from "../src/lib/doc";
import {
  rotateMatrix, scaleMatrix, translateMatrix, simplifyAnchorsD, straightenD, anchorList,
} from "../src/lib/path-edit";
import { LocalStorageError, loadAutosave, saveDocRecord, deleteDocRecord, saveMetaValue, type StorageIssue } from "../src/lib/idb";
import { buildEps } from "../src/lib/eps";
import { duplicateArtboardContent, groupPaths, ungroupPaths, viewForArtboard } from "../src/lib/scene";
import { DocumentHistory, type HistoryState } from "../src/lib/history";
import { importSvgDocument } from "../src/lib/svg-import";
import { identityMatrix, multiplyMatrix } from "../src/lib/geometry";
import type { ColorLayer, PathMeta, QueueItem, TextStyle, TraceSettings, WorkerOut } from "../src/lib/types";
import { loadTextFont, outlineText, validateTextStyle } from "../src/lib/typography";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 64 * 1024 * 1024;
const ACCEPTED = ["image/png", "image/jpeg", "image/webp"];
let uidCounter = 0;
const uid = () => `${Date.now().toString(36)}-${(uidCounter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const keyOf = (li: number, pi: number) => `${li}.${pi}`;
const parseKey = (k: string) => { const [li, pi] = k.split(".").map(Number); return { li, pi }; };
function alignedMetaOf(item: QueueItem): PathMeta[][] {
  if (!item.result) return [];
  return item.result.layers.map((l, li) => l.paths.map((_, pi) => item.pathMeta?.[li]?.[pi] ?? { group: null }));
}

function sanitizeName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[^\w\- ]+/g, "_").trim() || "artwork";
}

function layersBounds(layers: ColorLayer[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const layer of layers) {
    if (!layer.visible) continue;
    for (const d of layer.paths) {
      const box = pathBBox(d);
      if (!box) continue;
      minX = Math.min(minX, box.minX); minY = Math.min(minY, box.minY);
      maxX = Math.max(maxX, box.maxX); maxY = Math.max(maxY, box.maxY);
    }
  }
  return Number.isFinite(minX) && maxX > minX && maxY > minY
    ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
}

function storageErrorText(error: unknown): string {
  if (error instanceof LocalStorageError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function recoveryText(issues: StorageIssue[]): string {
  if (!issues.length) return "";
  const first = issues[0].message;
  return `Recovery: ${first}${issues.length > 1 ? ` (+${issues.length - 1} more issue${issues.length > 2 ? "s" : ""})` : ""}`;
}

function storedString(key: string): string | null {
  if (typeof window === "undefined") return null;
  try { return localStorage.getItem(key); } catch { return null; }
}

function storedObject<T extends object>(key: string, fallback: T): T {
  const raw = storedString(key);
  if (!raw) return fallback;
  try { return { ...fallback, ...JSON.parse(raw) }; } catch { return fallback; }
}

async function decodeToRgba(file: File): Promise<{
  data: ArrayBuffer; width: number; height: number; sourceWidth: number; sourceHeight: number;
}> {
  const bitmap = await createImageBitmap(file);
  if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_SOURCE_PIXELS) {
    bitmap.close?.();
    throw new Error(`Image dimensions exceed the ${MAX_SOURCE_PIXELS / (1024 * 1024)} MP decode budget.`);
  }
  const sourceWidth = bitmap.width, sourceHeight = bitmap.height;
  // Keep native dimensions for placement. Very large files are decoded at a
  // bounded resolution, while the original File remains available for preview.
  const longest = Math.max(sourceWidth, sourceHeight);
  const scale = longest > 4096 ? 4096 / longest : 1;
  const w = Math.max(1, Math.round(sourceWidth * scale));
  const h = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D unavailable");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const img = ctx.getImageData(0, 0, w, h);
  return { data: img.data.buffer.slice(0) as ArrayBuffer, width: w, height: h, sourceWidth, sourceHeight };
}

export default function StudioPage() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = storedString("vs-lang");
    return saved === "fa" || saved === "en" ? saved : "en";
  });
  const t = dictionaries[lang];
  const [theme, setTheme] = useState<"dark" | "light">(() => storedString("vs-theme") === "light" ? "light" : "dark");
  const [settings, setSettings] = useState<TraceSettings>(() => defaultTraceSettings("balanced"));
  const [items, setItems] = useState<QueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [tool, setTool] = useState<Tool>("select");
  const [compare, setCompare] = useState(false);
  const [compareHold, setCompareHold] = useState(false);
  const [outline, setOutline] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [panelTab, setPanelTab] = useState<PanelTab>("trace");
  const [workspacePreset, setWorkspacePreset] = useState(() => {
    const saved = storedString("vs-workspace");
    return saved && ["Essentials", "Vector Design", "Illustration", "Tracing", "Minimal"].includes(saved) ? saved : "Essentials";
  });
  const [mobileMenu, setMobileMenu] = useState(false);
  const [dockHidden, setDockHidden] = useState(false);
  const [helpDialog, setHelpDialog] = useState<"shortcuts" | "about" | null>(null);
  const [newDocumentOpen, setNewDocumentOpen] = useState(false);
  const [mobilePanels, setMobilePanels] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [projectName, setProjectName] = useState("");
  const [exportTransparent, setExportTransparent] = useState(false);
  const [exportOptions, setExportOptions] = useState<ExportPanelOptions>({
    custom: false, width: 0, height: 0, dpi: 96, bounds: "artboard", lockAspect: true,
  });
  const [aiBusy, setAiBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [activeLayerId, setActiveLayerId] = useState<string | undefined>();
  /* Phase 2: drawing defaults, shape params, group isolation */
  const [drawStyle, setDrawStyleState] = useState<DrawStyle>(() => storedObject("vs-draw", { fill: "#000000", stroke: null, strokeWidth: 2, opacity: 1 }));
  const setDrawStyle = (s: DrawStyle) => {
    setDrawStyleState(s);
    try { localStorage.setItem("vs-draw", JSON.stringify(s)); } catch { /* private mode */ }
  };
  const [shapeParams, setShapeParamsState] = useState<{ polygonSides: number; starPoints: number; starInner: number }>(() => storedObject("vs-shape", { polygonSides: 6, starPoints: 5, starInner: 50 }));
  const setShapeParams = (s: { polygonSides: number; starPoints: number; starInner: number }) => {
    setShapeParamsState(s);
    try { localStorage.setItem("vs-shape", JSON.stringify(s)); } catch { /* private mode */ }
  };
  const [isolatedGroup, setIsolatedGroup] = useState<string | null>(null);
  const isoRef = useRef<{ itemId: string; groupId: string; orig: Doc } | null>(null);
  const groupSeqRef = useRef(0);
  const activeIdRef = useRef<string | undefined>(undefined);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const svgInputRef = useRef<HTMLInputElement>(null);
  const artboardRef = useRef<ArtboardHandle>(null);
  const changeTool = (next: Tool) => {
    setTool(next);
    artboardRef.current?.cancelDrafts();
  };
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<string, {
    itemId: string;
    resolve: (out: WorkerOut) => void;
    reject: (error: Error) => void;
    onProgress?: (progress: Extract<WorkerOut, { type: "progress" }>) => void;
  }>());
  const traceVersionRef = useRef(new Map<string, number>());
  const tracePendingRef = useRef(new Map<string, string>());
  const traceSuppressedRef = useRef(new Set<string>());
  const itemsRef = useRef(items);
  const settingsRef = useRef(settings);
  const updateItems = useCallback((update: QueueItem[] | ((previous: QueueItem[]) => QueueItem[])) => {
    const next = typeof update === "function" ? update(itemsRef.current) : update;
    // Keep the mutable mirror current for asynchronous trace/font callbacks.
    // Sequential updates therefore compose instead of overwriting a newer tab.
    itemsRef.current = next;
    setItems(next);
  }, []);
  const updateActiveId = useCallback((id: string | undefined) => {
    activeIdRef.current = id;
    setActiveId(id);
  }, []);
  useEffect(() => {
    activeIdRef.current = activeId;
    itemsRef.current = items;
    settingsRef.current = settings;
  }, [activeId, items, settings]);
  const tracedSettingsRef = useRef(new Map<string, string>());
  const [traceDirty, setTraceDirty] = useState<Set<string>>(new Set());
  // Keep a synchronous mirror for export handlers. React state updates are
  // asynchronous, so a keyboard shortcut or an async PNG/ZIP callback must not
  // rely on the rendered `canExport` value to reject a stale trace.
  const traceDirtyRef = useRef(new Set<string>());
  const markTraceDirty = useCallback((id: string) => {
    const previous = traceDirtyRef.current;
    if (previous.has(id)) return;
    const next = new Set(previous); next.add(id);
    traceDirtyRef.current = next;
    setTraceDirty(next);
  }, []);
  const clearTraceDirty = useCallback((id: string) => {
    const previous = traceDirtyRef.current;
    if (!previous.has(id)) return;
    const next = new Set(previous); next.delete(id);
    traceDirtyRef.current = next;
    setTraceDirty(next);
  }, []);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active: QueueItem | undefined = items.find((i) => i.id === activeId) ?? items[items.length - 1];
  const tracing = active?.status === "tracing" || busy;
  const exportableItem = (item?: QueueItem): QueueItem | null => {
    const current = item
      ? itemsRef.current.find((candidate) => candidate.id === item.id)
      : itemsRef.current.find((candidate) => candidate.id === activeIdRef.current) ?? itemsRef.current[itemsRef.current.length - 1];
    if (!current || current.status !== "done" || !current.result || traceDirtyRef.current.has(current.id)) return null;
    return current;
  };
  const canExport = active?.status === "done" && !!active.result && !traceDirty.has(active.id);
  const exportResultIsCurrent = (item: QueueItem) => {
    const current = exportableItem(item);
    return !!current && current.result === item.result && current.doc === item.doc;
  };
  const transparentExport = exportTransparent;
  const epsCompatibilityNotes: string[] = [];
  if ((active?.doc?.gradients?.length ?? 0) > 0) epsCompatibilityNotes.push("gradients are not preserved");
  if ((active?.doc?.masks?.length ?? 0) > 0) epsCompatibilityNotes.push("masks are not preserved");
  if (active?.doc?.layers.some((layer) => layer.paths.some((path) => path.opacity !== undefined && path.opacity < 1))) epsCompatibilityNotes.push("transparency is not preserved");
  const epsWarning = epsCompatibilityNotes.length ? `EPS compatibility: ${epsCompatibilityNotes.join(", ")}. Review the exported file before delivery.` : undefined;
  const activeDoc = active?.doc;
  const activeView = useMemo(() => (activeDoc ? docToView(activeDoc) : null), [activeDoc]);
  const selectedKeys = useMemo(() => {
    const out = new Set<string>();
    if (activeView) selectedIds.forEach((id) => { const k = activeView.keyOfId.get(id); if (k) out.add(k); });
    return out;
  }, [activeView, selectedIds]);

  const typographyKey = useMemo(() => {
    if (!activeDoc) return "typography-empty";
    for (const id of selectedIds) {
      const found = findPath(activeDoc, id);
      if (found?.path.text) return `${active?.id}:${found.path.id}:${JSON.stringify(found.path.text)}`;
    }
    return `${active?.id}:new`;
  }, [activeDoc, active?.id, selectedIds]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4200);
  }, []);
  const lastStorageErrorRef = useRef(0);
  const reportStorageError = useCallback((error: unknown) => {
    const now = Date.now();
    if (now - lastStorageErrorRef.current < 3000) return;
    lastStorageErrorRef.current = now;
    showToast(`Local save: ${storageErrorText(error)}`);
  }, [showToast]);

  /* ---------- Per-document undo / redo transactions ---------- */
  type DocHistoryState = HistoryState<Doc | null>;
  const [history] = useState(() => new DocumentHistory<Doc | null>({
    maxEntries: 100,
    maxBytes: 16 * 1024 * 1024,
    coalesceWindowMs: 900,
  }));
  const [, setHistTick] = useState(0);
  const lastTransformRef = useRef<{ dx: number; dy: number } | null>(null);
  const clipboardRef = useRef<{
    paths: { path: DocPath; color: string }[];
    groups: Record<string, string>;
    groupTree: GroupNode[];
  }>({ paths: [], groups: {}, groupTree: [] });
  const lastImagePasteRef = useRef(0);

  /** Derived view (layers/pathMeta/ids) attached to a QueueItem from its Doc. */
  function withDoc(item: QueueItem, doc: Doc): QueueItem {
    const view = docToView(doc);
    return {
      ...item, doc, pathMeta: view.pathMeta, groupNames: view.groupNames,
      result: {
        width: doc.width, height: doc.height, ms: item.result?.ms ?? 0,
        layers: view.layers, pathCount: docPathCount(doc), anchorCount: countAnchors(view.layers),
      },
    };
  }

  const itemFromDoc = (doc: Doc, fileName: string, file?: File): QueueItem => {
    const source = file ?? new File([], fileName, { type: fileName.endsWith(".svg") ? "image/svg+xml" : "application/json" });
    return withDoc({
      id: doc.id, file: source, objectUrl: "", name: fileName,
      width: doc.width, height: doc.height, status: "done", projectName: doc.title, doc,
      result: { width: doc.width, height: doc.height, ms: 0, layers: [], pathCount: 0, anchorCount: 0 },
      pathMeta: [], groupNames: {},
    }, doc);
  };

  const historyState = useCallback((item: QueueItem | undefined, doc: Doc | null = item?.doc ?? null, selection: Set<string> = selectedIds): DocHistoryState => ({
    value: doc ? cloneDoc(doc) : null,
    settings: { ...settingsRef.current },
    selection: [...selection],
  }), [selectedIds]);

  const recordHistory = (itemId: string, label: string, before: DocHistoryState, after: DocHistoryState, coalesceKey?: string) => {
    const entry = history.record(itemId, label, before, after, coalesceKey);
    setHistTick((value) => value + 1);
    return entry;
  };

  const applyHistoryState = (itemId: string, state: DocHistoryState) => {
    cancelTrace(itemId, true);
    traceSuppressedRef.current.delete(itemId);
    isoRef.current = null;
    setIsolatedGroup(null);
    setActiveGroup(null);
    updateItems((prev) => prev.map((item) => {
      if (item.id !== itemId) return item;
      if (!state.value) return { ...item, doc: undefined, result: undefined, pathMeta: [], groupNames: {} };
      return withDoc(item, cloneDoc(state.value));
    }));
    setSettings(state.settings as TraceSettings);
    settingsRef.current = state.settings as TraceSettings;
    setSelectedIds(new Set(state.selection ?? []));
    updateActiveId(itemId);
    setHistTick((value) => value + 1);
  };
  function undo() {
    const itemId = activeIdRef.current;
    if (!itemId) return;
    const result = history.undo(itemId);
    if (result) applyHistoryState(itemId, result.state);
  }
  function redo() {
    const itemId = activeIdRef.current;
    if (!itemId) return;
    const result = history.redo(itemId);
    if (result) applyHistoryState(itemId, result.state);
  }
  function jumpHistory(index: number) {
    const itemId = activeIdRef.current;
    if (!itemId) return;
    const result = history.jump(itemId, index);
    if (result) applyHistoryState(itemId, result.state);
  }
  const canUndo = !!active && history.canUndo(active.id);
  const canRedo = !!active && history.canRedo(active.id);
  // histTick invalidates this derived view after every history transaction.
  const historyEntries = active ? history.entries(active.id).map((entry) => ({ label: entry.label, time: entry.time })) : [];

  /* ---------- theme / language / auth session ---------- */
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("vs-theme", theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = lang === "fa" ? "fa" : "en";
    document.documentElement.dir = isRtl(lang) ? "rtl" : "ltr";
    localStorage.setItem("vs-lang", lang);
  }, [lang]);
  /* ---------- Phase 1: autosave (IndexedDB) + crash recovery ---------- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { docs, meta, issues } = await loadAutosave();
        if (cancelled) return;
        if (issues.length) showToast(recoveryText(issues));
        const sv = meta.get("settings") as TraceSettings | undefined;
        if (sv && typeof sv === "object" && "preset" in sv) {
          const restoredSettings = normalizeTraceSettings(sv);
          setSettings(restoredSettings); settingsRef.current = restoredSettings;
          setExportTransparent(restoredSettings.backgroundMode === "remove"
            || restoredSettings.backgroundMode === "custom" && restoredSettings.customBackground === "transparent");
        }
        if (!docs.length) return;
        const restored: QueueItem[] = [];
        for (const { record, file } of docs) {
          const doc = parseDoc(record.docJson);
          if (!doc) {
            showToast(`Recovery: saved document ${record.id} could not be read and was not restored.`);
            continue;
          }
          restored.push({
            id: doc.id,
            file: file ?? new File([], record.fileName || "image.png", { type: "image/png" }),
            objectUrl: file ? URL.createObjectURL(file) : "",
            name: record.fileName || doc.title,
            width: doc.sourceImage?.sourceWidth ?? doc.width,
            height: doc.sourceImage?.sourceHeight ?? doc.height,
            status: "done", projectName: doc.title, doc,
            result: { width: doc.width, height: doc.height, ms: 0, layers: [], pathCount: 0, anchorCount: 0 },
            pathMeta: [], groupNames: {},
          });
          const it = restored[restored.length - 1];
          restored[restored.length - 1] = withDoc(it, doc);
        }
        if (restored.length) {
          const explicitDocument = itemsRef.current.length > 0 || !!activeIdRef.current;
          const existingIds = new Set(itemsRef.current.map((item) => item.id));
          for (const item of restored) {
            if (!existingIds.has(item.id)) {
              history.setCurrent(item.id, historyState(item, item.doc, new Set()));
              setHistTick((value) => value + 1);
            }
          }
          updateItems((prev) => {
            const ids = new Set(prev.map((i) => i.id));
            return [...restored.filter((r) => !ids.has(r.id)), ...prev];
          });
          // Recovery must never replace a document the user opened or created
          // while IndexedDB was loading. Doing so also clears their selection.
          if (!explicitDocument) updateActiveId(restored[restored.length - 1]?.id);
          showToast(`${tRef.current.recovered} ${restored.length} ${tRef.current.documentsWord}`);
        }
      } catch { /* start clean */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      for (const i of itemsRef.current) {
        if (i.doc) void saveDocRecord(i.id, serializeDoc(i.doc), i.file ?? null, i.name).catch(reportStorageError);
      }
      void saveMetaValue("settings", settingsRef.current).catch(reportStorageError);
    }, 800);
    return () => clearTimeout(timer);
  }, [items, reportStorageError]);

  /* ---------- worker ---------- */
  const getWorker = useCallback(() => {
    if (!workerRef.current) {
      const worker = new Worker(new URL("../src/worker/trace.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;
      worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
        const out = ev.data;
        const pend = pendingRef.current.get(out.id);
        if (!pend) return;
        if (out.type === "progress") { pend.onProgress?.(out); return; }
        pendingRef.current.delete(out.id);
        pend.resolve(out);
      };
      worker.onerror = (e) => {
        const error = new Error(e.message || "Worker failed to start");
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        for (const [id, pend] of pendingRef.current) { pendingRef.current.delete(id); pend.reject(error); }
        showToast(error.message);
      };
    }
    return workerRef.current;
  }, [showToast]);

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    const error = new Error("Trace cancelled");
    for (const [id, pending] of [...pendingRef.current.entries()]) {
      pendingRef.current.delete(id);
      pending.reject(error);
    }
    for (const item of itemsRef.current) if (item.objectUrl) URL.revokeObjectURL(item.objectUrl);
  }, []);

  const traceItem = useCallback(async (item: QueueItem, s: TraceSettings): Promise<QueueItem> => {
    if (item.rgba || item.file?.size) markTraceDirty(item.id);
    const version = (traceVersionRef.current.get(item.id) ?? 0) + 1;
    traceVersionRef.current.set(item.id, version);
    tracePendingRef.current.set(item.id, JSON.stringify(s));
    const isCurrent = () => traceVersionRef.current.get(item.id) === version;
    const clearPending = () => {
      if (isCurrent()) tracePendingRef.current.delete(item.id);
    };
    try {
    let srcItem = item;
    if (!srcItem.rgba && srcItem.file) {
      try {
        const decoded = await decodeToRgba(srcItem.file);
        srcItem = {
          ...srcItem,
          rgba: { data: decoded.data, width: decoded.width, height: decoded.height },
          width: decoded.sourceWidth, height: decoded.sourceHeight,
        };
      } catch (error) {
        if (isCurrent()) showToast(`Could not read ${item.name}: ${error instanceof Error ? error.message : String(error)}`);
        return item;
      }
    }
    if (!isCurrent()) return item;
    item = srcItem;
    if (!item.rgba) return item;
    const originalRgba = item.originalRgba ?? item.rgba;
    updateItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "tracing" as const, error: undefined, originalRgba, progress: { phase: "preprocess", value: 0 } } : i)));
    const id = uid();
    let worker: Worker;
    try { worker = getWorker(); } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateItems((prev) => prev.map((i) => i.id === item.id ? { ...i, status: "error", error: message, progress: undefined } : i));
      showToast(message);
      return { ...item, status: "error", error: message };
    }
    const copy = item.rgba.data.slice(0);
    const sourceImage = item.doc?.sourceImage;
    const placement = sourceImage ? {
      x: sourceImage.x, y: sourceImage.y, width: sourceImage.width, height: sourceImage.height,
      rotation: sourceImage.rotation ?? 0, crop: sourceImage.crop,
    } : undefined;
    const artboard = item.doc ? activeArtboard(item.doc) : undefined;
    const canvas = sourceImage && artboard ? { width: artboard.w, height: artboard.h } : undefined;
    const done = new Promise<WorkerOut>((resolve, reject) => pendingRef.current.set(id, {
      itemId: item.id,
      resolve, reject,
      onProgress: (progress) => {
        if (!isCurrent()) return;
        updateItems((prev) => prev.map((i) => i.id === item.id ? { ...i, progress: { ...progress, elapsedMs: progress.elapsedMs } } : i));
      },
    }));
    try {
      worker.postMessage(
        {
          type: "trace", id, rgba: copy, width: item.rgba.width, height: item.rgba.height,
          sourceWidth: item.width, sourceHeight: item.height, settings: s, placement, canvas,
        },
        [copy],
      );
      const out = await done;
      if (!isCurrent() || out.type === "progress") return item;
      tracedSettingsRef.current.set(item.id, JSON.stringify(s));
      traceSuppressedRef.current.delete(item.id);
      let updated: QueueItem;
      if (out.type === "done") {
        const doc = docFromResult(item.id, item.projectName || item.name, out.result, item.doc ?? null,
          item.doc?.units, { preserveArtboard: !!item.doc?.sourceImage });
        const backgroundRemoved = s.backgroundMode === "remove"
          || s.backgroundMode === "custom" && s.customBackground !== "original";
        updated = { ...withDoc(item, doc), status: "done", error: undefined, originalRgba, backgroundRemoved, progress: undefined };
        updated.result = { ...out.result, layers: updated.result!.layers, pathCount: updated.result!.pathCount, anchorCount: updated.result!.anchorCount };
      } else {
        updated = { ...item, status: "error", error: out.message, progress: undefined };
      }
      if (out.type === "done") clearTraceDirty(item.id);
      if (out.type === "done" && item.id === activeIdRef.current) { setSelectedIds(new Set()); setActiveGroup(null); }
      updateItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)));
      if (out.type === "error") showToast(out.message);
      return updated;
    } catch (error) {
      pendingRef.current.delete(id);
      if (!isCurrent()) return item;
      const message = error instanceof Error ? error.message : String(error);
      const updated: QueueItem = { ...item, status: "idle", error: undefined, progress: undefined };
      updateItems((prev) => prev.map((i) => i.id === item.id ? updated : i));
      if (message !== "Trace cancelled") showToast(message);
      return updated;
    }
    } finally {
      clearPending();
    }
  }, [getWorker, showToast, updateItems, markTraceDirty, clearTraceDirty]);

  const cancelTrace = useCallback((itemId?: string, preserveTracedSettings = false) => {
    const pendingEntries = [...pendingRef.current.entries()];
    const targetIds = new Set(itemId
      ? [itemId]
      : [
          ...itemsRef.current.filter((item) => item.status === "tracing").map((item) => item.id),
          ...pendingEntries.map(([, pending]) => pending.itemId),
        ]);
    const affectedIds = new Set(targetIds);
    const invalidate = (id: string) => {
      traceVersionRef.current.set(id, (traceVersionRef.current.get(id) ?? 0) + 1);
      tracePendingRef.current.delete(id);
      if (!preserveTracedSettings) tracedSettingsRef.current.delete(id);
      traceSuppressedRef.current.add(id);
    };
    targetIds.forEach(invalidate);

    const worker = workerRef.current;
    const error = new Error("Trace cancelled");
    // WASM cannot be interrupted while vectorize_rgba is synchronous. Stop the
    // worker for an active cancellation and settle every pending promise; a
    // new trace will lazily create a clean worker afterward.
    const stopWorker = worker && pendingEntries.some(([, pending]) => targetIds.has(pending.itemId));
    if (stopWorker) {
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    }
    for (const [id, pending] of pendingEntries) {
      const affected = stopWorker || targetIds.has(pending.itemId);
      if (!affected) continue;
      pendingRef.current.delete(id);
      affectedIds.add(pending.itemId);
      invalidate(pending.itemId);
      pending.reject(error);
    }
    updateItems((prev) => prev.map((item) => affectedIds.has(item.id) && item.status === "tracing"
      ? { ...item, status: "idle", progress: undefined }
      : item));
  }, [updateItems]);

  const activateDocument = useCallback((id: string | undefined) => {
    const previousId = activeIdRef.current;
    if (previousId && previousId !== id && isoRef.current?.itemId === previousId) {
      const iso = isoRef.current;
      isoRef.current = null;
      setIsolatedGroup(null);
      cancelTrace(iso.itemId, true);
      const cur = itemsRef.current.find((item) => item.id === iso.itemId);
      if (cur?.doc) {
        const committed = commitIsolatedDoc(iso.orig, iso.groupId, cur.doc);
        // Isolated edits intentionally do not create intermediate history
        // entries. Fold them into one transaction before leaving the tab.
        if (serializeDoc(iso.orig) !== serializeDoc(committed)) {
          const settings = { ...settingsRef.current };
          history.record(iso.itemId, tRef.current.exitIsolation, {
            value: cloneDoc(iso.orig), settings, selection: [],
          }, {
            value: cloneDoc(committed), settings, selection: [],
          });
          setHistTick((value) => value + 1);
        }
        updateItems((prev) => prev.map((item) => item.id === iso.itemId ? withDoc(item, committed) : item));
      }
    }
    setSelectedIds(new Set());
    setActiveGroup(null);
    setIsolatedGroup(null);
    updateActiveId(id);
  }, [cancelTrace, history, updateActiveId, updateItems]);

  const createBlankDocument = useCallback((config?: DocumentSetupConfig) => {
    const id = uid();
    const doc = blankDoc(id, config?.title || tRef.current.untitled,
      config?.widthPx ?? 800, config?.heightPx ?? 600, config?.units ?? "px");
    if (config?.background) doc.artboards[0].background = { ...config.background };
    const item: QueueItem = {
      id, file: new File([], "untitled.png", { type: "image/png" }), objectUrl: "",
      name: doc.title, width: doc.width, height: doc.height,
      status: "done", projectName: doc.title, doc,
      result: { width: doc.width, height: doc.height, ms: 0, layers: [], pathCount: 0, anchorCount: 0 },
      pathMeta: [], groupNames: {},
    };
    updateItems((prev) => [...prev, withDoc(item, doc)]);
    activateDocument(id);
    history.setCurrent(id, historyState(item, doc, new Set()));
    setHistTick((value) => value + 1);
  }, [activateDocument, historyState, history, updateItems]);
  const confirmNewDocument = (config: DocumentSetupConfig) => {
    createBlankDocument(config);
    setNewDocumentOpen(false);
  };

  /* ---------- file intake ---------- */
  const addFiles = useCallback(async (files: FileList | File[]) => {
    const list = [...files].filter((f) => ACCEPTED.includes(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name));
    const rejected = [...files].length - list.length;
    const tooBig = list.filter((f) => f.size > MAX_BYTES);
    if (rejected) showToast(`Ignored ${rejected} file(s): only PNG, JPG or WEBP.`);
    if (tooBig.length) showToast(`${tooBig.length} file(s) over the 20 MB limit were skipped.`);
    const ok = list.filter((f) => f.size <= MAX_BYTES);
    if (!ok.length) return;

    const current = itemsRef.current.find((item) => item.id === activeIdRef.current) ?? itemsRef.current[itemsRef.current.length - 1];
    const blank = current?.doc && !current.doc.sourceImage && docPathCount(current.doc) === 0 ? current : null;
    const created: QueueItem[] = [];
    const replacements = new Map<string, QueueItem>();
    for (const f of ok) {
      try {
        const decoded = await decodeToRgba(f);
        const rgba = { data: decoded.data, width: decoded.width, height: decoded.height };
        const nativeWidth = decoded.sourceWidth, nativeHeight = decoded.sourceHeight;
        if (blank && created.length === 0) {
          const doc = cloneDoc(blank.doc!);
          const artboard = activeArtboard(doc);
          doc.sourceImage = computeImagePlacement(nativeWidth, nativeHeight, artboard, "fit");
          doc.width = artboard.w; doc.height = artboard.h;
          const item: QueueItem = {
            ...blank, id: blank.id, file: f, objectUrl: URL.createObjectURL(f), name: f.name,
            width: nativeWidth, height: nativeHeight, status: "idle", rgba, doc,
            projectName: doc.title, result: undefined, pathMeta: [], groupNames: {},
          };
          replacements.set(item.id, item); created.push(item);
        } else {
          const id = uid();
          const title = sanitizeName(f.name);
          const doc = blankDoc(id, title, nativeWidth, nativeHeight);
          doc.sourceImage = computeImagePlacement(nativeWidth, nativeHeight, activeArtboard(doc), "original");
          created.push({
            id, file: f, objectUrl: URL.createObjectURL(f), name: f.name,
            width: nativeWidth, height: nativeHeight, status: "idle", rgba, doc,
            projectName: title,
          });
        }
      } catch (err) {
        showToast(`Could not read ${f.name}: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (!created.length) return;
    updateItems((prev) => [
      ...prev.map((item) => replacements.get(item.id) ?? item),
      ...created.filter((item) => !replacements.has(item.id)),
    ]);
    const last = created[created.length - 1];
    activateDocument(last.id);
    setProjectName(last.doc?.title ?? sanitizeName(last.name));
    for (const item of created) await traceItem(item, settingsRef.current);
  }, [showToast, traceItem, activateDocument, updateItems]);

  const removeItem = (id: string) => {
    const currentItems = itemsRef.current;
    if (isoRef.current?.itemId === id) { isoRef.current = null; setIsolatedGroup(null); }
    cancelTrace(id);
    traceSuppressedRef.current.delete(id);
    history.clear(id);
    setHistTick((value) => value + 1);
    void deleteDocRecord(id).catch(reportStorageError);
    const removed = currentItems.find((item) => item.id === id);
    if (removed) URL.revokeObjectURL(removed.objectUrl);
    const next = currentItems.filter((item) => item.id !== id);
    updateItems(next);
    if (activeIdRef.current === id) activateDocument(next[next.length - 1]?.id);
  };

  /* ---------- settings: preset swap + debounced re-trace ---------- */
  const patchSettings = (p: Partial<TraceSettings>) => {
    const previous = normalizeTraceSettings(settingsRef.current);
    let next: TraceSettings;
    if (p.preset && p.preset !== previous.preset) {
      next = {
        ...defaultTraceSettings(p.preset), artboard: previous.artboard,
        backgroundMode: previous.backgroundMode, customBackground: previous.customBackground,
        backgroundColor: previous.backgroundColor, backgroundTolerance: previous.backgroundTolerance,
        edgeRefine: previous.edgeRefine, removeBackground: previous.removeBackground, keepWhite: previous.keepWhite,
      };
    } else next = { ...previous, ...p };
    if (p.removeBackground !== undefined && p.backgroundMode === undefined) {
      next.backgroundMode = p.removeBackground ? "remove" : "preserve";
      next.removeBackground = p.removeBackground;
      next.keepWhite = !p.removeBackground;
    }
    if (p.backgroundMode !== undefined) next.removeBackground = p.backgroundMode === "remove";
    if (p.backgroundMode !== undefined || p.customBackground !== undefined || p.removeBackground !== undefined) {
      next.keepWhite = p.keepWhite ?? (next.backgroundMode === "preserve"
        || next.backgroundMode === "custom" && next.customBackground !== "transparent");
    }
    next = normalizeTraceSettings(next);
    if (JSON.stringify(next) === JSON.stringify(previous)) return;
    const item = active;
    if (item && (item.rgba || item.file?.size)) markTraceDirty(item.id);
    if (item && (item.rgba || item.file)) {
      cancelTrace(item.id);
      traceSuppressedRef.current.delete(item.id);
    }
    if (item) {
      const before = historyState(item, item.doc ?? null, selectedIds);
      const after = historyState(item, item.doc ?? null, selectedIds);
      before.settings = { ...previous }; after.settings = { ...next };
      recordHistory(item.id, "Trace settings", before, after);
    }
    if (p.backgroundMode !== undefined || p.customBackground !== undefined || p.removeBackground !== undefined) {
      setExportTransparent(next.backgroundMode === "remove"
        || next.backgroundMode === "custom" && next.customBackground === "transparent");
    }
    settingsRef.current = next;
    setSettings(next);
  };

  useEffect(() => {
    if (!active?.rgba || traceSuppressedRef.current.has(active.id)) return;
    const key = JSON.stringify(settings);
    if (tracedSettingsRef.current.get(active.id) === key) return;
    // A settings change can arrive while an older trace is still running.
    // Track the requested key so that change gets a fresh trace instead of
    // being skipped merely because the old request is in flight.
    if (tracePendingRef.current.get(active.id) === key) return;
    markTraceDirty(active.id);
    const timer = setTimeout(() => { void traceItem(active, settings); }, 650);
    return () => clearTimeout(timer);
    // The refs are explicit invalidation signals for the mutable trace state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, active?.id]);

  /* ---------- export helpers ---------- */
  const buildFor = (item: QueueItem, abOverride?: DocArtboard) => {
    if (!item.result) return null;
    const doc = item.doc;
    const sourceAb = abOverride ?? (doc ? activeArtboard(doc) : null);
    const view = doc
      ? viewForArtboard(doc, sourceAb?.id)
      : { layers: item.result.layers, pathMeta: alignedMetaOf(item), groupNames: item.groupNames ?? {}, ids: [] };
    let ab = sourceAb;
    if (exportOptions.bounds === "content") {
      const content = layersBounds(view.layers);
      if (content) ab = { ...(sourceAb ?? { id: "content", name: "Content" }), ...content };
    }
    const W = ab ? Math.max(1, Math.round(ab.w)) : item.result.width;
    const H = ab ? Math.max(1, Math.round(ab.h)) : item.result.height;
    let outputW = exportOptions.custom && exportOptions.width > 0 ? exportOptions.width : 0;
    let outputH = exportOptions.custom && exportOptions.height > 0 ? exportOptions.height : 0;
    const lockAspect = exportOptions.lockAspect !== false;
    if (exportOptions.custom) {
      if (lockAspect) {
        // Width drives height when the aspect lock is enabled. This also
        // normalizes an old/saved pair that no longer matches the artboard.
        const scale = outputW > 0 ? outputW / W : outputH > 0 ? outputH / H : 1;
        outputW = Math.max(1, Math.round(W * scale));
        outputH = Math.max(1, Math.round(H * scale));
      } else {
        // An unlocked export is deliberately independent: do not silently
        // restore the artboard ratio in the file builders.
        outputW = outputW > 0 ? outputW : W;
        outputH = outputH > 0 ? outputH : H;
      }
    }
    const longSide = exportOptions.custom ? Math.max(outputW, outputH) : artboardLongSide(settingsRef.current, W, H);
    // Preserve the existing Native/4K/8K export-long-edge contract. DPI is
    // an additional raster resolution control for Native output; 4K/8K are
    // explicit pixel targets and must not be silently reduced to 96 DPI.
    const rasterScale = exportOptions.custom ? 1
      : settingsRef.current.artboard === "native"
        ? exportOptions.dpi / 96
        : longSide / Math.max(W, H);
    const pngWidth = exportOptions.custom ? outputW : Math.max(1, Math.round(W * rasterScale));
    const pngHeight = exportOptions.custom ? outputH : Math.max(1, Math.round(H * rasterScale));
    const outputMeta = exportOptions.custom
      ? { outputWidth: outputW, outputHeight: outputH, stretch: !lockAspect }
      : {};
    let layers = ab && (ab.x || ab.y)
      ? view.layers.map((layer) => ({ ...layer, paths: layer.paths.map((d) => translatePathD(d, -ab.x, -ab.y)) }))
      : view.layers;
    let pmeta = view.pathMeta;
    if (transparentExport) {
      // Filter in artboard-local coordinates, retaining enclosed white details.
      const bgKeys = backgroundPathKeys(layers, W, H);
      const pairs = layers.map((layer, li) => ({
        layer: { ...layer, paths: layer.paths.filter((_, pi) => !bgKeys.has(keyOf(li, pi))) },
        meta: (pmeta[li] ?? []).filter((_, pi) => !bgKeys.has(keyOf(li, pi))),
      })).filter((pair) => pair.layer.paths.length > 0);
      layers = pairs.map((pair) => pair.layer);
      pmeta = pairs.map((pair) => pair.meta);
    }
    if (ab && sourceAb && exportOptions.bounds === "artboard") {
      const background = artboardBackgroundLayer({ ...ab, x: 0, y: 0 });
      if (background) {
        layers = [background, ...layers];
        pmeta = [[{ group: null }], ...pmeta];
      }
    }
    return {
      svg: buildSvg(layers, W, H, longSide, { pathMeta: pmeta, groupNames: view.groupNames, gradients: doc?.gradients, ...outputMeta }),
      eps: buildEps(layers, W, H, longSide, item.projectName, { x: 0, y: 0 }, { pathMeta: pmeta, ...outputMeta }),
      pngWidth, pngHeight,
      base: sanitizeName(item.projectName || item.name),
    };
  };

  const download = (name: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const exportSvg = () => {
    const item = exportableItem();
    if (!item) return;
    const b = buildFor(item);
    if (b) download(`${b.base}.svg`, new Blob([b.svg], { type: "image/svg+xml" }));
  };
  const exportEps = () => {
    const item = exportableItem();
    if (!item) return;
    const b = buildFor(item);
    if (b) download(`${b.base}.eps`, new Blob([b.eps], { type: "application/postscript" }));
  };
  /** Rasterize the actual exported SVG, not the editor preview. */
  async function rasterizeSvg(svg: string, width: number, height: number): Promise<Blob> {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("SVG rasterize failed"));
        img.src = url;
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width));
      canvas.height = Math.max(1, Math.round(height));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas 2D unavailable");
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png"));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Each part (selected path, or every path) as its own SVG+EPS in a ZIP. */
  const exportPartsZip = async () => {
    const item = exportableItem();
    if (!item?.doc) return;
    const doc = item.doc;
    const ab = activeArtboard(doc);
    const view = viewForArtboard(doc, ab.id);
    const W = Math.max(1, Math.round(ab.w)), H = Math.max(1, Math.round(ab.h));
    const longSide = artboardLongSide(settingsRef.current, W, H);
    const localLayers = ab.x || ab.y
      ? view.layers.map((layer) => ({ ...layer, paths: layer.paths.map((d) => translatePathD(d, -ab.x, -ab.y)) }))
      : view.layers;
    const bgKeys = transparentExport ? backgroundPathKeys(localLayers, W, H) : new Set<string>();
    const parts: { id: string; layer: ColorLayer; meta: PathMeta; d: string }[] = [];
    localLayers.forEach((layer, li) => layer.paths.forEach((d, pi) => {
      const id = view.ids[li]?.[pi];
      const meta = view.pathMeta[li]?.[pi];
      if (!id || !meta || bgKeys.has(keyOf(li, pi)) || (selectedIds.size > 0 && !selectedIds.has(id))) return;
      parts.push({ id, layer, meta, d });
    }));
    if (!parts.length) { showToast(t.noResult); return; }
    const zip = new JSZip();
    const folder = zip.folder("parts");
    const base = sanitizeName(projectName || item.projectName);
    parts.forEach((part, idx) => {
      const one: ColorLayer = { ...part.layer, paths: [part.d], visible: true };
      const name = `part-${String(idx + 1).padStart(2, "0")}`;
      const pmeta = [[{ ...part.meta, group: null }]];
      folder?.file(`${name}.svg`, buildSvg([one], W, H, longSide, { pathMeta: pmeta, groupNames: view.groupNames, gradients: doc.gradients }));
      folder?.file(`${name}.eps`, buildEps([one], W, H, longSide, name, { x: 0, y: 0 }, { pathMeta: pmeta }));
    });
    const blob = await zip.generateAsync({ type: "blob" });
    if (!exportResultIsCurrent(item)) return;
    download(`${base}-parts.zip`, blob);
  };

  const exportPng = async () => {
    const item = exportableItem();
    if (!item) return;
    const b = buildFor(item);
    if (!b) return;
    try {
      const blob = await rasterizeSvg(b.svg, b.pngWidth, b.pngHeight);
      if (!exportResultIsCurrent(item)) return;
      download(`${b.base}.png`, blob);
    } catch (err) { showToast(err instanceof Error ? err.message : String(err)); }
  };

  const exportZip = async () => {
    const batchItems = itemsRef.current.slice();
    if (!batchItems.length) return;
    // A done item can still have an old result while a retrace is debounced or
    // running. Never put that result in a batch archive; queued idle items are
    // still traced below as before.
    if (batchItems.some((item) => item.status === "tracing" || traceDirtyRef.current.has(item.id))) {
      showToast("Wait for tracing to finish before exporting.");
      return;
    }
    setBusy(true);
    try {
      const zip = new JSZip();
      const used = new Set<string>();
      const exportedItems: QueueItem[] = [];
      for (const item of batchItems) {
        let doneItem = exportableItem(item);
        if (!doneItem) doneItem = await traceItem(item, settingsRef.current);
        const current = exportableItem(doneItem);
        if (!current || current.result !== doneItem.result || current.doc !== doneItem.doc) {
          throw new Error(`Conversion did not complete for ${item.name}`);
        }
        const b = buildFor(current);
        if (!b) continue;
        let base = b.base, n = 2;
        while (used.has(base)) base = `${b.base}-${n++}`;
        used.add(base);
        const folder = zip.folder(base);
        folder?.file(`${base}.svg`, b.svg);
        folder?.file(`${base}.eps`, b.eps);
        const png = await rasterizeSvg(b.svg, b.pngWidth, b.pngHeight);
        if (!exportResultIsCurrent(current)) {
          throw new Error("Trace changed while preparing the ZIP. Please try again.");
        }
        folder?.file(`${base}.png`, png);
        folder?.file("settings.json", JSON.stringify(settingsRef.current, null, 2));
        exportedItems.push(current);
      }
      const blob = await zip.generateAsync({ type: "blob" });
      if (!exportedItems.every(exportResultIsCurrent)) {
        throw new Error("Trace changed while preparing the ZIP. Please try again.");
      }
      download("vector-studio-batch.zip", blob);
      showToast("ZIP ready ✓");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); }
  };

  /* ---------- drag & drop / paste ---------- */
  useEffect(() => {
    let counter = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");
    const onDragEnter = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); counter++; setDragOver(true); };
    const onDragOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const onDragLeave = (e: DragEvent) => { if (!hasFiles(e)) return; counter = Math.max(0, counter - 1); if (!counter) setDragOver(false); };
    const onDrop = (e: DragEvent) => {
      e.preventDefault(); counter = 0; setDragOver(false);
      if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
    };
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      const itemFiles = [...(e.clipboardData?.items ?? [])].filter((i) => i.type.startsWith("image/"))
        .map((i) => i.getAsFile()).filter((f): f is File => !!f);
      const all = files.length ? files : itemFiles;
      if (all.length) { e.preventDefault(); lastImagePasteRef.current = Date.now(); addFiles(all); }
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [addFiles]);

  const loadSample = async () => {
    try {
      const res = await fetch("/samples/logo.png");
      const blob = await res.blob();
      const file = new File([blob], "sample-logo.png", { type: "image/png" });
      const next = defaultTraceSettings("logo");
      setSettings(next); settingsRef.current = next;
      await addFiles([file]);
    } catch { showToast("Sample failed to load"); }
  };

  const toggleLayer = (idx: number) => {
    const doc = active?.doc;
    const layer = doc?.layers[idx];
    if (!doc || !layer) return;
    commitDoc(updateLayer(doc, layer.id, { visible: !layer.visible }), t.layersHint ? "Toggle layer" : "Toggle layer");
  };

  /* ---------- Part editing on the Doc model (Phase 1) ---------- */
  const viewOfItem = (item: QueueItem) => (item.doc ? docToView(item.doc) : null);
  const idAt = (item: QueueItem, li: number, pi: number): string | null =>
    viewOfItem(item)?.ids[li]?.[pi] ?? null;

  const invalidateTraceForEdit = (itemId: string) => {
    cancelTrace(itemId, true);
  };

  const commitDocForItem = (item: QueueItem, newDoc: Doc, label: string, sel?: Set<string>, coalesceKey?: string, invalidate = true) => {
    if (!item.doc || newDoc === item.doc) return;
    if (invalidate) invalidateTraceForEdit(item.id);
    const isActive = item.id === activeIdRef.current;
    const currentSelection = isActive ? selectedIds : new Set<string>();
    const nextSelection = new Set([...(sel ?? currentSelection)].filter((id) => newDoc.layers.some((layer) => layer.paths.some((path) => path.id === id))));
    const before = historyState(item, item.doc, currentSelection);
    const after = historyState(item, newDoc, nextSelection);
    // Isolated edits form one transaction when the group is folded back.
    const entry = !isoRef.current ? recordHistory(item.id, label, before, after, coalesceKey) : undefined;
    updateItems((prev) => prev.map((i) => (i.id === item.id ? withDoc(i, newDoc) : i)));
    if (isActive) setSelectedIds(nextSelection);
    return entry;
  };

  const commitDoc = (newDoc: Doc, label: string, sel?: Set<string>, coalesceKey?: string, invalidate = true) => {
    if (active) return commitDocForItem(active, newDoc, label, sel, coalesceKey, invalidate);
    return undefined;
  };

  const commitImagePlacement = (next: SourceImagePlacement) => {
    const item = active;
    const doc = item?.doc;
    const current = doc?.sourceImage;
    if (!item || !doc || !current) return;
    try {
      const updatedDoc = updateSourceImagePlacement(doc, next);
      const oldCrop = current.crop ?? { x: 0, y: 0, width: current.sourceWidth, height: current.sourceHeight };
      const newCrop = updatedDoc.sourceImage?.crop ?? oldCrop;
      const cropChanged = ["x", "y", "width", "height"].some((key) =>
        Math.abs(oldCrop[key as keyof typeof oldCrop] - newCrop[key as keyof typeof newCrop]) > 1e-6);
      const entry = commitDoc(updatedDoc, cropChanged ? "Image crop" : "Image transform");
      if (!cropChanged || !entry) return;
      // Cropping changes which source pixels are traced. Run the worker with
      // the already committed placement, then complete the history entry with
      // the actual final paths rather than an intermediate affine preview.
      const latest = itemsRef.current.find((candidate) => candidate.id === item.id);
      if (!latest?.doc) return;
      void traceItem({ ...latest, doc: updatedDoc }, settingsRef.current).then((traced) => {
        if (traced.id === item.id && traced.status === "done" && traced.doc) {
          history.updateAfter(item.id, entry.id, historyState(traced, traced.doc, new Set()));
          setHistTick((value) => value + 1);
        }
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    }
  };

  const setImagePlacementMode = (mode: "fit" | "fill" | "original") => {
    const doc = active?.doc;
    const current = doc?.sourceImage;
    if (!doc || !current) return;
    const crop = current.crop ?? { x: 0, y: 0, width: current.sourceWidth, height: current.sourceHeight };
    const placement = computeImagePlacement(crop.width, crop.height, activeArtboard(doc), mode);
    commitImagePlacement({
      ...current, ...placement,
      sourceWidth: current.sourceWidth, sourceHeight: current.sourceHeight,
      crop, rotation: 0, scale: placement.width / crop.width, proportional: true, mode,
    });
  };

  const resetImagePlacement = () => {
    const doc = active?.doc;
    const current = doc?.sourceImage;
    if (!doc || !current) return;
    const placement = computeImagePlacement(current.sourceWidth, current.sourceHeight, activeArtboard(doc), "fit");
    commitImagePlacement({
      ...current, ...placement, crop: { x: 0, y: 0, width: current.sourceWidth, height: current.sourceHeight },
      rotation: 0, proportional: true, mode: "fit",
    });
  };

  const updateImagePlacement = (patch: Partial<SourceImagePlacement>) => {
    const doc = active?.doc;
    const current = doc?.sourceImage;
    if (!doc || !current) return;
    const crop = patch.crop ?? current.crop ?? { x: 0, y: 0, width: current.sourceWidth, height: current.sourceHeight };
    const proportional = patch.proportional ?? current.proportional ?? true;
    const next: SourceImagePlacement = { ...current, ...patch, crop, proportional, mode: "custom" };
    const cropRatio = crop.height / crop.width;
    // Width is the driving dimension when both fields are supplied while the
    // lock is on. With the lock off, width and height remain independent.
    if (patch.width !== undefined && proportional) next.height = next.width * cropRatio;
    else if (patch.height !== undefined && proportional) next.width = next.height / cropRatio;
    if (!(next.width > 0) || !(next.height > 0)) return;
    next.scale = next.width / crop.width;
    commitImagePlacement(next);
  };

  const selGuardId = (doc: Doc, id: string): boolean => {
    const f = findPath(doc, id);
    if (!f || f.layer.locked || f.path.locked) return false;
    if (activeGroup && f.path.group !== activeGroup) return false;
    return true;
  };

  /* ---------- Phase 2: drawing, direct editing, appearance, isolation ---------- */

  /** Insert a newly drawn path (pen/pencil/shapes). Open paths always render
   *  stroked (fill ignored; stroke defaults to black if unset) — an open
   *  path with only a fill would paint a sharp-edged blob. */
  const handleDrawPath = (d: string) => {
    const doc = active?.doc;
    if (!doc || !d) return;
    const style: DrawStyle = { ...drawStyle };
    if (!anchorList(d).closed) {
      if (!style.stroke) style.stroke = "#000000";
      style.fill = "none";
    }
    const { doc: nd, id } = insertPath(doc, d, style);
    if (!id) return;
    commitDoc(nd, t.penTool, new Set([id]));
  };

  const textOutline = async (style: TextStyle) => {
    const validation = validateTextStyle(style);
    if (validation) throw new Error(validation);
    const font = await loadTextFont(style.fontFamily, style.fontWeight);
    const outline = outlineText(style, font);
    if (!outline.d) throw new Error("Text needs at least one visible glyph.");
    return outline;
  };

  const createText = async (style: TextStyle) => {
    const itemId = active?.id ?? activeIdRef.current;
    if (!itemId) throw new Error("Create a document before adding text.");
    const outline = await textOutline(style);
    // Re-read after the asynchronous font load so a document switch cannot
    // insert this text into a different document.
    const item = itemsRef.current.find((candidate) => candidate.id === itemId);
    if (!item?.doc) throw new Error("The document is no longer available.");
    const inserted = insertPath(item.doc, outline.d, {
      ...drawStyle, fill: drawStyle.fill === "none" ? "#000000" : drawStyle.fill,
    });
    const nextDoc = setTextStyle(inserted.doc, inserted.id, style);
    commitDocForItem(item, nextDoc, "Add vector text", new Set([inserted.id]));
  };

  const updateText = async (id: string, style: TextStyle) => {
    const itemId = active?.id ?? activeIdRef.current;
    if (!itemId) return;
    const outline = await textOutline(style);
    const item = itemsRef.current.find((candidate) => candidate.id === itemId);
    if (!item?.doc || !findPath(item.doc, id)?.path.text) throw new Error("The text object is no longer available.");
    const styled = updateTextStyle(item.doc, id, style);
    const nextDoc = replacePathGeometry(styled, id, outline.d);
    commitDocForItem(item, nextDoc, "Edit vector text", new Set([id]));
  };

  /** Direct-selection anchor edit commit (geometry replaced in place). */
  const handleReplacePath = (li: number, pi: number, d: string) => {
    const item = active;
    const doc = item?.doc;
    if (!item || !doc) return;
    const pid = doc.layers[li]?.paths[pi]?.id;
    if (!pid) return;
    const cur = findPath(doc, pid)?.path.d;
    if (cur === d) return;
    commitDoc(replacePathD(doc, pid, d), t.directTool);
  };

  const applyStyleSel = (patch: PathStylePatch) => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    // Appearance panel: "None" must be stored as the explicit "none"
    // sentinel (null in updatePathStyles means "inherit layer color").
    const p2: PathStylePatch = { ...patch };
    if (p2.fill === null) p2.fill = "none";
    if (p2.stroke === null) p2.stroke = "none";
    commitDoc(updatePathStyles(doc, [...selectedIds], p2), t.appearance);
  };

  const selectSame = (kind: "fill" | "stroke" | "opacity") => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const first = [...selectedIds].map((id) => findPath(doc, id)).find(Boolean);
    if (!first) return;
    const effFill = (l: Doc["layers"][number], pth: Doc["layers"][number]["paths"][number]) => pth.fill ?? l.color;
    const targetFill = effFill(first.layer, first.path);
    const targetStroke = first.path.stroke ?? null;
    const targetOpacity = first.path.opacity ?? 1;
    const out = new Set<string>();
    doc.layers.forEach((l) => {
      if (!l.visible) return;
      l.paths.forEach((pth) => {
        if (pth.visible === false) return;
        const match = kind === "fill" ? effFill(l, pth) === targetFill
          : kind === "stroke" ? (pth.stroke ?? null) === targetStroke
          : (pth.opacity ?? 1) === targetOpacity;
        if (match) out.add(pth.id);
      });
    });
    setSelectedIds(out);
  };

  const simplifySel = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const bb = pathsBBox(doc, selectedIds);
    if (!bb) return;
    const tol = Math.max(0.6, Math.hypot(bb.maxX - bb.minX, bb.maxY - bb.minY) * 0.02);
    let nd = doc;
    selectedIds.forEach((id) => {
      const f = findPath(nd, id);
      if (f) nd = replacePathD(nd, id, simplifyAnchorsD(f.path.d, tol));
    });
    if (nd !== doc) commitDoc(nd, t.simpSimplify);
  };

  const straightenSel = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    let nd = doc;
    selectedIds.forEach((id) => {
      const f = findPath(nd, id);
      if (f) nd = replacePathD(nd, id, straightenD(f.path.d, 0.35));
    });
    if (nd !== doc) commitDoc(nd, t.simpStraighten);
  };

  const reverseSelection = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    let next = doc;
    for (const id of selectedIds) {
      const found = findPath(next, id);
      if (found && !found.layer.locked && !found.path.locked) next = replacePathD(next, id, reverseSubpathD(found.path.d));
    }
    if (next !== doc) commitDoc(next, "Reverse direction");
  };

  const createGradientForSelection = (draft: GradientDraft): string | null => {
    const doc = active?.doc;
    if (!doc) return null;
    const result = createGradient(doc, draft);
    if (!result) { showToast("Gradient could not be created. Check its values."); return null; }
    const ids = [...selectedIds];
    commitDoc(applyGradient(result.doc, ids, result.gradient.id), "Create gradient");
    return result.gradient.id;
  };
  const updateGradientForSelection = (id: string, patch: Partial<GradientDraft>) => {
    const doc = active?.doc;
    if (!doc) return;
    const next = updateGradient(doc, id, patch);
    if (next !== doc) commitDoc(next, "Edit gradient");
  };
  const applyGradientToSelection = (id: string) => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const next = applyGradient(doc, [...selectedIds], id);
    if (next !== doc) commitDoc(next, "Apply gradient");
  };

  const currentLayer = active?.doc?.layers.find((layer) => layer.id === activeLayerId)
    ?? active?.doc?.layers[active?.doc.layers.length - 1];
  const newLayer = () => {
    const doc = active?.doc;
    if (!doc) return;
    const next = addLayer(doc, `Layer ${doc.layers.length + 1}`);
    const layer = next.layers[next.layers.length - 1];
    setActiveLayerId(layer.id);
    commitDoc(next, "New layer", new Set());
  };
  const duplicateActiveLayer = () => {
    const doc = active?.doc;
    if (!doc || !currentLayer) return;
    const next = duplicateLayer(doc, currentLayer.id);
    const layer = next.layers[next.layers.length - 1];
    setActiveLayerId(layer.id);
    commitDoc(next, "Duplicate layer", new Set());
  };
  const deleteActiveLayer = () => {
    const doc = active?.doc;
    if (!doc || !currentLayer) return;
    commitDoc(deleteLayer(doc, currentLayer.id), "Delete layer", new Set());
    setActiveLayerId(undefined);
  };

  const changeWorkspace = (name: string) => {
    setWorkspacePreset(name);
    try { localStorage.setItem("vs-workspace", name); } catch { /* private mode */ }
    const presets: Record<string, { panel: PanelTab; hidden: boolean }> = {
      Essentials: { panel: "properties", hidden: false },
      "Vector Design": { panel: "layers", hidden: false },
      Illustration: { panel: "align", hidden: false },
      Tracing: { panel: "trace", hidden: false },
      Minimal: { panel: "trace", hidden: true },
    };
    const preset = presets[name] ?? presets.Essentials;
    setPanelTab(preset.panel);
    setDockHidden(preset.hidden);
    setMobilePanels(false);
  };

  const transformSel = (patch: { x?: number; y?: number; w?: number; h?: number; rotateDeg?: number }) => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const bb0 = pathsBBox(doc, unlockedSelected(doc));
    if (!bb0) return;
    const bb = { x: bb0.minX, y: bb0.minY, w: bb0.maxX - bb0.minX, h: bb0.maxY - bb0.minY };
    const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
    let matrix = identityMatrix();
    if (patch.rotateDeg) matrix = multiplyMatrix(rotateMatrix(patch.rotateDeg, cx, cy), matrix);
    if (patch.w !== undefined || patch.h !== undefined) {
      const sx = patch.w !== undefined && bb.w > 0 ? patch.w / bb.w : 1;
      const sy = patch.h !== undefined && bb.h > 0 ? patch.h / bb.h : 1;
      matrix = multiplyMatrix(scaleMatrix(sx, sy, cx, cy), matrix);
    }
    const dx = patch.x !== undefined ? patch.x - bb.x : 0;
    const dy = patch.y !== undefined ? patch.y - bb.y : 0;
    if (dx || dy) matrix = multiplyMatrix(translateMatrix(dx, dy), matrix);
    commitDoc(transformDocPaths(doc, unlockedSelected(doc), matrix), t.transformPanel);
  };

  /** Arrow-key nudge (1 unit, Shift = 10). Bursts within 900 ms on the same
   *  selection coalesce into a single undo step. */
  const nudgeSelection = (dx: number, dy: number) => {
    const item = active;
    const doc = item?.doc;
    if (!item || !doc || !selectedIds.size || (!dx && !dy)) return;
    const selKey = [...selectedIds].sort().join(",");
    lastTransformRef.current = { dx, dy };
    commitDoc(movePaths(doc, selectedIds, dx, dy), t.transformPanel, selectedIds, `nudge:${item.id}:${selKey}`);
  };

  /* Group isolation: swap the active doc for an isolated view (no history
     entry); edits commit normally against it; exiting folds the group back
     into the original doc as one undoable step. */
  const enterIsolation = (gid: string) => {
    const item = active;
    const doc = item?.doc;
    if (!item || !doc || isoRef.current) return;
    cancelTrace(item.id, true);
    isoRef.current = { itemId: item.id, groupId: gid, orig: doc };
    setActiveGroup(gid);
    setIsolatedGroup(gid);
    updateItems((prev) => prev.map((i) => (i.id === item.id ? withDoc(i, buildIsolatedDoc(doc, gid)) : i)));
    setSelectedIds((prev) => new Set([...prev].filter((id) => findPath(doc, id)?.path.group === gid)));
  };

  const exitIsolation = () => {
    const iso = isoRef.current;
    isoRef.current = null;
    setIsolatedGroup(null);
    setActiveGroup(null);
    if (!iso) return;
    const cur = itemsRef.current.find((i) => i.id === iso.itemId);
    if (!cur?.doc) return;
    cancelTrace(iso.itemId, true);
    const committed = commitIsolatedDoc(iso.orig, iso.groupId, cur.doc);
    const before = historyState(cur, iso.orig, selectedIds);
    const after = historyState(cur, committed, selectedIds);
    recordHistory(iso.itemId, t.exitIsolation, before, after);
    updateItems((prev) => prev.map((i) => (i.id === iso.itemId ? withDoc(i, committed) : i)));
  };

  const isolateSelection = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    for (const id of selectedIds) {
      const g = findPath(doc, id)?.path.group;
      if (g) { enterIsolation(g); return; }
    }
    showToast(t.noResult);
  };

  /** Effective appearance of the first selected path (panel display). */
  const selStyle = (() => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return null;
    for (const id of selectedIds) {
      const f = findPath(doc, id);
      if (f) {
        return {
          fill: f.path.fill ?? f.layer.color,
          stroke: f.path.stroke ?? null,
          strokeWidth: f.path.strokeWidth ?? 1,
          opacity: f.path.opacity ?? 1,
        };
      }
    }
    return null;
  })();

  const selTransform = (() => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return null;
    const bb = pathsBBox(doc, selectedIds);
    if (!bb) return null;
    return { x: Math.round(bb.minX), y: Math.round(bb.minY), w: Math.max(1, Math.round(bb.maxX - bb.minX)), h: Math.max(1, Math.round(bb.maxY - bb.minY)) };
  })();

  /** Magic eraser: removes the clicked path AND anything underneath it at
   *  that point so it leaves transparency (never reveals a shape below). */
  const erasePath = (li: number, pi: number, x: number, y: number) => {
    const item = active;
    const doc = item?.doc;
    if (!item?.result || !doc) return;
    const clickedId = idAt(item, li, pi);
    const clicked = clickedId ? findPath(doc, clickedId) : null;
    if (!clicked || clicked.layer.locked || clicked.path.locked) return;
    const res = item.result;
    const kill = new Set<string>([clickedId!]);
    const bgFlags = res.layers.map((l) => isBackgroundLayer(l, res.width, res.height));
    doc.layers.forEach((l, lj) => {
      if (l.locked) return;
      l.paths.forEach((p, pj) => {
        if (p.id === clickedId || p.locked) return;
        const beneath = lj < clicked.layerIndex || (lj === clicked.layerIndex && pj < clicked.pathIndex) || bgFlags[lj];
        if (!beneath) return;
        const b = pathBBox(p.d);
        if (!b || x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) return;
        if (pathContainsPoint(p.d, x, y)) kill.add(p.id);
      });
    });
    commitDoc(deletePaths(doc, kill), t.magicEraser, new Set());
  };

  const onSelectPath = (li: number, pi: number, additive: boolean) => {
    const item = active;
    if (!item?.doc) return;
    const id = idAt(item, li, pi);
    if (!id || !selGuardId(item.doc, id)) return;
    setSelectedIds((prev) => {
      if (additive) {
        const s2 = new Set(prev);
        if (s2.has(id)) s2.delete(id); else s2.add(id);
        return s2;
      }
      return prev.has(id) ? prev : new Set([id]);
    });
  };

  const onSelectMany = (keys: string[], additive: boolean) => {
    const item = active;
    if (!item?.doc) return;
    const doc = item.doc;
    const ids = keys
      .map((k) => { const { li, pi } = parseKey(k); return idAt(item, li, pi); })
      .filter((id): id is string => !!id && selGuardId(doc, id));
    setSelectedIds((prev) => (additive ? new Set([...prev, ...ids]) : new Set(ids)));
  };

  const eligibleIds = (doc: Doc, respectGroup = true): string[] => {
    const out: string[] = [];
    for (const l of doc.layers) {
      if (l.locked || !l.visible) continue;
      for (const p of l.paths) {
        if (p.locked || p.visible === false) continue;
        if (respectGroup && activeGroup && p.group !== activeGroup) continue;
        out.push(p.id);
      }
    }
    return out;
  };

  const selectAllPaths = () => { const d = active?.doc; if (d) setSelectedIds(new Set(eligibleIds(d))); };
  const deselectPaths = () => setSelectedIds(new Set());
  const selectInverse = () => {
    const d = active?.doc; if (!d) return;
    setSelectedIds((prev) => new Set(eligibleIds(d).filter((id) => !prev.has(id))));
  };

  const unlockedSelected = (doc: Doc): Set<string> =>
    new Set([...selectedIds].filter((id) => { const f = findPath(doc, id); return !!f && !f.layer.locked && !f.path.locked; }));

  const deleteSelected = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const kill = unlockedSelected(doc);
    if (!kill.size) return;
    commitDoc(deletePaths(doc, kill), t.delete, new Set());
  };

  const moveSelected = (items: { li: number; pi: number }[], dx: number, dy: number) => {
    const item = active;
    const doc = item?.doc;
    if (!doc || (!dx && !dy)) return;
    const ids = new Set<string>();
    for (const { li, pi } of items) { const id = idAt(item, li, pi); if (id) ids.add(id); }
    if (!ids.size) return;
    lastTransformRef.current = { dx, dy };
    commitDoc(movePaths(doc, ids, dx, dy), "Move", selectedIds, `move:${item.id}:${[...ids].sort().join(",")}`);
  };

  const recolorSelected = (hex: string) => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const { doc: nd, movedIds } = recolorPaths(doc, unlockedSelected(doc), hex);
    if (movedIds.size) commitDoc(nd, "Recolor", movedIds);
  };

  const groupSelected = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const { doc: nd } = groupPaths(doc, selectedIds, `${t.group} ${++groupSeqRef.current}`);
    commitDoc(nd, t.group);
  };

  const ungroupSelected = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const gids = new Set<string>();
    selectedIds.forEach((id) => { const g = findPath(doc, id)?.path.group; if (g) gids.add(g); });
    if (!gids.size) return;
    const all = new Set<string>();
    doc.layers.forEach((l) => l.paths.forEach((p) => { if (p.group && gids.has(p.group)) all.add(p.id); }));
    commitDoc(ungroupPaths(doc, all), t.ungroup);
  };

  const separatePaths = (ids: Set<string> | null) => {
    const doc = active?.doc;
    if (!doc) return;
    const { doc: nd, changed, piecesOf } = replacePaths(doc, ids, (d) => {
      const pieces = splitSubpaths(d);
      return pieces.length > 1 ? pieces : null;
    });
    if (!changed) return;
    const newSel = ids ? new Set([...ids].flatMap((id) => piecesOf.get(id) ?? [id])) : undefined;
    commitDoc(nd, t.separateObjects, newSel);
  };

  const knifeStroke = (pts: { x: number; y: number }[]) => {
    const doc = active?.doc;
    if (!doc || pts.length < 2) return;
    const targets = new Set<string>();
    for (const l of doc.layers) {
      if (l.locked || !l.visible) continue;
      for (const p of l.paths) {
        if (p.locked || p.visible === false) continue;
        if (selectedIds.size && !selectedIds.has(p.id)) continue;
        if (activeGroup && p.group !== activeGroup) continue;
        targets.add(p.id);
      }
    }
    if (!targets.size) return;
    const { doc: nd, changed, piecesOf } = replacePaths(doc, targets, (d) => {
      let pieces = [d];
      for (let i = 0; i < pts.length - 1; i++) {
        pieces = pieces.flatMap((pc) => slicePathByLine(pc, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y));
      }
      return pieces.length === 1 && pieces[0] === d ? null : pieces;
    });
    if (!changed) return;
    const newSel = selectedIds.size ? new Set([...selectedIds].flatMap((id) => piecesOf.get(id) ?? [id])) : undefined;
    commitDoc(nd, t.knife, newSel);
  };

  const lockSelection = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    commitDoc(setPathsLocked(doc, selectedIds, true), t.lockSelection, new Set());
  };
  const unlockAllPaths = () => {
    const doc = active?.doc;
    if (!doc) return;
    const ids = new Set<string>();
    doc.layers.forEach((l) => l.paths.forEach((p) => { if (p.locked) ids.add(p.id); }));
    if (ids.size) commitDoc(setPathsLocked(doc, ids, false), t.unlockAll);
  };
  const hideSelection = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    commitDoc(setPathsVisible(doc, selectedIds, false), t.hideSelection, new Set());
  };
  const showAllPaths = () => {
    const doc = active?.doc;
    if (!doc) return;
    const ids = new Set<string>();
    doc.layers.forEach((l) => l.paths.forEach((p) => { if (p.visible === false) ids.add(p.id); }));
    if (ids.size) commitDoc(setPathsVisible(doc, ids, true), t.showAll);
  };

  const arrangeSelection = (mode: ArrangeMode) => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const label = mode === "front" ? t.arrangeFront : mode === "forward" ? t.arrangeForward : mode === "backward" ? t.arrangeBackward : t.arrangeBack;
    commitDoc(arrangePaths(doc, unlockedSelected(doc), mode), label);
  };

  const alignSelection = (mode: AlignMode) => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    let target = pathsBBox(doc, selectedIds);
    if (!target) return;
    if (selectedIds.size === 1) {
      const a = activeArtboard(doc);
      target = { minX: a.x, minY: a.y, maxX: a.x + a.w, maxY: a.y + a.h };
    }
    commitDoc(alignPaths(doc, unlockedSelected(doc), mode, target), "Align");
  };

  const distributeSelection = (axis: "x" | "y") => {
    const doc = active?.doc;
    if (!doc || selectedIds.size < 3) return;
    commitDoc(distributePaths(doc, selectedIds, axis), axis === "x" ? t.distributeH : t.distributeV);
  };

  const duplicateSelection = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const { doc: d1, newIds } = duplicatePaths(doc, unlockedSelected(doc));
    if (!newIds.size) return;
    lastTransformRef.current = { dx: 10, dy: 10 };
    commitDoc(movePaths(d1, newIds, 10, 10), t.duplicate, newIds);
  };

  /** Ctrl+D: repeat last transform if there is one, else duplicate. */
  const transformAgain = () => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const d = lastTransformRef.current;
    if (!d) { duplicateSelection(); return; }
    commitDoc(movePaths(doc, unlockedSelected(doc), d.dx, d.dy), t.transformAgain);
  };

  const copySelection = () => {
    const doc = active?.doc;
    if (!doc) return;
    const paths: { path: DocPath; color: string }[] = [];
    for (const layer of doc.layers) for (const path of layer.paths) {
      if (selectedIds.has(path.id)) paths.push({ path: structuredClone(path), color: layer.color });
    }
    clipboardRef.current = {
      paths,
      groups: { ...doc.groups },
      groupTree: structuredClone(doc.groupTree ?? []),
    };
  };
  const cutSelection = () => { copySelection(); deleteSelected(); };
  const pastePaths = (inPlace: boolean) => {
    const doc = active?.doc;
    const clip = clipboardRef.current;
    if (!doc || !clip.paths.length) return;
    let out = cloneDoc(doc);
    const groupTree = structuredClone(out.groupTree ?? []);
    out.groupTree = groupTree;
    const newIds = new Set<string>();
    const groupMap = new Map<string, string>();
    const newGroup = (oldId: string): string => {
      const existing = groupMap.get(oldId);
      if (existing) return existing;
      let id: string;
      do { id = `g${++out.seq}`; } while (groupTree.some((node) => node.id === id) || out.groups[id]);
      const source = clip.groupTree.find((node) => node.id === oldId);
      const node: GroupNode = {
        id, name: source?.name ?? clip.groups[oldId] ?? oldId,
        parentId: source?.parentId ? newGroup(source.parentId) : null,
        children: [], visible: source?.visible, locked: source?.locked,
      };
      groupMap.set(oldId, id);
      groupTree.push(node);
      out.groups[id] = node.name;
      if (node.parentId) {
        const parent = groupTree.find((candidate) => candidate.id === node.parentId);
        if (parent && !parent.children.includes(id)) parent.children.push(id);
      }
      return id;
    };
    for (const { path: source, color } of clip.paths) {
      let layer = out.layers.find((candidate) => normalizeColor(candidate.color) === normalizeColor(color));
      if (!layer) {
        layer = { id: `l${out.layers.length + 1}-${++out.seq}`, color: normalizeColor(color), visible: true, paths: [] };
        out.layers.push(layer);
      }
      const id = `p${++out.seq}`;
      const path: DocPath = {
        ...structuredClone(source), id,
        group: source.group ? newGroup(source.group) : null,
        artboardIds: source.artboardIds ? [...source.artboardIds] : out.artboards.map((artboard) => artboard.id),
      };
      layer.paths.push(path);
      newIds.add(id);
      const groupNode = path.group ? out.groupTree.find((node) => node.id === path.group) : undefined;
      if (groupNode && !groupNode.children.includes(id)) groupNode.children.push(id);
      for (const artboard of out.artboards) {
        if (!path.artboardIds?.includes(artboard.id)) continue;
        artboard.pathIds = [...new Set([...(artboard.pathIds ?? []), id])];
      }
    }
    if (!inPlace) out = transformDocPaths(out, newIds, translateMatrix(10, 10));
    commitDoc(out, inPlace ? t.pasteInPlace : t.paste, newIds);
  };

  const renameLayer = (idx: number, name: string) => {
    const doc = active?.doc;
    const layer = doc?.layers[idx];
    if (!doc || !layer) return;
    commitDoc(updateLayer(doc, layer.id, { name: name || undefined }), "Rename layer");
  };

  const toggleLockLayer = (idx: number) => {
    const doc = active?.doc;
    const layer = doc?.layers[idx];
    if (!doc || !layer) return;
    commitDoc(updateLayer(doc, layer.id, { locked: !layer.locked }), t.lock);
  };

  const reorderLayer = (idx: number, dir: 1 | -1) => {
    const doc = active?.doc;
    const layer = doc?.layers[idx];
    if (!doc || !layer) return;
    commitDoc(moveLayer(doc, layer.id, dir), "Reorder layer");
  };

  const recolorLayer = (idx: number, hex: string) => {
    const doc = active?.doc;
    const layer = doc?.layers[idx];
    if (!doc || !layer) return;
    commitDoc(updateLayer(doc, layer.id, { color: normalizeColor(hex) }), "Recolor layer");
  };

  const escapeSel = () => {
    if (isolatedGroup) exitIsolation();
    else if (activeGroup) setActiveGroup(null);
    else if (selectedIds.size) setSelectedIds(new Set());
  };

  /* ---------- Phase 1: save / print / workspace mutation helpers ---------- */
  const saveDocNow = useCallback(async (announce = true) => {
    try {
      for (const i of itemsRef.current) {
        if (i.doc) await saveDocRecord(i.id, serializeDoc(i.doc), i.file ?? null, i.name, true);
      }
      await saveMetaValue("settings", settingsRef.current);
      if (announce) showToast(tRef.current.savedLocal);
    } catch (error) {
      showToast(`Save failed: ${storageErrorText(error)}`);
    }
  }, [showToast]);

  const [printSvg, setPrintSvg] = useState<string | null>(null);
  const printDoc = () => {
    const item = exportableItem();
    if (!item) return;
    const b = buildFor(item);
    if (!b) return;
    setPrintSvg(b.svg);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.print();
      setTimeout(() => setPrintSvg(null), 800);
    }));
  };

  /** Mutate active doc without a history entry (view preferences). */
  const mutateDocQuiet = (fn: (doc: Doc) => void) => {
    const item = active;
    if (!item?.doc) return;
    const nd = cloneDoc(item.doc);
    fn(nd);
    updateItems((prev) => prev.map((i) => (i.id === item.id ? withDoc(i, nd) : i)));
  };

  const toggleWsFlag = (key: "rulers" | "gridShow" | "snapGrid" | "snapPoint" | "smartGuides" | "guidesLocked") => {
    mutateDocQuiet((d) => { d.workspace[key] = !d.workspace[key]; });
  };
  const toggleOutline = () => setOutline((v) => !v);

  const saveAsDoc = () => {
    const item = active;
    if (!item?.doc) return;
    download(`${sanitizeName(item.projectName || item.name)}.vstudio.json`, new Blob([serializeDoc(item.doc)], { type: "application/json" }));
  };

  const revertDoc = async () => {
    const item = active;
    if (!item?.doc) return;
    try {
      const { docs, issues } = await loadAutosave();
      if (issues.length) showToast(recoveryText(issues));
      const rec = docs.find((d) => d.record.id === item.id);
      const doc = rec ? parseDoc(rec.record.docJson) : null;
      if (!doc) { showToast("No valid local save is available to revert."); return; }
      commitDoc(doc, tRef.current.revertDoc);
    } catch (error) { showToast(`Revert failed: ${storageErrorText(error)}`); }
  };

  const activateImportedDoc = (doc: Doc, fileName: string, file: File) => {
    const existing = itemsRef.current.find((item) => item.id === doc.id);
    if (existing) {
      activateDocument(existing.id);
      showToast(`“${doc.title}” is already open; the existing document was not overwritten.`);
      return false;
    }
    const item = itemFromDoc(doc, fileName, file);
    updateItems((prev) => [...prev, item]);
    activateDocument(doc.id);
    setProjectName(doc.title);
    setSelectedIds(new Set());
    setActiveGroup(null);
    history.setCurrent(doc.id, historyState(item, doc, new Set()));
    setHistTick((value) => value + 1);
    return true;
  };

  const openProjectFile = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw new Error("Project exceeds the 20 MB limit.");
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const candidate = parsed && typeof parsed === "object" && "doc" in parsed ? (parsed as { doc: unknown }).doc : parsed;
      const doc = parseDoc(JSON.stringify(candidate));
      if (!doc) throw new Error("Invalid or unsupported Vector Studio project.");
      activateImportedDoc(doc, file.name, file);
    } catch (error) { showToast(`Could not open project: ${error instanceof Error ? error.message : String(error)}`); }
  };

  const importSvgFile = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw new Error("SVG exceeds the 20 MB import limit.");
      const imported = importSvgDocument(await file.text(), sanitizeName(file.name));
      if (activateImportedDoc(imported.doc, file.name, file) && imported.warnings.length) {
        showToast(`SVG imported with ${imported.warnings.length} compatibility note${imported.warnings.length === 1 ? "" : "s"}.`);
      }
    } catch (error) { showToast(`Could not import SVG: ${error instanceof Error ? error.message : String(error)}`); }
  };

  const openPanel = (tab: PanelTab) => { setPanelTab(tab); setDockHidden(false); setMobilePanels(true); };

  const clearGuides = () => {
    const doc = active?.doc;
    if (!doc || !doc.workspace.guides.length) return;
    const nd = cloneDoc(doc);
    nd.workspace.guides = [];
    commitDoc(nd, t.clearGuides);
  };

  const setActiveArtboardId = (id: string) => mutateDocQuiet((d) => { d.activeArtboardId = id; });
  const addArtboardPreset = (presetId: string) => {
    const doc = active?.doc; if (!doc) return;
    const preset = ARTBOARD_PRESETS.find((x) => x.id === presetId);
    const [w, h] = preset ? presetSizePx(preset) : [800, 600];
    const name = presetId === "a4" ? t.presetA4 : presetId === "letter" ? t.presetLetter : presetId === "hd" ? t.presetHd : presetId === "square" ? t.presetSquare : presetId === "story" ? t.presetStory : t.presetWeb;
    commitDoc(addArtboard(doc, name, w, h).doc, t.addArtboard);
  };
  const addBlankArtboard = () => { const doc = active?.doc; if (doc) commitDoc(addArtboard(doc).doc, t.addArtboard); };
  const duplicateArtboardById = (id: string) => {
    const doc = active?.doc;
    if (!doc) return;
    const duplicated = duplicateArtboard(doc, id);
    commitDoc(duplicateArtboardContent(duplicated.doc, id, duplicated.id), t.duplicateArtboard);
  };
  const deleteArtboardById = (id: string) => { const doc = active?.doc; if (doc) commitDoc(deleteArtboard(doc, id), t.deleteArtboard); };
  const renameArtboard = (id: string, name: string) => mutateDocQuiet((d) => { const a = d.artboards.find((x) => x.id === id); if (a) a.name = name; });
  const updateActiveArtboard = (patch: { name?: string; x?: number; y?: number; w?: number; h?: number }) => {
    const item = active;
    const doc = item?.doc;
    if (!item || !doc) return;
    const artboard = doc.artboards.find((candidate) => candidate.id === doc.activeArtboardId);
    if (!artboard) return;
    if ((patch.w !== undefined && (!(patch.w > 0) || !Number.isFinite(patch.w)))
      || (patch.h !== undefined && (!(patch.h > 0) || !Number.isFinite(patch.h)))) return;
    const next = cloneDoc(doc);
    const target = next.artboards.find((candidate) => candidate.id === next.activeArtboardId);
    if (!target) return;
    Object.assign(target, patch);
    // Document dimensions describe the active sheet only. They are not a
    // scale factor for the placed raster or its editable vector paths.
    next.width = target.w; next.height = target.h;
    commitDoc(next, "Artboard size", undefined, `artboard:${item.id}:${target.id}`, false);
  };

  const createArtboardRect = (x: number, y: number, w: number, h: number) => {
    const doc = active?.doc; if (!doc) return;
    const nd = cloneDoc(doc);
    const id = uid();
    nd.artboards.push({ id, name: `${t.artboardName} ${nd.artboards.length + 1}`, x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)), background: { mode: "white" } });
    nd.activeArtboardId = id;
    commitDoc(nd, t.addArtboard);
  };
  const createGuide = (axis: "x" | "y", pos: number) => { const doc = active?.doc; if (doc) commitDoc(addGuide(doc, axis, pos), t.showGuides); };
  const moveGuideById = (id: string, pos: number) => { const doc = active?.doc; if (doc) commitDoc(moveGuide(doc, id, pos), t.showGuides); };
  const deleteGuideById = (id: string) => { const doc = active?.doc; if (doc) commitDoc(deleteGuide(doc, id), t.clearGuides); };

  const setActiveArtboardBackground = (background: import("../src/lib/doc").DocBackground) => {
    const doc = active?.doc;
    if (!doc) return;
    const next = cloneDoc(doc);
    const artboard = next.artboards.find((a) => a.id === next.activeArtboardId) ?? next.artboards[0];
    artboard.background = { ...background };
    commitDoc(next, "Artboard background");
  };
  const setDocTitle = (v: string) => {
    const item = active;
    if (!item?.doc) return;
    setProjectName(v);
    updateItems((prev) => prev.map((i) => {
      if (i.id !== item.id) return i;
      const nd = cloneDoc(i.doc!);
      nd.title = v;
      return { ...withDoc(i, nd), projectName: v };
    }));
  };
  const setDocUnits = (u: Doc["units"]) => mutateDocQuiet((d) => { d.units = u; });

  const keyHandlersRef = useRef({
    undo, redo, exportSvg, deleteSelected, groupSelected, ungroupSelected, escapeSel,
    saveDocNow, printDoc, selectAllPaths, deselectPaths, selectInverse, toggleWsFlag, toggleOutline,
    cutSelection, copySelection, pastePaths, transformAgain,
    lockSelection, hideSelection, nudgeSelection,
    arrangeFront: () => arrangeSelection("front"), arrangeForward: () => arrangeSelection("forward"),
    arrangeBackward: () => arrangeSelection("backward"), arrangeBack: () => arrangeSelection("back"),
  });
  useEffect(() => {
    keyHandlersRef.current = {
      undo, redo, exportSvg, deleteSelected, groupSelected, ungroupSelected, escapeSel,
      saveDocNow, printDoc, selectAllPaths, deselectPaths, selectInverse, toggleWsFlag, toggleOutline,
      cutSelection, copySelection, pastePaths, transformAgain,
      lockSelection, hideSelection, nudgeSelection,
      arrangeFront: () => arrangeSelection("front"), arrangeForward: () => arrangeSelection("forward"),
      arrangeBackward: () => arrangeSelection("backward"), arrangeBack: () => arrangeSelection("back"),
    };
  });

  /* ---------- keyboard shortcuts ---------- */
  // Latest handlers via ref so the once-registered listener never goes stale.
  useEffect(() => {
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
    };
    const down = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "o") { e.preventDefault(); fileInputRef.current?.click(); return; }
      if (mod && k === "e") { e.preventDefault(); keyHandlersRef.current.exportSvg(); return; }
      if (mod && k === "s") { e.preventDefault(); void keyHandlersRef.current.saveDocNow(); return; }
      if (mod && k === "p") { e.preventDefault(); keyHandlersRef.current.printDoc(); return; }
      if (mod && (e.key === "+" || e.key === "=")) { e.preventDefault(); artboardRef.current?.zoomBy(1.4); return; }
      if (mod && e.key === "-") { e.preventDefault(); artboardRef.current?.zoomBy(1 / 1.4); return; }
      if (mod && e.key === "0") { e.preventDefault(); artboardRef.current?.fit(); return; }
      if (mod && k === "r") { e.preventDefault(); keyHandlersRef.current.toggleWsFlag("rulers"); return; }
      if (mod && k === "y") { e.preventDefault(); keyHandlersRef.current.toggleOutline(); return; }
      if (mod && k === "u") { e.preventDefault(); keyHandlersRef.current.toggleWsFlag("smartGuides"); return; }
      if (typing()) return;
      if (mod && k === "g") { e.preventDefault(); if (e.shiftKey) keyHandlersRef.current.ungroupSelected(); else keyHandlersRef.current.groupSelected(); return; }
      if (mod && k === "z" && !e.shiftKey) { e.preventDefault(); keyHandlersRef.current.undo(); return; }
      if (mod && ((k === "z" && e.shiftKey) || (k === "y" && e.altKey))) { e.preventDefault(); keyHandlersRef.current.redo(); return; }
      if (mod && k === "a") { e.preventDefault(); if (e.shiftKey) keyHandlersRef.current.deselectPaths(); else keyHandlersRef.current.selectAllPaths(); return; }
      if (mod && k === "x") { e.preventDefault(); keyHandlersRef.current.cutSelection(); return; }
      if (mod && k === "c") { e.preventDefault(); keyHandlersRef.current.copySelection(); return; }
      if (mod && k === "v") {
        e.preventDefault();
        if (Date.now() - lastImagePasteRef.current > 500) keyHandlersRef.current.pastePaths(e.shiftKey);
        return;
      }
      if (mod && k === "d") { e.preventDefault(); keyHandlersRef.current.transformAgain(); return; }
      if (mod && e.key === "2") { e.preventDefault(); keyHandlersRef.current.lockSelection(); return; }
      if (mod && e.key === "3") { e.preventDefault(); keyHandlersRef.current.hideSelection(); return; }
      if (mod && e.altKey && e.key === "]") { e.preventDefault(); keyHandlersRef.current.arrangeFront(); return; }
      if (mod && e.altKey && e.key === "[") { e.preventDefault(); keyHandlersRef.current.arrangeBack(); return; }
      if (mod && e.key === "]") { e.preventDefault(); keyHandlersRef.current.arrangeForward(); return; }
      if (mod && e.key === "[") { e.preventDefault(); keyHandlersRef.current.arrangeBackward(); return; }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); keyHandlersRef.current.deleteSelected(); return; }
      if (e.key === "Escape") { keyHandlersRef.current.escapeSel(); return; }
      if (e.code === "Space" && !e.repeat) { e.preventDefault(); artboardRef.current?.cancelDrafts(); setSpaceHeld(true); }
      else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
        const dy = e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0;
        keyHandlersRef.current.nudgeSelection(dx, dy);
      }
      else if (e.key.toLowerCase() === "v") changeTool("select");
      else if (e.key.toLowerCase() === "a") changeTool("direct");
      else if (e.key.toLowerCase() === "h") changeTool("hand");
      else if (e.key.toLowerCase() === "z") changeTool("zoom");
      else if (e.key.toLowerCase() === "i") changeTool("image");
      else if (e.key.toLowerCase() === "p") changeTool("pen");
      else if (e.key.toLowerCase() === "n") changeTool("pencil");
      else if (e.key.toLowerCase() === "m") changeTool("rect");
      else if (e.key.toLowerCase() === "l") changeTool("ellipse");
      else if (e.key.toLowerCase() === "q") changeTool("lasso");
      else if (e.key.toLowerCase() === "k") changeTool("knife");
      else if (e.key === "\\") changeTool("line");
      else if (e.key.toLowerCase() === "b" && !e.repeat) setCompareHold(true);
      else if (e.key.toLowerCase() === "f") artboardRef.current?.fit();
      else if (e.shiftKey && e.key.toLowerCase() === "e") changeTool("eraser");
      else if (e.shiftKey && e.key.toLowerCase() === "o") changeTool("artboard");
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") { artboardRef.current?.cancelDrafts(); setSpaceHeld(false); }
      if (e.key.toLowerCase() === "b") setCompareHold(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  /* AI background removal: MediaPipe selfie segmentation (Apache-2.0),
     self-hosted from the npm package (WASM + models in public/selfie/), so
     it runs fully in-browser and offline. The legacy solution API is used
     because the tasks-vision assets are CDN-only. Person/portrait photos
     segment well; other photos fall back to the edge flood-fill above.
     (@imgly/background-removal was rejected: AGPL-3.0.) */
  const runAiRemove = async () => {
    const item = active;
    if (!item?.file || !item.rgba || aiBusy) return;
    setAiBusy(true);
    showToast(t.aiBusy);
    let seg: InstanceType<typeof SelfieSegmentationCtor> | null = null;
    try {
      const mod = await import("@mediapipe/selfie_segmentation");
      seg = new mod.SelfieSegmentation({ locateFile: (f: string) => `/selfie/${f}` });
      seg.setOptions({ modelSelection: 1 });
      const bmp = await createImageBitmap(item.file);
      const mask = await new Promise<HTMLCanvasElement | HTMLImageElement | ImageBitmap>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("segmentation timed out")), 90000);
        seg!.onResults((res) => { clearTimeout(timer); resolve(res.segmentationMask); });
        seg!.send({ image: bmp as unknown as HTMLCanvasElement }).catch((e) => { clearTimeout(timer); reject(e); });
      });
      bmp.close();
      const W = item.rgba.width, H = item.rgba.height;
      const mc = document.createElement("canvas");
      mc.width = W; mc.height = H;
      const mctx = mc.getContext("2d")!;
      mctx.drawImage(mask as CanvasImageSource, 0, 0, W, H);
      const md = mctx.getImageData(0, 0, W, H).data;
      const out = new Uint8ClampedArray(item.rgba.data);
      let kept = 0;
      for (let i = 0; i < out.length; i += 4) { if (md[i] > 128) kept++; else out[i + 3] = 0; }
      if (kept < (out.length / 4) * 0.02) {
        showToast("AI found no clear subject in this photo — edge flood-fill above still works.");
        return;
      }
      const masked: QueueItem = { ...item, rgba: { data: out.buffer as ArrayBuffer, width: W, height: H } };
      updateItems((prev) => prev.map((i) => (i.id === item.id ? masked : i)));
      const s2 = { ...settingsRef.current, removeBackground: false };
      settingsRef.current = s2;
      setSettings(s2);
      await traceItem(masked, s2);
      showToast("AI background removed ✓");
    } catch (err) {
      showToast(`AI removal unavailable here (${err instanceof Error ? err.message : String(err)}). It runs locally from self-hosted MediaPipe files; the edge flood-fill above still works.`);
    } finally {
      try { await seg?.close(); } catch { /* ignore */ }
      setAiBusy(false);
    }
  };

  const panelTitle = ({
    trace: t.imageTrace, layers: t.colorLayers, properties: t.properties, align: t.alignPanel,
    artboards: t.artboardsPanel, history: t.historyPanel, export: t.export,
    color: "Color", gradient: "Gradient", stroke: "Stroke", appearance: t.appearance, typography: "Typography", transform: t.transformPanel,
  } as Record<PanelTab, string>)[panelTab];

  return (
    <div id="vs-app" className="h-dvh flex flex-col" dir={isRtl(lang) ? "rtl" : "ltr"}>
      <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden
        onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
      <input ref={projectInputRef} type="file" accept=".vstudio.json,.json,application/json" hidden
        onChange={(e) => { void openProjectFile(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={svgInputRef} type="file" accept="image/svg+xml,.svg" hidden
        onChange={(e) => { void importSvgFile(e.target.files?.[0]); e.target.value = ""; }} />

      <MobileHeader
        title={active?.projectName || active?.name || ""}
        saveStatus={active ? "Autosave on" : "Ready"}
        canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo}
        onMenu={() => setMobileMenu(true)} onOpenPanel={() => openPanel("properties")} t={t}
      />
      <div className="vs-desktop-header">
      <TopBar
        t={t} lang={lang} setLang={setLang} theme={theme}
        toggleTheme={() => setTheme((x) => (x === "dark" ? "light" : "dark"))}
        onOpen={() => fileInputRef.current?.click()}
        onOpenProject={() => projectInputRef.current?.click()}
        onImportSvg={() => svgInputRef.current?.click()}
        onNew={() => setNewDocumentOpen(true)}
        onSave={saveDocNow}
        onSaveAs={saveAsDoc}
        onRevert={revertDoc}
        onPrint={printDoc}
        onDocumentSetup={() => openPanel("properties")}
        onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo}
        onCut={cutSelection} onCopy={copySelection}
        onPasteInPlace={() => pastePaths(true)} onPasteOffset={() => pastePaths(false)}
        onDuplicate={duplicateSelection}
        onSelectAll={selectAllPaths} onDeselect={deselectPaths} onSelectInverse={selectInverse}
        onSelectSameFill={() => selectSame("fill")} onSelectSameStroke={() => selectSame("stroke")} onSelectSameOpacity={() => selectSame("opacity")}
        onGroup={groupSelected} onUngroup={ungroupSelected}
        onLockSelection={lockSelection} onUnlockAll={unlockAllPaths}
        onHideSelection={hideSelection} onShowAll={showAllPaths}
        onArrangeFront={() => arrangeSelection("front")} onArrangeForward={() => arrangeSelection("forward")}
        onArrangeBackward={() => arrangeSelection("backward")} onArrangeBack={() => arrangeSelection("back")}
        onAlign={alignSelection} onDistribute={distributeSelection}
        hasSelection={selectedIds.size > 0}
        hasDoc={!!active?.doc}
        onExportSvg={exportSvg} onExportEps={exportEps} onExportPng={exportPng} onZip={exportZip}
        onFit={() => artboardRef.current?.fit()}
        onZoomIn={() => artboardRef.current?.zoomBy(1.4)}
        onZoomOut={() => artboardRef.current?.zoomBy(1 / 1.4)}
        onZoom100={() => artboardRef.current?.zoomTo(1)}
        outline={outline} toggleOutline={toggleOutline}
        ws={{
          rulers: active?.doc?.workspace.rulers ?? false,
          gridShow: active?.doc?.workspace.gridShow ?? false,
          snapGrid: active?.doc?.workspace.snapGrid ?? false,
          snapPoint: active?.doc?.workspace.snapPoint ?? false,
          smartGuides: active?.doc?.workspace.smartGuides ?? false,
          guidesLocked: active?.doc?.workspace.guidesLocked ?? false,
          hasGuides: (active?.doc?.workspace.guides.length ?? 0) > 0,
        }}
        onToggleWs={toggleWsFlag}
        onClearGuides={clearGuides}
        dockHidden={dockHidden}
        onOpenPanel={openPanel}
        onToggleDock={() => setDockHidden((v) => !v)}
        onShowShortcuts={() => setHelpDialog("shortcuts")}
        onShowAbout={() => setHelpDialog("about")}
        canExport={canExport}
        workspace={workspacePreset} onWorkspace={changeWorkspace}
        saveStatus={active ? "Autosave on" : "Ready"}
        onPathSimplify={simplifySel} onPathStraighten={straightenSel} onReversePath={reverseSelection}
        onNewLayer={newLayer} onDuplicateLayer={duplicateActiveLayer} onDeleteLayer={deleteActiveLayer}
      />
      </div>
      <ContextBar
        t={t} tool={tool} hasDoc={!!active?.doc} hasSelection={selectedIds.size > 0} selectionCount={selectedIds.size}
        title={active?.doc?.title} units={active?.doc?.units}
        artboardLabel={active?.doc ? activeArtboard(active.doc).name : undefined}
        zoomPct={zoomPct} drawStyle={drawStyle} shapeParams={shapeParams}
        selStyle={selStyle} selTransform={selTransform}
        onDrawStyle={setDrawStyle} onShapeParams={setShapeParams} onApplyStyle={applyStyleSel}
        onTransformSel={transformSel} onSetTitle={setDocTitle} onSetUnits={setDocUnits}
        onOpenProperties={() => openPanel("properties")} onOpenTrace={() => openPanel("trace")}
        onZoomIn={() => artboardRef.current?.zoomBy(1.4)} onZoomOut={() => artboardRef.current?.zoomBy(1 / 1.4)}
        onFit={() => artboardRef.current?.fit()} onActual={() => artboardRef.current?.zoomTo(1)}
        onAlign={alignSelection}
      />

      <DocumentTabs
        label={t.documentsWord}
        activeId={active?.id}
        items={items.map((item) => ({ id: item.id, name: item.projectName || item.name, status: item.status }))}
        onSelect={(id) => {
          activateDocument(id);
          const item = itemsRef.current.find((candidate) => candidate.id === id);
          if (item) setProjectName(item.projectName);
        }}
        onClose={removeItem}
        onNew={() => setNewDocumentOpen(true)}
      />
      <div className="flex-1 flex min-h-0 relative">
        {/* center column */}
      <main className="flex-1 flex flex-col min-w-0 relative min-h-0">
          <Artboard
            key={active?.id ?? "empty"}
            ref={artboardRef} item={active ?? null} tool={tool} spaceHeld={spaceHeld}
            exportTransparent={transparentExport} removeBackground={settings.backgroundMode === "remove"}
            onErasePath={erasePath}
            selected={selectedKeys} activeGroup={activeGroup}
            onSelectPath={onSelectPath} onSelectMany={onSelectMany}
            onMovePaths={moveSelected} onKnifeStroke={knifeStroke}
            onEnterGroup={(li, pi) => { const g = active ? alignedMetaOf(active)[li]?.[pi]?.group : null; if (g) enterIsolation(g); }}
            onDrawPath={handleDrawPath} onReplacePath={handleReplacePath}
            onIsolateSel={isolateSelection} onExitIsolation={exitIsolation} isolatedGroup={isolatedGroup}
            drawStyle={drawStyle} shapeParams={shapeParams}
            onSimplifySel={simplifySel} onStraightenSel={straightenSel}
            onDeleteSel={deleteSelected} onRecolorSel={recolorSelected}
            onGroupSel={groupSelected} onUngroupSel={ungroupSelected}
            onSeparateSel={() => separatePaths(selectedIds)}
            outline={outline} showOriginal={compare || compareHold} t={t}
            onBrowse={() => fileInputRef.current?.click()} onSample={loadSample}
            onZoomPct={setZoomPct}
            doc={active?.doc ?? null}
            onGuideCreate={createGuide} onGuideMove={moveGuideById} onGuideDelete={deleteGuideById}
            onArtboardSelect={setActiveArtboardId} onArtboardCreate={createArtboardRect}
            onImagePlacementCommit={commitImagePlacement}
          />
          <ToolRail t={t} tool={tool} setTool={changeTool} compare={compare || compareHold}
            toggleCompare={() => setCompare((v) => !v)}
            outline={outline} toggleOutline={() => setOutline((v) => !v)}
            onFit={() => artboardRef.current?.fit()} />
          <QueueBar t={t} activeId={active?.id}
            items={items.map((i) => ({ id: i.id, name: i.name, objectUrl: i.objectUrl, status: i.status, thumbActive: i.id === active?.id }))}
            onSelect={(id) => { activateDocument(id); const it = itemsRef.current.find((x) => x.id === id); if (it) setProjectName(it.projectName); }}
            onRemove={removeItem} onAdd={() => fileInputRef.current?.click()} />
        </main>

        {/* Docked desktop panels; the same dock becomes a mobile bottom sheet. */}
        <aside className={`vs-panel-dock vs-panel border-s vs-line ${dockHidden ? "vs-dock-hidden" : ""} ${mobilePanels ? "is-mobile-open" : ""}`}>
          <div className="vs-panel-dock-layout">
            <PanelRail
              label="Workspace panels"
              active={panelTab}
              onSelect={(id) => { setPanelTab(id); setMobilePanels(true); }}
              panels={[
                { id: "trace", label: t.imageTrace, short: t.imageTrace },
                { id: "layers", label: t.colorLayers, short: t.colorLayers },
                { id: "properties", label: t.properties, short: t.properties },
                { id: "color", label: "Color", short: "Color" },
                { id: "gradient", label: "Gradient", short: "Gradient" },
                { id: "stroke", label: "Stroke", short: "Stroke" },
                { id: "appearance", label: t.appearance, short: t.appearance },
                { id: "typography", label: "Typography", short: "Type" },
                { id: "transform", label: t.transformPanel, short: t.transformPanel },
                { id: "align", label: t.alignPanel, short: t.alignPanel },
                { id: "artboards", label: t.artboardsPanel, short: t.artboardsPanel },
                { id: "history", label: t.historyPanel, short: t.historyPanel },
                { id: "export", label: t.export, short: t.export },
              ]}
            />
            <div className="vs-panel-workspace">
              <div className="vs-panel-titlebar">
                <strong>{panelTitle}</strong>
                <button className="vs-panel-hide" onClick={() => setDockHidden(true)} aria-label={t.hidePanels}><IconX size={16} /></button>
                <button className="vs-panel-mobile-close" onClick={() => setMobilePanels(false)} aria-label={t.close}>⌄</button>
              </div>
              <div className="vs-panel-body vs-scroll" key={panelTab}>
                {panelTab === "trace" && (
                  <TracePanel t={t} lang={lang} settings={settings} patch={patchSettings} hasImage={!!active?.file?.size}
                    tracing={active?.status === "tracing"} onCancel={() => cancelTrace(active?.id)}
                    onAiRemove={runAiRemove} aiBusy={aiBusy} onSeparateAll={() => separatePaths(null)}
                    onTrace={() => active && void traceItem(active, settings)} progress={active?.progress} result={active?.result} doc={active?.doc}
                    onPlacementMode={setImagePlacementMode} onPlacementChange={updateImagePlacement}
                    onPlacementReset={resetImagePlacement} onEditCanvas={() => changeTool("image")}
                    onRestoreBackground={() => {
                      if (!active?.originalRgba || !active.rgba) return;
                      const restoredSettings = normalizeTraceSettings({
                        ...settingsRef.current, backgroundMode: "preserve", removeBackground: false, keepWhite: true,
                      });
                      settingsRef.current = restoredSettings;
                      setSettings(restoredSettings);
                      setExportTransparent(false);
                      const restored = { ...active, rgba: active.originalRgba };
                      void traceItem(restored, restoredSettings);
                    }} backgroundRemoved={!!active?.backgroundRemoved} />
                )}
                {panelTab === "layers" && (
                  <LayersPanel t={t} layers={activeView?.layers} onToggle={toggleLayer} onRename={renameLayer} onToggleLock={toggleLockLayer} onReorder={reorderLayer} onRecolor={recolorLayer}
                    selectedLayerId={currentLayer?.id} onSelectLayer={setActiveLayerId} />
                )}
                {panelTab === "properties" && (
                  <PropertiesPanel t={t} doc={active?.doc ?? null} selectionCount={selectedIds.size}
                    onSetTitle={setDocTitle} onSetUnits={setDocUnits}
                    onUpdateArtboard={updateActiveArtboard} onToggleWs={toggleWsFlag}
                    drawStyle={drawStyle} onDrawStyle={setDrawStyle}
                    shapeParams={shapeParams} onShapeParams={setShapeParams}
                    selStyle={selStyle} onApplyStyle={applyStyleSel}
                    selTransform={selTransform} onTransformSel={transformSel} />
                )}
                {(panelTab === "color" || panelTab === "gradient" || panelTab === "stroke" || panelTab === "appearance" || panelTab === "transform") && (
                  <AppearancePanel mode={panelTab} doc={active?.doc ?? null} selectedIds={selectedIds}
                    onApplyStyle={applyStyleSel} onTransform={transformSel}
                    onCreateGradient={createGradientForSelection} onUpdateGradient={updateGradientForSelection}
                    onApplyGradient={applyGradientToSelection} />
                )}
                {panelTab === "typography" && (
                  <TypographyPanel key={typographyKey} doc={active?.doc ?? null} selectedIds={selectedIds}
                    onCreate={createText} onUpdate={updateText} />
                )}
                {panelTab === "align" && (
                  <AlignPanel t={t} hasSelection={selectedIds.size > 0} onAlign={alignSelection} onDistribute={distributeSelection} />
                )}
                {panelTab === "artboards" && (
                  <ArtboardsPanel t={t} doc={active?.doc ?? null}
                    onSetActive={setActiveArtboardId} onAddBlank={addBlankArtboard} onAddPreset={addArtboardPreset}
                    onDuplicate={duplicateArtboardById} onDelete={deleteArtboardById} onRename={renameArtboard}
                    onBackground={setActiveArtboardBackground} onResizeActive={updateActiveArtboard} />
                )}
                {panelTab === "history" && (
                  <HistoryPanel t={t} entries={historyEntries} onJump={jumpHistory}
                    onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo} />
                )}
                {panelTab === "export" && (
                  <>
                    <div className="vs-export-name">
                      <label htmlFor="vs-project-name">{t.projectName}</label>
                      <input id="vs-project-name" value={projectName} onChange={(e) => setProjectName(e.target.value)}
                        onBlur={() => active && updateItems((prev) => prev.map((i) => (i.id === active.id ? { ...i, projectName: projectName || i.projectName } : i)))}
                        placeholder={active?.projectName ?? ""} />
                    </div>
                    <ExportPanel t={t} canExport={canExport} onSvg={exportSvg} onEps={exportEps} onPng={exportPng} onZip={exportZip}
                      busy={busy} transparent={transparentExport} onToggleTransparent={setExportTransparent}
                      options={exportOptions} onOptionsChange={setExportOptions}
                      artboardWidth={active?.doc ? activeArtboard(active.doc).w : active?.result?.width ?? 1}
                      artboardHeight={active?.doc ? activeArtboard(active.doc).h : active?.result?.height ?? 1}
                      onZipParts={exportPartsZip} partsLabel={selectedIds.size ? t.exportSelectionParts : t.exportParts} epsWarning={epsWarning} />
                  </>
                )}
              </div>
            </div>
          </div>
        </aside>

        <button className="vs-mobile-panel-fab" onClick={() => { setDockHidden(false); setPanelTab("properties"); setMobilePanels(true); }} aria-label="Open properties">
          <IconPanels size={22} />
        </button>
      </div>

      {mobileMenu && <>
        <div className="vs-mobile-backdrop" onClick={() => setMobileMenu(false)} />
        <MobileMenu t={t} lang={lang} setLang={setLang} theme={theme}
          toggleTheme={() => setTheme((value) => value === "dark" ? "light" : "dark")}
          onNew={() => setNewDocumentOpen(true)} onOpen={() => fileInputRef.current?.click()} onSave={() => void saveDocNow()}
          onExport={() => openPanel("export")} onClose={() => setMobileMenu(false)} />
      </>}

      <StatusBar t={t} busy={tracing}
        dims={active?.doc ? (() => { const ab = activeArtboard(active.doc!); return `${ab.w} × ${ab.h}`; })()
          : active ? `${active.width} × ${active.height}` : undefined}
        paths={active?.result?.pathCount} anchors={active?.result?.anchorCount}
        layers={active?.result?.layers.length} ms={active?.result?.ms}
        zoomPct={zoomPct} onResetZoom={() => artboardRef.current?.fit()} shortcuts={t.shortcuts} />

      {dragOver && (
        <div className="fixed inset-0 z-[80] pointer-events-none grid place-items-center bg-black/45">
          <div className="border-2 border-dashed rounded-3xl px-10 py-8 text-center text-white text-lg font-medium"
            style={{ borderColor: "var(--accent)" }}>
            {t.dropTitle}
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[90] vs-panel border vs-line rounded-full shadow-2xl px-4 py-2.5 text-sm max-w-[92vw] truncate">
          {toast}
        </div>
      )}

      <DocumentSetupDialog open={newDocumentOpen} onClose={() => setNewDocumentOpen(false)} onCreate={confirmNewDocument} />

      {helpDialog === "shortcuts" && (
        <Modal title={t.keyboardShortcuts} onClose={() => setHelpDialog(null)}>
          <ul className="space-y-1.5 text-sm">
            {([
              ["Ctrl+O", t.open], ["Ctrl+S", t.saveDoc], ["Ctrl+E", t.downloadSvg], ["Ctrl+P", t.printDoc],
              ["Ctrl+Z / Ctrl+Shift+Z", `${t.undo} / ${t.redo}`], ["Ctrl+A / Ctrl+Shift+A", `${t.selectAll} / ${t.deselect}`],
              ["Ctrl+X / C / V", `${t.cut} / ${t.copy} / ${t.paste}`], ["Ctrl+D", t.duplicate],
              ["Ctrl+G / Ctrl+Shift+G", `${t.group} / ${t.ungroup}`],
              ["Ctrl+2 / Ctrl+3", `${t.lockSelection} / ${t.hideSelection}`],
              ["Ctrl+R", t.rulers], ["Ctrl+Y", t.outline], ["Ctrl+U", t.smartGuides],
              ["Ctrl+ ] [ Alt", `${t.arrangeFront} …`],
              ["V / H / Z / E / K / L", `${t.select} / ${t.hand} / ${t.zoomTool} / ${t.magicEraser} / ${t.knife} / ${t.lasso}`],
              ["Shift+O", t.artboardTool], ["B (hold)", t.beforeAfter], ["Space (hold)", t.hand],
              ["Delete / Esc", `${t.delete} / ${t.deselect}`],
            ] as [string, string][]).map(([k, v]) => (
              <li key={k} className="flex items-center justify-between gap-3 py-1 border-b vs-line last:border-0">
                <kbd className="vs-panel2 border vs-line rounded-md px-2 py-0.5 text-xs font-mono flex-none">{k}</kbd>
                <span className="text-end">{v}</span>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {helpDialog === "about" && (
        <Modal title={t.about} onClose={() => setHelpDialog(null)}>
          <p className="text-sm leading-relaxed">{t.aboutText}</p>
        </Modal>
      )}

      {printSvg && (
        <>
          <style>{`@media print { #vs-app > *:not(#vs-print-root) { display: none !important; } #vs-print-root { display: block !important; } #vs-print-root svg { width: 100% !important; height: auto !important; } }`}</style>
          <div id="vs-print-root" style={{ display: "none" }} dangerouslySetInnerHTML={{ __html: printSvg }} />
        </>
      )}

    </div>
  );
}
