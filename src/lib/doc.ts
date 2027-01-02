import type { ColorLayer, PathMeta, TextStyle, TraceResult } from "./types";
import { normalizeTextStyle } from "./types";
import { isValidPathData, normalizeColor, pathBBox } from "./svg";
import { transformPathD } from "./path-edit";
import { placementDeltaMatrix, normalizeImageCrop } from "./image-transform";

/**
 * Vector Studio document model (Phase 1).
 *
 * One immutable Doc drives the canvas, the layers panel, undo history,
 * autosave and export. Paths carry STABLE ids (unlike the li.pi indices
 * used at the Artboard boundary), so structural edits (knife splits,
 * deletes, reorders) never invalidate the selection.
 *
 * Coordinate space is trace space (px at 96 dpi); `units` only changes
 * display/ruler/preset conversions, never stored geometry.
 */

export type Units = "px" | "in" | "mm" | "cm" | "pt";
export const DOC_SCHEMA_VERSION = 3;

/** A cumulative affine transform relative to the path's original geometry. */
export interface DocumentTransform { a: number; b: number; c: number; d: number; e: number; f: number }
export interface GroupNode {
  id: string;
  name: string;
  parentId: string | null;
  children: string[];
  transform?: DocumentTransform;
  visible?: boolean;
  locked?: boolean;
}
export interface GradientStop { offset: number; color: string; opacity?: number }
export interface DocGradient {
  id: string;
  name: string;
  type: "linear" | "radial";
  stops: GradientStop[];
  x1?: number; y1?: number; x2?: number; y2?: number;
  cx?: number; cy?: number; r?: number;
  gradientUnits?: "userSpaceOnUse" | "objectBoundingBox";
}
export interface DocMask { id: string; name: string; pathIds: string[] }

export interface DocPath {
  id: string;
  d: string;
  /** Group id or null (groups are named overlays across layers, as in Steps 1–3). */
  group: string | null;
  locked?: boolean;
  visible?: boolean;
  /** Per-path appearance (Phase 2). Absent = layer color + full opacity. */
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  /** Original geometry is retained when live transforms are applied. */
  originalD?: string;
  transform?: DocumentTransform;
  /** Artboards that display this path. Absent means legacy/shared content. */
  artboardIds?: string[];
  fillRule?: "nonzero" | "evenodd";
  strokeLinecap?: "butt" | "round" | "square";
  strokeLinejoin?: "miter" | "round" | "bevel";
  strokeDasharray?: string;
  strokeDashoffset?: number;
  strokeMiterlimit?: number;
  blendMode?: string;
  maskId?: string;
  /** Present only for font-generated vector outlines. Geometry remains editable
   *  like every other path; this metadata drives the Typography editor. Translation
   *  and positive uniform scaling synchronize it; incompatible geometry edits
   *  detach it rather than leaving a stale regeneration source. */
  text?: TextStyle;
  /** Marks paths generated from the placed raster image. */
  sourceImage?: boolean;
}

export interface DocLayer {
  id: string;
  color: string; // #RRGGBB — traced docs group paths by color into layers
  name?: string;
  visible: boolean;
  locked?: boolean;
  paths: DocPath[];
}

export interface DocBackground {
  mode: "white" | "transparent" | "color";
  color?: string;
  /** Include an actual background rectangle in exports. The on-canvas
   * checkerboard/white sheet alone is never exported as artwork. */
  includeLayer?: boolean;
}
export interface SourceImagePlacement {
  sourceWidth: number;
  sourceHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  mode?: "fit" | "fill" | "original" | "custom";
  /** Clockwise rotation in document coordinates, around the placed rectangle. */
  rotation?: number;
  /** Native source-pixel rectangle retained when the visible crop changes. */
  crop?: { x: number; y: number; width: number; height: number };
  /** Aspect ratio is locked unless explicitly set to false. */
  proportional?: boolean;
}

export interface DocArtboard {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Optional explicit ownership; absent preserves legacy shared content. */
  pathIds?: string[];
  /** Artboard sheet background, distinct from traced image content. */
  background?: DocBackground;
}

export interface Guide {
  id: string;
  axis: "x" | "y"; // x = vertical line at pos (const x), y = horizontal
  pos: number;
  locked?: boolean;
}

export interface Workspace {
  rulers: boolean;
  gridShow: boolean;
  gridSpacing: number; // px
  snapGrid: boolean;
  snapPoint: boolean;
  smartGuides: boolean;
  guidesLocked: boolean;
  guides: Guide[];
}

export interface Doc {
  id: string;
  schemaVersion?: number;
  title: string;
  units: Units;
  /** Document canvas size in trace-space px at 96 dpi. */
  width: number;
  height: number;
  /** Placed source raster metadata for the specialized tracing workflow. */
  sourceImage?: SourceImagePlacement;
  artboards: DocArtboard[];
  activeArtboardId: string;
  layers: DocLayer[];
  /** Legacy groupId -> display name map, kept for compatibility. */
  groups: Record<string, string>;
  /** Canonical nested group hierarchy for schema 2 documents. */
  groupTree?: GroupNode[];
  gradients?: DocGradient[];
  masks?: DocMask[];
  workspace: Workspace;
  seq: number;
}

export const defaultWorkspace = (): Workspace => ({
  rulers: true,
  gridShow: false,
  gridSpacing: 50,
  snapGrid: false,
  snapPoint: true,
  smartGuides: true,
  guidesLocked: false,
  guides: [],
});

export const unitFactor = (u: Units): number => // px per unit
  u === "in" ? 96 : u === "mm" ? 96 / 25.4 : u === "cm" ? 96 / 2.54 : u === "pt" ? 96 / 72 : 1;

export const formatLen = (px: number, u: Units, digits = 1): string => {
  const v = px / unitFactor(u);
  const s = Number.isInteger(v) ? String(v) : v.toFixed(digits);
  return `${s} ${u}`;
};

export interface ArtboardPreset {
  id: string;
  /** Either real-world inches or raw px @96dpi. */
  inches?: [number, number];
  px?: [number, number];
}

export const ARTBOARD_PRESETS: ArtboardPreset[] = [
  { id: "a4", inches: [8.27, 11.69] },
  { id: "letter", inches: [8.5, 11] },
  { id: "hd", px: [1920, 1080] },
  { id: "square", px: [1080, 1080] },
  { id: "story", px: [1080, 1920] },
  { id: "web", px: [1440, 900] },
];

export function presetSizePx(p: ArtboardPreset): [number, number] {
  if (p.px) return p.px;
  if (p.inches) return [Math.round(p.inches[0] * 96), Math.round(p.inches[1] * 96)];
  return [800, 600];
}

/* ---------- construction ---------- */

export function blankDoc(id: string, title: string, w = 800, h = 600, units: Units = "px"): Doc {
  const ab: DocArtboard = { id: `${id}-ab1`, name: "Artboard 1", x: 0, y: 0, w, h, background: { mode: "white" } };
  return {
    id, schemaVersion: DOC_SCHEMA_VERSION, title, units, width: w, height: h,
    artboards: [{ ...ab, pathIds: [] }], activeArtboardId: ab.id,
    layers: [], groups: {}, groupTree: [], gradients: [], masks: [], workspace: defaultWorkspace(), seq: 0,
  };
}

export interface DocFromResultOptions {
  /** Keep the user-created artboard and place the trace into its coordinate
   * system instead of replacing the artboard with the raster dimensions. */
  preserveArtboard?: boolean;
}

/** Build (or rebuild) a Doc from a fresh trace. Preserves artboards,
 * workspace, units and title from `prev` when re-tracing. */
