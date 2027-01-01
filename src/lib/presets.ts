import type { BackgroundMode, CustomBackground, PresetId, TraceSettings } from "./types";

export const PRESET_ORDER: PresetId[] = ["preview", "balanced", "high", "maximum", "logo", "illustration", "photo", "silhouette"];

export const PRESET_LABELS: Record<PresetId, { en: string; fa: string }> = {
  preview: { en: "Fast Preview", fa: "پیش‌نمایش سریع" },
  balanced: { en: "Balanced", fa: "متعادل" },
  high: { en: "High Quality", fa: "کیفیت بالا" },
  maximum: { en: "Maximum Detail", fa: "حداکثر جزئیات" },
  logo: { en: "Logo and Icon", fa: "لوگو و آیکون" },
  illustration: { en: "Illustration", fa: "تصویرسازی" },
  photo: { en: "Photograph", fa: "عکس" },
  silhouette: { en: "Black & White / Silhouette", fa: "سیاه‌وسفید / سیلوئت" },
};

const base = {
  threshold: 128,
  detail: 60,
  smoothness: 50,
  speckle: 4,
  removeBackground: false,
  keepWhite: true,
  artboard: "4k" as const,
  backgroundMode: "preserve" as const,
  customBackground: "original" as const,
  // Empty means auto-detect border colors; a hex value explicitly targets a color.
  backgroundColor: "",
  backgroundTolerance: 24,
  edgeRefine: false,
  processingMaxDimension: 1600,
  colorPrecision: 6,
  pathPrecision: 2,
  noiseReduction: 0,
  brightness: 0,
  contrast: 0,
  saturation: 100,
  optimize: true,
};

function preset(preset: PresetId, values: Partial<TraceSettings>): TraceSettings {
  return { preset, colors: 16, ...base, ...values };
}

/** Every preset preserves the source background unless the user explicitly
 * chooses another image-background mode. Native export is the default. */
export const PRESET_DEFAULTS: Record<PresetId, TraceSettings> = {
  preview: preset("preview", { colors: 8, detail: 25, smoothness: 65, speckle: 12, processingMaxDimension: 512, colorPrecision: 3 }),
  balanced: preset("balanced", { colors: 16, detail: 60, processingMaxDimension: 1600 }),
  high: preset("high", { colors: 32, detail: 82, smoothness: 38, speckle: 2, processingMaxDimension: 2400, colorPrecision: 7 }),
  maximum: preset("maximum", { colors: 64, detail: 100, smoothness: 20, speckle: 0, processingMaxDimension: 4096, colorPrecision: 8 }),
  logo: preset("logo", { colors: 8, detail: 72, smoothness: 55, speckle: 2, processingMaxDimension: 2048, colorPrecision: 6 }),
  illustration: preset("illustration", { colors: 16, detail: 68, processingMaxDimension: 2400, colorPrecision: 6 }),
  photo: preset("photo", { colors: 24, detail: 48, smoothness: 35, speckle: 8, processingMaxDimension: 1600, colorPrecision: 4, noiseReduction: 18 }),
  silhouette: preset("silhouette", { colors: 2, detail: 55, smoothness: 55, speckle: 8, processingMaxDimension: 1600 }),
};

