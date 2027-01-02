/// <reference lib="webworker" />
/*
 * Vector Studio tracing worker. VTracer runs as WebAssembly so image processing
 * and path generation never block the browser UI thread. The WASM module is
 * initialized once per worker and reused for subsequent traces.
 */
import { initVtracer, vectorize_rgba } from "../lib/vtracer/vtracer_wasm.mjs";
import { normalizeTraceSettings, toVtracerOptions } from "../lib/presets";
import {
  applyBackgroundOperation, cropForTrace, optimizeLayers, placeLayers, preprocessPixels, resizeForTrace,
} from "../lib/trace";
import { parseSvgToLayers, layerPathCount, countAnchors, punchWhiteHoles } from "../lib/svg";
import type { TracePhase, TraceSettings, WorkerIn, WorkerOut } from "../lib/types";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let wasmReady: Promise<unknown> | null = null;
function ensureWasm(): Promise<unknown> {
  if (!wasmReady) {
    wasmReady = (async () => {
      const url = new URL("/vtracer_wasm_bg.wasm", ctx.location.origin).href;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`VTracer WASM failed to load (${res.status})`);
      return initVtracer(await res.arrayBuffer());
    })().catch((error) => { wasmReady = null; throw error; });
  }
  return wasmReady;
}

const cancelled = new Set<string>();
const isCancelled = (id: string) => cancelled.has(id);
const progress = (id: string, phase: TracePhase, value: number, started: number) => {
  if (!isCancelled(id)) ctx.postMessage({
    type: "progress", id, phase, value, elapsedMs: Math.round(performance.now() - started),
  } satisfies WorkerOut);
};

type TraceMsg = Extract<WorkerIn, { type: "trace" }>;

ctx.onmessage = async (ev: MessageEvent<TraceMsg | { type: "cancel"; id: string }>) => {
  const msg = ev.data;
  if (msg.type === "cancel") { cancelled.add(msg.id); return; }
  if (msg.type !== "trace") return;
  cancelled.delete(msg.id);
  const t0 = performance.now();
  const settings: TraceSettings = normalizeTraceSettings(msg.settings);
  const reply = (out: WorkerOut) => ctx.postMessage(out);
  try {
    if (!Number.isInteger(msg.width) || !Number.isInteger(msg.height) || msg.width <= 0 || msg.height <= 0
      || msg.width * msg.height > 64 * 1024 * 1024 || msg.rgba.byteLength !== msg.width * msg.height * 4) {
      throw new Error("Invalid RGBA buffer or image dimensions.");
    }
    const sourceWidth = msg.sourceWidth ?? msg.width, sourceHeight = msg.sourceHeight ?? msg.height;
    progress(msg.id, "preprocess", 0.05, t0);
    await ensureWasm();
    if (isCancelled(msg.id)) return;

    let pixels: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray(msg.rgba);
    let w = msg.width, h = msg.height;
    // Crop a working copy first, so all subsequent noise reduction, color
    // analysis, and tracing operate only on the requested source region.
    if (msg.placement?.crop) {
      const cropped = cropForTrace(pixels, w, h, sourceWidth, sourceHeight, msg.placement.crop);
      pixels = cropped.pixels; w = cropped.width; h = cropped.height;
    }
    // Never upscale a small source. Fast Preview and large images are capped;
    // the original File and native dimensions remain untouched in the document.
    const resized = resizeForTrace(pixels, w, h, settings.processingMaxDimension);
    pixels = resized.pixels; w = resized.width; h = resized.height;
    if (isCancelled(msg.id)) return;
    progress(msg.id, "preprocess", 0.25, t0);

    pixels = preprocessPixels(pixels, w, h, settings);
    if (isCancelled(msg.id)) return;
    progress(msg.id, "analyze", 0.4, t0);
    const background = applyBackgroundOperation(pixels, w, h, settings);
    pixels = background.pixels;
    if (isCancelled(msg.id)) return;
    const preprocessMs = Math.round(performance.now() - t0);
    progress(msg.id, "trace", 0.55, t0);

    const traceStarted = performance.now();
    const svg = vectorize_rgba(pixels as unknown as Uint8Array, w, h, toVtracerOptions(settings));
    const traceMs = Math.round(performance.now() - traceStarted);
    if (isCancelled(msg.id)) return;
    progress(msg.id, "optimize", 0.78, t0);

    const svgStarted = performance.now();
    const parsed = parseSvgToLayers(svg);
    const svgMs = Math.round(performance.now() - svgStarted);
    const optimizeStarted = performance.now();
    let layers = settings.keepWhite ? parsed.layers : punchWhiteHoles(parsed.layers);
    if (msg.placement) layers = placeLayers(layers, msg.placement, { width: w, height: h });
    if (settings.optimize) layers = optimizeLayers(layers).layers;
    const optimizeMs = Math.round(performance.now() - optimizeStarted);
    if (isCancelled(msg.id)) return;
    progress(msg.id, "parse", 0.94, t0);
    const outputWidth = msg.canvas?.width ?? (parsed.width || w);
    const outputHeight = msg.canvas?.height ?? (parsed.height || h);
    reply({
      type: "done",
      id: msg.id,
      result: {
        width: outputWidth, height: outputHeight,
        sourceWidth, sourceHeight, processingWidth: w, processingHeight: h,
        layers,
        pathCount: layerPathCount(layers), anchorCount: countAnchors(layers),
        colorCount: layers.length, svgBytes: new TextEncoder().encode(svg).byteLength,
        ms: Math.round(performance.now() - t0),
        stageMs: { preprocess: preprocessMs, trace: traceMs, optimize: optimizeMs, svg: svgMs },
      },
    });
    cancelled.delete(msg.id);
  } catch (err) {
    const wasCancelled = isCancelled(msg.id);
    cancelled.delete(msg.id);
    if (!wasCancelled) reply({
      type: "error", id: msg.id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