export function docFromResult(
  id: string,
  title: string,
  result: TraceResult,
  prev?: Doc | null,
  units: Units = "px",
  options: DocFromResultOptions = {},
): Doc {
  const oldLayers = prev?.layers ?? [];
  const preserveArtboard = options.preserveArtboard === true && !!prev?.artboards.length;
  const previousActive = preserveArtboard ? activeArtboard(prev!) : null;
  const preserveStructure = !!prev && oldLayers.length === result.layers.length
    && oldLayers.every((layer, index) => layer.paths.length === result.layers[index]?.paths.length);
  const reserved = new Set(oldLayers.flatMap((layer) => layer.paths.map((path) => path.id)));
  let seq = prev?.seq ?? 0;
  for (const pathId of reserved) {
    const match = pathId.match(/^p(\d+)$/);
    if (match) seq = Math.max(seq, Number(match[1]));
  }
  const nid = () => {
    let id: string;
    do { id = `p${++seq}`; } while (reserved.has(id));
    reserved.add(id);
    return id;
  };
  const layers: DocLayer[] = result.layers.map((layer, li) => {
    const oldLayer = oldLayers[li];
    return {
      id: oldLayer?.id ?? `l${li + 1}`,
      color: normalizeColor(layer.color),
      name: oldLayer?.name ?? layer.name,
      visible: oldLayer?.visible ?? layer.visible,
      locked: oldLayer?.locked ?? layer.locked,
      paths: layer.paths.map((d, pi) => {
        const oldPath = preserveStructure ? oldLayer.paths[pi] : undefined;
        if (oldPath) return {
          ...structuredClone(oldPath), d, originalD: undefined, transform: undefined,
          ...(oldPath.sourceImage !== undefined ? { sourceImage: oldPath.sourceImage } : {}),
        };
        return { id: nid(), d, group: null, ...(prev?.sourceImage ? { sourceImage: true } : {}) };
      }),
    };
  });
  const allIds = new Set(layers.flatMap((layer) => layer.paths.map((path) => path.id)));
  let artboards: DocArtboard[];
  if (preserveArtboard) {
    artboards = prev!.artboards.map((artboard) => ({
      ...artboard,
      ...(artboard.pathIds ? { pathIds: [...artboard.pathIds] } : {}),
      ...(artboard.background ? { background: { ...artboard.background } } : {}),
    }));
  } else {
    artboards = prev?.artboards?.length
      ? prev.artboards.map((artboard, index) => index === 0
        ? { ...artboard, w: result.width, h: result.height, x: 0, y: 0 }
        : { ...artboard })
      : [{ id: `${id}-ab1`, name: "Artboard 1", x: 0, y: 0, w: result.width, h: result.height, pathIds: [] }];
  }
  artboards = artboards.map((artboard) => ({ ...artboard, background: artboard.background ?? { mode: "white" as const } }));
  const activeArtboardId = prev?.activeArtboardId && artboards.some((artboard) => artboard.id === prev.activeArtboardId)
    ? prev.activeArtboardId
    : artboards[0].id;
  const targetArtboardId = preserveArtboard ? activeArtboardId : artboards[0].id;
  artboards.forEach((artboard) => {
    if (artboard.pathIds) artboard.pathIds = artboard.pathIds.filter((pathId) => allIds.has(pathId));
    if (artboard.id === targetArtboardId && artboard.pathIds) artboard.pathIds = [...allIds];
  });
  const groups = preserveStructure ? { ...(prev?.groups ?? {}) } : {};
  const groupTree = preserveStructure ? structuredClone(prev?.groupTree ?? []) : [];
  for (const node of groupTree) node.children = node.children.filter((child) => allIds.has(child) || !!groupTree.find((candidate) => candidate.id === child));
  return {
    id, schemaVersion: DOC_SCHEMA_VERSION, title: prev?.title ?? title, units: prev?.units ?? units,
    width: previousActive?.w ?? result.width, height: previousActive?.h ?? result.height,
    ...(preserveArtboard && prev?.sourceImage ? { sourceImage: { ...prev.sourceImage } } : {}),
    artboards, activeArtboardId, layers, groups, groupTree,
    gradients: prev?.gradients ?? [],
    masks: preserveStructure ? (prev?.masks ?? []).map((mask) => ({ ...mask, pathIds: mask.pathIds.filter((pathId) => allIds.has(pathId)) })) : [],
    workspace: prev?.workspace ?? defaultWorkspace(),
    seq,
  };
}

/* ---------- view adapter (Doc -> today's layers/pathMeta shapes) ---------- */

export interface DocView {
  layers: ColorLayer[];
  pathMeta: PathMeta[][];
  groupNames: Record<string, string>;
  /** ids[li][pi] = stable path id aligned with layers/pathMeta. */
  ids: string[][];
  /** "li.pi" keys of paths hidden individually (Object > Hide). */
  hiddenKeys: Set<string>;
  /** pathId -> "li.pi" key (only for paths present in the view). */
  keyOfId: Map<string, string>;
}

export function docToView(doc: Doc): DocView {
  const layers: ColorLayer[] = [];
  const pathMeta: PathMeta[][] = [];
  const ids: string[][] = [];
  const hiddenKeys = new Set<string>();
  const keyOfId = new Map<string, string>();
  doc.layers.forEach((l, li) => {
    layers.push({ id: l.id, color: l.color, name: l.name, visible: l.visible, locked: l.locked, paths: l.paths.map((p) => p.d) });
    pathMeta.push(l.paths.map((p) => ({
      group: p.group, fill: p.fill, stroke: p.stroke, strokeWidth: p.strokeWidth, opacity: p.opacity,
      ...(p.visible === false ? { visible: false } : {}),
      ...(p.fillRule ? { fillRule: p.fillRule } : {}), ...(p.strokeLinecap ? { strokeLinecap: p.strokeLinecap } : {}),
      ...(p.strokeLinejoin ? { strokeLinejoin: p.strokeLinejoin } : {}), ...(p.strokeDasharray ? { strokeDasharray: p.strokeDasharray } : {}),
      ...(p.strokeDashoffset !== undefined ? { strokeDashoffset: p.strokeDashoffset } : {}),
      ...(p.strokeMiterlimit !== undefined ? { strokeMiterlimit: p.strokeMiterlimit } : {}),
      ...(p.blendMode ? { blendMode: p.blendMode } : {}), ...(p.maskId ? { maskId: p.maskId } : {}),
    })));
    ids.push(l.paths.map((p) => p.id));
    l.paths.forEach((p, pi) => {
      keyOfId.set(p.id, `${li}.${pi}`);
      if (p.visible === false) hiddenKeys.add(`${li}.${pi}`);
    });
  });
  return { layers, pathMeta, groupNames: { ...doc.groups }, ids, hiddenKeys, keyOfId };
}

export function docPathCount(doc: Doc): number {
  return doc.layers.reduce((n, l) => n + l.paths.length, 0);
}

export function findPath(doc: Doc, id: string): { layer: DocLayer; layerIndex: number; pathIndex: number; path: DocPath } | null {
  for (let li = 0; li < doc.layers.length; li++) {
    const l = doc.layers[li];
    const pi = l.paths.findIndex((p) => p.id === id);
    if (pi >= 0) return { layer: l, layerIndex: li, pathIndex: pi, path: l.paths[pi] };
  }
  return null;
}

export function activeArtboard(doc: Doc): DocArtboard {
  return doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
}

/** Union of the trace canvas and all artboards (for fit-zoom). */
export function docBounds(doc: Doc): { x: number; y: number; w: number; h: number } {
  let x0 = 0, y0 = 0, x1 = doc.width, y1 = doc.height;
  if (doc.sourceImage) {
    x0 = Math.min(x0, doc.sourceImage.x); y0 = Math.min(y0, doc.sourceImage.y);
    x1 = Math.max(x1, doc.sourceImage.x + doc.sourceImage.width);
    y1 = Math.max(y1, doc.sourceImage.y + doc.sourceImage.height);
  }
  for (const a of doc.artboards) {
    x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y);
    x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h);
  }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/* ---------- cloning and non-destructive transforms ---------- */

export const cloneDoc = (d: Doc): Doc => structuredClone(d);

/** Move/resize only the placed raster's vector paths and keep the comparison
 * image in the same coordinate system. Other document artwork is untouched. */
export function updateSourceImagePlacement(doc: Doc, next: SourceImagePlacement): Doc {
  const previous = doc.sourceImage;
  if (!previous || !(previous.width > 0) || !(previous.height > 0)) return doc;
  if (![next.sourceWidth, next.sourceHeight, next.x, next.y, next.width, next.height, next.scale, next.rotation ?? 0]
    .every((value) => typeof value === "number" && Number.isFinite(value))
    || next.sourceWidth <= 0 || next.sourceHeight <= 0 || next.width <= 0 || next.height <= 0 || next.scale <= 0) {
    throw new Error("Invalid source image placement.");
  }
  if (next.proportional !== undefined && typeof next.proportional !== "boolean") throw new Error("Invalid source image aspect-ratio setting.");
  const placement: SourceImagePlacement = {
    ...next,
    crop: normalizeImageCrop(next.crop, next.sourceWidth, next.sourceHeight),
  };
  const out = cloneDoc(doc);
  // Transform the existing editable Bézier paths by the relative affine
  // change. This preserves internal path structure and makes moves, scales,
  // and rotations ordinary undoable document edits, not a second raster.
  const matrix = placementDeltaMatrix(previous, placement);
  for (const layer of out.layers) for (const path of layer.paths) {
    if (!path.sourceImage) continue;
    path.d = transformPathD(path.d, matrix);
    path.originalD = undefined; path.transform = undefined; path.text = undefined;
  }
  out.sourceImage = placement;
  return out;
}

