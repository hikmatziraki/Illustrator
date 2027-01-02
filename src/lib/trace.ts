import type { ColorLayer, TraceSettings } from "./types";
import type { SourceImagePlacement } from "./doc";
import { transformPathD } from "./path-edit";
import { processingPlacementMatrix } from "./image-transform";

export interface PlacementMode {
  mode: "fit" | "fill" | "original";
}

export interface ProcessedPixels {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  resized: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Compute a centered, aspect-preserving image placement. Original-size mode
 * deliberately uses scale 1 and never stretches the source. */
export function computeImagePlacement(
  sourceWidth: number,
  sourceHeight: number,
  artboard: { x: number; y: number; w: number; h: number },
  mode: PlacementMode["mode"],
): SourceImagePlacement {
  if (![sourceWidth, sourceHeight, artboard.x, artboard.y, artboard.w, artboard.h]
    .every((value) => Number.isFinite(value)) || sourceWidth <= 0 || sourceHeight <= 0 || artboard.w <= 0 || artboard.h <= 0) {
    throw new Error("Invalid image placement dimensions.");
  }
  const sw = sourceWidth, sh = sourceHeight;
  const scale = mode === "original" ? 1 : mode === "fill"
    ? Math.max(artboard.w / sw, artboard.h / sh)
    : Math.min(artboard.w / sw, artboard.h / sh);
  const width = sw * scale, height = sh * scale;
  return {
    sourceWidth: sw, sourceHeight: sh,
    x: artboard.x + (artboard.w - width) / 2,
    y: artboard.y + (artboard.h - height) / 2,
    width, height, scale, mode,
  };
}

/** Bilinear resize with precomputed coordinates. Used for modest resizing;
 * large downscales use area averaging to avoid aliasing and color bleeding. */
export function resizeBilinear(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  nw: number,
  nh: number,
): Uint8ClampedArray {
  if (w === nw && h === nh) return src;
  const x0 = new Int32Array(nw), x1 = new Int32Array(nw);
  const fx = new Float32Array(nw);
  for (let x = 0; x < nw; x++) {
    const gx = Math.max(0, Math.min(w - 1.001, (x + 0.5) * w / nw - 0.5));
    x0[x] = Math.floor(gx); x1[x] = Math.min(w - 1, x0[x] + 1); fx[x] = gx - x0[x];
  }
  const y0 = new Int32Array(nh), y1 = new Int32Array(nh);
  const fy = new Float32Array(nh);
  for (let y = 0; y < nh; y++) {
    const gy = Math.max(0, Math.min(h - 1.001, (y + 0.5) * h / nh - 0.5));
    y0[y] = Math.floor(gy); y1[y] = Math.min(h - 1, y0[y] + 1); fy[y] = gy - y0[y];
  }
  const temp = new Uint8ClampedArray(nw * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < nw; x++) {
      const a = (y * w + x0[x]) * 4, b = (y * w + x1[x]) * 4, d = (y * nw + x) * 4;
      const t = fx[x];
      for (let c = 0; c < 4; c++) temp[d + c] = src[a + c] * (1 - t) + src[b + c] * t;
    }
  }
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const a = y0[y] * nw * 4, b = y1[y] * nw * 4, d = y * nw * 4, t = fy[y];
    for (let x = 0; x < nw; x++) {
      const i = x * 4;
      for (let c = 0; c < 4; c++) out[d + i + c] = temp[a + i + c] * (1 - t) + temp[b + i + c] * t;
    }
  }
  return out;
}

/** Alpha-aware box/area resampling for substantial downscales. RGB is
 * premultiplied while averaging so transparent colors cannot bleed. */
