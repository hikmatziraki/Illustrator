"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import { TopBar, Toolbar, StatusBar, type Tool } from "../src/components/chrome";
import Artboard, { type ArtboardHandle } from "../src/components/Artboard";
import { TracePanel, LayersPanel, ExportPanel, QueueBar } from "../src/components/panels";
import { IconPanels } from "../src/components/icons";
import { dictionaries, isRtl, type Lang } from "../src/lib/i18n";
import { PRESET_DEFAULTS, artboardLongSide } from "../src/lib/presets";
import { buildSvg, parseSvgToLayers, layerPathCount, countAnchors, filterBackgroundLayers } from "../src/lib/svg";
import { buildEps } from "../src/lib/eps";
import type { ColorLayer, QueueItem, TraceSettings, WorkerOut } from "../src/lib/types";

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPTED = ["image/png", "image/jpeg", "image/webp"];
let uidCounter = 0;
const uid = () => `${Date.now().toString(36)}-${(uidCounter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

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
  interface DocSnap { itemId: string | null; settings: TraceSettings; layers?: ColorLayer[] }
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
        ? { ...i, result: { ...i.result, layers, pathCount: layerPathCount(layers), anchorCount: countAnchors(layers) } }
        : i)));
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
      ? { ...item, status: "done", result: out.result }
      : { ...item, status: "error", error: out.message };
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
    const layers = exportTransparent
      ? filterBackgroundLayers(item.result.layers, item.result.width, item.result.height)
      : item.result.layers;
    return {
      svg: buildSvg(layers, item.result.width, item.result.height, longSide),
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
  const keyHandlersRef = useRef({ undo, redo, exportSvg });
  keyHandlersRef.current = { undo, redo, exportSvg };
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); keyHandlersRef.current.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y")) { e.preventDefault(); keyHandlersRef.current.redo(); return; }
      if (e.code === "Space" && !e.repeat) { e.preventDefault(); setSpaceHeld(true); }
      else if (e.key.toLowerCase() === "v") setTool("select");
      else if (e.key.toLowerCase() === "h") setTool("hand");
      else if (e.key.toLowerCase() === "z") setTool("zoom");
      else if (e.key.toLowerCase() === "b" && !e.repeat) setCompareHold(true);
      else if (e.key.toLowerCase() === "f") artboardRef.current?.fit();
      else if (e.key.toLowerCase() === "e") setTool("eraser");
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

  const erasePath = (li: number, pi: number) => {
    if (!active?.result) return;
    beginChange(true);
    setItems((prev) => prev.map((i) => {
      if (i.id !== active.id || !i.result) return i;
      const layers = i.result.layers
        .map((l, idx) => (idx === li ? { ...l, paths: l.paths.filter((_, k) => k !== pi) } : l))
        .filter((l) => l.paths.length > 0);
      return { ...i, result: { ...i.result, layers, pathCount: layerPathCount(layers), anchorCount: countAnchors(layers) } };
    }));
  };

  /* AI background removal (MediaPipe, Apache-2.0). The WASM + model are
     fetched from CDN on first use; any failure degrades gracefully to the
     edge-connected flood-fill. @imgly/background-removal was rejected:
     it is AGPL-3.0, which would force this MIT app under AGPL. */
  const runAiRemove = async () => {
    const item = active;
    if (!item?.file || !item.rgba || aiBusy) return;
    setAiBusy(true);
    showToast(t.aiBusy);
    try {
      const mod = await import("@mediapipe/tasks-vision");
      const vision = await mod.FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm");
      const model = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";
      const make = (delegate: string) => mod.ImageSegmenter.createFromOptions(vision, {
        baseOptions: { modelAssetPath: model, delegate: delegate as "GPU" | "CPU" },
        runningMode: "IMAGE",
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      });
      let seg;
      try { seg = await make("GPU"); } catch { seg = await make("CPU"); }
      const bmp = await createImageBitmap(item.file);
      const res = seg.segment(bmp);
      const cmask = res.categoryMask;
      const maskBytes = cmask ? cmask.getAsUint8Array() : null;
      const maskW = cmask ? cmask.width : 0;
      const maskH = cmask ? cmask.height : 0;
      seg.close();
      bmp.close();
      res.close();
      if (!maskBytes || !maskW || !maskH) throw new Error("no mask returned");
      const out = new Uint8ClampedArray(item.rgba.data);
      const W = item.rgba.width, H = item.rgba.height;
      let kept = 0;
      for (let y = 0; y < H; y++) {
        const my = Math.min(maskH - 1, Math.floor((y * maskH) / H));
        for (let x = 0; x < W; x++) {
          const mx = Math.min(maskW - 1, Math.floor((x * maskW) / W));
          const mi = (my * maskW + mx) * 4;
          if (maskBytes[mi] > 0) kept++;
          else out[(y * W + x) * 4 + 3] = 0;
        }
      }
      if (kept < (out.length / 4) * 0.02) {
        showToast("AI found no clear subject in this photo — edge flood-fill above still works.");
        return;
      }
      const masked: QueueItem = { ...item, rgba: { data: out.buffer as ArrayBuffer, width: item.rgba.width, height: item.rgba.height } };
      setItems((prev) => prev.map((i) => (i.id === item.id ? masked : i)));
      const s2 = { ...settingsRef.current, removeBackground: false };
      settingsRef.current = s2;
      setSettings(s2);
      await traceItem(masked, s2);
      showToast("AI background removed ✓");
    } catch (err) {
      showToast(`AI removal unavailable here (${err instanceof Error ? err.message : String(err)}). It needs internet for the model/WASM; edge flood-fill above still works.`);
    } finally { setAiBusy(false); }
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
              <TracePanel t={t} lang={lang} settings={settings} patch={patchSettings} hasImage={!!active} onAiRemove={runAiRemove} aiBusy={aiBusy} />
            </div>
          )}
          {panelTab === "layers" && (
            <div className="overflow-y-auto vs-scroll flex-1 min-h-0">
              <LayersPanel t={t} layers={active?.result?.layers} onToggle={toggleLayer} />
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
                busy={busy} transparent={exportTransparent} onToggleTransparent={setExportTransparent} />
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