const identityTransform = (): DocumentTransform => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
const multiplyTransform = (m: DocumentTransform, n: DocumentTransform): DocumentTransform => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f,
});

/** Update text metrics when an affine transform can be represented by the
 *  text model. A positive axis-aligned uniform scale (including translation)
 *  scales font size, tracking, and the baseline origin together. Rotation,
 *  reflection, and non-uniform scale cannot be represented by TextStyle, so
 *  the now-independent vector outline must not retain stale typography data. */
function textStyleAfterTransform(text: TextStyle, matrix: DocumentTransform): TextStyle | undefined {
  const uniform = matrix.b === 0 && matrix.c === 0 && matrix.a === matrix.d && matrix.a > 0;
  if (!uniform) return undefined;
  const scale = matrix.a;
  return normalizeTextStyle({
    ...text,
    fontSize: text.fontSize * scale,
    tracking: text.tracking * scale,
    x: matrix.a * text.x + matrix.c * text.y + matrix.e,
    y: matrix.b * text.x + matrix.d * text.y + matrix.f,
  }) ?? undefined;
}

/** Transform selected paths without losing their original geometry. */
export function transformDocPaths(doc: Doc, ids: Set<string>, matrix: DocumentTransform): Doc {
  const out = cloneDoc(doc);
  for (const layer of out.layers) {
    if (layer.locked) continue;
    layer.paths = layer.paths.map((path) => {
      if (!ids.has(path.id) || path.locked) return path;
      const original = path.originalD ?? path.d;
      const previous = path.transform ?? identityTransform();
      const cumulative = multiplyTransform(matrix, previous);
      const text = path.text ? textStyleAfterTransform(path.text, matrix) : undefined;
      return { ...path, text, originalD: original, transform: cumulative, d: transformPathD(original, cumulative) };
    });
  }
  return out;
}

export function translateDocPaths(doc: Doc, ids: Set<string>, dx: number, dy: number): Doc {
  if (!dx && !dy) return doc;
  return transformDocPaths(doc, ids, { ...identityTransform(), e: dx, f: dy });
}

/* ---------- path ops (all: doc -> new doc, immutable via clone) ---------- */

export function deletePaths(doc: Doc, ids: Set<string>): Doc {
  const out = cloneDoc(doc);
  out.layers = out.layers.flatMap((l) => {
    const kept = l.paths.filter((p) => !ids.has(p.id));
    if (kept.length === 0 && l.paths.some((p) => ids.has(p.id))) return [];
    return [{ ...l, paths: kept }];
  });
  for (const node of out.groupTree ?? []) node.children = node.children.filter((id) => !ids.has(id));
  for (const artboard of out.artboards) {
    if (artboard.pathIds) artboard.pathIds = artboard.pathIds.filter((id) => !ids.has(id));
  }
  for (const mask of out.masks ?? []) mask.pathIds = mask.pathIds.filter((id) => !ids.has(id));
  return out;
}

export function movePaths(doc: Doc, ids: Set<string>, dx: number, dy: number): Doc {
  return translateDocPaths(doc, ids, dx, dy);
}

export function duplicatePaths(doc: Doc, ids: Set<string>): { doc: Doc; newIds: Set<string> } {
  const out = cloneDoc(doc);
  const newIds = new Set<string>();
  for (const l of out.layers) {
    const copies: DocPath[] = [];
    for (const p of l.paths) {
      if (ids.has(p.id)) {
        const c: DocPath = {
          ...structuredClone(p), id: `p${++out.seq}`,
          originalD: p.originalD ?? p.d,
          transform: p.transform ? { ...p.transform } : undefined,
          artboardIds: p.artboardIds ? [...p.artboardIds] : undefined,
        };
        copies.push(c);
        newIds.add(c.id);
      }
    }
    l.paths.push(...copies);
  }
  return { doc: out, newIds };
}

/** Replace paths by splitter output. splitter returns null to keep path.
 *  Split or changed text outlines lose stale live-text metadata. Returns the
 *  new doc, whether anything changed, and old-id -> new-ids. */
export function replacePaths(
  doc: Doc,
  targets: Set<string> | null, // null = all paths
  splitter: (d: string) => string[] | null,
): { doc: Doc; changed: boolean; piecesOf: Map<string, string[]> } {
  const out = cloneDoc(doc);
  const piecesOf = new Map<string, string[]>();
  let changed = false;
  for (const l of out.layers) {
    if (l.locked) continue;
    const next: DocPath[] = [];
    for (const p of l.paths) {
      const targeted = !targets || targets.has(p.id);
      if (!targeted || p.locked) { next.push(p); continue; }
      const pieces = splitter(p.d);
      if (!pieces || pieces.length === 1) {
        if (pieces && pieces[0] !== p.d) {
          p.d = pieces[0]; p.originalD = undefined; p.transform = undefined; p.text = undefined; changed = true;
        }
        next.push(p); continue;
      }
      changed = true;
      const pids: string[] = [];
      for (const d of pieces) {
        const np: DocPath = {
          ...structuredClone(p), id: `p${++out.seq}`, d,
          originalD: undefined, transform: undefined, text: undefined,
          artboardIds: p.artboardIds ? [...p.artboardIds] : undefined,
        };
        pids.push(np.id);
        next.push(np);
      }
      piecesOf.set(p.id, pids);
    }
    l.paths = next;
  }
  const replaceReferences = (ids: string[]) => ids.flatMap((id) => piecesOf.get(id) ?? [id]);
  for (const artboard of out.artboards) {
    if (artboard.pathIds) artboard.pathIds = replaceReferences(artboard.pathIds);
  }
  for (const node of out.groupTree ?? []) node.children = replaceReferences(node.children);
  for (const mask of out.masks ?? []) mask.pathIds = replaceReferences(mask.pathIds);
  return { doc: out, changed, piecesOf };
}

export function recolorPaths(doc: Doc, ids: Set<string>, hex: string): { doc: Doc; movedIds: Set<string> } {
  const norm = normalizeColor(hex);
  const out = cloneDoc(doc);
  const moved: DocPath[] = [];
  for (const l of out.layers) {
    if (l.locked) continue;
    const keep: DocPath[] = [];
    for (const p of l.paths) {
      if (ids.has(p.id) && !p.locked) moved.push(p);
      else keep.push(p);
    }
    l.paths = keep;
  }
  if (!moved.length) return { doc, movedIds: new Set() };
  let ti = out.layers.findIndex((l) => normalizeColor(l.color) === norm);
  if (ti < 0) {
    out.layers.push({ id: `l${out.layers.length + 1}-${out.seq}`, color: norm, visible: true, paths: [] });
    ti = out.layers.length - 1;
  }
  out.layers[ti].paths.push(...moved);
  return { doc: out, movedIds: new Set(moved.map((p) => p.id)) };
}

export function setPathGroup(doc: Doc, ids: Set<string>, gid: string | null): Doc {
  const out = cloneDoc(doc);
  for (const l of out.layers) for (const p of l.paths) if (ids.has(p.id)) p.group = gid;
  return out;
}

export function setPathsLocked(doc: Doc, ids: Set<string>, locked: boolean): Doc {
  const out = cloneDoc(doc);
  for (const l of out.layers) for (const p of l.paths) if (ids.has(p.id)) p.locked = locked;
  return out;
}

export function setPathsVisible(doc: Doc, ids: Set<string>, visible: boolean): Doc {
  const out = cloneDoc(doc);
  for (const l of out.layers) for (const p of l.paths) if (ids.has(p.id)) p.visible = visible;
  return out;
}

/* ---------- layer ops (by layer id) ---------- */

export function updateLayer(doc: Doc, layerId: string, patch: Partial<DocLayer>): Doc {
  const out = cloneDoc(doc);
  const l = out.layers.find((x) => x.id === layerId);
  if (l) Object.assign(l, patch);
  return out;
}