export function resizeArea(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  nw: number,
  nh: number,
): Uint8ClampedArray {
  if (w === nw && h === nh) return src;
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy0 = Math.min(h - 1, Math.floor(y * h / nh));
    const sy1 = Math.min(h, Math.max(sy0 + 1, Math.ceil((y + 1) * h / nh)));
    for (let x = 0; x < nw; x++) {
      const sx0 = Math.min(w - 1, Math.floor(x * w / nw));
      const sx1 = Math.min(w, Math.max(sx0 + 1, Math.ceil((x + 1) * w / nw)));
      let r = 0, g = 0, b = 0, alpha = 0, count = 0;
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
        const i = (sy * w + sx) * 4, a = src[i + 3] / 255;
        r += src[i] * a; g += src[i + 1] * a; b += src[i + 2] * a; alpha += a; count++;
      }
      const d = (y * nw + x) * 4;
      if (alpha > 0) {
        out[d] = r / alpha; out[d + 1] = g / alpha; out[d + 2] = b / alpha;
      }
      out[d + 3] = alpha / Math.max(1, count) * 255;
    }
  }
  return out;
}

export function resizeForTrace(src: Uint8ClampedArray, w: number, h: number, maxDimension: number): ProcessedPixels {
  const longest = Math.max(w, h);
  if (!maxDimension || longest <= maxDimension) return { pixels: src, width: w, height: h, resized: false };
  const scale = maxDimension / longest;
  const nw = Math.max(1, Math.round(w * scale)), nh = Math.max(1, Math.round(h * scale));
  const pixels = scale < 0.75 ? resizeArea(src, w, h, nw, nh) : resizeBilinear(src, w, h, nw, nh);
  return { pixels, width: nw, height: nh, resized: true };
}

/** Crop a decoded raster in native-source coordinates before any tracing or
 * resize. The input buffer is never mutated. Fractional native crops are
 * rounded outward to include every intersected source pixel. */
export function cropForTrace(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  sourceWidth: number,
  sourceHeight: number,
  crop: { x: number; y: number; width: number; height: number },
): ProcessedPixels {
  if (![w, h, sourceWidth, sourceHeight, crop.x, crop.y, crop.width, crop.height]
    .every((value) => Number.isFinite(value)) || w <= 0 || h <= 0 || sourceWidth <= 0 || sourceHeight <= 0
    || crop.width <= 0 || crop.height <= 0 || crop.x < 0 || crop.y < 0
    || crop.x + crop.width > sourceWidth + 1e-6 || crop.y + crop.height > sourceHeight + 1e-6) {
    throw new Error("Invalid source image crop.");
  }
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(crop.x * w / sourceWidth)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(crop.y * h / sourceHeight)));
  const x1 = Math.max(x0 + 1, Math.min(w, Math.ceil((crop.x + crop.width) * w / sourceWidth)));
  const y1 = Math.max(y0 + 1, Math.min(h, Math.ceil((crop.y + crop.height) * h / sourceHeight)));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw === w && ch === h && x0 === 0 && y0 === 0) return { pixels: src, width: w, height: h, resized: false };
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const start = ((y + y0) * w + x0) * 4;
    out.set(src.subarray(start, start + cw * 4), y * cw * 4);
  }
  return { pixels: out, width: cw, height: ch, resized: true };
}

function denoise(src: Uint8ClampedArray, w: number, h: number, amount: number): Uint8ClampedArray {
  if (amount <= 0 || w < 3 || h < 3) return src;
  const out = new Uint8ClampedArray(src);
  const strength = clamp(amount / 100, 0, 1) * 0.55;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = (y * w + x) * 4;
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const j = ((y + dy) * w + x + dx) * 4;
      if (Math.abs(src[j] - src[i]) < 40 && Math.abs(src[j + 1] - src[i + 1]) < 40 && Math.abs(src[j + 2] - src[i + 2]) < 40) {
        r += src[j]; g += src[j + 1]; b += src[j + 2]; n++;
      }
    }
    if (n >= 4) {
      out[i] = src[i] + (r / n - src[i]) * strength;
      out[i + 1] = src[i + 1] + (g / n - src[i + 1]) * strength;
      out[i + 2] = src[i + 2] + (b / n - src[i + 2]) * strength;
    }
  }
  return out;
}

