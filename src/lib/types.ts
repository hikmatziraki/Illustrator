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
  artboard: ArtboardSize;
}

export interface ColorLayer {
  color: string; // #RRGGBB
  /** All path `d` strings of this color, in stacking order. */
  paths: string[];
  visible: boolean;
}

export interface TraceResult {
  width: number;
  height: number;
  layers: ColorLayer[];
  pathCount: number;
  anchorCount: number;
  ms: number;
}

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