export function moveLayer(doc: Doc, layerId: string, dir: 1 | -1): Doc {
  const out = cloneDoc(doc);
  const i = out.layers.findIndex((l) => l.id === layerId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= out.layers.length) return doc;
  [out.layers[i], out.layers[j]] = [out.layers[j], out.layers[i]];
  return out;
}

/* ---------- arrange / align / distribute ---------- */

export type ArrangeMode = "front" | "forward" | "backward" | "back";

export function arrangePaths(doc: Doc, ids: Set<string>, mode: ArrangeMode): Doc {
  const out = cloneDoc(doc);
  for (const l of out.layers) {
    if (l.locked) continue;
    const sel = l.paths.map((p) => ids.has(p.id) && !p.locked);
    if (!sel.some(Boolean)) continue;
    if (mode === "front") {
      l.paths = [...l.paths.filter((_, i) => !sel[i]), ...l.paths.filter((_, i) => sel[i])];
    } else if (mode === "back") {
      l.paths = [...l.paths.filter((_, i) => sel[i]), ...l.paths.filter((_, i) => !sel[i])];
    } else if (mode === "forward") {
      const arr = [...l.paths];
      for (let i = arr.length - 2; i >= 0; i--) {
        if (sel[i] && !sel[i + 1]) { [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]]; const t = sel[i]; sel[i] = sel[i + 1]; sel[i + 1] = t; }
      }
      l.paths = arr;
    } else {
      const arr = [...l.paths];
      for (let i = 1; i < arr.length; i++) {
        if (sel[i] && !sel[i - 1]) { [arr[i], arr[i - 1]] = [arr[i - 1], arr[i]]; const t = sel[i]; sel[i] = sel[i - 1]; sel[i - 1] = t; }
      }
      l.paths = arr;
    }
  }
  return out;
}

export type AlignMode = "left" | "centerH" | "right" | "top" | "centerV" | "bottom";

export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

export function pathsBBox(doc: Doc, ids: Set<string>): BBox | null {
  let out: BBox | null = null;
  for (const l of doc.layers) for (const p of l.paths) {
    if (!ids.has(p.id)) continue;
    const b = pathBBox(p.d);
    if (!b) continue;
    out = out
      ? { minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY), maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY) }
      : { ...b };
  }
  return out;
}

/** Align selected paths to `target` (selection union or an artboard rect). */
export function alignPaths(doc: Doc, ids: Set<string>, mode: AlignMode, target: BBox): Doc {
  let out = doc;
  for (const layer of doc.layers) {
    if (layer.locked) continue;
    for (const path of layer.paths) {
      if (!ids.has(path.id) || path.locked) continue;
      const b = pathBBox(path.d);
      if (!b) continue;
      let dx = 0, dy = 0;
      if (mode === "left") dx = target.minX - b.minX;
      else if (mode === "right") dx = target.maxX - b.maxX;
      else if (mode === "centerH") dx = (target.minX + target.maxX) / 2 - (b.minX + b.maxX) / 2;
      else if (mode === "top") dy = target.minY - b.minY;
      else if (mode === "bottom") dy = target.maxY - b.maxY;
      else if (mode === "centerV") dy = (target.minY + target.maxY) / 2 - (b.minY + b.maxY) / 2;
      if (dx || dy) out = translateDocPaths(out, new Set([path.id]), dx, dy);
    }
  }
  return out;
}

/** Distribute spacing evenly between path bounding boxes (edge gaps equal). */
export function distributePaths(doc: Doc, ids: Set<string>, axis: "x" | "y"): Doc {
  const items: { id: string; b: BBox }[] = [];
  const seen = new Set<string>();
  for (const l of doc.layers) {
    if (l.locked) continue;
    for (const p of l.paths) {
      if (ids.has(p.id) && !p.locked && !seen.has(p.id)) {
        const b = pathBBox(p.d);
        if (b) { items.push({ id: p.id, b }); seen.add(p.id); }
      }
    }
  }
  if (items.length < 3) return doc;
  const key = axis === "x" ? "minX" : "minY";
  const k2 = axis === "x" ? "maxX" : "maxY";
  items.sort((a, b) => a.b[key] - b.b[key]);
  const totalSpan = items[items.length - 1].b[k2] - items[0].b[key];
  const totalSize = items.reduce((s, i) => s + (i.b[k2] - i.b[key]), 0);
  const gap = (totalSpan - totalSize) / (items.length - 1);
  let out = doc;
  let cursor = items[0].b[k2] + gap;
  for (let i = 1; i < items.length - 1; i++) {
    const it = items[i];
    const delta = axis === "x" ? cursor - it.b.minX : cursor - it.b.minY;
    out = translateDocPaths(out, new Set([it.id]), axis === "x" ? delta : 0, axis === "y" ? delta : 0);
    cursor += (it.b[k2] - it.b[key]) + gap;
  }
  return out;
}

/* ---------- artboards ---------- */

export function addArtboard(doc: Doc, name?: string, w = 800, h = 600): { doc: Doc; id: string } {
  const out = cloneDoc(doc);
  const maxX = out.artboards.reduce((m, a) => Math.max(m, a.x + a.w), out.width);
  const id = `ab${++out.seq}`;
  const ab: DocArtboard = { id, name: name ?? `Artboard ${out.artboards.length + 1}`, x: maxX + 40, y: 0, w, h, pathIds: [], background: { mode: "white" } };
  out.artboards.push(ab);
  out.activeArtboardId = id;
  return { doc: out, id };
}

export function duplicateArtboard(doc: Doc, id: string): { doc: Doc; id: string } {
  const src = doc.artboards.find((a) => a.id === id);
  if (!src) return { doc, id };
  const out = cloneDoc(doc);
  const maxX = out.artboards.reduce((m, a) => Math.max(m, a.x + a.w), out.width);
  const nid = `ab${++out.seq}`;
  out.artboards.push({ ...src, id: nid, name: `${src.name} copy`, x: maxX + 40, pathIds: [] });
  out.activeArtboardId = nid;
  return { doc: out, id: nid };
}

export function deleteArtboard(doc: Doc, id: string): Doc {
  if (doc.artboards.length <= 1) return doc;
  const deleted = doc.artboards.find((artboard) => artboard.id === id);
  if (!deleted) return doc;
  const out = cloneDoc(doc);
  const removedPaths = new Set<string>();
  for (const layer of out.layers) for (const path of layer.paths) {
    const remaining = doc.artboards
      .filter((artboard) => artboard.id !== id)
      .filter((artboard) => {
        if (path.artboardIds) return path.artboardIds.includes(artboard.id);
        if (artboard.pathIds) return artboard.pathIds.includes(path.id);
        return true;
      }).map((artboard) => artboard.id);
    const wasOnDeleted = path.artboardIds ? path.artboardIds.includes(id) : deleted.pathIds ? deleted.pathIds.includes(path.id) : true;
    if (wasOnDeleted && remaining.length === 0) removedPaths.add(path.id);
    else if (wasOnDeleted || path.artboardIds) path.artboardIds = remaining;
  }
  out.layers = out.layers.map((layer) => ({ ...layer, paths: layer.paths.filter((path) => !removedPaths.has(path.id)) }))
    .filter((layer) => layer.paths.length || !doc.layers.find((candidate) => candidate.id === layer.id)?.paths.length);
  out.artboards = out.artboards.filter((artboard) => artboard.id !== id);
  for (const artboard of out.artboards) if (artboard.pathIds) artboard.pathIds = artboard.pathIds.filter((pathId) => !removedPaths.has(pathId));
  for (const node of out.groupTree ?? []) node.children = node.children.filter((pathId) => !removedPaths.has(pathId));
  for (const mask of out.masks ?? []) mask.pathIds = mask.pathIds.filter((pathId) => !removedPaths.has(pathId));
  if (out.activeArtboardId === id) out.activeArtboardId = out.artboards[0].id;
  return out;
}

export function updateArtboard(doc: Doc, id: string, patch: Partial<DocArtboard>): Doc {
  const out = cloneDoc(doc);
  const a = out.artboards.find((x) => x.id === id);
  if (a) Object.assign(a, { ...patch, w: patch.w !== undefined ? Math.max(1, patch.w) : a.w, h: patch.h !== undefined ? Math.max(1, patch.h) : a.h });
  return out;
}

/* ---------- guides ---------- */

export function addGuide(doc: Doc, axis: "x" | "y", pos: number): Doc {
  const ws = doc.workspace;
  if (ws.guides.some((g) => g.axis === axis && Math.abs(g.pos - pos) < 0.5)) return doc;
  const out = cloneDoc(doc);
  out.workspace.guides.push({ id: `g${++out.seq}`, axis, pos });
  return out;
}