/** Edge-preserving noise reduction followed by explicit color adjustments. */
export function preprocessPixels(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  settings: Pick<TraceSettings, "noiseReduction" | "brightness" | "contrast" | "saturation">,
): Uint8ClampedArray {
  return adjustPixels(denoise(src, w, h, settings.noiseReduction), settings);
}

/** Apply only real pixel operations exposed by the UI. */
export function adjustPixels(
  src: Uint8ClampedArray,
  settings: Pick<TraceSettings, "brightness" | "contrast" | "saturation">,
): Uint8ClampedArray {
  if (!settings.brightness && !settings.contrast && settings.saturation === 100) return src;
  const out = new Uint8ClampedArray(src);
  const contrast = settings.contrast * 2.55;
  const factor = (259 * (contrast + 255)) / (255 * (259 - contrast));
  const saturation = settings.saturation / 100;
  for (let i = 0; i < out.length; i += 4) {
    let r = factor * (out[i] - 128) + 128 + settings.brightness * 2.55;
    let g = factor * (out[i + 1] - 128) + 128 + settings.brightness * 2.55;
    let b = factor * (out[i + 2] - 128) + 128 + settings.brightness * 2.55;
    if (saturation !== 1) {
      const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
      r = luma + (r - luma) * saturation; g = luma + (g - luma) * saturation; b = luma + (b - luma) * saturation;
    }
    out[i] = r; out[i + 1] = g; out[i + 2] = b;
  }
  return out;
}

interface Rgb { r: number; g: number; b: number }
const parseColor = (hex: string): Rgb | null => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
const distance = (src: Uint8ClampedArray, i: number, target: Rgb) => {
  const dr = src[i] - target.r, dg = src[i + 1] - target.g, db = src[i + 2] - target.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
};

function borderTargets(src: Uint8ClampedArray, w: number, h: number): Rgb[] {
  const points: [number, number][] = [
    [0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1],
    [Math.floor(w / 2), 0], [Math.floor(w / 2), h - 1], [0, Math.floor(h / 2)], [w - 1, Math.floor(h / 2)],
  ];
  const targets: Rgb[] = [];
  for (const [x, y] of points) {
    const i = (y * w + x) * 4;
    if (src[i + 3] === 0) continue;
    targets.push({ r: src[i], g: src[i + 1], b: src[i + 2] });
  }
  return targets.length ? targets : [{ r: 255, g: 255, b: 255 }];
}

/**
 * Remove or replace only border-connected background pixels. Internal shapes
 * with a similar color are retained unless they are connected to the selected
 * background. `backgroundColor` empty means automatic border detection.
 */
