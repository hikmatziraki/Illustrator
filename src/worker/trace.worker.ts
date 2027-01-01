/// <reference lib="webworker" />
/*
 * Vector Studio tracing worker.
 * VTracer runs here as WebAssembly (official @visioncortex/vtracer 1.1.0 build,
 * MIT OR Apache-2.0) so the UI thread never freezes. The npm package ships a
 * Node-only loader (fs/__dirname); we vendor the same .wasm + glue and patch
 * the loader to accept fetched bytes — see scripts/fetch-vtracer.mjs.
 */
import { initVtracer, vectorize_rgba } from "../lib/vtracer/vtracer_wasm.mjs";
import { toVtracerOptions } from "../lib/presets";
import { parseSvgToLayers, layerPathCount, countAnchors, punchWhiteHoles } from "../lib/svg";
import type { TraceSettings, WorkerOut } from "../lib/types";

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
const progress = (id: string, phase: "preprocess" | "trace" | "parse", value: number) => {
  if (!isCancelled(id)) ctx.postMessage({ type: "progress", id, phase, value } satisfies WorkerOut);
};

type TraceMsg = {
  type: "trace";
  id: string;
  rgba: ArrayBuffer;
  width: number;
  height: number;
  settings: TraceSettings;
};

function resizeBilinear(src: Uint8ClampedArray<ArrayBufferLike>, w: number, h: number, nw: number, nh: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(nw * nh * 4);
  const sx = w / nw, sy = h / nh;
  for (let y = 0; y < nh; y++) {
    const gy = Math.min(h - 1.001, (y + 0.5) * sy - 0.5);
    const y0 = Math.floor(gy), fy = gy - y0;
    for (let x = 0; x < nw; x++) {
      const gx = Math.min(w - 1.001, (x + 0.5) * sx - 0.5);
      const x0 = Math.floor(gx), fx = gx - x0;
      const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x0 + 1) * 4;
      const i01 = ((y0 + 1) * w + x0) * 4, i11 = ((y0 + 1) * w + x0 + 1) * 4;
      const di = (y * nw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        out[di + c] = top * (1 - fy) + bot * fy;
      }
    }
  }
  return out;
}

/** Light 3x3 smoothing that keeps edges: blends the mean only where neighbours agree. */
function denoise(src: Uint8ClampedArray<ArrayBufferLike>, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(src);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const j = ((y + dy) * w + x + dx) * 4;
        if (Math.abs(src[j] - src[i]) < 40 && Math.abs(src[j + 1] - src[i + 1]) < 40 && Math.abs(src[j + 2] - src[i + 2]) < 40) {
          r += src[j]; g += src[j + 1]; b += src[j + 2]; n++;
        }
      }
      if (n >= 4) { out[i] = r / n; out[i + 1] = g / n; out[i + 2] = b / n; }
    }
  }
  return out;
}

/** Flood-fill from the borders: pixels close to the corner color become transparent. */
function removeBackground(src: Uint8ClampedArray<ArrayBufferLike>, w: number, h: number): void {
  const cornerAvg = (cx: number, cy: number) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = cy; y < Math.min(h, cy + 6); y++) for (let x = cx; x < Math.min(w, cx + 6); x++) {
      const i = (y * w + x) * 4; r += src[i]; g += src[i + 1]; b += src[i + 2]; n++;
    }
    return { r: r / n, g: g / n, b: b / n };
  };
  const targets = [
    cornerAvg(0, 0), cornerAvg(w - 6, 0), cornerAvg(0, h - 6), cornerAvg(w - 6, h - 6),
  ];
  const close = (i: number, t: { r: number; g: number; b: number }) => {
    const dr = src[i] - t.r, dg = src[i + 1] - t.g, db = src[i + 2] - t.b;
    return dr * dr + dg * dg + db * db < 60 * 60 && src[i + 3] > 250;
  };
  const visited = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (x: number, y: number, ti: number) => {
    const p = y * w + x;
    if (!visited[p] && close(p * 4, targets[ti])) { visited[p] = 1; stack.push(p); }
  };
  for (let x = 0; x < w; x++) { const ti = x < w / 2 ? 0 : 1; seed(x, 0, ti); seed(x, h - 1, ti + 2); }
  for (let y = 0; y < h; y++) { const ti = y < h / 2 ? 0 : 2; seed(0, y, ti); seed(w - 1, y, ti + 1); }
  while (stack.length) {
    const p = stack.pop()!;
    src[p * 4 + 3] = 0;
    const x = p % w, y = (p / w) | 0;
    const tryP = (q: number) => {
      if (visited[q]) return;
      visited[q] = 1;
      // neighbour counts as background if close to ANY corner color
      if (targets.some((t) => close(q * 4, t))) stack.push(q);
    };
    if (x > 0) tryP(p - 1);
    if (x < w - 1) tryP(p + 1);
    if (y > 0) tryP(p - w);
    if (y < h - 1) tryP(p + w);
  }
}