export function moveGuide(doc: Doc, id: string, pos: number): Doc {
  const out = cloneDoc(doc);
  const g = out.workspace.guides.find((x) => x.id === id);
  if (g) g.pos = pos;
  return out;
}

export function deleteGuide(doc: Doc, id: string): Doc {
  const out = cloneDoc(doc);
  out.workspace.guides = out.workspace.guides.filter((g) => g.id !== id);
  return out;
}

/* ---------- serialization ---------- */

export function serializeDoc(doc: Doc): string {
  return JSON.stringify({ ...doc, schemaVersion: DOC_SCHEMA_VERSION });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Validate and migrate a document without throwing on corrupt input. */
export function normalizeDoc(input: unknown): Doc | null {
  try { return normalizeDocInternal(input); } catch { return null; }
}

function assertValidDocumentShape(input: Record<string, unknown>): void {
  const positive = (value: unknown, label: string) => {
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value <= 0)) throw new Error(`Invalid ${label}.`);
  };
  const finite = (value: unknown, label: string) => {
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) throw new Error(`Invalid ${label}.`);
  };
  positive(input.width, "document width"); positive(input.height, "document height");
  if (input.sourceImage !== undefined) {
    const source = input.sourceImage;
    if (!isRecord(source)) throw new Error("Invalid source image placement.");
    for (const key of ["sourceWidth", "sourceHeight", "width", "height", "scale"]) {
      const value = source[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error(`Invalid source image ${key}.`);
    }
    for (const key of ["x", "y"]) {
      const value = source[key];
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Invalid source image ${key}.`);
    }
    if (source.mode !== undefined && !["fit", "fill", "original", "custom"].includes(source.mode as string)) throw new Error("Invalid source image placement mode.");
    if (source.rotation !== undefined && (typeof source.rotation !== "number" || !Number.isFinite(source.rotation))) throw new Error("Invalid source image rotation.");
    if (source.proportional !== undefined && typeof source.proportional !== "boolean") throw new Error("Invalid source image aspect-ratio setting.");
    if (source.crop !== undefined) {
      if (!isRecord(source.crop)) throw new Error("Invalid source image crop.");
      for (const key of ["x", "y", "width", "height"]) {
        const value = source.crop[key];
        if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid source image crop.");
      }
      if ((source.crop.width as number) <= 0 || (source.crop.height as number) <= 0
        || (source.crop.x as number) < 0 || (source.crop.y as number) < 0
        || (source.crop.x as number) + (source.crop.width as number) > (source.sourceWidth as number) + 1e-6
        || (source.crop.y as number) + (source.crop.height as number) > (source.sourceHeight as number) + 1e-6) {
        throw new Error("Invalid source image crop bounds.");
      }
    }
  }
  if (input.title !== undefined && typeof input.title !== "string") throw new Error("Invalid document title.");
  if (input.units !== undefined && !["px", "in", "mm", "cm", "pt"].includes(input.units as string)) throw new Error("Invalid units.");
  finite(input.seq, "document sequence");
  for (const artboard of input.artboards as unknown[]) {
    if (!isRecord(artboard)) throw new Error("Invalid artboard.");
    finite(artboard.x, "artboard x"); finite(artboard.y, "artboard y");
    positive(artboard.w, "artboard width"); positive(artboard.h, "artboard height");
    if (artboard.pathIds !== undefined && (!Array.isArray(artboard.pathIds) || artboard.pathIds.some((id) => typeof id !== "string"))) throw new Error("Invalid artboard ownership.");
    if (artboard.background !== undefined) {
      if (!isRecord(artboard.background) || !["white", "transparent", "color"].includes(artboard.background.mode as string)) throw new Error("Invalid artboard background.");
      if (artboard.background.color !== undefined && !/^#[0-9a-f]{6}$/i.test(artboard.background.color as string)) throw new Error("Invalid artboard background color.");
      if (artboard.background.includeLayer !== undefined && typeof artboard.background.includeLayer !== "boolean") throw new Error("Invalid artboard background layer setting.");
    }
  }
  for (const layer of input.layers as unknown[]) {
    if (!isRecord(layer) || !Array.isArray(layer.paths)) throw new Error("Invalid layer.");
    if (layer.color !== undefined && typeof layer.color !== "string") throw new Error("Invalid layer color.");
    for (const path of layer.paths as unknown[]) {
      if (!isRecord(path) || typeof path.d !== "string" || !isValidPathData(path.d)) throw new Error("Invalid path data.");
      finite(path.strokeWidth, "stroke width"); finite(path.opacity, "opacity");
      finite(path.strokeDashoffset, "stroke dash offset"); finite(path.strokeMiterlimit, "stroke miter limit");
      if (path.opacity !== undefined && (path.opacity as number < 0 || path.opacity as number > 1)) throw new Error("Invalid opacity.");
      if (path.fill !== undefined && typeof path.fill !== "string") throw new Error("Invalid path fill.");
      if (path.stroke !== undefined && typeof path.stroke !== "string") throw new Error("Invalid path stroke.");
      if (path.originalD !== undefined && (typeof path.originalD !== "string" || !isValidPathData(path.originalD))) throw new Error("Invalid original path data.");
      if (path.fillRule !== undefined && !["nonzero", "evenodd"].includes(path.fillRule as string)) throw new Error("Invalid fill rule.");
      if (path.strokeLinecap !== undefined && !["butt", "round", "square"].includes(path.strokeLinecap as string)) throw new Error("Invalid stroke linecap.");
      if (path.strokeLinejoin !== undefined && !["miter", "round", "bevel"].includes(path.strokeLinejoin as string)) throw new Error("Invalid stroke linejoin.");
      if (path.strokeDasharray !== undefined && (typeof path.strokeDasharray !== "string" || !/^[\d.\s,-]+$/.test(path.strokeDasharray))) throw new Error("Invalid stroke dash array.");
      if (path.blendMode !== undefined && (typeof path.blendMode !== "string" || !/^[A-Za-z-]+$/.test(path.blendMode))) throw new Error("Invalid blend mode.");
      if (path.maskId !== undefined && (typeof path.maskId !== "string" || !/^[A-Za-z0-9_-]+$/.test(path.maskId))) throw new Error("Invalid mask reference.");
      if (path.text !== undefined && !normalizeTextStyle(path.text)) throw new Error("Invalid text style.");
      if (path.artboardIds !== undefined && (!Array.isArray(path.artboardIds) || path.artboardIds.some((id) => typeof id !== "string"))) throw new Error("Invalid path artboard ownership.");
      if (path.sourceImage !== undefined && typeof path.sourceImage !== "boolean") throw new Error("Invalid source image path marker.");
      const transform = path.transform;
      if (transform !== undefined) {
        if (!isRecord(transform) || !["a", "b", "c", "d", "e", "f"].every((key) => typeof transform[key] === "number" && Number.isFinite(transform[key] as number))) throw new Error("Invalid path transform.");
      }
    }
  }
  if (input.groups !== undefined && (!isRecord(input.groups) || Object.values(input.groups).some((name) => typeof name !== "string"))) {
    throw new Error("Invalid group names.");
  }
  if (input.masks !== undefined) {
    if (!Array.isArray(input.masks)) throw new Error("Invalid masks.");
    for (const mask of input.masks) {
      if (!isRecord(mask) || typeof mask.id !== "string" || !Array.isArray(mask.pathIds) || mask.pathIds.some((id) => typeof id !== "string")) {
        throw new Error("Invalid mask.");
      }
    }
  }
  if (input.gradients !== undefined && !Array.isArray(input.gradients)) throw new Error("Invalid gradients.");
  if (input.groupTree !== undefined) {
    if (!Array.isArray(input.groupTree)) throw new Error("Invalid group tree.");
    const nodes = input.groupTree as Record<string, unknown>[];
    const ids = new Set(nodes.map((node) => node?.id));
    for (const node of nodes) {
      if (!isRecord(node) || typeof node.id !== "string") throw new Error("Invalid group node.");
      if (node.parentId !== undefined && node.parentId !== null && (typeof node.parentId !== "string" || !ids.has(node.parentId))) throw new Error("Invalid group parent.");
      if (node.children !== undefined && (!Array.isArray(node.children) || node.children.some((id) => typeof id !== "string"))) throw new Error("Invalid group children.");
    }
    const visiting = new Set<string>(), visited = new Set<string>();
    const visit = (id: string) => {
      if (visiting.has(id)) throw new Error("Cyclic group hierarchy.");
      if (visited.has(id)) return;
      visiting.add(id);
      const node = nodes.find((candidate) => candidate.id === id);
      for (const child of (node?.children as string[] | undefined) ?? []) if (ids.has(child)) visit(child);
      visiting.delete(id); visited.add(id);
    };
    for (const id of ids) if (typeof id === "string") visit(id);
  }
}

function normalizeDocInternal(input: unknown): Doc | null {
  if (!isRecord(input) || !Array.isArray(input.layers) || !Array.isArray(input.artboards)) return null;
  assertValidDocumentShape(input);
  const version = typeof input.schemaVersion === "number" ? input.schemaVersion : 1;
  if (!Number.isInteger(version) || version < 1 || version > DOC_SCHEMA_VERSION) return null;
  const candidate = structuredClone(input) as unknown as Doc;
  const ids = new Set<string>();
  const reservedIds = new Set<string>();
  for (const layer of candidate.layers) {
    if (!isRecord(layer) || !Array.isArray(layer.paths)) continue;
    for (const path of layer.paths) if (isRecord(path) && typeof path.id === "string") reservedIds.add(path.id);
  }
  let sequence = Number.isFinite(candidate.seq) ? Math.max(0, Math.floor(candidate.seq)) : 0;
  const nextId = (prefix: string) => {
    let id: string;
    do { id = `${prefix}${++sequence}`; } while (ids.has(id) || reservedIds.has(id));
    return id;
  };
  candidate.schemaVersion = DOC_SCHEMA_VERSION;
  candidate.title = typeof candidate.title === "string" ? candidate.title : "Untitled";
  candidate.units = ["px", "in", "mm", "cm", "pt"].includes(candidate.units) ? candidate.units : "px";
  candidate.width = Number.isFinite(candidate.width) && candidate.width > 0 ? candidate.width : 800;
  candidate.height = Number.isFinite(candidate.height) && candidate.height > 0 ? candidate.height : 600;
  candidate.groups = isRecord(candidate.groups) ? candidate.groups as Record<string, string> : {};
  candidate.gradients = Array.isArray(candidate.gradients) ? candidate.gradients : [];
  const normalizedGradients = candidate.gradients.map((gradient) => normalizeGradient(gradient));
  if (normalizedGradients.some((gradient) => !gradient)) throw new Error("Invalid gradient.");
  candidate.gradients = normalizedGradients as DocGradient[];
  const gradientIds = new Set(candidate.gradients.map((gradient) => gradient.id));
  for (const layer of candidate.layers) for (const path of layer.paths) {
    for (const paint of [path.fill, path.stroke]) {
      const reference = typeof paint === "string" ? paint.match(/^url\(#([A-Za-z0-9_-]+)\)$/) : null;
      if (reference && !gradientIds.has(reference[1])) throw new Error("Path references a missing gradient.");
    }
  }
  candidate.masks = Array.isArray(candidate.masks) ? candidate.masks : [];
  candidate.workspace = { ...defaultWorkspace(), ...(isRecord(candidate.workspace) ? candidate.workspace : {}) };
  candidate.workspace.guides = Array.isArray(candidate.workspace.guides) ? candidate.workspace.guides : [];
  candidate.artboards = candidate.artboards.map((a, i) => ({
    ...a,
    id: typeof a.id === "string" && a.id ? a.id : `ab${i + 1}`,
    name: typeof a.name === "string" ? a.name : `Artboard ${i + 1}`,
    x: Number.isFinite(a.x) ? a.x : 0, y: Number.isFinite(a.y) ? a.y : 0,
    w: Number.isFinite(a.w) && a.w > 0 ? a.w : candidate.width,
    h: Number.isFinite(a.h) && a.h > 0 ? a.h : candidate.height,
    pathIds: Array.isArray(a.pathIds) ? a.pathIds.filter((id): id is string => typeof id === "string") : undefined,
    background: isRecord(a.background) ? a.background as unknown as DocBackground : { mode: "white" },
  }));
  if (!candidate.artboards.length) candidate.artboards = [{ id: "ab1", name: "Artboard 1", x: 0, y: 0, w: candidate.width, h: candidate.height, pathIds: [], background: { mode: "white" } }];
  candidate.activeArtboardId = candidate.artboards.some((a) => a.id === candidate.activeArtboardId) ? candidate.activeArtboardId : candidate.artboards[0].id;
  const generatedPathIds = new Set<string>();
  candidate.layers = candidate.layers.map((layer, li) => {
    if (!isRecord(layer) || !Array.isArray(layer.paths)) throw new Error("Invalid layer");
    const id = typeof layer.id === "string" && layer.id ? layer.id : `l${li + 1}`;
    if (ids.has(id)) throw new Error("Duplicate layer ID");
    ids.add(id);
    return {
      ...layer,
      id,
      color: typeof layer.color === "string" ? normalizeColor(layer.color) : "#000000",
      name: typeof layer.name === "string" ? layer.name : undefined,
      visible: layer.visible !== false,
      locked: layer.locked === true,
      paths: layer.paths.map((path) => {
        if (!isRecord(path) || typeof path.d !== "string" || !isValidPathData(path.d)) throw new Error("Invalid path data");
        const hadPathId = typeof path.id === "string" && !!path.id;
        const pathId = hadPathId ? path.id as string : nextId("p");
        if (!hadPathId) generatedPathIds.add(pathId);
        if (ids.has(pathId)) throw new Error("Duplicate path ID");
        ids.add(pathId);
        return {
          ...path,
          id: pathId,
          group: typeof path.group === "string" ? path.group : null,
          visible: path.visible !== false,
          locked: path.locked === true,
          text: path.text === undefined ? undefined : normalizeTextStyle(path.text) ?? undefined,
          artboardIds: Array.isArray(path.artboardIds) ? path.artboardIds.filter((v): v is string => typeof v === "string") : undefined,
        };
      }),
    };
  });
  const validArtboardIds = new Set(candidate.artboards.map((artboard) => artboard.id));
  const validPathIds = new Set(candidate.layers.flatMap((layer) => layer.paths.map((path) => path.id)));
  for (const layer of candidate.layers) for (const path of layer.paths) {
    if (path.artboardIds?.some((artboardId) => !validArtboardIds.has(artboardId))) throw new Error("Path references a missing artboard.");
  }
  for (const artboard of candidate.artboards) {
    if (!artboard.pathIds) continue;
    const missing = artboard.pathIds.filter((pathId) => !validPathIds.has(pathId));
    if (!missing.length) continue;
    if (missing.length === 1 && generatedPathIds.size === 1) {
      const [generated] = generatedPathIds;
      artboard.pathIds = artboard.pathIds.map((pathId) => pathId === missing[0] ? generated : pathId);
    } else throw new Error("Artboard references a missing path.");
  }
  for (const id of ids) {
    const match = typeof id === "string" ? id.match(/^p(\d+)$/) : null;
    if (match) sequence = Math.max(sequence, Number(match[1]));
  }
  // Flat legacy groups become explicit schema-2 group nodes. Existing nested
  // group trees are retained, with missing parents/children repaired safely.
  if (!Array.isArray(candidate.groupTree) || candidate.groupTree.length === 0) {
    candidate.groupTree = Object.entries(candidate.groups).map(([id, name]) => ({ id, name: String(name), parentId: null, children: [] }));
  } else {
    candidate.groupTree = candidate.groupTree.filter((g) => g && typeof g.id === "string").map((g) => ({
      ...g, name: String(g.name ?? g.id), parentId: typeof g.parentId === "string" ? g.parentId : null,
      children: Array.isArray(g.children) ? g.children.filter((id): id is string => typeof id === "string") : [],
    }));
  }
  candidate.seq = sequence;
  return candidate;
}

export function parseDoc(json: string): Doc | null {
  try { return normalizeDoc(JSON.parse(json)); } catch { return null; }
}

/* ---------- Gradient paint servers ---------- */

export type GradientDraft = Omit<DocGradient, "id" | "name"> & { name?: string };

export function normalizeGradient(input: unknown): DocGradient | null {
  if (!isRecord(input) || typeof input.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(input.id)
    || ["vs-check", "vs-grid", "vs-wipe"].includes(input.id)) return null;
  if (input.type !== "linear" && input.type !== "radial") return null;
  if (!Array.isArray(input.stops) || input.stops.length < 2) return null;
  const stops: GradientStop[] = [];
  for (const value of input.stops) {
    if (!isRecord(value) || typeof value.offset !== "number" || !Number.isFinite(value.offset)
      || value.offset < 0 || value.offset > 1 || typeof value.color !== "string"
      || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.color)) return null;
    if (value.opacity !== undefined && (typeof value.opacity !== "number" || !Number.isFinite(value.opacity)
      || value.opacity < 0 || value.opacity > 1)) return null;
    stops.push({ offset: value.offset, color: normalizeColor(value.color), ...(value.opacity !== undefined ? { opacity: value.opacity } : {}) });
  }
  const numeric = (key: string) => input[key] === undefined || (typeof input[key] === "number" && Number.isFinite(input[key] as number));
  if (!numeric("x1") || !numeric("y1") || !numeric("x2") || !numeric("y2") || !numeric("cx") || !numeric("cy") || !numeric("r")) return null;
  if (input.gradientUnits !== undefined && !["userSpaceOnUse", "objectBoundingBox"].includes(input.gradientUnits as string)) return null;
  return {
    id: input.id, name: typeof input.name === "string" ? input.name : input.id, type: input.type, stops,
    ...(input.x1 !== undefined ? { x1: input.x1 as number } : {}), ...(input.y1 !== undefined ? { y1: input.y1 as number } : {}),
    ...(input.x2 !== undefined ? { x2: input.x2 as number } : {}), ...(input.y2 !== undefined ? { y2: input.y2 as number } : {}),
    ...(input.cx !== undefined ? { cx: input.cx as number } : {}), ...(input.cy !== undefined ? { cy: input.cy as number } : {}),
    ...(input.r !== undefined ? { r: input.r as number } : {}),
    ...(input.gradientUnits ? { gradientUnits: input.gradientUnits as DocGradient["gradientUnits"] } : {}),
  };
}

export function createGradient(doc: Doc, draft: GradientDraft): { doc: Doc; gradient: DocGradient } | null {
  let sequence = Math.max(0, doc.seq);
  const used = new Set((doc.gradients ?? []).map((gradient) => gradient.id));
  let id: string;
  do { id = `g${++sequence}`; } while (used.has(id));
  const gradient = normalizeGradient({ ...draft, id, name: draft.name ?? `Gradient ${used.size + 1}` });
  if (!gradient) return null;
  return { doc: { ...doc, seq: sequence, gradients: [...(doc.gradients ?? []), gradient] }, gradient };
}

export function updateGradient(doc: Doc, id: string, patch: Partial<GradientDraft>): Doc {
  const current = (doc.gradients ?? []).find((gradient) => gradient.id === id);
  if (!current) return doc;
  const next = normalizeGradient({ ...current, ...patch, id });
  if (!next) return doc;
  return { ...doc, gradients: (doc.gradients ?? []).map((gradient) => gradient.id === id ? next : gradient) };
}

export function applyGradient(doc: Doc, ids: string[], gradientId: string): Doc {
  if (!ids.length || !(doc.gradients ?? []).some((gradient) => gradient.id === gradientId)) return doc;
  const set = new Set(ids);
  return {
    ...doc,
    layers: doc.layers.map((layer) => layer.paths.some((path) => set.has(path.id)) ? {
      ...layer,
      paths: layer.paths.map((path) => set.has(path.id) ? { ...path, fill: `url(#${gradientId})` } : path),
    } : layer),
  };
}

