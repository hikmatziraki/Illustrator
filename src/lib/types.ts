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
  color: string; // #RRGGBB
  /** All path `d` strings of this color, in stacking order. */
  paths: string[];
  visible: boolean;
  /** User-given layer name (defaults to the hex color). */
  name?: string;
  /** Locked layers cannot be edited (select/erase/knife/move skip them). */
  locked?: boolean;
}

export interface PathMeta {
  group: string | null;
  /** Per-path appearance (Phase 2); absent = inherit layer color / full opacity.
   *  `fill: "none"` means explicitly unfilled. */
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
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
export type WorkerOut = WorkerDone | WorkerError;
