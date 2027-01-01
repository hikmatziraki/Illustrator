"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import { TopBar, Toolbar, StatusBar, type Tool } from "../src/components/chrome";
import Artboard, { type ArtboardHandle } from "../src/components/Artboard";
import { TracePanel, LayersPanel, ExportPanel, QueueBar } from "../src/components/panels";
import { IconPanels } from "../src/components/icons";
import { dictionaries, isRtl, type Lang } from "../src/lib/i18n";
import { PRESET_DEFAULTS, artboardLongSide } from "../src/lib/presets";
import { buildSvg, parseSvgToLayers, layerPathCount, countAnchors, splitSubpaths, translatePathD, slicePathByLine, pathContainsPoint, pathBBox, isBackgroundLayer, backgroundPathKeys, normalizeColor } from "../src/lib/svg";
import type { SelfieSegmentation as SelfieSegmentationCtor } from "@mediapipe/selfie_segmentation";
import { buildEps } from "../src/lib/eps";
import type { ColorLayer, PathMeta, QueueItem, TraceSettings, WorkerOut } from "../src/lib/types";

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPTED = ["image/png", "image/jpeg", "image/webp"];
let uidCounter = 0;
const uid = () => `${Date.now().toString(36)}-${(uidCounter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const keyOf = (li: number, pi: number) => `${li}.${pi}`;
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
  const [panelTab, setPanelTab] = useState<"trace" | "layers" | "export">("trace");
  const [mobilePanels, setMobilePanels] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [projectName, setProjectName] = useState("");
  const [exportTransparent, setExportTransparent] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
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

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4200);
  }, []);

  /* ---------- Undo / Redo (snapshots of settings + layers) ---------- */
  interface DocSnap { itemId: string | null; settings: TraceSettings; layers?: ColorLayer[]; pathMeta?: PathMeta[][]; groupNames?: Record<string, string> }
  const pastRef = useRef<DocSnap[]>([]);
  const futureRef = useRef<DocSnap[]>([]);
  const applyingRef = useRef(false);
  const lastPushRef = useRef(0);
  const [, setHistTick] = useState(0);

  function docSnapshot(): DocSnap {
    return {
      itemId: active?.id ?? null,
      settings: { ...settingsRef.current },
      layers: active?.result ? active.result.layers.map((l) => ({ ...l, paths: [...l.paths] })) : undefined,
      pathMeta: active?.pathMeta ? active.pathMeta.map((row) => row.map((m) => ({ ...m }))) : undefined,
      groupNames: active?.groupNames ? { ...active.groupNames } : undefined,
    };
  }
  function beginChange(force = false) {
    if (applyingRef.current) return;
    const now = Date.now();
    if (!force && now - lastPushRef.current < 700) return;
    lastPushRef.current = now;
    pastRef.current.push(docSnapshot());
    if (pastRef.current.length > 60) pastRef.current.shift();
    futureRef.current = [];
    setHistTick((x) => x + 1);
  }
  function applySnap(snap: DocSnap) {
    applyingRef.current = true;
    if (snap.itemId && snap.layers) {
      tracedSettingsRef.current.set(snap.itemId, JSON.stringify(snap.settings));
      const layers = snap.layers.map((l) => ({ ...l, paths: [...l.paths] }));
      setItems((prev) => prev.map((i) => (i.id === snap.itemId && i.result
        ? { ...i, result: { ...i.result, layers, pathCount: layerPathCount(layers), anchorCount: countAnchors(layers) }, pathMeta: snap.pathMeta?.map((row) => row.map((m) => ({ ...m }))), groupNames: snap.groupNames ? { ...snap.groupNames } : i.groupNames }
        : i)));
      setSelected(new Set());
      setActiveGroup(null);
      setActiveId(snap.itemId);
    }
    setSettings(snap.settings);
    requestAnimationFrame(() => { applyingRef.current = false; });
  }
  function undo() {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push(docSnapshot());
    applySnap(prev);
    setHistTick((x) => x + 1);
  }
  function redo() {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(docSnapshot());
    applySnap(next);
    setHistTick((x) => x + 1);
  }
  const canUndo = pastRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;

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
    const updated: QueueItem = out.type === "done"
      ? { ...item, status: "done", result: out.result, pathMeta: out.result.layers.map((l) => l.paths.map(() => ({ group: null }))), groupNames: {} }
      : { ...item, status: "error", error: out.message };
    if (out.type === "done" && item.id === activeIdRef.current) { setSelected(new Set()); setActiveGroup(null); }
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

  useEffect(() => { setSelected(new Set()); setActiveGroup(null); }, [activeId]);

  const removeItem = (id: string) => {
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
    beginChange();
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
  const buildFor = (item: QueueItem) => {
    if (!item.result) return null;
    const longSide = artboardLongSide(settingsRef.current, item.result.width, item.result.height);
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
    return {
      svg: buildSvg(layers, item.result.width, item.result.height, longSide, { pathMeta: pmeta, groupNames: item.groupNames ?? {} }),
      eps: buildEps(layers, item.result.width, item.result.height, longSide, item.projectName),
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
    if (!item?.result) return;
    const res = item.result;
    const longSide = artboardLongSide(settingsRef.current, res.width, res.height);
    const parts: { color: string; d: string }[] = [];
    res.layers.forEach((l, oi) => {
      if (!l.visible || l.paths.length === 0) return;
      if (exportTransparent && isBackgroundLayer(l, res.width, res.height)) return;
      l.paths.forEach((d, pi) => {
        if (selected.size === 0 || selected.has(keyOf(oi, pi))) parts.push({ color: l.color, d });
      });
    });
    if (!parts.length) { showToast(t.noResult); return; }
    const zip = new JSZip();
    const folder = zip.folder("parts");
    const base = sanitizeName(projectName || item.projectName);
    parts.forEach((part, idx) => {
      const one: ColorLayer = { color: part.color, paths: [part.d], visible: true };
      const name = `part-${String(idx + 1).padStart(2, "0")}`;
      folder?.file(`${name}.svg`, buildSvg([one], res.width, res.height, longSide));
      folder?.file(`${name}.eps`, buildEps([one], res.width, res.height, longSide, name));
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
      if (all.length) { e.preventDefault(); addFiles(all); }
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); fileInputRef.current?.click(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") { e.preventDefault(); keyHandlersRef.current.exportSvg(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === "+" || e.key === "=")) { e.preventDefault(); artboardRef.current?.zoomBy(1.4); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === "-") { e.preventDefault(); artboardRef.current?.zoomBy(1 / 1.4); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === "0") { e.preventDefault(); artboardRef.current?.fit(); return; }
      if (typing()) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") { e.preventDefault(); if (e.shiftKey) keyHandlersRef.current.ungroupSelected(); else keyHandlersRef.current.groupSelected(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); keyHandlersRef.current.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y")) { e.preventDefault(); keyHandlersRef.current.redo(); return; }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); keyHandlersRef.current.deleteSelected(); return; }
      if (e.key === "Escape") { keyHandlersRef.current.escapeSel(); return; }
      if (e.code === "Space" && !e.repeat) { e.preventDefault(); setSpaceHeld(true); }
      else if (e.key.toLowerCase() === "v") setTool("select");
      else if (e.key.toLowerCase() === "h") setTool("hand");
      else if (e.key.toLowerCase() === "z") setTool("zoom");
      else if (e.key.toLowerCase() === "b" && !e.repeat) setCompareHold(true);
      else if (e.key.toLowerCase() === "f") artboardRef.current?.fit();
      else if (e.key.toLowerCase() === "e") setTool("eraser");
      else if (e.key.toLowerCase() === "k") setTool("knife");
      else if (e.key.toLowerCase() === "l") setTool("lasso");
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
    if (!active?.result) return;
    beginChange(true);
    const layers = active.result.layers.map((l, i) => (i === idx ? { ...l, visible: !l.visible } : l));
    setItems((prev) => prev.map((i) => (i.id === active.id ? { ...i, result: { ...i.result!, layers } } : i)));
  };

  /* ---------- Step 3: part editing (select/move/recolor/group/knife) ---------- */
  const commitLayers = (layers: ColorLayer[], pathMeta: PathMeta[][], groupNames: Record<string, string>, selection?: Set<string>) => {
    const item = active;
    if (!item?.result) return;
    beginChange(true);
    setItems((prev) => prev.map((i) => (i.id === item.id && i.result
      ? { ...i, pathMeta, groupNames, result: { ...i.result, layers, pathCount: layerPathCount(layers), anchorCount: countAnchors(layers) } }
      : i)));
    if (selection) setSelected(selection);
    else setSelected((prev) => new Set([...prev].filter((k) => { const { li, pi } = parseKey(k); return !!layers[li] && pi >= 0 && pi < layers[li].paths.length; })));
  };

  const removePathKeys = (item: QueueItem, keys: Set<string>) => {
    const meta0 = alignedMetaOf(item);
    const layers: ColorLayer[] = [];
    const meta: PathMeta[][] = [];
    item.result!.layers.forEach((l, li) => {
      const keepIdx = l.paths.map((_, pi) => pi).filter((pi) => !keys.has(keyOf(li, pi)));
      if (!keepIdx.length) return;
      layers.push({ ...l, paths: keepIdx.map((pi) => l.paths[pi]) });
      meta.push(keepIdx.map((pi) => ({ ...meta0[li][pi] })));
    });
    return { layers, meta };
  };

  /** Magic eraser: removes the clicked path AND anything underneath it at
   *  that point (lower paths + background) so it leaves transparency. */
  const erasePath = (li: number, pi: number, x: number, y: number) => {
    const item = active;
    if (!item?.result || item.result.layers[li]?.locked) return;
    const res = item.result;
    const kill = new Set<string>([keyOf(li, pi)]);
    const bgFlags = res.layers.map((l) => isBackgroundLayer(l, res.width, res.height));
    res.layers.forEach((l, lj) => {
      if (l.locked) return;
      l.paths.forEach((d, pj) => {
        if (lj === li && pj === pi) return;
        const beneath = lj < li || (lj === li && pj < pi) || bgFlags[lj];
        if (!beneath) return;
        const b = pathBBox(d);
        if (!b || x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) return;
        if (pathContainsPoint(d, x, y)) kill.add(keyOf(lj, pj));
      });
    });
    const { layers, meta } = removePathKeys(item, kill);
    commitLayers(layers, meta, item.groupNames ?? {}, new Set());
  };

  const selGuard = (li: number, pi: number): boolean => {
    const item = active;
    if (!item?.result) return false;
    if (item.result.layers[li]?.locked) return false;
    if (activeGroup && alignedMetaOf(item)[li]?.[pi]?.group !== activeGroup) return false;
    return true;
  };

  const onSelectPath = (li: number, pi: number, additive: boolean) => {
    if (!selGuard(li, pi)) return;
    const key = keyOf(li, pi);
    setSelected((prev) => {
      if (additive) {
        const s2 = new Set(prev);
        if (s2.has(key)) s2.delete(key); else s2.add(key);
        return s2;
      }
      return prev.has(key) ? prev : new Set([key]);
    });
  };

  const onSelectMany = (keys: string[], additive: boolean) => {
    const valid = keys.filter((k) => { const { li, pi } = parseKey(k); return selGuard(li, pi); });
    setSelected((prev) => (additive ? new Set([...prev, ...valid]) : new Set(valid)));
  };

  const deleteSelected = () => {
    const item = active;
    if (!item?.result || selected.size === 0) return;
    const keys = new Set([...selected].filter((k) => { const { li } = parseKey(k); return !item.result!.layers[li]?.locked; }));
    if (!keys.size) return;
    const { layers, meta } = removePathKeys(item, keys);
    commitLayers(layers, meta, item.groupNames ?? {}, new Set());
  };

  const moveSelected = (items: { li: number; pi: number }[], dx: number, dy: number) => {
    const item = active;
    if (!item?.result) return;
    const set = new Set(items.map(({ li, pi }) => keyOf(li, pi)));
    const layers = item.result.layers.map((l, li) =>
      l.locked ? l : { ...l, paths: l.paths.map((d, pi) => (set.has(keyOf(li, pi)) ? translatePathD(d, dx, dy) : d)) });
    commitLayers(layers, cloneMeta(alignedMetaOf(item)), item.groupNames ?? {});
  };

  const recolorSelected = (hex: string) => {
    const item = active;
    if (!item?.result || selected.size === 0) return;
    const norm = normalizeColor(hex);
    const meta0 = alignedMetaOf(item);
    const extracted: { d: string; m: PathMeta }[] = [];
    item.result.layers.forEach((l, li) => {
      if (l.locked) return;
      l.paths.forEach((d, pi) => { if (selected.has(keyOf(li, pi))) extracted.push({ d, m: { ...meta0[li][pi] } }); });
    });
    if (!extracted.length) return;
    const layers: ColorLayer[] = [];
    const meta: PathMeta[][] = [];
    item.result.layers.forEach((l, li) => {
      if (l.locked) { layers.push({ ...l, paths: [...l.paths] }); meta.push(meta0[li].map((m) => ({ ...m }))); return; }
      const idxs = l.paths.map((_, pi) => pi).filter((pi) => !selected.has(keyOf(li, pi)));
      if (!idxs.length) return;
      layers.push({ ...l, paths: idxs.map((pi) => l.paths[pi]) });
      meta.push(idxs.map((pi) => ({ ...meta0[li][pi] })));
    });
    let ti = layers.findIndex((l) => normalizeColor(l.color) === norm);
    if (ti < 0) { layers.push({ color: norm, paths: [], visible: true }); meta.push([]); ti = layers.length - 1; }
    const newSel = new Set<string>();
    extracted.forEach((e) => {
      layers[ti].paths.push(e.d);
      meta[ti].push(e.m);
      newSel.add(keyOf(ti, layers[ti].paths.length - 1));
    });
    commitLayers(layers, meta, item.groupNames ?? {}, newSel);
  };

  const groupSelected = () => {
    const item = active;
    if (!item?.result || selected.size === 0) return;
    const gid = `g${++groupSeqRef.current}`;
    const meta = cloneMeta(alignedMetaOf(item));
    selected.forEach((k) => { const { li, pi } = parseKey(k); if (meta[li]?.[pi]) meta[li][pi] = { group: gid }; });
    const names = { ...(item.groupNames ?? {}), [gid]: `${t.group} ${groupSeqRef.current}` };
    commitLayers(item.result.layers, meta, names);
  };

  const ungroupSelected = () => {
    const item = active;
    if (!item?.result || selected.size === 0) return;
    const meta0 = alignedMetaOf(item);
    const gids = new Set<string>();
    selected.forEach((k) => { const { li, pi } = parseKey(k); const g = meta0[li]?.[pi]?.group; if (g) gids.add(g); });
    if (!gids.size) return;
    const meta = meta0.map((row) => row.map((m) => (m.group && gids.has(m.group) ? { group: null } : { ...m })));
    commitLayers(item.result.layers, meta, item.groupNames ?? {});
  };

  const separatePaths = (keys: Set<string> | null) => {
    const item = active;
    if (!item?.result) return;
    const meta0 = alignedMetaOf(item);
    const layers: ColorLayer[] = [];
    const meta: PathMeta[][] = [];
    const newSel = new Set<string>();
    let changed = false;
    item.result.layers.forEach((l, li) => {
      const row: string[] = [];
      const mrow: PathMeta[] = [];
      const newLi = layers.length;
      l.paths.forEach((d, pi) => {
        const key = keyOf(li, pi);
        const targeted = !l.locked && (!keys || keys.has(key));
        const pieces = targeted ? splitSubpaths(d) : [d];
        if (!targeted) pieces.length = 1;
        if (pieces.length > 1) changed = true;
        pieces.forEach((pc) => {
          if (keys && keys.has(key)) newSel.add(keyOf(newLi, row.length));
          row.push(pc);
          mrow.push({ ...meta0[li][pi] });
        });
      });
      layers.push({ ...l, paths: row });
      meta.push(mrow);
    });
    if (!changed) return;
    commitLayers(layers, meta, item.groupNames ?? {}, keys ? newSel : undefined);
  };

  const knifeStroke = (pts: { x: number; y: number }[]) => {
    const item = active;
    if (!item?.result || pts.length < 2) return;
    const meta0 = alignedMetaOf(item);
    const layers: ColorLayer[] = [];
    const meta: PathMeta[][] = [];
    const newSel = new Set<string>();
    let changed = false;
    item.result.layers.forEach((l, li) => {
      const row: string[] = [];
      const mrow: PathMeta[] = [];
      const newLi = layers.length;
      l.paths.forEach((d, pi) => {
        const key = keyOf(li, pi);
        const targeted = !l.locked && l.visible && (selected.size === 0 || selected.has(key)) &&
          (!activeGroup || meta0[li][pi].group === activeGroup);
        let pieces = [d];
        if (targeted) {
          for (let i = 0; i < pts.length - 1; i++) {
            pieces = pieces.flatMap((pc) => slicePathByLine(pc, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y));
          }
        }
        if (pieces.length !== 1 || pieces[0] !== d) changed = true;
        pieces.forEach((pc) => {
          if (selected.has(key)) newSel.add(keyOf(newLi, row.length));
          row.push(pc);
          mrow.push({ ...meta0[li][pi] });
        });
      });
      layers.push({ ...l, paths: row });
      meta.push(mrow);
    });
    if (!changed) return;
    commitLayers(layers, meta, item.groupNames ?? {}, selected.size ? newSel : undefined);
  };

  const renameLayer = (idx: number, name: string) => {
    const item = active;
    if (!item?.result) return;
    beginChange();
    const layers = item.result.layers.map((l, i) => (i === idx ? { ...l, name: name || undefined } : l));
    setItems((prev) => prev.map((i) => (i.id === item.id && i.result ? { ...i, result: { ...i.result, layers } } : i)));
  };

  const toggleLockLayer = (idx: number) => {
    const item = active;
    if (!item?.result) return;
    const layers = item.result.layers.map((l, i) => (i === idx ? { ...l, locked: !l.locked } : l));
    commitLayers(layers, cloneMeta(alignedMetaOf(item)), item.groupNames ?? {});
  };

  const reorderLayer = (idx: number, dir: 1 | -1) => {
    const item = active;
    if (!item?.result) return;
    const j = idx + dir;
    if (j < 0 || j >= item.result.layers.length) return;
    const layers = [...item.result.layers];
    const meta = cloneMeta(alignedMetaOf(item));
    [layers[idx], layers[j]] = [layers[j], layers[idx]];
    [meta[idx], meta[j]] = [meta[j], meta[idx]];
    const sel = new Set<string>();
    selected.forEach((k) => { const { li, pi } = parseKey(k); sel.add(keyOf(li === idx ? j : li === j ? idx : li, pi)); });
    commitLayers(layers, meta, item.groupNames ?? {}, sel);
  };

  const recolorLayer = (idx: number, hex: string) => {
    const item = active;
    if (!item?.result) return;
    const layers = item.result.layers.map((l, i) => (i === idx ? { ...l, color: normalizeColor(hex) } : l));
    commitLayers(layers, cloneMeta(alignedMetaOf(item)), item.groupNames ?? {});
  };

  const escapeSel = () => {
    if (activeGroup) setActiveGroup(null);
    else if (selected.size) setSelected(new Set());
  };

  const keyHandlersRef = useRef({ undo, redo, exportSvg, deleteSelected, groupSelected, ungroupSelected, escapeSel });
  keyHandlersRef.current = { undo, redo, exportSvg, deleteSelected, groupSelected, ungroupSelected, escapeSel };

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
    <button key={id} className="vs-tab vs-touch flex-1 h-11 text-sm border-b-2 border-transparent vs-dim"
      data-active={panelTab === id} onClick={() => setPanelTab(id)} aria-pressed={panelTab === id}>
      {label}
    </button>
  );

  return (
    <div className="h-dvh flex flex-col" dir={isRtl(lang) ? "rtl" : "ltr"}>
      <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden
        onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />

      <TopBar
        t={t} lang={lang} setLang={setLang} theme={theme}
        toggleTheme={() => setTheme((x) => (x === "dark" ? "light" : "dark"))}
        onOpen={() => fileInputRef.current?.click()}
        onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo}
        onExportSvg={exportSvg} onExportEps={exportEps} onExportPng={exportPng} onZip={exportZip}
        onFit={() => artboardRef.current?.fit()}
        onZoomIn={() => artboardRef.current?.zoomBy(1.4)}
        onZoomOut={() => artboardRef.current?.zoomBy(1 / 1.4)}
        onZoom100={() => artboardRef.current?.actual100()}
        outline={outline} toggleOutline={() => setOutline((v) => !v)}
        canExport={canExport}
      />

      <div className="flex-1 flex min-h-0 relative">
        {/* center column */}
        <main className="flex-1 flex flex-col min-w-0 relative min-h-0">
          <Artboard
            ref={artboardRef} item={active ?? null} tool={tool} spaceHeld={spaceHeld}
            exportTransparent={exportTransparent} removeBackground={settings.removeBackground}
            onErasePath={erasePath}
            selected={selected} activeGroup={activeGroup}
            onSelectPath={onSelectPath} onSelectMany={onSelectMany}
            onMovePaths={moveSelected} onKnifeStroke={knifeStroke}
            onEnterGroup={(li, pi) => { const g = active ? alignedMetaOf(active)[li]?.[pi]?.group : null; if (g) setActiveGroup(g); }}
            onDeleteSel={deleteSelected} onRecolorSel={recolorSelected}
            onGroupSel={groupSelected} onUngroupSel={ungroupSelected}
            onSeparateSel={() => separatePaths(new Set(selected))}
            outline={outline} showOriginal={compare || compareHold} t={t}
            onBrowse={() => fileInputRef.current?.click()} onSample={loadSample}
            onZoomPct={setZoomPct}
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
        <aside className={`vs-panel border-s vs-line flex flex-col flex-none w-full md:w-[330px] md:static md:translate-y-0
            max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:max-h-[64dvh] max-md:rounded-t-2xl max-md:shadow-2xl
            max-md:border-t transition-transform duration-200 ${mobilePanels ? "max-md:translate-y-0" : "max-md:translate-y-full"}`}>
          <div className="flex items-center border-b vs-line flex-none px-1">
            <span className="flex flex-1">
              {tabBtn("trace", t.imageTrace)}
              {tabBtn("layers", t.colorLayers)}
              {tabBtn("export", t.export)}
            </span>
            <button className="md:hidden vs-touch w-10 h-11 grid place-items-center" onClick={() => setMobilePanels(false)} aria-label={t.close}>▾</button>
          </div>
          {panelTab === "trace" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <TracePanel t={t} lang={lang} settings={settings} patch={patchSettings} hasImage={!!active} onAiRemove={runAiRemove} aiBusy={aiBusy} onSeparateAll={() => separatePaths(null)} />
            </div>
          )}
          {panelTab === "layers" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <LayersPanel t={t} layers={active?.result?.layers} onToggle={toggleLayer} onRename={renameLayer} onToggleLock={toggleLockLayer} onReorder={reorderLayer} onRecolor={recolorLayer} />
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
                onZipParts={exportPartsZip} partsLabel={selected.size ? t.exportSelectionParts : t.exportParts} />
            </div>
          )}
        </aside>

        {/* mobile panels FAB */}
        <button className="md:hidden fixed bottom-40 end-3 z-30 vs-touch w-12 h-12 rounded-full vs-accent shadow-xl grid place-items-center"
          onClick={() => setMobilePanels((v) => !v)} aria-label={t.imageTrace}>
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

    </div>
  );
}