/* ---------- Phase 2: per-path styles, replace-in-place, isolated editing, draw defaults ---------- */

export interface PathStylePatch {
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number;
  opacity?: number;
  fillRule?: "nonzero" | "evenodd";
  strokeLinecap?: "butt" | "round" | "square";
  strokeLinejoin?: "miter" | "round" | "bevel";
  strokeDasharray?: string | null;
  strokeDashoffset?: number;
  strokeMiterlimit?: number;
  blendMode?: string | null;
}

/** Set per-path style fields (null clears → falls back to layer color). */
export function updatePathStyles(doc: Doc, ids: string[], patch: PathStylePatch): Doc {
  if (!ids.length) return doc;
  const set = new Set(ids);
  return {
    ...doc,
    layers: doc.layers.map((l) => {
      if (!l.paths.some((p) => set.has(p.id))) return l;
      return {
        ...l,
        paths: l.paths.map((p) => {
          if (!set.has(p.id)) return p;
          const np = { ...p };
          if (patch.fill !== undefined) np.fill = patch.fill ?? undefined;
          if (patch.stroke !== undefined) np.stroke = patch.stroke ?? undefined;
          if (patch.strokeWidth !== undefined) np.strokeWidth = patch.strokeWidth;
          if (patch.opacity !== undefined) np.opacity = patch.opacity;
          if (patch.fillRule !== undefined) np.fillRule = patch.fillRule;
          if (patch.strokeLinecap !== undefined) np.strokeLinecap = patch.strokeLinecap;
          if (patch.strokeLinejoin !== undefined) np.strokeLinejoin = patch.strokeLinejoin;
          if (patch.strokeDasharray !== undefined) np.strokeDasharray = patch.strokeDasharray ?? undefined;
          if (patch.strokeDashoffset !== undefined) np.strokeDashoffset = patch.strokeDashoffset;
          if (patch.strokeMiterlimit !== undefined) np.strokeMiterlimit = patch.strokeMiterlimit;
          if (patch.blendMode !== undefined) np.blendMode = patch.blendMode ?? undefined;
          return np;
        }),
      };
    }),
  };
}

