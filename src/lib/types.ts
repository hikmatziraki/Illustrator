export type PresetId = "preview" | "balanced" | "high" | "maximum" | "logo" | "illustration" | "photo" | "silhouette";
export type ArtboardSize = "4k" | "8k" | "native";
export type BackgroundMode = "preserve" | "remove" | "custom";
export type CustomBackground = "original" | "white" | "black" | "color" | "transparent";
export type TracePhase = "preprocess" | "analyze" | "trace" | "optimize" | "parse";

export interface TraceSettings {
  preset: PresetId;
  /** Target color count (VTracer maxColors). Ignored for B&W clustering. */
  colors: number;
  /** Binary threshold 0-255 (B&W / silhouette). */
  threshold: number;
  /** 0-100, higher = more path detail kept. */
  detail: number;
  /** 0-100, higher = smoother corners, fewer anchors. */
  smoothness: number;
  /** Speckle removal area in px² (VTracer filterSpeckle). */
  speckle: number;
  /** Legacy compatibility flag. New UI uses backgroundMode. */
  removeBackground: boolean;
  /** Keep enclosed white areas as white shapes. */
  keepWhite: boolean;
  /** Legacy export long-edge control; native preserves document dimensions. */
  artboard: ArtboardSize;
  /** Image-background operation, independent of the artboard background. */
  backgroundMode: BackgroundMode;
  customBackground: CustomBackground;
  backgroundColor: string;
  /** 0-100 color-distance tolerance for border-connected background removal. */
  backgroundTolerance: number;
  /** Opt-in, conservative alpha edge refinement during background removal. */
  edgeRefine: boolean;
  /** Maximum processed long edge; 0 means native resolution. */
  processingMaxDimension: number;
  /** VTracer color precision (1-8). */
  colorPrecision: number;
  /** VTracer path coordinate precision (0-3). */
  pathPrecision: number;
  /** Edge-preserving preprocessing noise reduction (0-100). */
  noiseReduction: number;
  /** Real pixel preprocessing adjustments (-100..100, saturation 0..200). */
  brightness: number;
  contrast: number;
  saturation: number;
  /** Remove exact duplicate/empty paths after tracing, without deleting detail. */
  optimize: boolean;
}

export interface ColorLayer {
  id?: string;
  color: string; // #RRGGBB
  /** All path `d` strings of this color, in stacking order. */
  paths: string[];
  visible: boolean;
  /** User-given layer name (defaults to the hex color). */
  name?: string;
  /** Locked layers cannot be edited (select/erase/knife/move skip them). */
  locked?: boolean;
}

export type TextFontFamily = "Inter" | "Roboto Mono";
export type TextAlignment = "left" | "center" | "right";

export interface TextStyle {
  content: string;
  fontFamily: TextFontFamily;
  fontSize: number;
  fontWeight: 400 | 700;
  /** Tracking in document units, added between glyphs. */
  tracking: number;
  /** Line height as a multiple of font size. */
  leading: number;
  align: TextAlignment;
  /** Baseline origin in document coordinates. */
  x: number;
  y: number;
}

export function defaultTextStyle(x = 0, y = 0): TextStyle {
  return { content: "Text", fontFamily: "Inter", fontSize: 48, fontWeight: 400, tracking: 0, leading: 1.2, align: "left", x, y };
}

export function normalizeTextStyle(input: unknown): TextStyle | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  const finite = (key: string) => typeof value[key] === "number" && Number.isFinite(value[key]);
  if (typeof value.content !== "string" || value.content.length > 10000 || !finite("x") || !finite("y")
    || !finite("fontSize") || (value.fontSize as number) <= 0 || (value.fontSize as number) > 2000
    || !finite("tracking") || Math.abs(value.tracking as number) > 2000
    || !finite("leading") || (value.leading as number) < 0.5 || (value.leading as number) > 4
    || !["Inter", "Roboto Mono"].includes(value.fontFamily as string)
    || ![400, 700].includes(value.fontWeight as number)
    || !["left", "center", "right"].includes(value.align as string)) return null;
  return {
    content: value.content, fontFamily: value.fontFamily as TextFontFamily,
    fontSize: value.fontSize as number, fontWeight: value.fontWeight as 400 | 700,
    tracking: value.tracking as number, leading: value.leading as number,
    align: value.align as TextAlignment, x: value.x as number, y: value.y as number,
  };
}

