import type { PresetId, TraceSettings } from "./types";

export const PRESET_ORDER: PresetId[] = ["silhouette", "logo", "illustration", "photo"];

export const PRESET_LABELS: Record<PresetId, { en: string; fa: string }> = {
  silhouette: { en: "Black & White / Silhouette", fa: "سیاه‌وسفید / سیلوئت" },
  logo: { en: "Logo / flat art", fa: "لوگو / هنر تخت" },
  illustration: { en: "Illustration", fa: "تصویرسازی" },
  photo: { en: "Photo", fa: "عکس" },
};

export const PRESET_DEFAULTS: Record<PresetId, TraceSettings> = {
  silhouette: {
    preset: "silhouette", colors: 2, threshold: 128, detail: 55,
    smoothness: 55, speckle: 8, removeBackground: true, keepWhite: false, artboard: "4k",
  },
  logo: {
    preset: "logo", colors: 8, threshold: 128, detail: 65,
    smoothness: 45, speckle: 4, removeBackground: true, keepWhite: false, artboard: "4k",
  },
  illustration: {
    preset: "illustration", colors: 16, threshold: 128, detail: 60,
    smoothness: 50, speckle: 6, removeBackground: true, keepWhite: false, artboard: "4k",
  },
  photo: {
    preset: "photo", colors: 24, threshold: 128, detail: 45,
    smoothness: 35, speckle: 12, removeBackground: false, keepWhite: false, artboard: "4k",
  },
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Map UI settings to VTracer WASM options (official camelCase API). */
export function toVtracerOptions(s: TraceSettings) {
  // detail 0..100 -> lengthThreshold (short-segment filter) & simplify tolerance
  const lengthThreshold = lerp(14, 1.2, s.detail / 100);
  const simplify = lerp(3.2, 0.4, s.detail / 100);
  // smoothness 0..100 -> cornerThreshold (higher = fewer corners = smoother)
  const cornerThreshold = Math.round(lerp(8, 85, s.smoothness / 100));
  const spliceThreshold = Math.round(lerp(45, 5, s.smoothness / 100));

  const base = {
    mode: "spline" as const,
    hierarchical: "stacked" as const, // seam-free stacking: no hairline gaps
    filterSpeckle: s.speckle,
    lengthThreshold,
    cornerThreshold,
    spliceThreshold,
    simplify,
    pathPrecision: 2,
    optimize: 2 as const,
  };

  switch (s.preset) {
    case "silhouette":
      return {
        ...base,
        preset: "bw" as const,
        clustering: "bw" as const,
        binaryThreshold: s.threshold,
        adaptive: false,
      };
    case "logo":
      return {
        ...base,
        preset: "poster" as const,
        clustering: "color-cluster" as const,
        maxColors: s.colors,
        colorPrecision: 6,
        layerDifference: 12,
      };
    case "illustration":
      return {
        ...base,
        clustering: "color-cluster" as const,
        maxColors: s.colors,
        colorPrecision: 5,
        layerDifference: 18,
      };
    case "photo":
      return {
        ...base,
        preset: "photo" as const,
        clustering: "color-cluster" as const,
        maxColors: s.colors,
        colorPrecision: 4,
        layerDifference: 24,
      };
  }
}

export function artboardLongSide(s: TraceSettings, w: number, h: number): number {
  if (s.artboard === "8k") return 8192;
  if (s.artboard === "4k") return 4096;
  return Math.max(w, h);
}