export function defaultTraceSettings(presetId: PresetId = "balanced"): TraceSettings {
  return { ...PRESET_DEFAULTS[presetId] };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const number = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? clamp(value, min, max) : fallback;
const boolean = (value: unknown, fallback: boolean) => typeof value === "boolean" ? value : fallback;
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === "string" && allowed.includes(value as T) ? value as T : fallback;

/** Migrate older saved settings without weakening validation or silently
 * enabling background removal. */
export function normalizeTraceSettings(input: unknown): TraceSettings {
  const value = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const presetId = oneOf<PresetId>(value.preset, PRESET_ORDER, "balanced");
  const defaults = PRESET_DEFAULTS[presetId];
  const legacyRemove = boolean(value.removeBackground, defaults.removeBackground);
  const backgroundMode = oneOf<BackgroundMode>(value.backgroundMode,
    ["preserve", "remove", "custom"], legacyRemove ? "remove" : "preserve");
  const customBackground = oneOf<CustomBackground>(value.customBackground,
    ["original", "white", "black", "color", "transparent"], "original");
  const backgroundColor = typeof value.backgroundColor === "string" && /^#[0-9a-f]{6}$/i.test(value.backgroundColor)
    ? value.backgroundColor.toUpperCase() : defaults.backgroundColor;
  const keepWhite = boolean(value.keepWhite, backgroundMode === "preserve" || backgroundMode === "custom" && customBackground !== "transparent");
  const result: TraceSettings = {
    preset: presetId,
    colors: Math.round(number(value.colors, defaults.colors, 2, 64)),
    threshold: Math.round(number(value.threshold, defaults.threshold, 0, 255)),
    detail: Math.round(number(value.detail, defaults.detail, 0, 100)),
    smoothness: Math.round(number(value.smoothness, defaults.smoothness, 0, 100)),
    speckle: Math.round(number(value.speckle, defaults.speckle, 0, 256)),
    removeBackground: backgroundMode === "remove",
    keepWhite,
    artboard: oneOf(value.artboard, ["native", "4k", "8k"] as const, defaults.artboard),
    backgroundMode,
    customBackground,
    backgroundColor,
    backgroundTolerance: Math.round(number(value.backgroundTolerance, defaults.backgroundTolerance, 0, 100)),
    edgeRefine: boolean(value.edgeRefine, defaults.edgeRefine),
    processingMaxDimension: Math.round(number(value.processingMaxDimension, defaults.processingMaxDimension, 0, 4096)),
    colorPrecision: Math.round(number(value.colorPrecision, defaults.colorPrecision, 1, 8)),
    pathPrecision: Math.round(number(value.pathPrecision, defaults.pathPrecision, 0, 3)),
    noiseReduction: Math.round(number(value.noiseReduction, defaults.noiseReduction, 0, 100)),
    brightness: Math.round(number(value.brightness, defaults.brightness, -100, 100)),
    contrast: Math.round(number(value.contrast, defaults.contrast, -100, 100)),
    saturation: Math.round(number(value.saturation, defaults.saturation, 0, 200)),
    optimize: boolean(value.optimize, defaults.optimize),
  };
  // A processing resolution of 1..255 is not a useful documented setting;
  // zero is the explicit native-resolution choice.
  if (result.processingMaxDimension > 0 && result.processingMaxDimension < 256) result.processingMaxDimension = defaults.processingMaxDimension;
  return result;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Map UI settings to the official VTracer camelCase WASM options. */
export function toVtracerOptions(input: TraceSettings) {
  const s = normalizeTraceSettings(input);
  const detail = s.detail / 100;
  const lengthThreshold = lerp(18, 0.6, detail);
  const simplify = lerp(4, 0.15, detail);
  const cornerThreshold = Math.round(lerp(4, 90, s.smoothness / 100));
  const spliceThreshold = Math.round(lerp(60, 2, s.smoothness / 100));

  const base = {
    mode: "spline" as const,
    hierarchical: "stacked" as const,
    filterSpeckle: s.speckle,
    lengthThreshold,
    cornerThreshold,
    spliceThreshold,
    simplify,
    pathPrecision: s.pathPrecision,
    optimize: s.optimize ? 2 as const : 0 as const,
  };

  switch (s.preset) {
    case "silhouette":
      return { ...base, preset: "bw" as const, clustering: "bw" as const, binaryThreshold: s.threshold, adaptive: false };
    case "preview":
      return { ...base, preset: "poster" as const, clustering: "color-cluster" as const,
        maxColors: Math.min(s.colors, 8), colorPrecision: Math.min(s.colorPrecision, 3), layerDifference: 32 };
    case "logo":
      return { ...base, preset: "poster" as const, clustering: "color-cluster" as const,
        maxColors: s.colors, colorPrecision: s.colorPrecision, layerDifference: 12 };
    case "photo":
      return { ...base, preset: "photo" as const, clustering: "color-cluster" as const,
        maxColors: s.colors, colorPrecision: s.colorPrecision, layerDifference: 24 };
    case "high":
      return { ...base, clustering: "color-cluster" as const,
        maxColors: s.colors, colorPrecision: s.colorPrecision, layerDifference: 10 };
    case "maximum":
      return { ...base, clustering: "color-cluster" as const,
        maxColors: s.colors, colorPrecision: s.colorPrecision, layerDifference: 4 };
    case "balanced":
    case "illustration":
      return { ...base, clustering: "color-cluster" as const,
        maxColors: s.colors, colorPrecision: s.colorPrecision,
        layerDifference: s.preset === "balanced" ? 16 : 18 };
  }
}

export function artboardLongSide(s: TraceSettings, w: number, h: number): number {
  if (s.artboard === "8k") return 8192;
  if (s.artboard === "4k") return 4096;
  return Math.max(w, h);
}