export interface PathMeta {
  group: string | null;
  /** Per-path appearance; absent = inherit layer color / full opacity.
   *  `fill: "none"` means explicitly unfilled. */
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  /** Individual object visibility is independent of its color layer. */
  visible?: boolean;
  fillRule?: "nonzero" | "evenodd";
  strokeLinecap?: "butt" | "round" | "square";
  strokeLinejoin?: "miter" | "round" | "bevel";
  strokeDasharray?: string;
  strokeDashoffset?: number;
  strokeMiterlimit?: number;
  blendMode?: string;
  maskId?: string;
}

export interface TraceStageTiming {
  preprocess: number;
  trace: number;
  optimize: number;
  svg: number;
}

export interface TraceResult {
  /** Document/canvas dimensions after optional image placement. */
  width: number;
  height: number;
  /** Original decoded raster dimensions, before processing. */
  sourceWidth?: number;
  sourceHeight?: number;
  /** Dimensions actually sent to VTracer after normalization. */
  processingWidth?: number;
  processingHeight?: number;
  layers: ColorLayer[];
  pathCount: number;
  anchorCount: number;
  ms: number;
  colorCount?: number;
  svgBytes?: number;
  stageMs?: TraceStageTiming;
  warnings?: string[];
}

import type { Doc } from "./doc";

export interface QueueItem {
  id: string;
  file: File;
  objectUrl: string; // original raster, for before/after preview
  name: string;
  /** Native source dimensions. rgba may be downscaled for memory safety. */
  width: number;
  height: number;
  status: "idle" | "tracing" | "done" | "error";
  error?: string;
  progress?: { phase: TracePhase; value: number; elapsedMs?: number };
  result?: TraceResult;
  /** RGBA source kept only while dirty so re-tracing stays instant. */
  rgba?: { data: ArrayBuffer; width: number; height: number };
  /** Unmodified source pixels for explicit background-removal undo. */
  originalRgba?: { data: ArrayBuffer; width: number; height: number };
  backgroundRemoved?: boolean;
  /** Per-path metadata aligned with result.layers[].paths[][]. */
  pathMeta?: PathMeta[][];
  /** Group id -> display name. */
  groupNames?: Record<string, string>;
  /** Phase 1 document model: source of truth for layers/groups/artboards.
   *  `result`/`pathMeta` are a derived view kept for rendering/compat. */
  doc?: Doc;
  projectName: string;
}

export interface WorkerDone {
  type: "done";
  id: string;
  result: TraceResult;
}
export interface WorkerError {
  type: "error";
  id: string;
  message: string;
}
export interface WorkerProgress {
  type: "progress";
  id: string;
  phase: TracePhase;
  /** Completed-stage fraction, not a fabricated time estimate. */
  value: number;
  elapsedMs?: number;
}
export type WorkerOut = WorkerDone | WorkerError | WorkerProgress;
export interface WorkerCancel {
  type: "cancel";
  id: string;
}
export interface TracePlacement {
  x: number;
  y: number;
  scale?: number;
  width?: number;
  height?: number;
  /** Optional clockwise rotation around the placed rectangle center. */
  rotation?: number;
  /** Native source-pixel crop; the worker scales it to its decoded buffer. */
  crop?: { x: number; y: number; width: number; height: number };
}
export type WorkerIn =
  | {
      type: "trace"; id: string; rgba: ArrayBuffer; width: number; height: number; settings: TraceSettings;
      /** Native dimensions when rgba was memory-capped during decoding. */
      sourceWidth?: number; sourceHeight?: number;
      /** Optional placement into an existing document canvas. */
      placement?: TracePlacement;
      canvas?: { width: number; height: number };
    }
  | WorkerCancel;
