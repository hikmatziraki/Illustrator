import type { ColorLayer, PathMeta, TraceResult } from "./types";
import { normalizeColor, pathBBox, translatePathD } from "./svg";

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
}

export interface DocLayer {
  id: string;
  color: string; // #RRGGBB — traced docs group paths by color into layers
  name?: string;
  visible: boolean;
  locked?: boolean;
  paths: DocPath[];
}

export interface DocArtboard {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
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
  title: string;
  units: Units;
  /** Trace-space canvas size (the placed image bounds). */
  width: number;
  height: number;
  artboards: DocArtboard[];
  activeArtboardId: string;
  layers: DocLayer[];
  /** groupId -> display name */
  groups: Record<string, string>;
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
  const ab: DocArtboard = { id: `${id}-ab1`, name: "Artboard 1", x: 0, y: 0, w, h };
  return {
    id, title, units, width: w, height: h,
    artboards: [ab], activeArtboardId: ab.id,
    layers: [], groups: {}, workspace: defaultWorkspace(), seq: 0,
  };
}

/** Build (or rebuild) a Doc from a fresh trace. Preserves artboards,
 *  workspace, units and title from `prev` when re-tracing. */
export function docFromResult(
  id: string,
  title: string,
  result: TraceResult,
  prev?: Doc | null,
  units: Units = "px",
): Doc {
  let seq = prev?.seq ?? 0;
  const nid = () => `p${++seq}`;
  const layers: DocLayer[] = result.layers.map((l, li) => ({
    id: `l${li + 1}`,
    color: normalizeColor(l.color),
    name: l.name,
    visible: l.visible,
    locked: l.locked,
    paths: l.paths.map((d) => ({ id: nid(), d, group: null })),
  }));
  const artboards: DocArtboard[] = prev?.artboards?.length
    ? prev.artboards.map((a, i) => (i === 0 ? { ...a, w: result.width, h: result.height, x: 0, y: 0 } : { ...a }))
    : [{ id: `${id}-ab1`, name: "Artboard 1", x: 0, y: 0, w: result.width, h: result.height }];
  const activeArtboardId = prev?.activeArtboardId && artboards.some((a) => a.id === prev.activeArtboardId)
    ? prev.activeArtboardId
    : artboards[0].id;
  return {
    id, title: prev?.title ?? title, units: prev?.units ?? units,
    width: result.width, height: result.height,
    artboards, activeArtboardId,
    layers, groups: {},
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
    layers.push({ color: l.color, name: l.name, visible: l.visible, locked: l.locked, paths: l.paths.map((p) => p.d) });
    pathMeta.push(l.paths.map((p) => ({
      group: p.group, fill: p.fill, stroke: p.stroke, strokeWidth: p.strokeWidth, opacity: p.opacity,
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
  for (const a of doc.artboards) {
    x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y);
    x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h);
  }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/* ---------- cloning ---------- */

export const cloneDoc = (d: Doc): Doc => structuredClone(d);

/* ---------- path ops (all: doc -> new doc, immutable via clone) ---------- */

export function deletePaths(doc: Doc, ids: Set<string>): Doc {
  const out = cloneDoc(doc);
  out.layers = out.layers.flatMap((l) => {
    const kept = l.paths.filter((p) => !ids.has(p.id));
    if (kept.length === 0 && l.paths.some((p) => ids.has(p.id))) return [];
    return [{ ...l, paths: kept }];
  });
  return out;
}

export function movePaths(doc: Doc, ids: Set<string>, dx: number, dy: number): Doc {
  if (!dx && !dy) return doc;
  const out = cloneDoc(doc);
  for (const l of out.layers) {
    if (l.locked) continue;
    for (const p of l.paths) {
      if (ids.has(p.id) && !p.locked) p.d = translatePathD(p.d, dx, dy);
    }
  }
  return out;
}

export function duplicatePaths(doc: Doc, ids: Set<string>): { doc: Doc; newIds: Set<string> } {
  const out = cloneDoc(doc);
  const newIds = new Set<string>();
  for (const l of out.layers) {
    const copies: DocPath[] = [];
    for (const p of l.paths) {
      if (ids.has(p.id)) {
        const c: DocPath = { id: `p${++out.seq}`, d: p.d, group: p.group, fill: p.fill, stroke: p.stroke, strokeWidth: p.strokeWidth, opacity: p.opacity };
        copies.push(c);
        newIds.add(c.id);
      }
    }
    l.paths.push(...copies);
  }
  return { doc: out, newIds };
}

/** Replace paths by splitter output. splitter returns null to keep path.
 *  Returns the new doc, whether anything changed, and old-id -> new-ids. */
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
      if (!pieces || pieces.length === 1) { if (pieces && pieces[0] !== p.d) { p.d = pieces[0]; changed = true; } next.push(p); continue; }
      changed = true;
      const pids: string[] = [];
      for (const d of pieces) {
        const np: DocPath = { id: `p${++out.seq}`, d, group: p.group, locked: p.locked, visible: p.visible, fill: p.fill, stroke: p.stroke, strokeWidth: p.strokeWidth, opacity: p.opacity };
        pids.push(np.id);
        next.push(np);
      }
      piecesOf.set(p.id, pids);
    }
    l.paths = next;
  }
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
  const out = cloneDoc(doc);
  for (const l of out.layers) {
    if (l.locked) continue;
    for (const p of l.paths) {
      if (!ids.has(p.id) || p.locked) continue;
      const b = pathBBox(p.d);
      if (!b) continue;
      let dx = 0, dy = 0;
      if (mode === "left") dx = target.minX - b.minX;
      else if (mode === "right") dx = target.maxX - b.maxX;
      else if (mode === "centerH") dx = (target.minX + target.maxX) / 2 - (b.minX + b.maxX) / 2;
      else if (mode === "top") dy = target.minY - b.minY;
      else if (mode === "bottom") dy = target.maxY - b.maxY;
      else if (mode === "centerV") dy = (target.minY + target.maxY) / 2 - (b.minY + b.maxY) / 2;
      if (dx || dy) p.d = translatePathD(p.d, dx, dy);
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
  const out = cloneDoc(doc);
  let cursor = items[0].b[k2] + gap;
  const byId = new Map(items.map((i) => [i.id, i]));
  for (let i = 1; i < items.length - 1; i++) {
    const it = items[i];
    const delta = axis === "x" ? cursor - it.b.minX : cursor - it.b.minY;
    for (const l of out.layers) {
      const p = l.paths.find((x) => x.id === it.id);
      if (p) p.d = translatePathD(p.d, axis === "x" ? delta : 0, axis === "y" ? delta : 0);
    }
    cursor += (it.b[k2] - it.b[key]) + gap;
  }
  void byId;
  return out;
}

/* ---------- artboards ---------- */

export function addArtboard(doc: Doc, name?: string, w = 800, h = 600): { doc: Doc; id: string } {
  const out = cloneDoc(doc);
  const maxX = out.artboards.reduce((m, a) => Math.max(m, a.x + a.w), out.width);
  const id = `ab${++out.seq}`;
  const ab: DocArtboard = { id, name: name ?? `Artboard ${out.artboards.length + 1}`, x: maxX + 40, y: 0, w, h };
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
  out.artboards.push({ ...src, id: nid, name: `${src.name} copy`, x: maxX + 40 });
  out.activeArtboardId = nid;
  return { doc: out, id: nid };
}

export function deleteArtboard(doc: Doc, id: string): Doc {
  if (doc.artboards.length <= 1) return doc;
  const out = cloneDoc(doc);
  out.artboards = out.artboards.filter((a) => a.id !== id);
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
  return JSON.stringify(doc);
}

export function parseDoc(json: string): Doc | null {
  try {
    const d = JSON.parse(json) as Doc;
    if (!d || !Array.isArray(d.layers) || !Array.isArray(d.artboards) || !d.workspace) return null;
    d.workspace = { ...defaultWorkspace(), ...d.workspace, guides: d.workspace.guides ?? [] };
    d.groups = d.groups ?? {};
    d.seq = d.seq ?? 0;
    return d;
  } catch {
    return null;
  }
}

/* ---------- Phase 2: per-path styles, replace-in-place, isolated editing, draw defaults ---------- */

export interface PathStylePatch {
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number;
  opacity?: number;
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
          return np;
        }),
      };
    }),
  };
}

/** Replace a path's geometry in place (same id/layer/group/style). */
export function replacePathD(doc: Doc, id: string, d: string): Doc {
  return {
    ...doc,
    layers: doc.layers.map((l) =>
      l.paths.some((p) => p.id === id)
        ? { ...l, paths: l.paths.map((p) => (p.id === id ? { ...p, d } : p)) }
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
  const editedPaths = new Map<string, DocPath>();
  edited.layers.forEach((l) => l.paths.forEach((p) => editedPaths.set(p.id, p)));
  const layers = origDoc.layers.map((l) => ({
    ...l,
    paths: l.paths.flatMap((p): DocPath[] => {
      if (p.group !== groupId) return [p];
      const ep = editedPaths.get(p.id);
      if (!ep) return []; // deleted while isolated
      return [{ ...p, d: ep.d, fill: ep.fill, stroke: ep.stroke, strokeWidth: ep.strokeWidth, opacity: ep.opacity }];
    }),
  }));
  return { ...origDoc, layers };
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
  return {
    id,
    doc: {
      ...doc,
      layers: doc.layers.map((l) => (l.id === target.id ? { ...l, paths: [...l.paths, np] } : l)),
      seq: doc.seq + 1,
    },
  };
}
