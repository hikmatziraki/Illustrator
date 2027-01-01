export type PresetId = "silhouette" | "logo" | "illustration" | "photo";
export type ArtboardSize = "4k" | "8k" | "native";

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
  /** Flood-fill the corner color to transparent before tracing. */
  removeBackground: boolean;
  /** Keep enclosed white areas as white shapes. When false (default),
   *  enclosed near-white regions become real holes (see-through). */
  keepWhite: boolean;
  artboard: ArtboardSize;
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

export interface TraceResult {
  width: number;
  height: number;
  layers: ColorLayer[];
  pathCount: number;
  anchorCount: number;
  ms: number;
}

import type { Doc } from "./doc";

export interface QueueItem {
  id: string;
  file: File;
  objectUrl: string; // original raster, for before/after preview
  name: string;
  width: number;
  height: number;
  status: "idle" | "tracing" | "done" | "error";
  error?: string;
  progress?: { phase: "preprocess" | "trace" | "parse"; value: number };
  result?: TraceResult;
  /** RGBA source kept only while dirty so re-tracing stays instant. */
  rgba?: { data: ArrayBuffer; width: number; height: number };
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
  phase: "preprocess" | "trace" | "parse";
  value: number;
}
export type WorkerOut = WorkerDone | WorkerError | WorkerProgress;
export interface WorkerCancel {
  type: "cancel";
  id: string;
}
export type WorkerIn =
  | { type: "trace"; id: string; rgba: ArrayBuffer; width: number; height: number; settings: TraceSettings }
  | WorkerCancel;