/** Replace a path's geometry in place (same id/layer/group/style). */
/** Replace a path's geometry while retaining stable IDs for undo and layer UI. */
export function setTextStyle(doc: Doc, id: string, text: TextStyle): Doc {
  const normalized = normalizeTextStyle(text);
  if (!normalized || !findPath(doc, id)) return doc;
  return {
    ...doc,
    layers: doc.layers.map((layer) => layer.paths.some((path) => path.id === id)
      ? { ...layer, paths: layer.paths.map((path) => path.id === id ? { ...path, text: normalized } : path) }
      : layer),
  };
}

export function updateTextStyle(doc: Doc, id: string, patch: Partial<TextStyle>): Doc {
  const found = findPath(doc, id);
  if (!found?.path.text) return doc;
  const text = normalizeTextStyle({ ...found.path.text, ...patch });
  if (!text) return doc;
  return {
    ...doc,
    layers: doc.layers.map((layer) => layer.paths.some((path) => path.id === id)
      ? { ...layer, paths: layer.paths.map((path) => path.id === id ? { ...path, text } : path) }
      : layer),
  };
}

/** Replace geometry while retaining text metadata. This is the intentional
 *  Typography regeneration path; arbitrary direct edits should use
 *  replacePathD so stale text metadata is detached. */
export function replacePathGeometry(doc: Doc, id: string, d: string): Doc {
  return {
    ...doc,
    layers: doc.layers.map((layer) => layer.paths.some((path) => path.id === id)
      ? { ...layer, paths: layer.paths.map((path) => path.id === id ? { ...path, d, originalD: undefined, transform: undefined } : path) }
      : layer),
  };
}

/** Replace geometry after a direct edit. The outline remains editable, but its
 *  old text metadata is detached because it no longer describes that geometry. */
export function replacePathD(doc: Doc, id: string, d: string): Doc {
  return {
    ...doc,
    layers: doc.layers.map((l) =>
      l.paths.some((p) => p.id === id)
        ? { ...l, paths: l.paths.map((p) => (p.id === id ? { ...p, d, originalD: undefined, transform: undefined, text: undefined } : p)) }
        : l,
    ),
  };
}

/** Move a path to a new layer (appended — top of the target stack;
 *  later in the array paints on top). */
export function movePathToLayer(doc: Doc, id: string, targetLayerId: string): Doc {
  const srcL = doc.layers.find((l) => l.paths.some((p) => p.id === id));
  const dst = doc.layers.find((l) => l.id === targetLayerId);
  if (!srcL || !dst || srcL.id === dst.id) return doc;
  const path = srcL.paths.find((p) => p.id === id)!;
  return {
    ...doc,
    layers: doc.layers.map((l) => {
      if (l.id === srcL.id) return { ...l, paths: l.paths.filter((p) => p.id !== id) };
      if (l.id === dst.id) return { ...l, paths: [...l.paths, path] };
      return l;
    }),
  };
}

/* ---------- Layer management (real document transactions) ---------- */