ctx.onmessage = async (ev: MessageEvent<TraceMsg | { type: "cancel"; id: string }>) => {
  const msg = ev.data;
  if (msg.type === "cancel") { cancelled.add(msg.id); return; }
  if (msg.type !== "trace") return;
  cancelled.delete(msg.id);
  const t0 = performance.now();
  const reply = (out: WorkerOut, transfer: Transferable[] = []) =>
    ctx.postMessage(out, transfer);
  try {
    if (!Number.isInteger(msg.width) || !Number.isInteger(msg.height) || msg.width <= 0 || msg.height <= 0
      || msg.width * msg.height > 64 * 1024 * 1024 || msg.rgba.byteLength !== msg.width * msg.height * 4) {
      throw new Error("Invalid RGBA buffer or image dimensions.");
    }
    progress(msg.id, "preprocess", 0.05);
    await ensureWasm();
    if (isCancelled(msg.id)) return;
    let pixels: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray(msg.rgba);
    let w = msg.width, h = msg.height;

    // Preprocessing: upscale small images, cap huge ones, keep edges sharp.
    const longest = Math.max(w, h);
    if (longest < 1600) {
      const s = 1600 / longest;
      const nw = Math.round(w * s), nh = Math.round(h * s);
      pixels = resizeBilinear(pixels, w, h, nw, nh); w = nw; h = nh;
    } else if (longest > 4096) {
      const s = 4096 / longest;
      const nw = Math.round(w * s), nh = Math.round(h * s);
      pixels = resizeBilinear(pixels, w, h, nw, nh); w = nw; h = nh;
    }
    if (isCancelled(msg.id)) return;
    progress(msg.id, "preprocess", 0.35);
    if (msg.settings.preset === "photo") pixels = denoise(pixels, w, h);
    if (msg.settings.removeBackground) removeBackground(pixels, w, h);
    if (isCancelled(msg.id)) return;
    progress(msg.id, "trace", 0.55);

    const svg = vectorize_rgba(pixels as unknown as Uint8Array, w, h, toVtracerOptions(msg.settings));
    if (isCancelled(msg.id)) return;
    progress(msg.id, "parse", 0.85);
    const parsed = parseSvgToLayers(svg);
    // Enclosed whites become real holes (see-through) unless the user
    // asked to keep white shapes.
    const layers = msg.settings.keepWhite ? parsed.layers : punchWhiteHoles(parsed.layers);
    if (isCancelled(msg.id)) return;
    reply({
      type: "done",
      id: msg.id,
      result: {
        width: parsed.width || w,
        height: parsed.height || h,
        layers,
        pathCount: layerPathCount(layers),
        anchorCount: countAnchors(layers),
        ms: Math.round(performance.now() - t0),
      },
    });
    cancelled.delete(msg.id);
  } catch (err) {
    const wasCancelled = isCancelled(msg.id);
    cancelled.delete(msg.id);
    if (!wasCancelled) reply({
      type: "error",
      id: msg.id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