export function applyBackgroundOperation(
  source: Uint8ClampedArray,
  w: number,
  h: number,
  settings: Pick<TraceSettings, "backgroundMode" | "customBackground" | "backgroundColor" | "backgroundTolerance" | "edgeRefine">,
): { pixels: Uint8ClampedArray; removed: number } {
  const mode = settings.backgroundMode;
  const custom = settings.customBackground;
  const operation = mode === "remove" ? "remove" : mode === "custom" && custom !== "original" ? custom : "none";
  if (operation === "none") return { pixels: source, removed: 0 };
  const explicit = parseColor(settings.backgroundColor);
  // Transparent removal targets an explicit color when supplied. For a custom
  // replacement, the border supplies the source color and the picker supplies
  // the destination color instead of accidentally using the same value twice.
  const targets = operation === "remove" && explicit ? [explicit] : borderTargets(source, w, h);
  const threshold = Math.max(0, settings.backgroundTolerance / 100 * 255);
  const close = (i: number) => targets.some((target) => distance(source, i, target) <= threshold);
  const replacement = operation === "remove" || operation === "transparent" ? null
    : operation === "white" ? { r: 255, g: 255, b: 255 }
      : operation === "black" ? { r: 0, g: 0, b: 0 }
        : explicit ?? targets[0] ?? { r: 255, g: 255, b: 255 };
  const pixels = new Uint8ClampedArray(source);
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0, removed = 0;
  const seed = (p: number) => {
    if (visited[p]) return;
    visited[p] = 1;
    if (pixels[p * 4 + 3] > 0 && close(p * 4)) stack[top++] = p;
  };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (top > 0) {
    const p = stack[--top], i = p * 4;
    removed++;
    if (replacement) {
      pixels[i] = replacement.r; pixels[i + 1] = replacement.g; pixels[i + 2] = replacement.b; pixels[i + 3] = 255;
    } else pixels[i + 3] = 0;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (y > 0) seed(p - w);
    if (y < h - 1) seed(p + w);
  }
  if (operation === "remove" && settings.edgeRefine && threshold > 0 && removed > 0) {
    // Conservative one-pixel alpha refinement only at the newly created edge.
    // It is opt-in because it can affect very thin outlines.
    const refined = new Uint8ClampedArray(pixels);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = y * w + x, i = p * 4;
      if (pixels[i + 3] === 0) continue;
      const adjacent = pixels[i - 4 + 3] === 0 || pixels[i + 4 + 3] === 0 || pixels[i - w * 4 + 3] === 0 || pixels[i + w * 4 + 3] === 0;
      if (!adjacent) continue;
      const d = Math.min(...targets.map((target) => distance(pixels, i, target)));
      if (d <= threshold || d > threshold * 1.5) continue;
      refined[i + 3] = clamp((d / threshold - 1) * 2, 0, 1) * 255;
    }
    return { pixels: refined, removed };
  }
  return { pixels, removed };
}

/** Safe optimization: remove empty paths and exact duplicate paths within a
 * color layer. No tiny path, hole, or visually important region is deleted. */
export function optimizeLayers(layers: ColorLayer[]): { layers: ColorLayer[]; removed: number } {
  let removed = 0;
  const optimized = layers.map((layer) => {
    const seen = new Set<string>(), paths: string[] = [];
    for (const d of layer.paths) {
      const key = d.trim();
      if (!key || seen.has(key)) { removed++; continue; }
      seen.add(key); paths.push(d);
    }
    return { ...layer, paths };
  }).filter((layer) => layer.paths.length > 0);
  return { layers: optimized, removed };
}

/** Place already traced paths into document coordinates inside the worker.
 * `width`/`height` are document-space dimensions; processingWidth/Height are
 * the raster dimensions actually sent to VTracer. This distinction matters
 * when a large source was downsampled for the trace. */
export function placeLayers(layers: ColorLayer[], placement: {
  x: number; y: number; scale?: number; width?: number; height?: number; rotation?: number;
}, processing?: { width: number; height: number }): ColorLayer[] {
  const scaleX = placement.width !== undefined && processing?.width
    ? placement.width / processing.width : placement.scale ?? 1;
  const scaleY = placement.height !== undefined && processing?.height
    ? placement.height / processing.height : scaleX;
  if (!Number.isFinite(placement.x) || !Number.isFinite(placement.y)
    || !Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
    throw new Error("Invalid image placement.");
  }
  if (!placement.rotation && placement.x === 0 && placement.y === 0 && scaleX === 1 && scaleY === 1) return layers;
  const matrix = processing
    ? processingPlacementMatrix({
      ...placement,
      width: placement.width ?? processing.width * scaleX,
      height: placement.height ?? processing.height * scaleY,
    }, processing)
    : { a: scaleX, b: 0, c: 0, d: scaleY, e: placement.x, f: placement.y };
  return layers.map((layer) => ({ ...layer, paths: layer.paths.map((d) => transformPathD(d, matrix)) }));
}