function nextLayerId(doc: Doc): string {
  const used = new Set(doc.layers.map((layer) => layer.id));
  let n = Math.max(0, doc.seq) + 1;
  while (used.has(`l${n}`)) n++;
  return `l${n}`;
}

export function addLayer(doc: Doc, name = "Layer"): Doc {
  const id = nextLayerId(doc);
  const palette = ["#2F7DF6", "#9C6ADE", "#E05D44", "#2E9D78", "#D18B28"];
  return {
    ...doc,
    seq: doc.seq + 1,
    layers: [...doc.layers, { id, name, color: palette[doc.layers.length % palette.length], visible: true, paths: [] }],
  };
}

export function deleteLayer(doc: Doc, layerId: string): Doc {
  const removed = new Set(doc.layers.find((layer) => layer.id === layerId)?.paths.map((path) => path.id) ?? []);
  if (!removed.size && !doc.layers.some((layer) => layer.id === layerId)) return doc;
  return {
    ...doc,
    layers: doc.layers.filter((layer) => layer.id !== layerId),
    artboards: doc.artboards.map((artboard) => artboard.pathIds
      ? { ...artboard, pathIds: artboard.pathIds.filter((id) => !removed.has(id)) }
      : artboard),
    groupTree: (doc.groupTree ?? []).map((node) => ({ ...node, children: node.children.filter((id) => !removed.has(id)) })),
    masks: (doc.masks ?? []).map((mask) => ({ ...mask, pathIds: mask.pathIds.filter((id) => !removed.has(id)) })),
  };
}

export function duplicateLayer(doc: Doc, layerId: string): Doc {
  const source = doc.layers.find((layer) => layer.id === layerId);
  if (!source) return doc;
  const used = new Set(doc.layers.flatMap((layer) => layer.paths.map((path) => path.id)));
  let sequence = Math.max(0, doc.seq);
  const nextPathId = () => {
    let id: string;
    do { id = `p${++sequence}`; } while (used.has(id));
    used.add(id);
    return id;
  };
  const idMap = new Map<string, string>();
  const paths = source.paths.map((path) => {
    const id = nextPathId();
    idMap.set(path.id, id);
    return { ...structuredClone(path), id, group: null };
  });
  const id = nextLayerId({ ...doc, seq: sequence });
  const newLayer: DocLayer = {
    ...structuredClone(source), id, name: `${source.name || source.color} copy`, paths,
  };
  const sourceIds = new Set(source.paths.map((path) => path.id));
  return {
    ...doc,
    seq: sequence,
    layers: [...doc.layers, newLayer],
    artboards: doc.artboards.map((artboard) => {
      if (!artboard.pathIds || !artboard.pathIds.some((pathId) => sourceIds.has(pathId))) return artboard;
      const additions = [...idMap.values()];
      return { ...artboard, pathIds: [...artboard.pathIds, ...additions] };
    }),
  };
}

/**
 * Isolated editing of a group: return a doc containing ONLY the group's
 * paths editable (visible, unlocked); other layers hidden/locked.
 * Commit back with `commitIsolatedDoc`.
 */
export function buildIsolatedDoc(doc: Doc, groupId: string): Doc {
  if (!(groupId in doc.groups)) return doc;
  const inGroup = (p: DocPath) => p.group === groupId;
  return {
    ...doc,
    layers: doc.layers.map((l) => ({
      ...l,
      visible: l.paths.some(inGroup) && l.visible,
      locked: !l.paths.some(inGroup),
      paths: l.paths.map((p) => (inGroup(p) ? { ...p, visible: true, locked: false } : p)),
    })),
  };
}

/**
 * Take an isolated-edited doc and rebuild the full doc: group paths take
 * their edited geometry/styles; group paths deleted while isolated are
 * removed; everything else keeps its original state.
 */
export function commitIsolatedDoc(origDoc: Doc, groupId: string, edited: Doc): Doc {
  if (!(groupId in origDoc.groups)) return origDoc;
  // Include nested groups as well as paths carrying the direct group ID.
  const groupIds = new Set<string>([groupId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of origDoc.groupTree ?? []) {
      if (node.parentId && groupIds.has(node.parentId) && !groupIds.has(node.id)) { groupIds.add(node.id); changed = true; }
    }
  }
  const inGroup = (path: DocPath) => !!path.group && groupIds.has(path.group);
  const originalIds = new Set(origDoc.layers.flatMap((layer) => layer.paths.map((path) => path.id)));
  const groupLayerIds = new Set(origDoc.layers.filter((layer) => layer.paths.some(inGroup)).map((layer) => layer.id));
  const editedPaths = new Map<string, DocPath>();
  edited.layers.forEach((layer) => layer.paths.forEach((path) => editedPaths.set(path.id, path)));
  const placed = new Set<string>();
  const layers = origDoc.layers.map((layer) => {
    const paths = layer.paths.flatMap((path): DocPath[] => {
      if (!inGroup(path)) return [path]; // isolation never edits other objects
      const ep = editedPaths.get(path.id);
      if (!ep) return []; // explicitly deleted while isolated
      placed.add(path.id);
      return [{ ...structuredClone(ep), group: ep.group ?? groupId }];
    });
    // New paths are accepted only in a layer that was editable in isolation,
    // or explicitly assigned to the isolated group.
    for (const ep of edited.layers.find((candidate) => candidate.id === layer.id)?.paths ?? []) {
      if (originalIds.has(ep.id) || placed.has(ep.id)) continue;
      if (!groupLayerIds.has(layer.id) && !inGroup(ep)) continue;
      placed.add(ep.id);
      paths.push({ ...structuredClone(ep), group: ep.group ?? groupId });
    }
    return { ...layer, paths };
  });
  // If an existing group path was moved to another isolated layer, retain it
  // there rather than dropping it during the commit.
  for (const layer of edited.layers) {
    const target = layers.find((candidate) => candidate.id === layer.id);
    if (!target) continue;
    for (const path of layer.paths) {
      if (!inGroup(path) || originalIds.has(path.id) || placed.has(path.id)) continue;
      target.paths.push(structuredClone(path));
      placed.add(path.id);
    }
  }
  const originalGroupIds = new Set(origDoc.layers.flatMap((layer) => layer.paths).filter(inGroup).map((path) => path.id));
  const groupTree = structuredClone(edited.groupTree ?? origDoc.groupTree ?? []);
  const artboards = structuredClone(origDoc.artboards);
  for (const node of groupTree) node.children = node.children.filter((id) => !originalGroupIds.has(id) || placed.has(id));
  for (const artboard of artboards) {
    if (artboard.pathIds) artboard.pathIds = artboard.pathIds.filter((id) => !originalGroupIds.has(id) || placed.has(id));
  }
  return { ...origDoc, layers, artboards, groups: { ...origDoc.groups, ...edited.groups }, groupTree };
}

export interface DrawStyle {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  opacity: number;
}

export const defaultDrawStyle = (): DrawStyle => ({
  fill: null, stroke: null, strokeWidth: 2, opacity: 1,
});

/** Insert a new path into the first unlocked layer (or the top layer),
 *  with the given style. A layerless (blank) doc gets a default layer so
 *  drawing never silently no-ops. Returns new doc + path id. */
export function insertPath(doc: Doc, d: string, style: DrawStyle): { doc: Doc; id: string } {
  if (!doc.layers.length) {
    doc = {
      ...doc,
      layers: [{ id: `l1-${doc.seq + 1}`, color: "#000000", name: "Layer 1", visible: true, paths: [] }],
      seq: doc.seq + 1,
    };
  }
  const target = doc.layers.find((l) => !l.locked) ?? doc.layers[0];
  const id = `p${doc.seq + 1}`;
  const np: DocPath = { id, d, group: null };
  if (style.fill) np.fill = style.fill;
  if (style.stroke) np.stroke = style.stroke;
  if (style.strokeWidth !== 2) np.strokeWidth = style.strokeWidth;
  if (style.opacity !== 1) np.opacity = style.opacity;
  const artboard = activeArtboard(doc);
  np.artboardIds = [artboard.id];
  return {
    id,
    doc: {
      ...doc,
      layers: doc.layers.map((l) => (l.id === target.id ? { ...l, paths: [...l.paths, np] } : l)),
      artboards: doc.artboards.map((candidate) => candidate.id === artboard.id
        ? { ...candidate, pathIds: [...new Set([...(candidate.pathIds ?? []), id])] }
        : candidate),
      seq: doc.seq + 1,
    },
  };
}
