"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { TopBar, Toolbar, StatusBar, Modal, type Tool, type PanelTab } from "../src/components/chrome";
import Artboard, { type ArtboardHandle } from "../src/components/Artboard";
import { TracePanel, LayersPanel, ExportPanel, QueueBar, PropertiesPanel, AlignPanel, ArtboardsPanel, HistoryPanel } from "../src/components/panels";
import { IconPanels, IconX, IconUpload } from "../src/components/icons";
import { dictionaries, isRtl, type Lang } from "../src/lib/i18n";
import { PRESET_DEFAULTS, artboardLongSide } from "../src/lib/presets";
import { buildSvg, parseSvgToLayers, layerPathCount, countAnchors, splitSubpaths, translatePathD, slicePathByLine, pathContainsPoint, pathBBox, isBackgroundLayer, backgroundPathKeys, normalizeColor } from "../src/lib/svg";
import type { SelfieSegmentation as SelfieSegmentationCtor } from "@mediapipe/selfie_segmentation";
import {
  docFromResult, blankDoc, docToView, cloneDoc, serializeDoc, parseDoc, docPathCount,
  deletePaths, movePaths, duplicatePaths, replacePaths, recolorPaths, setPathGroup,
  setPathsLocked, setPathsVisible, updateLayer, moveLayer, arrangePaths, alignPaths,
  distributePaths, pathsBBox, activeArtboard, addArtboard, duplicateArtboard,
  deleteArtboard, updateArtboard, addGuide, moveGuide, deleteGuide, findPath, presetSizePx,
  formatLen, ARTBOARD_PRESETS,
  updatePathStyles, replacePathD, insertPath, buildIsolatedDoc, commitIsolatedDoc, defaultDrawStyle,
  type Doc, type DocArtboard, type AlignMode, type ArrangeMode, type DrawStyle, type PathStylePatch,
} from "../src/lib/doc";
import {
  transformPathD, rotateMatrix, scaleMatrix, translateMatrix, simplifyAnchorsD, straightenD, anchorList,
} from "../src/lib/path-edit";
import { loadAutosave, saveDocRecord, deleteDocRecord, saveMetaValue } from "../src/lib/idb";
import { buildEps } from "../src/lib/eps";
import type { ColorLayer, PathMeta, QueueItem, TraceSettings, WorkerOut } from "../src/lib/types";

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPTED = ["image/png", "image/jpeg", "image/webp"];
let uidCounter = 0;
const uid = () => `${Date.now().toString(36)}-${(uidCounter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const keyOf = (li: number, pi: number) => `${li}.${pi}`;
const EMPTY_SET: Set<string> = new Set();
const parseKey = (k: string) => { const [li, pi] = k.split(".").map(Number); return { li, pi }; };
function alignedMetaOf(item: QueueItem): PathMeta[][] {
  if (!item.result) return [];
  return item.result.layers.map((l, li) => l.paths.map((_, pi) => item.pathMeta?.[li]?.[pi] ?? { group: null }));
}
const cloneMeta = (m: PathMeta[][]) => m.map((row) => row.map((c) => ({ ...c })));

function sanitizeName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[^\w\- ]+/g, "_").trim() || "artwork";
}

async function decodeToRgba(file: File): Promise<{ data: ArrayBuffer; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const longest = Math.max(bitmap.width, bitmap.height);
  const scale = longest > 4096 ? 4096 / longest : 1;
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D unavailable");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const img = ctx.getImageData(0, 0, w, h);
  return { data: img.data.buffer.slice(0) as ArrayBuffer, width: w, height: h };
}

export default function StudioPage() {
  const [lang, setLang] = useState<Lang>("en");
  const t = dictionaries[lang];
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [settings, setSettings] = useState<TraceSettings>(PRESET_DEFAULTS.logo);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [tool, setTool] = useState<Tool>("select");
  const [compare, setCompare] = useState(false);
  const [compareHold, setCompareHold] = useState(false);
  const [outline, setOutline] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [panelTab, setPanelTab] = useState<"trace" | "layers" | "export" | "properties" | "align" | "artboards" | "history">("trace");
  const [dockHidden, setDockHidden] = useState(false);
  const [helpDialog, setHelpDialog] = useState<"shortcuts" | "about" | null>(null);
  const [mobilePanels, setMobilePanels] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [projectName, setProjectName] = useState("");
  const [exportTransparent, setExportTransparent] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const tRef = useRef(t);
  tRef.current = t;
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  /* Phase 2: drawing defaults, shape params, group isolation */
  const [drawStyle, setDrawStyleState] = useState<DrawStyle>(() => ({ fill: "#000000", stroke: null, strokeWidth: 2, opacity: 1 }));
  const setDrawStyle = (s: DrawStyle) => {
    setDrawStyleState(s);
    try { localStorage.setItem("vs-draw", JSON.stringify(s)); } catch { /* private mode */ }
  };
  const [shapeParams, setShapeParamsState] = useState<{ polygonSides: number; starPoints: number; starInner: number }>({ polygonSides: 6, starPoints: 5, starInner: 50 });
  const setShapeParams = (s: { polygonSides: number; starPoints: number; starInner: number }) => {
    setShapeParamsState(s);
    try { localStorage.setItem("vs-shape", JSON.stringify(s)); } catch { /* private mode */ }
  };
  useEffect(() => {
    try {
      const d = localStorage.getItem("vs-draw");
      if (d) setDrawStyleState({ fill: "#000000", stroke: null, strokeWidth: 2, opacity: 1, ...JSON.parse(d) });
      const s = localStorage.getItem("vs-shape");
      if (s) setShapeParamsState({ polygonSides: 6, starPoints: 5, starInner: 50, ...JSON.parse(s) });
    } catch { /* ignore */ }
  }, []);
  const [isolatedGroup, setIsolatedGroup] = useState<string | null>(null);
  const isoRef = useRef<{ itemId: string; groupId: string; orig: Doc } | null>(null);
  const lastNudgeRef = useRef<{ time: number; selKey: string }>({ time: 0, selKey: "" });
  const groupSeqRef = useRef(0);
  const activeIdRef = useRef<string | undefined>(undefined);
  activeIdRef.current = activeId;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const artboardRef = useRef<ArtboardHandle>(null);
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<string, { resolve: (r: WorkerOut) => void }>());
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const tracedSettingsRef = useRef(new Map<string, string>());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active: QueueItem | undefined = items.find((i) => i.id === activeId) ?? items[items.length - 1];
  const tracing = active?.status === "tracing" || busy;
  const canExport = !!active?.result;
  const activeView = useMemo(() => (active?.doc ? docToView(active.doc) : null), [active?.doc]);
  const selectedKeys = useMemo(() => {
    const out = new Set<string>();
    if (activeView) selectedIds.forEach((id) => { const k = activeView.keyOfId.get(id); if (k) out.add(k); });
    return out;
  }, [activeView, selectedIds]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4200);
  }, []);

  /* ---------- Undo / Redo / History (Doc snapshots, cap 500) ---------- */
  interface HistEntry { itemId: string | null; settings: TraceSettings; doc: Doc | null; label: string; time: number }
  const pastRef = useRef<HistEntry[]>([]);
  const futureRef = useRef<HistEntry[]>([]);
  const applyingRef = useRef(false);
  const lastPushRef = useRef(0);
  const [histTick, setHistTick] = useState(0);
  const lastTransformRef = useRef<{ dx: number; dy: number } | null>(null);
  const clipboardRef = useRef<{ d: string; color: string; group: string | null; groupName?: string }[]>([]);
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

  function curEntry(label: string): HistEntry {
    return {
      itemId: active?.id ?? null, settings: { ...settingsRef.current },
      doc: active?.doc ? cloneDoc(active.doc) : null, label, time: Date.now(),
    };
  }

  /** Push current state before a mutation (label = the action about to happen). */
  function pushHistory(label: string, force = true) {
    if (applyingRef.current) return;
    const now = Date.now();
    if (!force && now - lastPushRef.current < 700) return;
    lastPushRef.current = now;
    pastRef.current.push(curEntry(label));
    if (pastRef.current.length > 500) pastRef.current.splice(0, pastRef.current.length - 500);
    futureRef.current = [];
    setHistTick((x) => x + 1);
  }
  const beginChange = (label: string = "Edit", force = true) => pushHistory(label, force);

  function applyEntry(e: HistEntry) {
    applyingRef.current = true;
    if (e.itemId && e.doc) {
      const doc = cloneDoc(e.doc);
      setItems((prev) => prev.map((i) => (i.id === e.itemId ? withDoc(i, doc) : i)));
      setSelectedIds(new Set());
      setActiveGroup(null);
      setActiveId(e.itemId);
    }
    setSettings(e.settings);
    settingsRef.current = e.settings;
    requestAnimationFrame(() => { applyingRef.current = false; });
  }
  function undo() {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push(curEntry(prev.label));
    applyEntry(prev);
    setHistTick((x) => x + 1);
  }
  function redo() {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(curEntry(next.label));
    applyEntry(next);
    setHistTick((x) => x + 1);
  }
  /** Jump to a History row: pastRef[idx] is the state before its label happened. */
  function jumpHistory(idx: number) {
    const target = pastRef.current[idx];
    if (!target) return;
    const above = pastRef.current.splice(idx);
    futureRef.current = [curEntry(target.label), ...above.slice(1).reverse()];
    applyEntry(target);
    setHistTick((x) => x + 1);
  }
  const canUndo = pastRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;
  const historyEntries = useMemo(
    () => pastRef.current.map((e) => ({ label: e.label, time: e.time })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [histTick]
  );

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
  useEffect(() => {
    const savedTheme = localStorage.getItem("vs-theme") as "dark" | "light" | null;
    if (savedTheme) setTheme(savedTheme);
    const savedLang = localStorage.getItem("vs-lang") as Lang | null;
    if (savedLang === "en" || savedLang === "fa") setLang(savedLang);
  }, []);

  /* ---------- Phase 1: autosave (IndexedDB) + crash recovery ---------- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { docs, meta } = await loadAutosave();
        if (cancelled) return;
        const sv = meta.get("settings") as TraceSettings | undefined;
        if (sv && typeof sv === "object" && "preset" in sv) { setSettings(sv); settingsRef.current = sv; }
        if (!docs.length) return;
        const restored: QueueItem[] = [];
        for (const { record, file } of docs) {
          const doc = parseDoc(record.docJson);
          if (!doc) continue;
          restored.push({
            id: doc.id,
            file: file ?? new File([], record.fileName || "image.png", { type: "image/png" }),
            objectUrl: file ? URL.createObjectURL(file) : "",
            name: record.fileName || doc.title, width: doc.width, height: doc.height,
            status: "done", projectName: doc.title, doc,
            result: { width: doc.width, height: doc.height, ms: 0, layers: [], pathCount: 0, anchorCount: 0 },
            pathMeta: [], groupNames: {},
          });
          const it = restored[restored.length - 1];
          restored[restored.length - 1] = withDoc(it, doc);
        }
        if (restored.length) {
          setItems((prev) => {
            const ids = new Set(prev.map((i) => i.id));
            return [...restored.filter((r) => !ids.has(r.id)), ...prev];
          });
          setActiveId((cur) => cur ?? restored[restored.length - 1]?.id);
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
        if (i.doc) void saveDocRecord(i.id, serializeDoc(i.doc), i.file ?? null, i.name);
      }
      void saveMetaValue("settings", settingsRef.current);
    }, 800);
    return () => clearTimeout(timer);
  }, [items]);

  const newBlankDoc = useCallback(() => {
    const id = uid();
    const doc = blankDoc(id, tRef.current.untitled);
    const item: QueueItem = {
      id, file: new File([], "untitled.png", { type: "image/png" }), objectUrl: "",
      name: tRef.current.untitled, width: doc.width, height: doc.height,
      status: "done", projectName: doc.title, doc,
      result: { width: doc.width, height: doc.height, ms: 0, layers: [], pathCount: 0, anchorCount: 0 },
      pathMeta: [], groupNames: {},
    };
    setItems((prev) => [...prev, withDoc(item, doc)]);
    setActiveId(id);
    setSelectedIds(new Set());
    setActiveGroup(null);
  }, []);

  /* ---------- worker ---------- */
  const getWorker = useCallback(() => {
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL("../src/worker/trace.worker.ts", import.meta.url), { type: "module" });
      workerRef.current.onmessage = (ev: MessageEvent<WorkerOut>) => {
        const out = ev.data;
        const pend = pendingRef.current.get(out.id);
        if (pend) { pendingRef.current.delete(out.id); pend.resolve(out); }
      };
      workerRef.current.onerror = (e) => showToast(`Worker: ${e.message || "failed to start"}`);
    }
    return workerRef.current;
  }, [showToast]);

  const traceItem = useCallback(async (item: QueueItem, s: TraceSettings): Promise<QueueItem> => {
    let srcItem = item;
    if (!srcItem.rgba && srcItem.file) {
      try { srcItem = { ...srcItem, rgba: await decodeToRgba(srcItem.file) }; } catch { return item; }
    }
    item = srcItem;
    if (!item.rgba) return item;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "tracing" as const, error: undefined } : i)));
    const worker = getWorker();
    const id = uid();
    const copy = item.rgba.data.slice(0);
    const done = new Promise<WorkerOut>((resolve) => pendingRef.current.set(id, { resolve }));
    worker.postMessage(
      { type: "trace", id, rgba: copy, width: item.rgba.width, height: item.rgba.height, settings: s },
      [copy],
    );
    const out = await done;
    tracedSettingsRef.current.set(item.id, JSON.stringify(s));
    let updated: QueueItem;
    if (out.type === "done") {
      const doc = docFromResult(item.id, item.projectName || item.name, out.result, item.doc ?? null);
      updated = { ...withDoc(item, doc), status: "done", error: undefined };
      updated.result = { ...out.result, layers: updated.result!.layers, pathCount: updated.result!.pathCount, anchorCount: updated.result!.anchorCount };
    } else {
      updated = { ...item, status: "error", error: out.message };
    }
    if (out.type === "done" && item.id === activeIdRef.current) { setSelectedIds(new Set()); setActiveGroup(null); }
    setItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)));
    if (out.type === "error") showToast(out.message);
    return updated;
  }, [getWorker, showToast]);

  /* ---------- file intake ---------- */
  const addFiles = useCallback(async (files: FileList | File[]) => {
    const list = [...files].filter((f) => ACCEPTED.includes(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name));
    const rejected = [...files].length - list.length;
    const tooBig = list.filter((f) => f.size > MAX_BYTES);
    if (rejected) showToast(`Ignored ${rejected} file(s): only PNG, JPG or WEBP.`);
    if (tooBig.length) showToast(`${tooBig.length} file(s) over the 20 MB limit were skipped.`);
    const ok = list.filter((f) => f.size <= MAX_BYTES);
    if (!ok.length) return;

    const created: QueueItem[] = [];
    for (const f of ok) {
      try {
        const rgba = await decodeToRgba(f);
        created.push({
          id: uid(), file: f, objectUrl: URL.createObjectURL(f),
          name: f.name, width: rgba.width, height: rgba.height,
          status: "idle", rgba, projectName: sanitizeName(f.name),
        });
      } catch (err) {
        showToast(`Could not read ${f.name}: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (!created.length) return;
    setItems((prev) => [...prev, ...created]);
    setActiveId(created[created.length - 1].id);
    setProjectName(sanitizeName(created[created.length - 1].name));
    for (const item of created) await traceItem(item, settingsRef.current);
  }, [showToast, traceItem]);

  useEffect(() => {
    setSelectedIds(new Set());
    setActiveGroup(null);
    // Leaving an isolated item tab commits the isolation fold-back first.
    const iso = isoRef.current;
    if (iso && iso.itemId !== activeId) {
      isoRef.current = null;
      setIsolatedGroup(null);
      const cur = itemsRef.current.find((i) => i.id === iso.itemId);
      if (cur?.doc) {
        const committed = commitIsolatedDoc(iso.orig, iso.groupId, cur.doc);
        setItems((prev) => prev.map((i) => (i.id === iso.itemId ? withDoc(i, committed) : i)));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const removeItem = (id: string) => {
    if (isoRef.current?.itemId === id) { isoRef.current = null; setIsolatedGroup(null); }
    void deleteDocRecord(id);
    setItems((prev) => {
      const it = prev.find((i) => i.id === id);
      if (it) URL.revokeObjectURL(it.objectUrl);
      const next = prev.filter((i) => i.id !== id);
      if (activeId === id) setActiveId(next[next.length - 1]?.id);
      return next;
    });
  };

  /* ---------- settings: preset swap + debounced re-trace ---------- */
  const patchSettings = (p: Partial<TraceSettings>) => {
    beginChange("Trace settings", false);
    setSettings((prev) => {
      const next = { ...prev, ...p };
      if (p.preset && p.preset !== prev.preset) {
        // Keep the user's artboard choice, adopt the preset's defaults.
        return { ...PRESET_DEFAULTS[p.preset], artboard: prev.artboard };
      }
      return next;
    });
  };

  useEffect(() => {
    if (!active?.rgba || active.status === "tracing") return;
    const key = JSON.stringify(settings);
    if (tracedSettingsRef.current.get(active.id) === key) return;
    const timer = setTimeout(() => { traceItem(active, settings); }, 650);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, active?.id]);

  /* ---------- export helpers ---------- */
  const buildFor = (item: QueueItem, abOverride?: DocArtboard) => {
    if (!item.result) return null;
    const doc = item.doc;
    const ab = abOverride ?? (doc ? activeArtboard(doc) : null);
    const useAb = !!(ab && doc && doc.artboards.length > 1);
    const W = useAb ? Math.max(1, Math.round(ab!.w)) : item.result.width;
    const H = useAb ? Math.max(1, Math.round(ab!.h)) : item.result.height;
    const longSide = artboardLongSide(settingsRef.current, W, H);
    let layers = item.result.layers;
    let pmeta = alignedMetaOf(item);
    if (exportTransparent) {
      // Path-level filtering: drop only true background paths so enclosed
      // white shapes (keepWhite) survive transparent exports.
      const bgKeys = backgroundPathKeys(item.result.layers, item.result.width, item.result.height);
      const meta0 = alignedMetaOf(item);
      const pairs = item.result.layers
        .map((l, li) => ({
          layer: { ...l, paths: l.paths.filter((_, pi) => !bgKeys.has(keyOf(li, pi))) },
          meta: (meta0[li] ?? []).filter((_, pi) => !bgKeys.has(keyOf(li, pi))),
        }))
        .filter((pr) => pr.layer.paths.length > 0);
      layers = pairs.map((pr) => pr.layer);
      pmeta = pairs.map((pr) => pr.meta);
    }
    if (useAb && (ab!.x || ab!.y)) {
      layers = layers.map((l) => ({ ...l, paths: l.paths.map((d) => translatePathD(d, -ab!.x, -ab!.y)) }));
    }
    return {
      svg: buildSvg(layers, W, H, longSide, { pathMeta: pmeta, groupNames: item.groupNames ?? {} }),
      eps: buildEps(layers, W, H, longSide, item.projectName, { x: 0, y: 0 }, { pathMeta: pmeta }),
      base: sanitizeName(item.projectName || item.name),
    };
  };

  const download = (name: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const exportSvg = () => { if (active) { const b = buildFor(active); if (b) download(`${b.base}.svg`, new Blob([b.svg], { type: "image/svg+xml" })); } };
  const exportEps = () => { if (active) { const b = buildFor(active); if (b) download(`${b.base}.eps`, new Blob([b.eps], { type: "application/postscript" })); } };
  /** Each part (selected path, or every path) as its own SVG+EPS in a ZIP. */
  const exportPartsZip = async () => {
    const item = active;
    if (!item?.result || !item.doc) return;
    const res = item.result;
    const doc = item.doc;
    const longSide = artboardLongSide(settingsRef.current, res.width, res.height);
    const bgKeys = exportTransparent ? backgroundPathKeys(res.layers, res.width, res.height) : new Set<string>();
    const parts: { color: string; d: string; fill?: string; stroke?: string; strokeWidth?: number; opacity?: number }[] = [];
    doc.layers.forEach((l, li) => {
      if (!l.visible) return;
      l.paths.forEach((p, pi) => {
        if (p.visible === false) return;
        if (bgKeys.has(keyOf(li, pi))) return;
        if (selectedIds.size === 0 || selectedIds.has(p.id)) parts.push({ color: l.color, d: p.d, fill: p.fill, stroke: p.stroke, strokeWidth: p.strokeWidth, opacity: p.opacity });
      });
    });
    if (!parts.length) { showToast(t.noResult); return; }
    const zip = new JSZip();
    const folder = zip.folder("parts");
    const base = sanitizeName(projectName || item.projectName);
    parts.forEach((part, idx) => {
      const one: ColorLayer = { color: part.color, paths: [part.d], visible: true };
      const name = `part-${String(idx + 1).padStart(2, "0")}`;
      const pmeta = [[{ group: null, fill: part.fill, stroke: part.stroke, strokeWidth: part.strokeWidth, opacity: part.opacity }]];
      folder?.file(`${name}.svg`, buildSvg([one], res.width, res.height, longSide, { pathMeta: pmeta }));
      folder?.file(`${name}.eps`, buildEps([one], res.width, res.height, longSide, name, { x: 0, y: 0 }, { pathMeta: pmeta }));
    });
    const blob = await zip.generateAsync({ type: "blob" });
    download(`${base}-parts.zip`, blob);
  };

  const exportPng = async () => {
    if (!active) return;
    const b = buildFor(active);
    if (!b) return;
    try {
      const url = URL.createObjectURL(new Blob([b.svg], { type: "image/svg+xml" }));
      const img = new Image();
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error("SVG rasterize failed")); img.src = url; });
      const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
      const canvas = document.createElement("canvas");
      canvas.width = W; canvas.height = H;
      canvas.getContext("2d")!.drawImage(img, 0, 0, W, H);
      URL.revokeObjectURL(url);
      await new Promise<void>((res) => canvas.toBlob((blob) => { if (blob) download(`${b.base}.png`, blob); res(); }, "image/png"));
    } catch (err) { showToast(err instanceof Error ? err.message : String(err)); }
  };

  const exportZip = async () => {
    if (!items.length) return;
    setBusy(true);
    try {
      const zip = new JSZip();
      const used = new Set<string>();
      for (const item of items) {
        const doneItem = item.result ? item : await traceItem(item, settingsRef.current);
        const b = buildFor(doneItem);
        if (!b) continue;
        let base = b.base, n = 2;
        while (used.has(base)) base = `${b.base}-${n++}`;
        used.add(base);
        const folder = zip.folder(base);
        folder?.file(`${base}.svg`, b.svg);
        folder?.file(`${base}.eps`, b.eps);
        folder?.file("settings.json", JSON.stringify(settingsRef.current, null, 2));
      }
      const blob = await zip.generateAsync({ type: "blob" });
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
      if (e.code === "Space" && !e.repeat) { e.preventDefault(); setSpaceHeld(true); }
      else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
        const dy = e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0;
        keyHandlersRef.current.nudgeSelection(dx, dy);
      }
      else if (e.key.toLowerCase() === "v") setTool("select");
      else if (e.key.toLowerCase() === "a") setTool("direct");
      else if (e.key.toLowerCase() === "h") setTool("hand");
      else if (e.key.toLowerCase() === "z") setTool("zoom");
      else if (e.key.toLowerCase() === "p") setTool("pen");
      else if (e.key.toLowerCase() === "n") setTool("pencil");
      else if (e.key.toLowerCase() === "m") setTool("rect");
      else if (e.key.toLowerCase() === "l") setTool("ellipse");
      else if (e.key.toLowerCase() === "q") setTool("lasso");
      else if (e.key.toLowerCase() === "k") setTool("knife");
      else if (e.key === "\\") setTool("line");
      else if (e.key.toLowerCase() === "b" && !e.repeat) setCompareHold(true);
      else if (e.key.toLowerCase() === "f") artboardRef.current?.fit();
      else if (e.shiftKey && e.key.toLowerCase() === "e") setTool("eraser");
      else if (e.shiftKey && e.key.toLowerCase() === "o") setTool("artboard");
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceHeld(false);
      if (e.key.toLowerCase() === "b") setCompareHold(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  const loadSample = async () => {
    try {
      const res = await fetch("/samples/logo.png");
      const blob = await res.blob();
      const file = new File([blob], "sample-logo.png", { type: "image/png" });
      setSettings((prev) => ({ ...PRESET_DEFAULTS.logo, artboard: prev.artboard }));
      settingsRef.current = { ...PRESET_DEFAULTS.logo, artboard: settingsRef.current.artboard };
      await addFiles([file]);
    } catch { showToast("Sample failed to load"); }
  };

  const toggleLayer = (idx: number) => {
    const doc = active?.doc;
    const layer = doc?.layers[idx];
    if (!doc || !layer) return;
    pushHistory(t.layersHint ? "Toggle layer" : "Toggle layer");
    setItems((prev) => prev.map((i) => (i.id === active!.id ? withDoc(i, updateLayer(doc, layer.id, { visible: !layer.visible })) : i)));
  };

  /* ---------- Part editing on the Doc model (Phase 1) ---------- */
  const viewOfItem = (item: QueueItem) => (item.doc ? docToView(item.doc) : null);
  const idAt = (item: QueueItem, li: number, pi: number): string | null =>
    viewOfItem(item)?.ids[li]?.[pi] ?? null;

  const commitDoc = (newDoc: Doc, label: string, sel?: Set<string>) => {
    const item = active;
    if (!item?.doc) return;
    pushHistory(label);
    setItems((prev) => prev.map((i) => (i.id === item.id ? withDoc(i, newDoc) : i)));
    setSelectedIds((prev) => {
      const exist = new Set(newDoc.layers.flatMap((l) => l.paths.map((p) => p.id)));
      return new Set([...(sel ?? prev)].filter((id) => exist.has(id)));
    });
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

  const transformSel = (patch: { x?: number; y?: number; w?: number; h?: number; rotateDeg?: number }) => {
    const doc = active?.doc;
    if (!doc || !selectedIds.size) return;
    const bb0 = pathsBBox(doc, selectedIds);
    if (!bb0) return;
    const bb = { x: bb0.minX, y: bb0.minY, w: bb0.maxX - bb0.minX, h: bb0.maxY - bb0.minY };
    const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
    let nd = doc;
    selectedIds.forEach((id) => {
      const f = findPath(nd, id);
      if (!f) return;
      let d = f.path.d;
      if (patch.rotateDeg) d = transformPathD(d, rotateMatrix(patch.rotateDeg, cx, cy));
      if (patch.w !== undefined || patch.h !== undefined) {
        const sx = patch.w !== undefined && bb.w > 0 ? patch.w / bb.w : 1;
        const sy = patch.h !== undefined && bb.h > 0 ? patch.h / bb.h : 1;
        d = transformPathD(d, scaleMatrix(sx, sy, cx, cy));
      }
      let dx = 0, dy = 0;
      if (patch.x !== undefined) dx = patch.x - bb.x;
      if (patch.y !== undefined) dy = patch.y - bb.y;
      if (dx || dy) d = transformPathD(d, translateMatrix(dx, dy));
      nd = replacePathD(nd, id, d);
    });
    if (nd !== doc) commitDoc(nd, t.transformPanel);
  };

  /** Arrow-key nudge (1 unit, Shift = 10). Bursts within 900 ms on the same
   *  selection coalesce into a single undo step. */
  const nudgeSelection = (dx: number, dy: number) => {
    const item = active;
    const doc = item?.doc;
    if (!item || !doc || !selectedIds.size || (!dx && !dy)) return;
    const selKey = [...selectedIds].sort().join(",");
    const now = Date.now();
    const coalesce = now - lastNudgeRef.current.time < 900 && lastNudgeRef.current.selKey === selKey;
    lastNudgeRef.current = { time: now, selKey };
    if (!coalesce) pushHistory(t.transformPanel);
    lastTransformRef.current = { dx, dy };
    setItems((prev) => prev.map((i) => (i.id === item.id ? withDoc(i, movePaths(doc, selectedIds, dx, dy)) : i)));
  };

  /* Group isolation: swap the active doc for an isolated view (no history
     entry); edits commit normally against it; exiting folds the group back
     into the original doc as one undoable step. */
  const enterIsolation = (gid: string) => {
    const item = active;
    const doc = item?.doc;
    if (!item || !doc || isoRef.current) return;
    isoRef.current = { itemId: item.id, groupId: gid, orig: doc };
    setActiveGroup(gid);
    setIsolatedGroup(gid);
    setItems((prev) => prev.map((i) => (i.id === item.id ? withDoc(i, buildIsolatedDoc(doc, gid)) : i)));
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
    pastRef.current.push({
      itemId: iso.itemId, settings: settingsRef.current, doc: cloneDoc(cur.doc),
      label: t.exitIsolation, time: Date.now(),
    });
    if (pastRef.current.length > 500) pastRef.current.splice(0, pastRef.current.length - 500);
    futureRef.current = [];
    setHistTick((x) => x + 1);
    const committed = commitIsolatedDoc(iso.orig, iso.groupId, cur.doc);
    setItems((prev) => prev.map((i) => (i.id === iso.itemId ? withDoc(i, committed) : i)));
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
    commitDoc(movePaths(doc, ids, dx, dy), "Move");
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
    const gid = `g${++groupSeqRef.current}`;
    const nd = setPathGroup(doc, selectedIds, gid);
    nd.groups = { ...nd.groups, [gid]: `${t.group} ${groupSeqRef.current}` };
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
    commitDoc(setPathGroup(doc, all, null), t.ungroup);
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
    const items: { d: string; color: string; group: string | null; groupName?: string }[] = [];
    for (const l of doc.layers) for (const p of l.paths) {
      if (selectedIds.has(p.id)) items.push({ d: p.d, color: l.color, group: p.group, groupName: p.group ? doc.groups[p.group] : undefined });
    }
    clipboardRef.current = items;
  };
  const cutSelection = () => { copySelection(); deleteSelected(); };
  const pastePaths = (inPlace: boolean) => {
    const doc = active?.doc;
    const clip = clipboardRef.current;
    if (!doc || !clip.length) return;
    const out = cloneDoc(doc);
    const byColor = new Map<string, typeof clip>();
    clip.forEach((c) => { const a = byColor.get(c.color) ?? []; a.push(c); byColor.set(c.color, a); });
    const newIds = new Set<string>();
    for (const [color, arr] of byColor) {
      let layer = out.layers.find((l) => normalizeColor(l.color) === normalizeColor(color));
      if (!layer) {
        layer = { id: `l${out.layers.length + 1}-${++out.seq}`, color: normalizeColor(color), visible: true, paths: [] };
        out.layers.push(layer);
      }
      for (const c of arr) {
        let g: string | null = null;
        if (c.group) {
          g = c.group;
          if (c.groupName && !out.groups[g]) out.groups[g] = c.groupName;
          if (!out.groups[g]) { g = `g${++groupSeqRef.current}`; out.groups[g] = c.groupName ?? `${t.group} ${groupSeqRef.current}`; }
        }
        const np = { id: `p${++out.seq}`, d: inPlace ? c.d : translatePathD(c.d, 10, 10), group: g };
        layer.paths.push(np);
        newIds.add(np.id);
      }
    }
    commitDoc(out, inPlace ? t.pasteInPlace : t.paste, newIds);
  };

  const renameLayer = (idx: number, name: string) => {
    const doc = active?.doc;
    const layer = doc?.layers[idx];
    if (!doc || !layer) return;
    pushHistory("Rename layer", false);
    setItems((prev) => prev.map((i) => (i.id === active!.id ? withDoc(i, updateLayer(doc, layer.id, { name: name || undefined })) : i)));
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
    for (const i of itemsRef.current) {
      if (i.doc) await saveDocRecord(i.id, serializeDoc(i.doc), i.file ?? null, i.name);
    }
    await saveMetaValue("settings", settingsRef.current);
    if (announce) showToast(tRef.current.savedLocal);
  }, [showToast]);

  const [printSvg, setPrintSvg] = useState<string | null>(null);
  const printDoc = useCallback(() => {
    const item = itemsRef.current.find((i) => i.id === activeIdRef.current) ?? itemsRef.current[itemsRef.current.length - 1];
    if (!item) return;
    const b = buildFor(item);
    if (!b) return;
    setPrintSvg(b.svg);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.print();
      setTimeout(() => setPrintSvg(null), 800);
    }));
  }, []);

  /** Mutate active doc without a history entry (view preferences). */
  const mutateDocQuiet = (fn: (doc: Doc) => void) => {
    const item = active;
    if (!item?.doc) return;
    const nd = cloneDoc(item.doc);
    fn(nd);
    setItems((prev) => prev.map((i) => (i.id === item.id ? withDoc(i, nd) : i)));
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
    const { docs } = await loadAutosave();
    const rec = docs.find((d) => d.record.id === item.id);
    const doc = rec ? parseDoc(rec.record.docJson) : null;
    if (!doc) { showToast(tRef.current.noResult); return; }
    commitDoc(doc, tRef.current.revertDoc);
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
  const duplicateArtboardById = (id: string) => { const doc = active?.doc; if (doc) commitDoc(duplicateArtboard(doc, id).doc, t.duplicateArtboard); };
  const deleteArtboardById = (id: string) => { const doc = active?.doc; if (doc) commitDoc(deleteArtboard(doc, id), t.deleteArtboard); };
  const renameArtboard = (id: string, name: string) => mutateDocQuiet((d) => { const a = d.artboards.find((x) => x.id === id); if (a) a.name = name; });
  const updateActiveArtboard = (patch: { name?: string; x?: number; y?: number; w?: number; h?: number }) =>
    mutateDocQuiet((d) => { const a = d.artboards.find((x) => x.id === d.activeArtboardId); if (a) Object.assign(a, patch); });

  const createArtboardRect = (x: number, y: number, w: number, h: number) => {
    const doc = active?.doc; if (!doc) return;
    const nd = cloneDoc(doc);
    const id = uid();
    nd.artboards.push({ id, name: `${t.artboardName} ${nd.artboards.length + 1}`, x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) });
    nd.activeArtboardId = id;
    commitDoc(nd, t.addArtboard);
  };
  const createGuide = (axis: "x" | "y", pos: number) => { const doc = active?.doc; if (doc) commitDoc(addGuide(doc, axis, pos), t.showGuides); };
  const moveGuideById = (id: string, pos: number) => { const doc = active?.doc; if (doc) commitDoc(moveGuide(doc, id, pos), t.showGuides); };
  const deleteGuideById = (id: string) => { const doc = active?.doc; if (doc) commitDoc(deleteGuide(doc, id), t.clearGuides); };

  const setDocTitle = (v: string) => {
    const item = active;
    if (!item?.doc) return;
    setProjectName(v);
    setItems((prev) => prev.map((i) => {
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
  keyHandlersRef.current = {
    undo, redo, exportSvg, deleteSelected, groupSelected, ungroupSelected, escapeSel,
    saveDocNow, printDoc, selectAllPaths, deselectPaths, selectInverse, toggleWsFlag, toggleOutline,
    cutSelection, copySelection, pastePaths, transformAgain,
    lockSelection, hideSelection, nudgeSelection,
    arrangeFront: () => arrangeSelection("front"), arrangeForward: () => arrangeSelection("forward"),
    arrangeBackward: () => arrangeSelection("backward"), arrangeBack: () => arrangeSelection("back"),
  };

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
      setItems((prev) => prev.map((i) => (i.id === item.id ? masked : i)));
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

  const tabBtn = (id: typeof panelTab, label: string) => (
    <button key={id} className="vs-tab vs-touch flex-none px-3 h-11 text-sm border-b-2 border-transparent vs-dim whitespace-nowrap"
      data-active={panelTab === id} onClick={() => setPanelTab(id)} aria-pressed={panelTab === id}>
      {label}
    </button>
  );

  return (
    <div id="vs-app" className="h-dvh flex flex-col" dir={isRtl(lang) ? "rtl" : "ltr"}>
      <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden
        onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />

      <TopBar
        t={t} lang={lang} setLang={setLang} theme={theme}
        toggleTheme={() => setTheme((x) => (x === "dark" ? "light" : "dark"))}
        onOpen={() => fileInputRef.current?.click()}
        onNew={newBlankDoc}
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
      />

      {items.length > 1 && (
      <div className="vs-panel border-b vs-line flex items-end gap-1 px-2 pt-1.5 overflow-x-auto vs-scroll flex-none relative z-20" role="tablist" aria-label={t.documentsWord}>
        {items.map((i) => (
          <div key={i.id} className={`flex items-center gap-1 rounded-t-lg px-2.5 h-9 flex-none border border-b-0 ${i.id === activeId ? "vs-panel2 vs-line text-[var(--text)]" : "text-[var(--dim)] hover:bg-[var(--panel-2)]"}`}>
            <button role="tab" aria-selected={i.id === activeId} className="vs-touch px-1 max-w-[150px] truncate text-[13px]"
              onClick={() => setActiveId(i.id)} title={i.projectName || i.name}>{i.projectName || i.name}</button>
            <button className="vs-touch w-6 h-6 grid place-items-center rounded-md hover:bg-[var(--panel-2)]"
              onClick={() => removeItem(i.id)} aria-label={`${t.delete} ${i.projectName || i.name}`}>
              <IconX size={12} />
            </button>
          </div>
        ))}
        <button className="vs-touch w-9 h-9 grid place-items-center rounded-md hover:bg-[var(--panel-2)] flex-none mb-0.5"
          onClick={() => fileInputRef.current?.click()} aria-label={t.openShort}><IconUpload size={16} /></button>
      </div>
    )}
      <div className="flex-1 flex min-h-0 relative">
        {/* center column */}
      <main className="flex-1 flex flex-col min-w-0 relative min-h-0">
          <Artboard
            ref={artboardRef} item={active ?? null} tool={tool} spaceHeld={spaceHeld}
            exportTransparent={exportTransparent} removeBackground={settings.removeBackground}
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
          />
          <Toolbar t={t} tool={tool} setTool={setTool} compare={compare || compareHold}
            toggleCompare={() => setCompare((v) => !v)}
            outline={outline} toggleOutline={() => setOutline((v) => !v)}
            onFit={() => artboardRef.current?.fit()} />
          <QueueBar t={t} activeId={active?.id}
            items={items.map((i) => ({ id: i.id, name: i.name, objectUrl: i.objectUrl, status: i.status, thumbActive: i.id === active?.id }))}
            onSelect={(id) => { setActiveId(id); const it = itemsRef.current.find((x) => x.id === id); if (it) setProjectName(it.projectName); }}
            onRemove={removeItem} onAdd={() => fileInputRef.current?.click()} />
        </main>

        {/* right panels: static column on desktop, bottom sheet on mobile */}
        <aside className={`vs-panel border-s vs-line ${dockHidden ? "hidden" : "flex"} flex-col flex-none w-full md:w-[330px] md:static md:translate-y-0
            max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:max-h-[64dvh] max-md:rounded-t-2xl max-md:shadow-2xl
            max-md:border-t transition-transform duration-200 ${mobilePanels ? "max-md:translate-y-0" : "max-md:translate-y-full"}`}>
          <div className="flex items-center border-b vs-line flex-none px-1">
            <span className="flex flex-1 overflow-x-auto vs-scroll">
              {tabBtn("trace", t.imageTrace)}
              {tabBtn("layers", t.colorLayers)}
              {tabBtn("properties", t.properties)}
              {tabBtn("align", t.alignPanel)}
              {tabBtn("artboards", t.artboardsPanel)}
              {tabBtn("history", t.historyPanel)}
              {tabBtn("export", t.export)}
            </span>
            <button className="hidden md:grid vs-touch w-10 h-11 place-items-center flex-none" onClick={() => setDockHidden(true)} aria-label={t.hidePanels}><IconX size={16} /></button>
            <button className="md:hidden vs-touch w-10 h-11 grid place-items-center flex-none" onClick={() => setMobilePanels(false)} aria-label={t.close}>▾</button>
          </div>
          {panelTab === "trace" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <TracePanel t={t} lang={lang} settings={settings} patch={patchSettings} hasImage={!!active} onAiRemove={runAiRemove} aiBusy={aiBusy} onSeparateAll={() => separatePaths(null)} />
            </div>
          )}
          {panelTab === "layers" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <LayersPanel t={t} layers={activeView?.layers} onToggle={toggleLayer} onRename={renameLayer} onToggleLock={toggleLockLayer} onReorder={reorderLayer} onRecolor={recolorLayer} />
            </div>
          )}
          {panelTab === "properties" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <PropertiesPanel t={t} doc={active?.doc ?? null} selectionCount={selectedIds.size}
                onSetTitle={setDocTitle} onSetUnits={setDocUnits}
                onUpdateArtboard={updateActiveArtboard} onToggleWs={toggleWsFlag}
                drawStyle={drawStyle} onDrawStyle={setDrawStyle}
                shapeParams={shapeParams} onShapeParams={setShapeParams}
                selStyle={selStyle} onApplyStyle={applyStyleSel}
                selTransform={selTransform} onTransformSel={transformSel} />
            </div>
          )}
          {panelTab === "align" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <AlignPanel t={t} hasSelection={selectedIds.size > 0} onAlign={alignSelection} onDistribute={distributeSelection} />
            </div>
          )}
          {panelTab === "artboards" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <ArtboardsPanel t={t} doc={active?.doc ?? null}
                onSetActive={setActiveArtboardId} onAddBlank={addBlankArtboard} onAddPreset={addArtboardPreset}
                onDuplicate={duplicateArtboardById} onDelete={deleteArtboardById} onRename={renameArtboard} />
            </div>
          )}
          {panelTab === "history" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <HistoryPanel t={t} entries={historyEntries} onJump={jumpHistory}
                onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo} />
            </div>
          )}
          {panelTab === "export" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <div className="px-4 pt-3">
                <label className="block text-xs vs-dim mb-1">{t.projectName}</label>
                <input className="w-full h-10 rounded-lg border vs-line vs-panel2 px-3 bg-transparent outline-none focus:border-[var(--accent)]"
                  value={projectName} onChange={(e) => setProjectName(e.target.value)}
                  onBlur={() => active && setItems((prev) => prev.map((i) => (i.id === active.id ? { ...i, projectName: projectName || i.projectName } : i)))}
                  placeholder={active?.projectName ?? ""} />
              </div>
              <ExportPanel t={t} canExport={canExport} onSvg={exportSvg} onEps={exportEps} onPng={exportPng} onZip={exportZip}
                busy={busy} transparent={exportTransparent} onToggleTransparent={setExportTransparent}
                onZipParts={exportPartsZip} partsLabel={selectedIds.size ? t.exportSelectionParts : t.exportParts} />
            </div>
          )}
        </aside>

        {/* mobile panels FAB */}
        <button className="md:hidden fixed bottom-40 end-3 z-30 vs-touch w-12 h-12 rounded-full vs-accent shadow-xl grid place-items-center"
          onClick={() => { setDockHidden(false); setMobilePanels((v) => !v); }} aria-label={t.imageTrace}>
          <IconPanels size={22} />
        </button>
      </div>

      <StatusBar t={t} busy={tracing}
        dims={active ? `${active.width} × ${active.height}` : undefined}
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
