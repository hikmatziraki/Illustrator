import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, Fragment,
  type CSSProperties,
} from "react";
import type { QueueItem } from "../lib/types";
import { anchorsOf, backgroundPathKeys, normalizeColor, pathBBox, type Pt } from "../lib/svg";
import {
  anchorListAll, anchorsToD, convertAnchorD, ellipseD, freehandD, isSmoothAt, lineD,
  moveAnchorD, moveHandleD, nearestAnchor, nearestSegment, polygonD, rectD,
  splitSegmentD, starD, type Anchor,
} from "../lib/path-edit";
import { activeArtboard, docBounds, unitFactor, type Doc, type DrawStyle, type SourceImagePlacement } from "../lib/doc";
import {
  IMAGE_HANDLES, imageCenter, pointInImage, resizeImagePlacement, rotatedImageHandlePoints,
  rotatePointAround, type ImageHandle,
} from "../lib/image-transform";
import { pathOnArtboard } from "../lib/scene";
import { LogoMark, IconUpload } from "./icons";
import type { Tool } from "./chrome";
import type { Dict } from "../lib/i18n";

export interface ArtboardHandle {
  cancelDrafts: () => void;
  fit: () => void;
  zoomBy: (factor: number) => void;
  zoomTo: (factor: number) => void;
  zoomToPct: (pct: number) => void;
  actual100: () => void;
}

interface Props {
  item: QueueItem | null;
  exportTransparent: boolean;
  removeBackground: boolean;
  onErasePath: (layerIdx: number, pathIdx: number, x: number, y: number) => void;
  selected: Set<string>;
  activeGroup: string | null;
  onSelectPath: (li: number, pi: number, additive: boolean) => void;
  onSelectMany: (keys: string[], additive: boolean) => void;
  onMovePaths: (items: { li: number; pi: number }[], dx: number, dy: number) => void;
  onKnifeStroke: (pts: Pt[]) => void;
  onEnterGroup: (li: number, pi: number) => void;
  onDeleteSel: () => void;
  onRecolorSel: (hex: string) => void;
  onGroupSel: () => void;
  onUngroupSel: () => void;
  onSeparateSel: () => void;
  tool: Tool;
  spaceHeld: boolean;
  outline: boolean;
  showOriginal: boolean;
  t: Dict;
  onBrowse: () => void;
  onSample: () => void;
  onZoomPct: (pct: number) => void;
  doc?: Doc | null;
  artboardBackground?: Doc["artboards"][number]["background"];
  onGuideCreate?: (axis: "x" | "y", pos: number) => void;
  onGuideMove?: (id: string, pos: number) => void;
  onGuideDelete?: (id: string) => void;
  onArtboardSelect?: (id: string) => void;
  onArtboardCreate?: (x: number, y: number, w: number, h: number) => void;
  /** Commit one complete image transform after a canvas gesture. */
  onImagePlacementCommit?: (placement: SourceImagePlacement) => void;
  /* Phase 2: drawing + direct anchor editing */
  onDrawPath: (d: string) => void;
  onReplacePath: (li: number, pi: number, d: string) => void;
  onIsolateSel?: () => void;
  onExitIsolation?: () => void;
  isolatedGroup?: string | null;
  drawStyle: DrawStyle;
  shapeParams: { polygonSides: number; starPoints: number; starInner: number };
  onSimplifySel?: () => void;
  onStraightenSel?: () => void;
}

const CAL = 18; // ruler thickness (px)
type InteractionMode = "pan" | "wipe" | "box" | "lasso" | "knife" | "move" | "guideNew" | "guideMove" | "abNew" | "penDrag" | "pencil" | "shape" | "anchorDrag" | "handleDrag" | "imageMove" | "imageResize" | "imageRotate" | null;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const positive = (value: number | undefined, fallback: number) => Number.isFinite(value) && value! > 0 ? value! : fallback;

function BarBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="vs-touch min-h-[36px] px-3 rounded-full text-sm font-medium whitespace-nowrap flex-none border vs-line vs-panel2"
      onClick={onClick}>{label}</button>
  );
}

const Artboard = forwardRef<ArtboardHandle, Props>(function Artboard(p, ref) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ cw: 800, ch: 600 });
  const [view, setView] = useState<{ cx: number; cy: number; vw: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [wipe, setWipe] = useState(0.5);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mx: number; my: number } | null>(null);
  const mode = useRef<InteractionMode>(null);
  const [modeState, setModeState] = useState<InteractionMode>(null);
  const setInteractionMode = useCallback((next: InteractionMode) => {
    mode.current = next;
    setModeState(next);
  }, []);
  /* Phase 2 draft/editing state */
  const [penAnchors, setPenAnchors] = useState<Anchor[] | null>(null);
  const penDragRef = useRef<{ index: number; start: Pt; moved: boolean; corner: boolean } | null>(null);
  const [pencilPts, setPencilPts] = useState<Pt[] | null>(null);
  const shapeStartRef = useRef<Pt | null>(null);
  const [shapeStart, setShapeStart] = useState<Pt | null>(null);
  const [shapeCur, setShapeCur] = useState<Pt | null>(null);
  const shapeModsRef = useRef<{ shift: boolean; alt: boolean }>({ shift: false, alt: false });
  const [shapeMods, setShapeMods] = useState<{ shift: boolean; alt: boolean }>({ shift: false, alt: false });
  const updateShapeStart = useCallback((point: Pt | null) => {
    shapeStartRef.current = point;
    setShapeStart(point);
  }, []);
  const updateShapeMods = useCallback((mods: { shift: boolean; alt: boolean }) => {
    shapeModsRef.current = mods;
    setShapeMods(mods);
  }, []);
  const [anchorPreview, setAnchorPreview] = useState<{ li: number; pi: number; d: string; index: number } | null>(null);
  const anchorDragRef = useRef<{
    li: number; pi: number; index: number; kind: "anchor" | "in" | "out";
    origD: string; origHandle: Pt; startPt: Pt; moved: boolean;
  } | null>(null);
  const [guidePreview, setGuidePreview] = useState<{ axis: "x" | "y"; pos: number } | null>(null);
  const guideDrag = useRef<{ axis: "x" | "y"; id?: string; from?: number } | null>(null);
  const [abRect, setAbRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [smart, setSmart] = useState<{ x: number[]; y: number[]; pt?: Pt } | null>(null);
  const dragBBox = useRef<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [lassoPts, setLassoPts] = useState<Pt[] | null>(null);
  const [knifePts, setKnifePts] = useState<Pt[] | null>(null);
  const [dragDelta, setDragDelta] = useState<{ dx: number; dy: number; keys: string[] } | null>(null);
  const dragStart = useRef<Pt | null>(null);
  const lastMoveRef = useRef<Pt | null>(null);
  const dragKeys = useRef<string[]>([]);
  const shiftAtDown = useRef(false);
  const [pickColor, setPickColor] = useState("#FF0000");
  const [imagePreview, setImagePreview] = useState<SourceImagePlacement | null>(null);
  const imageDrag = useRef<{
    kind: "move" | "resize" | "rotate";
    handle?: ImageHandle;
    start: Pt;
    original: SourceImagePlacement;
    current: SourceImagePlacement;
    moved: boolean;
  } | null>(null);

  const result = p.item?.result;
  const iw = positive(result?.width ?? p.item?.width, 800);
  const ih = positive(result?.height ?? p.item?.height, 600);
  const sourcePlacement = p.doc?.sourceImage;
  const activeImagePlacement = imagePreview ?? sourcePlacement;
  const imageX = activeImagePlacement?.x ?? 0;
  const imageY = activeImagePlacement?.y ?? 0;
  const imageW = positive(activeImagePlacement?.width, iw);
  const imageH = positive(activeImagePlacement?.height, ih);
  const rasterSourceWidth = sourcePlacement?.sourceWidth ?? result?.sourceWidth ?? iw;
  const rasterSourceHeight = sourcePlacement?.sourceHeight ?? result?.sourceHeight ?? ih;
  const imageCrop = sourcePlacement?.crop ?? { x: 0, y: 0, width: rasterSourceWidth, height: rasterSourceHeight };
  const imageRotation = activeImagePlacement?.rotation ?? 0;
  const imageCenterPoint = activeImagePlacement ? imageCenter(activeImagePlacement) : { x: imageX + imageW / 2, y: imageY + imageH / 2 };
  const imageTransform = imageRotation ? `rotate(${imageRotation} ${imageCenterPoint.x} ${imageCenterPoint.y})` : undefined;
  const imageHandles = activeImagePlacement ? rotatedImageHandlePoints(activeImagePlacement) : null;
  const { cw, ch } = size;
  // ResizeObserver can briefly report a zero-sized container while a mobile
  // sheet opens. Keep the aspect ratio and fit viewport finite in that frame.
  const vhRatio = cw > 0 && ch > 0 ? ch / cw : 1;
  const bnds = p.doc ? docBounds(p.doc) : null;
  const bw = bnds && positive(bnds.w, 0) > 0 ? bnds.w : iw;
  const bh = bnds && positive(bnds.h, 0) > 0 ? bnds.h : ih;
  const bcx = bnds && Number.isFinite(bnds.x) && Number.isFinite(bnds.w) ? bnds.x + bnds.w / 2 : iw / 2;
  const bcy = bnds && Number.isFinite(bnds.y) && Number.isFinite(bnds.h) ? bnds.y + bnds.h / 2 : ih / 2;
  // viewBox width that fits the whole canvas (all artboards) in the container
  const fitVw = positive(Math.max(bw, bh / vhRatio) * 1.04, Math.max(1, bw, bh) * 1.04);
  const effTool: Tool = p.spaceHeld ? "hand" : p.tool;

  const cur = view && Number.isFinite(view.cx) && Number.isFinite(view.cy) && positive(view.vw, 0) > 0
    ? view : { cx: bcx, cy: bcy, vw: fitVw };
  const vh = cur.vw * vhRatio;
  const imageRotateHandle = activeImagePlacement
    ? rotatePointAround({ x: imageCenterPoint.x, y: imageY - 30 * (cur.vw / Math.max(1, cw)) }, imageCenterPoint, imageRotation)
    : null;
  const zoomPct = clamp((fitVw / cur.vw) * 100, 5, 6400);

  const onZoomPct = p.onZoomPct;
  useEffect(() => { onZoomPct(zoomPct); }, [onZoomPct, zoomPct]);

  useEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ cw: el.clientWidth, ch: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const zoomAt = useCallback((newVw: number, ax: number, ay: number) => {
    if (!Number.isFinite(newVw) || newVw <= 0 || !Number.isFinite(ax) || !Number.isFinite(ay)) return;
    setView((v) => {
      const base = v && Number.isFinite(v.cx) && Number.isFinite(v.cy) && positive(v.vw, 0) > 0 ? v : { cx: bcx, cy: bcy, vw: fitVw };
      const vw = clamp(newVw, fitVw / 64, fitVw * 20); // 6400% .. 5%
      const fx = ax / Math.max(1, cw) - 0.5;
      const fy = ay / Math.max(1, ch) - 0.5;
      return {
        vw,
        cx: base.cx + fx * (base.vw - vw),
        cy: base.cy + fy * (base.vw * vhRatio - vw * vhRatio),
      };
    });
  }, [bcx, bcy, fitVw, cw, ch, vhRatio]);

  const apiZoom = useCallback((factor: number) => {
    zoomAt(cur.vw / factor, cw / 2, ch / 2);
  }, [zoomAt, cur.vw, cw, ch]);

  // Wheel zoom (non-passive so we can preventDefault page zoom/scroll)
  useEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!p.item) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0016);
      zoomAt(cur.vw / factor, e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** Precise pointer -> SVG user units (honours preserveAspectRatio meet). */
  const svgPoint = (e: { clientX: number; clientY: number }): Pt => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (svg && ctm) {
      const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      return { x: q.x, y: q.y };
    }
    const pt = local(e);
    return { x: cur.cx - cur.vw / 2 + (pt.x / Math.max(1, cw)) * cur.vw, y: cur.cy - vh / 2 + (pt.y / Math.max(1, ch)) * vh };
  };

  const keyOf = (li: number, pi: number) => `${li}.${pi}`;
  const metaOf = (li: number, pi: number) => p.item?.pathMeta?.[li]?.[pi]?.group ?? null;
  const isLocked = (li: number) => !!result?.layers[li]?.locked;
  const inScope = (li: number, pi: number) => !p.activeGroup || metaOf(li, pi) === p.activeGroup;

  /* ---- Phase 2 helpers ---- */
  const distPt = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

  const finishPen = useCallback((anchors: Anchor[] | null, closed: boolean) => {
    if (anchors && anchors.length >= 2) p.onDrawPath(anchorsToD(anchors, closed));
    setPenAnchors(null);
    penDragRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.onDrawPath]);

  const cancelDrafts = useCallback(() => {
    setPenAnchors(null); setPencilPts(null); setShapeCur(null);
    penDragRef.current = null; updateShapeStart(null);
    imageDrag.current = null; setImagePreview(null);
    if (mode.current === "penDrag" || mode.current === "pencil" || mode.current === "shape"
      || mode.current === "imageMove" || mode.current === "imageResize" || mode.current === "imageRotate") setInteractionMode(null);
  }, [setInteractionMode, updateShapeStart]);

  useImperativeHandle(ref, () => ({
    cancelDrafts,
    fit: () => setView(null),
    zoomBy: (f: number) => apiZoom(f),
    zoomTo: (f: number) => zoomAt(fitVw / Math.max(0.01, f), cw / 2, ch / 2),
    zoomToPct: (pct: number) => zoomAt(fitVw / (clamp(pct, 5, 6400) / 100), cw / 2, ch / 2),
    actual100: () => zoomAt(fitVw, cw / 2, ch / 2),
  }), [cancelDrafts, apiZoom, zoomAt, fitVw, cw, ch]);

  // Enter/Escape finish/cancel pen.
  useEffect(() => {
    if (!penAnchors && !pencilPts) return;
    const h = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt?.closest?.("input, textarea, select")) return;
      if (e.key === "Enter" && penAnchors) { e.preventDefault(); e.stopPropagation(); finishPen(penAnchors, false); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelDrafts(); }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [penAnchors, pencilPts]);

  /** Shape path `d` from start/current + modifier constraints. */
  const shapeDFor = (start: Pt, curPt: Pt, shift: boolean, alt: boolean): string | null => {
    const tool = effTool;
    if (tool === "line") {
      let end = { ...curPt };
      if (shift) {
        const dx = end.x - start.x, dy = end.y - start.y;
        const len = Math.hypot(dx, dy);
        if (len > 0) {
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          end = { x: start.x + Math.cos(ang) * len, y: start.y + Math.sin(ang) * len };
        }
      }
      if (distPt(start, end) < 2) return null;
      return lineD(start, end);
    }
    const x0 = start.x, y0 = start.y;
    let x1 = curPt.x, y1 = curPt.y;
    if (alt) { x1 = 2 * x0 - x1; y1 = 2 * y0 - y1; }
    let w = x1 - x0, h = y1 - y0;
    if (shift) {
      const m = Math.max(Math.abs(w), Math.abs(h));
      w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m;
      x1 = x0 + w; y1 = y0 + h;
    }
    const bx = Math.min(x0, x1), by = Math.min(y0, y1);
    const bw2 = Math.abs(x1 - x0), bh2 = Math.abs(y1 - y0);
    if (bw2 < 3 || bh2 < 3) return null;
    const cx = bx + bw2 / 2, cy = by + bh2 / 2;
    if (tool === "rect") return rectD(bx, by, bw2, bh2, 0);
    if (tool === "ellipse") return ellipseD(cx, cy, bw2 / 2, bh2 / 2);
    if (tool === "polygon") return polygonD(cx, cy, Math.min(bw2, bh2) / 2, p.shapeParams.polygonSides);
    if (tool === "star") return starD(cx, cy, Math.min(bw2, bh2) / 2, p.shapeParams.starPoints, p.shapeParams.starInner / 100);
    return null;
  };

  // Paths hidden by the transparent-export filter (true background only;
  // enclosed white islands stay visible when keepWhite is on). Indices into
  // result.layers are preserved everywhere — paths are skipped, not removed.
  const bgHidden = useMemo(() => {
    const hidden = p.exportTransparent && result ? backgroundPathKeys(result.layers, result.width, result.height) : new Set<string>();
    result?.layers.forEach((layer, li) => layer.paths.forEach((_, pi) => {
      if (p.item?.pathMeta?.[li]?.[pi]?.visible === false) hidden.add(keyOf(li, pi));
    }));
    if (p.doc) {
      const artboard = activeArtboard(p.doc);
      p.doc.layers.forEach((layer, li) => layer.paths.forEach((path, pi) => {
        if (!pathOnArtboard(p.doc!, path, artboard)) hidden.add(keyOf(li, pi));
      }));
    }
    return hidden;
  }, [result, p.exportTransparent, p.item?.pathMeta, p.doc]);

  const hitCache = useMemo(() => {
    const map = new Map<string, { bbox: ReturnType<typeof pathBBox>; anchors: Pt[] }>();
    if (!result) return map;
    result.layers.forEach((l, li) => {
      if (!l.visible || l.locked) return;
      l.paths.forEach((d, pi) => {
        if (bgHidden.has(keyOf(li, pi))) return;
        map.set(keyOf(li, pi), { bbox: pathBBox(d), anchors: anchorsOf(d) });
      });
    });
    return map;
  }, [result, bgHidden]);

  const polyHit = useCallback((poly: Pt[], pick: (bbox: NonNullable<ReturnType<typeof pathBBox>>, anchors: Pt[]) => boolean) => {
    const keys: string[] = [];
    hitCache.forEach((entry, key) => {
      if (!entry.bbox) return;
      const [li, pi] = key.split(".").map(Number);
      if (!inScope(li, pi)) return;
      if (pick(entry.bbox, entry.anchors)) keys.push(key);
    });
    return keys;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hitCache, p.activeGroup, p.item?.pathMeta]);

  const pointInPoly = (poly: Pt[], x: number, y: number) => {
    let ins = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = [poly[i].x, poly[i].y], [xj, yj] = [poly[j].x, poly[j].y];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  };

  const onDown = (e: React.PointerEvent) => {
    if (!p.item) return;
    if ((e.target as Element).closest?.("[data-vs-ui]")) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const pt = local(e);
    pointers.current.set(e.pointerId, pt);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      imageDrag.current = null; setImagePreview(null);
      setInteractionMode(null);
      return;
    }
    // Image transform gestures are deliberately separate from vector path
    // selection. The Image tool gives touch users a stable target even when
    // a dense traced path sits above the raster preview.
    if (effTool === "image" && activeImagePlacement && sourcePlacement) {
      const sp = svgPoint(e);
      const tolerance = 13 * (cur.vw / Math.max(1, cw));
      const target = e.target as Element;
      const handleAttribute = target.closest?.("[data-image-handle]")?.getAttribute("data-image-handle");
      const rotateHit = imageRotateHandle && distPt(sp, imageRotateHandle) <= tolerance;
      let handle: ImageHandle | undefined;
      if (handleAttribute && IMAGE_HANDLES.some((candidate) => candidate === handleAttribute)) handle = handleAttribute as ImageHandle;
      if (!handle && !rotateHit && imageHandles) {
        for (let i = IMAGE_HANDLES.length - 1; i >= 0; i--) {
          const candidate = IMAGE_HANDLES[i];
          const point = imageHandles[candidate];
          if (point && distPt(sp, point) <= tolerance) { handle = candidate; break; }
        }
      }
      if (rotateHit || (!handle && target.closest?.("[data-image-rotate]"))) {
        imageDrag.current = { kind: "rotate", start: sp, original: sourcePlacement, current: activeImagePlacement, moved: false };
        setInteractionMode("imageRotate"); setDragging(true);
        return;
      }
      if (handle) {
        imageDrag.current = { kind: "resize", handle, start: sp, original: sourcePlacement, current: activeImagePlacement, moved: false };
        setInteractionMode("imageResize"); setDragging(true);
        return;
      }
      if (pointInImage(activeImagePlacement, sp) || target.closest?.("[data-image-hit]")) {
        imageDrag.current = { kind: "move", start: sp, original: sourcePlacement, current: activeImagePlacement, moved: false };
        setInteractionMode("imageMove"); setDragging(true);
        return;
      }
    }
    // Divider grab (before/after wipe)
    if (p.showOriginal && result) {
      const sx = ((imageX + wipe * imageW - (cur.cx - cur.vw / 2)) / cur.vw) * cw;
      if (Math.abs(pt.x - sx) < 18) { setInteractionMode("wipe"); setDragging(true); return; }
    }
    const ws = p.doc?.workspace;
    const docPerPx = cur.vw / Math.max(1, cw);
    if (effTool === "select" && ws?.rulers && p.onGuideCreate && pointers.current.size === 1) {
      if (pt.y < CAL && pt.x >= CAL) {
        const sp = svgPoint(e);
        guideDrag.current = { axis: "x" };
        setGuidePreview({ axis: "x", pos: sp.x });
        setInteractionMode("guideNew"); setDragging(true);
        return;
      }
      if (pt.x < CAL && pt.y >= CAL) {
        const sp = svgPoint(e);
        guideDrag.current = { axis: "y" };
        setGuidePreview({ axis: "y", pos: sp.y });
        setInteractionMode("guideNew"); setDragging(true);
        return;
      }
    }
    if (effTool === "select" && ws && !ws.guidesLocked && (p.onGuideMove || p.onGuideDelete)) {
      const sp = svgPoint(e);
      const th = 8 * docPerPx;
      const g = ws.guides.find((gg) => (gg.axis === "x" ? Math.abs(sp.x - gg.pos) <= th : Math.abs(sp.y - gg.pos) <= th));
      if (g) {
        guideDrag.current = { axis: g.axis, id: g.id, from: g.pos };
        setGuidePreview({ axis: g.axis, pos: g.pos });
        setInteractionMode("guideMove"); setDragging(true);
        return;
      }
    }
    if (effTool === "artboard" && p.doc) {
      const sp = svgPoint(e);
      const hitAb = [...p.doc.artboards].reverse().find((a) => sp.x >= a.x && sp.x <= a.x + a.w && sp.y >= a.y && sp.y <= a.y + a.h);
      if (hitAb) {
        p.onArtboardSelect?.(hitAb.id);
        pointers.current.delete(e.pointerId);
        return;
      }
      setAbRect({ x0: sp.x, y0: sp.y, x1: sp.x, y1: sp.y });
      setInteractionMode("abNew"); setDragging(true);
      return;
    }
    if (effTool === "eraser") {
      const pth = (e.target as Element).closest?.("path[data-layer]");
      if (pth) {
        const li = Number(pth.getAttribute("data-layer")), pi = Number(pth.getAttribute("data-pi"));
        if (!isLocked(li)) {
          const sp = svgPoint(e);
          p.onErasePath(li, pi, sp.x, sp.y);
        }
        pointers.current.delete(e.pointerId);
        return;
      }
    }
    if (effTool === "knife") {
      setKnifePts([svgPoint(e)]);
      setInteractionMode("knife"); setDragging(true);
      return;
    }
    if (effTool === "lasso") {
      setLassoPts([svgPoint(e)]);
      shiftAtDown.current = e.shiftKey;
      setInteractionMode("lasso"); setDragging(true);
      return;
    }
    /* ---- Phase 2 drawing tools ---- */
    if ((effTool === "pen" || effTool === "pencil" || effTool === "rect" || effTool === "ellipse" ||
         effTool === "polygon" || effTool === "star" || effTool === "line") && p.doc) {
      const sp = svgPoint(e);
      if (effTool === "pen") {
        const curA = penAnchors;
        if (e.altKey && curA && curA.length) {
          // Alt-click: convert the last anchor to a corner point.
          setPenAnchors(curA.map((a, i) => (i === curA.length - 1 ? { p: a.p } : a)));
          pointers.current.delete(e.pointerId);
          return;
        }
        if (curA && curA.length >= 2 && distPt(sp, curA[0].p) <= 7 * docPerPx) {
          finishPen(curA, true);
          pointers.current.delete(e.pointerId);
          return;
        }
        const next = curA ? [...curA, { p: sp }] : [{ p: sp }];
        setPenAnchors(next);
        penDragRef.current = { index: next.length - 1, start: sp, moved: false, corner: false };
        setInteractionMode("penDrag"); setDragging(true);
        return;
      }
      if (effTool === "pencil") {
        setPencilPts([sp]);
        setInteractionMode("pencil"); setDragging(true);
        return;
      }
      updateShapeStart(sp);
      updateShapeMods({ shift: e.shiftKey, alt: e.altKey });
      setShapeCur(sp);
      setInteractionMode("shape"); setDragging(true);
      return;
    }
    /* ---- Phase 2 direct selection (anchors/handles/segments) ---- */
    if (effTool === "direct" && result) {
      const sp = svgPoint(e);
      const tol = 7 * docPerPx;
      let handled = false;
      outer: for (let li = result.layers.length - 1; li >= 0; li--) {
        const layer = result.layers[li];
        if (!layer.visible || layer.locked) continue;
        for (let pi = layer.paths.length - 1; pi >= 0; pi--) {
          if (bgHidden.has(keyOf(li, pi)) || !inScope(li, pi)) continue;
          const d = layer.paths[pi];
          const anchors = anchorListAll(d);
          // Closest handle hit (if any) vs closest anchor hit: the nearer
          // wins; with Alt held the anchor always wins (toggle smooth/corner).
          let bestHandle: { ai: number; kind: "in" | "out"; dist: number } | null = null;
          for (let ai = 0; ai < anchors.length; ai++) {
            const a = anchors[ai];
            if (a.out) { const dd = distPt(sp, a.out); if (dd <= tol && (!bestHandle || dd < bestHandle.dist)) bestHandle = { ai, kind: "out", dist: dd }; }
            if (a.in) { const dd = distPt(sp, a.in); if (dd <= tol && (!bestHandle || dd < bestHandle.dist)) bestHandle = { ai, kind: "in", dist: dd }; }
          }
          const ai = nearestAnchor(d, sp, tol);
          const aiDist = ai >= 0 ? distPt(sp, anchors[ai].p) : Infinity;
          if (ai >= 0 && (e.altKey || !bestHandle || aiDist <= bestHandle.dist)) {
            if (e.altKey) {
              p.onReplacePath(li, pi, convertAnchorD(d, ai, !isSmoothAt(d, ai)));
              pointers.current.delete(e.pointerId);
              return;
            }
            anchorDragRef.current = { li, pi, index: ai, kind: "anchor", origD: d, origHandle: { ...anchors[ai].p }, startPt: sp, moved: false };
            handled = true; break outer;
          }
          if (bestHandle) {
            const a = anchors[bestHandle.ai];
            anchorDragRef.current = { li, pi, index: bestHandle.ai, kind: bestHandle.kind, origD: d, origHandle: { ...(bestHandle.kind === "out" ? a.out! : a.in!) }, startPt: sp, moved: false };
            handled = true; break outer;
          }
          const seg = nearestSegment(d, sp);
          if (seg && seg.dist <= tol) {
            p.onReplacePath(li, pi, splitSegmentD(d, seg.seg, Math.max(0.02, Math.min(0.98, seg.t))));
            pointers.current.delete(e.pointerId);
            return;
          }
        }
      }
      if (handled) {
        const ad = anchorDragRef.current!;
        setAnchorPreview({ li: ad.li, pi: ad.pi, d: ad.origD, index: ad.index });
        setInteractionMode(ad.kind === "anchor" ? "anchorDrag" : "handleDrag");
        setDragging(true);
      }
      return;
    }
    if (effTool === "select") {
      const pth = (e.target as Element).closest?.("path[data-layer]");
      if (pth) {
        const li = Number(pth.getAttribute("data-layer")), pi = Number(pth.getAttribute("data-pi"));
        if (!isLocked(li) && inScope(li, pi)) {
          p.onSelectPath(li, pi, e.shiftKey);
          const key = keyOf(li, pi);
          let keys: string[];
          if (e.shiftKey) {
            const curSel = new Set(p.selected);
            if (curSel.has(key)) curSel.delete(key); else curSel.add(key);
            keys = [...curSel];
          } else {
            keys = p.selected.has(key) && p.selected.size > 0 ? [...p.selected] : [key];
          }
          dragKeys.current = keys;
          dragStart.current = svgPoint(e);
          {
            const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
            keys.forEach((k) => { const en = hitCache.get(k); if (en?.bbox) { bb.minX = Math.min(bb.minX, en.bbox.minX); bb.minY = Math.min(bb.minY, en.bbox.minY); bb.maxX = Math.max(bb.maxX, en.bbox.maxX); bb.maxY = Math.max(bb.maxY, en.bbox.maxY); } });
            dragBBox.current = Number.isFinite(bb.minX) ? bb : null;
          }
          setDragDelta(null);
          setInteractionMode("move"); setDragging(true);
          return;
        }
      } else if (e.pointerType === "mouse") {
        const sp = svgPoint(e);
        setBox({ x0: sp.x, y0: sp.y, x1: sp.x, y1: sp.y });
        shiftAtDown.current = e.shiftKey;
        setInteractionMode("box"); setDragging(true);
        return;
      }
    }
    if (effTool === "zoom" && e.pointerType === "mouse") {
      zoomAt(cur.vw * (e.shiftKey ? 1.7 : 1 / 1.7), pt.x, pt.y);
      pointers.current.delete(e.pointerId);
      return;
    }
    setInteractionMode("pan"); setDragging(true);
  };

  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) && mode.current !== "wipe") return;
    const pt = local(e);
    if (pointers.current.size === 2 && pinch.current) {
      pointers.current.set(e.pointerId, pt);
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const previous = pinch.current;
      // The midpoint carries two-finger panning, while the distance carries
      // pinch zoom. Keep the document point under the previous midpoint fixed
      // as the fingers move, so panning and zooming compose without jumps.
      const ratio = previous.dist > 0 && dist > 0 ? previous.dist / dist : 1;
      setView((v) => {
        const base = v && Number.isFinite(v.cx) && Number.isFinite(v.cy) && positive(v.vw, 0) > 0
          ? v : { cx: bcx, cy: bcy, vw: fitVw };
        const vw = clamp(base.vw * ratio, fitVw / 64, fitVw * 20);
        const oldFx = previous.mx / Math.max(1, cw) - 0.5;
        const oldFy = previous.my / Math.max(1, ch) - 0.5;
        const fx = mx / Math.max(1, cw) - 0.5;
        const fy = my / Math.max(1, ch) - 0.5;
        return {
          vw,
          cx: base.cx + oldFx * base.vw - fx * vw,
          cy: base.cy + oldFy * base.vw * vhRatio - fy * vw * vhRatio,
        };
      });
      pinch.current = { dist, mx, my };
      return;
    }
    pointers.current.set(e.pointerId, pt);
    if ((mode.current === "imageMove" || mode.current === "imageResize" || mode.current === "imageRotate") && imageDrag.current) {
      const drag = imageDrag.current;
      const sp = svgPoint(e);
      let next: SourceImagePlacement;
      if (drag.kind === "move") {
        next = { ...drag.original, x: drag.original.x + sp.x - drag.start.x, y: drag.original.y + sp.y - drag.start.y, mode: "custom" };
      } else if (drag.kind === "resize" && drag.handle) {
        const locked = drag.original.proportional ?? true;
        next = resizeImagePlacement(drag.original, drag.handle, sp, e.altKey ? !locked : locked);
      } else {
        const center = imageCenter(drag.original);
        const startAngle = Math.atan2(drag.start.y - center.y, drag.start.x - center.x);
        const angle = Math.atan2(sp.y - center.y, sp.x - center.x);
        let degrees = (drag.original.rotation ?? 0) + (angle - startAngle) * 180 / Math.PI;
        if (e.shiftKey) degrees = Math.round(degrees / 15) * 15;
        next = { ...drag.original, rotation: Math.round(degrees * 1000) / 1000, mode: "custom" };
      }
      const cropWidth = drag.original.crop?.width ?? drag.original.sourceWidth;
      next.scale = next.width / cropWidth;
      drag.current = next;
      drag.moved = drag.moved || distPt(sp, drag.start) > 0.01;
      setImagePreview(next);
      return;
    }
    if (mode.current === "wipe" && result) {
      const svgX = cur.cx - cur.vw / 2 + (pt.x / cw) * cur.vw;
      setWipe(clamp((svgX - imageX) / imageW, 0.02, 0.98));
      return;
    }
    if (mode.current === "guideNew" || mode.current === "guideMove") {
      const axis = guideDrag.current?.axis ?? guidePreview?.axis ?? "x";
      const sp = svgPoint(e);
      setGuidePreview({ axis, pos: axis === "x" ? sp.x : sp.y });
      return;
    }
    if (mode.current === "abNew") {
      const now = svgPoint(e);
      setAbRect((r) => (r ? { ...r, x1: now.x, y1: now.y } : r));
      return;
    }
    if (mode.current === "move" && dragStart.current) {
      const now = svgPoint(e);
      let dx = now.x - dragStart.current.x;
      let dy = now.y - dragStart.current.y;
      const ws = p.doc?.workspace;
      const bb = dragBBox.current;
      if (bb && ws) {
        const th = 7 * (cur.vw / Math.max(1, cw)); // ~7 screen px in doc units
        if (ws.snapGrid && ws.gridSpacing > 0) {
          const g = ws.gridSpacing;
          dx = Math.round((bb.minX + dx) / g) * g - bb.minX;
          dy = Math.round((bb.minY + dy) / g) * g - bb.minY;
        }
        const notes: { x: number[]; y: number[]; pt?: Pt } = { x: [], y: [] };
        if (ws.smartGuides) {
          const selSet = new Set(dragKeys.current);
          let bestX: { d: number; at: number } | null = null;
          let bestY: { d: number; at: number } | null = null;
          const considerX = (at: number) => {
            for (const edge of [bb.minX + dx, (bb.minX + bb.maxX) / 2 + dx, bb.maxX + dx]) {
              const d = at - edge;
              if (Math.abs(d) <= th && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at };
            }
          };
          const considerY = (at: number) => {
            for (const edge of [bb.minY + dy, (bb.minY + bb.maxY) / 2 + dy, bb.maxY + dy]) {
              const d = at - edge;
              if (Math.abs(d) <= th && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at };
            }
          };
          hitCache.forEach((en, k) => {
            if (selSet.has(k) || !en.bbox) return;
            considerX(en.bbox.minX); considerX((en.bbox.minX + en.bbox.maxX) / 2); considerX(en.bbox.maxX);
            considerY(en.bbox.minY); considerY((en.bbox.minY + en.bbox.maxY) / 2); considerY(en.bbox.maxY);
          });
          (p.doc?.artboards ?? []).forEach((a) => {
            considerX(a.x); considerX(a.x + a.w / 2); considerX(a.x + a.w);
            considerY(a.y); considerY(a.y + a.h / 2); considerY(a.y + a.h);
          });
          if (bestX) { dx += (bestX as { d: number }).d; notes.x.push((bestX as { at: number }).at); }
          if (bestY) { dy += (bestY as { d: number }).d; notes.y.push((bestY as { at: number }).at); }
        }
        if (ws.snapPoint) {
          const selSet = new Set(dragKeys.current);
          const mine: Pt[] = [];
          dragKeys.current.forEach((k) => { const en = hitCache.get(k); if (en) for (const a of en.anchors) { if (mine.length < 400) mine.push(a); } });
          let best: { ddx: number; ddy: number; at: Pt; dist: number } | null = null;
          let checked = 0;
          hitCache.forEach((en, k) => {
            if (selSet.has(k)) return;
            for (const a of en.anchors) {
              if (++checked > 8000) return;
              for (const m of mine) {
                const ddx = a.x - (m.x + dx), ddy = a.y - (m.y + dy);
                const dist = Math.hypot(ddx, ddy);
                if (dist <= th && (!best || dist < best.dist)) best = { ddx, ddy, at: a, dist };
              }
            }
          });
          if (best) {
            const b = best as { ddx: number; ddy: number; at: Pt };
            dx += b.ddx; dy += b.ddy; notes.pt = b.at;
          }
        }
        setSmart(notes.x.length || notes.y.length || notes.pt ? notes : null);
      }
      setDragDelta({ dx, dy, keys: dragKeys.current });
      return;
    }
    if (mode.current === "box") {
      const now = svgPoint(e);
      setBox((b) => (b ? { ...b, x1: now.x, y1: now.y } : b));
      return;
    }
    if (mode.current === "lasso") {
      const now = svgPoint(e);
      setLassoPts((prev) => (prev ? [...prev, now] : [now]));
      return;
    }
    if (mode.current === "knife") {
      const now = svgPoint(e);
      setKnifePts((prev) => (prev ? [...prev, now] : [now]));
      return;
    }
    /* ---- Phase 2 move handling ---- */
    if (mode.current === "penDrag" && penDragRef.current) {
      const now = svgPoint(e);
      const dr = penDragRef.current;
      if (!dr.moved && distPt(now, dr.start) > 3 * (cur.vw / Math.max(1, cw))) dr.moved = true;
      if (dr.moved) {
        setPenAnchors((prev) => {
          if (!prev) return prev;
          return prev.map((a, i) => {
            if (i !== dr.index) return a;
            const na: Anchor = { p: a.p, out: { ...now } };
            if (!dr.corner) na.in = { x: 2 * a.p.x - now.x, y: 2 * a.p.y - now.y };
            return na;
          });
        });
      }
      return;
    }
    if (mode.current === "pencil") {
      const now = svgPoint(e);
      const minStep = 1.5 * (cur.vw / Math.max(1, cw));
      setPencilPts((prev) => {
        if (!prev) return [now];
        const last = prev[prev.length - 1];
        return distPt(now, last) >= minStep ? [...prev, now] : prev;
      });
      return;
    }
    if (mode.current === "shape") {
      updateShapeMods({ shift: e.shiftKey, alt: e.altKey });
      setShapeCur(svgPoint(e));
      return;
    }
    if ((mode.current === "anchorDrag" || mode.current === "handleDrag") && anchorDragRef.current) {
      const now = svgPoint(e);
      const ad = anchorDragRef.current;
      const dx = now.x - ad.startPt.x, dy = now.y - ad.startPt.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.05) ad.moved = true;
      let d = ad.origD;
      if (ad.kind === "anchor") {
        d = moveAnchorD(ad.origD, ad.index, dx, dy);
      } else {
        const target: Pt = { x: ad.origHandle.x + dx, y: ad.origHandle.y + dy };
        d = moveHandleD(ad.origD, ad.index, ad.kind, target);
        if (!e.altKey) {
          const anchors = anchorListAll(ad.origD);
          const a = anchors[ad.index];
          const other: "in" | "out" = ad.kind === "in" ? "out" : "in";
          if (a && a[other]) {
            // Symmetric (smooth) drag: mirror the opposite handle through the anchor.
            d = moveHandleD(d, ad.index, other, {
              x: 2 * a.p.x - target.x,
              y: 2 * a.p.y - target.y,
            });
          }
        }
      }
      setAnchorPreview({ li: ad.li, pi: ad.pi, d, index: ad.index });
      return;
    }
    if (mode.current === "pan") {
      const prev = lastMoveRef.current;
      if (prev) {
        const dx = (pt.x - prev.x) * (cur.vw / cw);
        const dy = (pt.y - prev.y) * (vh / ch);
        setView({ cx: cur.cx - dx, cy: cur.cy - dy, vw: cur.vw });
      }
      lastMoveRef.current = pt;
    }
  };

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) {
      if ((mode.current === "imageMove" || mode.current === "imageResize" || mode.current === "imageRotate") && imageDrag.current) {
        const drag = imageDrag.current;
        if (drag.moved) p.onImagePlacementCommit?.(drag.current);
        imageDrag.current = null;
        setImagePreview(null);
      }
      if (mode.current === "move" && dragDelta && dragStart.current) {
        const { dx, dy, keys } = dragDelta;
        if (Math.abs(dx) + Math.abs(dy) > 0.5 && keys.length) {
          p.onMovePaths(keys.map((k) => { const [li, pi] = k.split(".").map(Number); return { li, pi }; }), dx, dy);
        }
      }
      if (mode.current === "box" && box) {
        const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1);
        const y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
        const keys = polyHit([], (bbox) => bbox.maxX >= x0 && bbox.minX <= x1 && bbox.maxY >= y0 && bbox.minY <= y1);
        p.onSelectMany(keys, shiftAtDown.current);
      }
      if (mode.current === "lasso" && lassoPts && lassoPts.length >= 3) {
        const xs = lassoPts.map((q) => q.x), ys = lassoPts.map((q) => q.y);
        const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
        const keys = polyHit(lassoPts, (bbox, anchors) => {
          if (bbox.maxX < bx0 || bbox.minX > bx1 || bbox.maxY < by0 || bbox.minY > by1) return false;
          const cx = (bbox.minX + bbox.maxX) / 2, cy = (bbox.minY + bbox.maxY) / 2;
          if (pointInPoly(lassoPts, cx, cy)) return true;
          return anchors.some((a) => pointInPoly(lassoPts, a.x, a.y));
        });
        p.onSelectMany(keys, shiftAtDown.current);
      }
      if (mode.current === "knife" && knifePts && knifePts.length >= 2) {
        p.onKnifeStroke(knifePts);
      }
      /* ---- Phase 2 commits ---- */
      if (mode.current === "penDrag") {
        penDragRef.current = null;
      }
      if (mode.current === "pencil" && pencilPts && pencilPts.length >= 2) {
        const tol = 2 * (cur.vw / Math.max(1, cw));
        const d = freehandD(pencilPts, Math.max(0.8, tol));
        if (d) p.onDrawPath(d);
        setPencilPts(null);
      }
      if (mode.current === "shape" && shapeStartRef.current && shapeCur) {
        const d = shapeDFor(shapeStartRef.current, shapeCur, shapeModsRef.current.shift, shapeModsRef.current.alt);
        if (d) p.onDrawPath(d);
        updateShapeStart(null);
        setShapeCur(null);
      }
      if ((mode.current === "anchorDrag" || mode.current === "handleDrag") && anchorDragRef.current && anchorPreview) {
        const ad = anchorDragRef.current;
        if (ad.moved && anchorPreview.d !== ad.origD) p.onReplacePath(ad.li, ad.pi, anchorPreview.d);
        anchorDragRef.current = null;
        setAnchorPreview(null);
      }
      if (mode.current === "guideNew" && guidePreview) p.onGuideCreate?.(guidePreview.axis, guidePreview.pos);
      if (mode.current === "guideMove" && guidePreview && guideDrag.current?.id && guideDrag.current.from !== undefined && Math.abs(guidePreview.pos - guideDrag.current.from) > 0.01) {
        p.onGuideMove?.(guideDrag.current.id, guidePreview.pos);
      }
      if (mode.current === "abNew" && abRect) {
        const ax0 = Math.min(abRect.x0, abRect.x1), ay0 = Math.min(abRect.y0, abRect.y1);
        const aw = Math.abs(abRect.x1 - abRect.x0), ah = Math.abs(abRect.y1 - abRect.y0);
        if (aw > 10 && ah > 10) p.onArtboardCreate?.(ax0, ay0, aw, ah);
      }
      setInteractionMode(null); setDragging(false);
      setBox(null); setLassoPts(null); setKnifePts(null); setDragDelta(null);
      setPencilPts(null); setShapeCur(null); setAnchorPreview(null); updateShapeStart(null); anchorDragRef.current = null;
      setGuidePreview(null); setAbRect(null); setSmart(null);
      guideDrag.current = null; dragBBox.current = null;
      imageDrag.current = null; setImagePreview(null);
      dragStart.current = null; dragKeys.current = [];
      lastMoveRef.current = null;
    }
  };

  const anchorPts = useMemo(() => {
    if (!p.outline || !result) return [];
    const all: { x: number; y: number }[] = [];
    for (const l of result.layers) {
      if (!l.visible || l.color === "#FFFFFF") continue;
      for (const d of l.paths) for (const a of anchorsOf(d)) all.push(a);
    }
    if (all.length <= 15000) return all;
    const step = Math.ceil(all.length / 15000);
    return all.filter((_, i) => i % step === 0);
  }, [p.outline, result]);

  const wsNow = p.doc?.workspace;
  const gridG = wsNow && wsNow.gridSpacing > 0 ? wsNow.gridSpacing : 50;
  const gridVisible = !!wsNow?.gridShow && gridG * (cw / Math.max(1, cur.vw)) >= 5;
  const lineTop = bnds ? bnds.y - bh * 0.05 : -ih * 0.06;
  const lineBot = bnds ? bnds.y + bh * 1.05 : ih * 1.06;
  const lineLeft = bnds ? bnds.x - bw * 0.05 : -iw * 0.06;
  const lineRight = bnds ? bnds.x + bw * 1.05 : iw * 1.06;
  const rulerTicks = (lo: number, hi: number, ppd: number) => {
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isFinite(ppd) || ppd <= 0 || hi < lo) return [];
    const steps = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    const step = steps.find((v) => v * ppd >= 56) ?? 20000;
    const out: number[] = [];
    let v = Math.ceil(lo / step) * step;
    while (v <= hi && out.length < 220) {
      if (Number.isFinite(v)) out.push(v);
      const next = v + step;
      if (!Number.isFinite(next) || next <= v) break;
      v = next;
    }
    return out;
  };
  const tX = rulerTicks(cur.cx - cur.vw / 2, cur.cx + cur.vw / 2, cw / cur.vw);
  const tY = rulerTicks(cur.cy - vh / 2, cur.cy + vh / 2, ch / Math.max(1, vh));
  const unitShort = (v: number) => {
    const u = p.doc?.units ?? "px";
    const n = v / unitFactor(u);
    return `${Number.isInteger(n) ? n : n.toFixed(1)}${u}`;
  };

  const cursor = dragging && modeState !== "move" && modeState !== "box" && modeState !== "lasso" && modeState !== "knife" && modeState !== "pencil" && modeState !== "shape" && modeState !== "penDrag" && modeState !== "anchorDrag" && modeState !== "handleDrag" ? "grabbing"
    : effTool === "hand" ? "grab" : effTool === "zoom" ? "zoom-in"
    : effTool === "eraser" || effTool === "knife" || effTool === "lasso" || effTool === "artboard" || effTool === "pen" || effTool === "pencil" || effTool === "rect" || effTool === "ellipse" || effTool === "polygon" || effTool === "star" || effTool === "line" ? "crosshair" : "default";
  const showChecker = !!result && (p.exportTransparent || p.removeBackground);
  const tile = Math.max(6, iw * 0.022);
  const viewBox = `${cur.cx - cur.vw / 2} ${cur.cy - vh / 2} ${cur.vw} ${vh}`;

  return (
    <div ref={wrapRef} className="relative flex-1 min-h-0 overflow-hidden vs-checker touch-none"
      style={{ cursor }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onDoubleClick={(e) => {
        /* Phase 2: pen double-click finishes the open path (drop the dup anchor the 2nd click added) */
        if (effTool === "pen" && penAnchors) {
          const dpp = cur.vw / Math.max(1, cw);
          let arr = penAnchors;
          if (arr.length >= 2 && distPt(arr[arr.length - 1].p, arr[arr.length - 2].p) < 2 * dpp) arr = arr.slice(0, -1);
          finishPen(arr, false);
          return;
        }
        /* Phase 2: direct-selection double-click toggles smooth/corner */
        if (effTool === "direct" && result) {
          const sp = svgPoint(e);
          const tol = 7 * (cur.vw / Math.max(1, cw));
          outer2: for (let li = result.layers.length - 1; li >= 0; li--) {
            const layer = result.layers[li];
            if (!layer.visible || layer.locked) continue;
            for (let pi = layer.paths.length - 1; pi >= 0; pi--) {
              if (bgHidden.has(keyOf(li, pi)) || !inScope(li, pi)) continue;
              const d = layer.paths[pi];
              const ai = nearestAnchor(d, sp, tol);
              if (ai >= 0) { p.onReplacePath(li, pi, convertAnchorD(d, ai, !isSmoothAt(d, ai))); break outer2; }
            }
          }
          return;
        }
        {
          const ws2 = p.doc?.workspace;
          if (ws2 && !ws2.guidesLocked && p.onGuideDelete && p.item) {
            const sp = svgPoint(e);
            const th = 8 * (cur.vw / Math.max(1, cw));
            const g = ws2.guides.find((gg) => (gg.axis === "x" ? Math.abs(sp.x - gg.pos) <= th : Math.abs(sp.y - gg.pos) <= th));
            if (g) { p.onGuideDelete(g.id); return; }
          }
        }
        const pth = (e.target as Element).closest?.("path[data-layer]");
        if (pth) {
          const li = Number(pth.getAttribute("data-layer")), pi = Number(pth.getAttribute("data-pi"));
          if (metaOf(li, pi)) { p.onEnterGroup(li, pi); return; }
        }
        setView(null);
      }}>
      {p.item && (
        <svg ref={svgRef} className="absolute inset-0 w-full h-full" viewBox={viewBox} preserveAspectRatio="xMidYMid meet" aria-label={p.item.name}>
          <rect x={cur.cx - cur.vw / 2} y={cur.cy - vh / 2} width={cur.vw} height={vh} fill="var(--workspace)" />
          <defs>
            <clipPath id="vs-wipe">
              <rect x={imageX} y={imageY} width={imageW * wipe} height={imageH} />
            </clipPath>
            <clipPath id="vs-vector-wipe">
              <rect x={imageX + imageW * wipe} y={imageY} width={imageW * (1 - wipe)} height={imageH} />
            </clipPath>
            <pattern id="vs-check" width={tile} height={tile} patternUnits="userSpaceOnUse">
              <rect x={0} y={0} width={tile} height={tile} fill="#ffffff" />
              <rect x={0} y={0} width={tile / 2} height={tile / 2} fill="#cfd3da" />
              <rect x={tile / 2} y={tile / 2} width={tile / 2} height={tile / 2} fill="#cfd3da" />
            </pattern>
            <pattern id="vs-artboard-check" width={Math.max(12, iw * 0.014)} height={Math.max(12, iw * 0.014)} patternUnits="userSpaceOnUse">
              <rect width="100%" height="100%" fill="#fff" />
              <rect width="50%" height="50%" fill="#d7d9de" />
              <rect x="50%" y="50%" width="50%" height="50%" fill="#d7d9de" />
            </pattern>
            {gridVisible && (
              <pattern id="vs-grid" width={gridG} height={gridG} patternUnits="userSpaceOnUse">
                <path d={`M ${gridG} 0 H 0 V ${gridG}`} fill="none" stroke="rgba(110,135,160,0.4)" strokeWidth={Math.max(0.6, cur.vw * 0.0007)} />
              </pattern>
            )}
            {p.doc?.gradients?.filter((gradient) => /^[A-Za-z0-9_-]+$/.test(gradient.id)).map((gradient) =>
              gradient.type === "linear" ? (
                <linearGradient key={gradient.id} id={gradient.id} gradientUnits={gradient.gradientUnits ?? "objectBoundingBox"}
                  x1={gradient.x1 ?? 0} y1={gradient.y1 ?? 0} x2={gradient.x2 ?? 1} y2={gradient.y2 ?? 0}>
                  {gradient.stops.map((stop, index) => <stop key={index} offset={clamp(stop.offset, 0, 1)}
                    stopColor={normalizeColor(stop.color)} stopOpacity={clamp(stop.opacity ?? 1, 0, 1)} />)}
                </linearGradient>
              ) : (
                <radialGradient key={gradient.id} id={gradient.id} gradientUnits={gradient.gradientUnits ?? "objectBoundingBox"}
                  cx={gradient.cx ?? 0.5} cy={gradient.cy ?? 0.5} r={gradient.r ?? 0.5}>
                  {gradient.stops.map((stop, index) => <stop key={index} offset={clamp(stop.offset, 0, 1)}
                    stopColor={normalizeColor(stop.color)} stopOpacity={clamp(stop.opacity ?? 1, 0, 1)} />)}
                </radialGradient>
              ),
            )}
          </defs>
          {/* artboard sheets */}
          {p.doc && p.doc.artboards.length > 0 ? p.doc.artboards.map((a) => {
            const isActive = a.id === p.doc!.activeArtboardId;
            const overlapsImg = a.x < imageX + imageW && a.x + a.w > imageX && a.y < imageY + imageH && a.y + a.h > imageY;
            const label = `${a.name} · ${Math.round(a.w)}×${Math.round(a.h)}`;
            const fs = Math.max(cur.vw * 0.016, 8);
            return (
              <Fragment key={a.id}>
                <rect x={a.x + a.w * 0.012} y={a.y + a.h * 0.02} width={a.w} height={a.h} fill="#000" opacity={0.25} style={{ pointerEvents: "none" }} />
                <rect x={a.x} y={a.y} width={a.w} height={a.h}
                  data-artboard-background={a.background?.mode ?? "white"}
                  fill={a.background?.mode === "transparent" ? "url(#vs-artboard-check)"
                    : showChecker && overlapsImg && !a.background?.includeLayer ? "url(#vs-check)"
                    : a.background?.mode === "color" && a.background.color ? a.background.color
                    : a.background?.mode === "white" ? "#FFFFFF" : "var(--artboard)"}
                  stroke={isActive ? "#2f7df6" : "rgba(120,140,160,0.55)"}
                  strokeWidth={Math.max(1, cur.vw * 0.0012)} vectorEffect="non-scaling-stroke"
                  style={{ pointerEvents: "none" }} />
                <g style={{ cursor: "pointer" }} onPointerDown={(e) => { e.stopPropagation(); p.onArtboardSelect?.(a.id); }}>
                  <rect x={a.x} y={a.y - fs * 2} width={label.length * fs * 0.66 + fs} height={fs * 2} rx={fs * 0.35} fill="var(--panel)" stroke="rgba(120,140,160,0.5)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  <text x={a.x + fs * 0.5} y={a.y - fs * 0.62} fontSize={fs} fill="var(--text)" style={{ userSelect: "none", pointerEvents: "none" }}>{label}</text>
                </g>
              </Fragment>
            );
          }) : (
            <>
              <rect x={iw * 0.012} y={ih * 0.018} width={iw} height={ih} fill="#000" opacity={0.28} />
              <rect x={0} y={0} width={iw} height={ih}
                fill={showChecker ? "url(#vs-check)" : "var(--artboard)"} />
            </>
          )}
          {/* Real raster preview during tracing, and the before side of comparison. */}
          {p.item.objectUrl && (p.showOriginal || p.item.status === "tracing" || !result) && activeImagePlacement && (
            <g transform={imageTransform} clipPath={p.showOriginal ? "url(#vs-wipe)" : undefined} data-image-hit="true">
              <svg x={imageX} y={imageY} width={imageW} height={imageH}
                viewBox={`${imageCrop.x} ${imageCrop.y} ${imageCrop.width} ${imageCrop.height}`}
                preserveAspectRatio="none" overflow="hidden" data-raster-preview="true">
                <image href={p.item.objectUrl} x={0} y={0} width={rasterSourceWidth} height={rasterSourceHeight}
                  preserveAspectRatio="none" data-raster-source="true" />
              </svg>
            </g>
          )}
          {gridVisible && (
            <rect x={cur.cx - cur.vw / 2} y={cur.cy - vh / 2} width={cur.vw} height={vh}
              fill="url(#vs-grid)" style={{ pointerEvents: "none" }} />
          )}
          {/* traced vector; comparison clips it to the after side of the wipe */}
          <g clipPath={p.showOriginal ? "url(#vs-vector-wipe)" : undefined}>
          {result && result.layers.map((l, li) =>
            l.visible ? (
              <g key={li} fill={l.color}>
                {l.paths.map((d0, di) => {
                  const key = keyOf(li, di);
                  if (bgHidden.has(key)) return null;
                  const m = p.item?.pathMeta?.[li]?.[di];
                  const d = anchorPreview && anchorPreview.li === li && anchorPreview.pi === di ? anchorPreview.d : d0;
                  const dim = !!p.activeGroup && metaOf(li, di) !== p.activeGroup;
                  const tr = dragDelta && dragDelta.keys.includes(key) ? `translate(${dragDelta.dx} ${dragDelta.dy})` : undefined;
                  const op = ((m?.opacity ?? 1) * (dim ? 0.22 : 1));
                  return (
                    <path key={di} d={d} data-layer={li} data-pi={di}
                      fill={m?.fill ?? undefined}
                      stroke={m?.stroke ?? "none"}
                      strokeWidth={m?.strokeWidth ?? 1}
                      fillRule={m?.fillRule}
                      strokeLinecap={m?.strokeLinecap}
                      strokeLinejoin={m?.strokeLinejoin}
                      strokeDasharray={m?.strokeDasharray}
                      strokeDashoffset={m?.strokeDashoffset}
                      strokeMiterlimit={m?.strokeMiterlimit}
                      opacity={op < 1 ? op : undefined}
                      style={m?.blendMode ? { mixBlendMode: m.blendMode as CSSProperties["mixBlendMode"] } : undefined}
                      transform={tr} />
                  );
                })}
              </g>
            ) : null,
          )}
          </g>
          {/* outline overlay: real path strokes + anchor points */}
          {p.outline && result && (
            <g fill="none" stroke="#22d3ee" vectorEffect="non-scaling-stroke" strokeWidth={1.4} style={{ pointerEvents: "none" }}>
              {result.layers.map((l, li) =>
                l.visible ? l.paths.map((d, di) => (bgHidden.has(keyOf(li, di)) ? null : <path key={`${li}-${di}`} d={d} />)) : null,
              )}
              {anchorPts.map((a, i) => (
                <circle key={i} cx={a.x} cy={a.y} r={cur.vw * 0.0035}
                  fill="#fff" stroke="#0891b2" strokeWidth={1.1} vectorEffect="non-scaling-stroke" />
              ))}
            </g>
          )}
          {/* selection highlight + tool drag visuals */}
          {result && p.selected.size > 0 && (
            <g fill="rgba(47,125,246,0.16)" stroke="#2f7df6" strokeWidth={Math.max(1, cur.vw * 0.0011)} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }}>
              {[...p.selected].map((key) => {
                const [li, pi] = key.split(".").map(Number);
                const d = result.layers[li]?.paths[pi];
                if (!d) return null;
                const tr = dragDelta && dragDelta.keys.includes(key) ? `translate(${dragDelta.dx} ${dragDelta.dy})` : undefined;
                return <path key={key} d={d} transform={tr} />;
              })}
            </g>
          )}
          {(wsNow?.guides ?? []).map((g) => (
            g.axis === "x"
              ? <line key={g.id} data-guide={g.id} x1={g.pos} y1={lineTop} x2={g.pos} y2={lineBot} stroke="#22d3ee" strokeWidth={Math.max(1, cur.vw * 0.0009)} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
              : <line key={g.id} data-guide={g.id} x1={lineLeft} y1={g.pos} x2={lineRight} y2={g.pos} stroke="#22d3ee" strokeWidth={Math.max(1, cur.vw * 0.0009)} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
          ))}
          {guidePreview && (
            guidePreview.axis === "x"
              ? <line x1={guidePreview.pos} y1={lineTop} x2={guidePreview.pos} y2={lineBot} stroke="#f43f5e" strokeWidth={Math.max(1, cur.vw * 0.001)} strokeDasharray="10 6" vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
              : <line x1={lineLeft} y1={guidePreview.pos} x2={lineRight} y2={guidePreview.pos} stroke="#f43f5e" strokeWidth={Math.max(1, cur.vw * 0.001)} strokeDasharray="10 6" vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
          )}
          {smart && (
            <g stroke="#ec4899" strokeWidth={Math.max(1, cur.vw * 0.0009)} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }}>
              {smart.x.map((x, i) => <line key={`x${i}`} x1={x} y1={lineTop} x2={x} y2={lineBot} />)}
              {smart.y.map((y, i) => <line key={`y${i}`} x1={lineLeft} y1={y} x2={lineRight} y2={y} />)}
              {smart.pt && <circle cx={smart.pt.x} cy={smart.pt.y} r={Math.max(2, cur.vw * 0.007)} fill="none" />}
            </g>
          )}
          {abRect && (
            <rect x={Math.min(abRect.x0, abRect.x1)} y={Math.min(abRect.y0, abRect.y1)}
              width={Math.abs(abRect.x1 - abRect.x0)} height={Math.abs(abRect.y1 - abRect.y0)}
              fill="rgba(47,125,246,0.10)" stroke="#2f7df6" strokeWidth={Math.max(1, cur.vw * 0.0009)}
              strokeDasharray="8 5" vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
          )}
          {box && (
            <rect x={Math.min(box.x0, box.x1)} y={Math.min(box.y0, box.y1)}
              width={Math.abs(box.x1 - box.x0)} height={Math.abs(box.y1 - box.y0)}
              fill="rgba(47,125,246,0.12)" stroke="#2f7df6" strokeWidth={Math.max(1, cur.vw * 0.0009)}
              vectorEffect="non-scaling-stroke" strokeDasharray="6 4" style={{ pointerEvents: "none" }} />
          )}
          {lassoPts && lassoPts.length > 1 && (
            <polyline points={lassoPts.map((q) => `${q.x},${q.y}`).join(" ")}
              fill="rgba(47,125,246,0.10)" stroke="#2f7df6" strokeWidth={Math.max(1, cur.vw * 0.0009)}
              vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
          )}
          {knifePts && knifePts.length > 1 && (
            <polyline points={knifePts.map((q) => `${q.x},${q.y}`).join(" ")}
              fill="none" stroke="#f43f5e" strokeWidth={Math.max(1.2, cur.vw * 0.0012)}
              vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
          )}
          {/* Phase 2 draft previews */}
          {pencilPts && pencilPts.length > 1 && (
            <polyline points={pencilPts.map((q) => `${q.x},${q.y}`).join(" ")}
              fill="none" stroke="#2f7df6" strokeWidth={Math.max(1.4, cur.vw * 0.0012)}
              vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
          )}
          {shapeStart && shapeCur && (() => {
            const d = shapeDFor(shapeStart, shapeCur, shapeMods.shift, shapeMods.alt);
            if (!d) return null;
            const layerColor = result?.layers.find((l) => !l.locked)?.color ?? "#000000";
            return (
              <path d={d} fill={p.drawStyle.fill ?? layerColor} fillOpacity={p.drawStyle.opacity}
                stroke={p.drawStyle.stroke ?? "none"} strokeWidth={p.drawStyle.strokeWidth}
                style={{ pointerEvents: "none" }} />
            );
          })()}
          {penAnchors && penAnchors.length > 0 && (() => {
            const dpp = cur.vw / Math.max(1, cw);
            const hs = Math.max(2.6 * dpp, cur.vw * 0.0022);
            return (
              <g style={{ pointerEvents: "none" }}>
                {penAnchors.length > 1 && (
                  <path d={anchorsToD(penAnchors, false)} fill="none" stroke="#2f7df6"
                    strokeWidth={Math.max(1.2, cur.vw * 0.001)} vectorEffect="non-scaling-stroke" />
                )}
                {penAnchors.map((a, i) => {
                  const hl = Math.max(1, cur.vw * 0.0009);
                  return (
                    <g key={i}>
                      {a.in && <line x1={a.p.x} y1={a.p.y} x2={a.in.x} y2={a.in.y} stroke="#2f7df6" strokeWidth={hl} vectorEffect="non-scaling-stroke" />}
                      {a.out && <line x1={a.p.x} y1={a.p.y} x2={a.out.x} y2={a.out.y} stroke="#2f7df6" strokeWidth={hl} vectorEffect="non-scaling-stroke" />}
                      {a.in && <circle cx={a.in.x} cy={a.in.y} r={hs * 0.55} fill="#fff" stroke="#2f7df6" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
                      {a.out && <circle cx={a.out.x} cy={a.out.y} r={hs * 0.55} fill="#fff" stroke="#2f7df6" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
                      <rect x={a.p.x - hs} y={a.p.y - hs} width={hs * 2} height={hs * 2}
                        fill={i === 0 ? "#2f7df6" : "#fff"} stroke="#2f7df6" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                    </g>
                  );
                })}
              </g>
            );
          })()}
          {/* Phase 2: anchors/handles for direct selection on selected paths */}
          {effTool === "direct" && result && (() => {
            const dpp = cur.vw / Math.max(1, cw);
            const hs = Math.max(2.6 * dpp, cur.vw * 0.0022);
            const keys = new Set<string>([...p.selected]);
            if (anchorPreview) keys.add(keyOf(anchorPreview.li, anchorPreview.pi));
            if (keys.size === 0) return null;
            return (
              <g style={{ pointerEvents: "none" }}>
                {[...keys].map((key) => {
                  const [li, pi] = key.split(".").map(Number);
                  const isPrev = anchorPreview && anchorPreview.li === li && anchorPreview.pi === pi;
                  const d = isPrev ? anchorPreview.d : result.layers[li]?.paths[pi];
                  if (!d) return null;
                  const anchors = anchorListAll(d);
                  const hl = Math.max(1, cur.vw * 0.0009);
                  return (
                    <g key={key}>
                      {anchors.map((a, ai) => {
                        const active = isPrev && anchorPreview.index === ai;
                        return (
                          <g key={ai}>
                            {a.in && <line x1={a.p.x} y1={a.p.y} x2={a.in.x} y2={a.in.y} stroke="#0891b2" strokeWidth={hl} vectorEffect="non-scaling-stroke" />}
                            {a.out && <line x1={a.p.x} y1={a.p.y} x2={a.out.x} y2={a.out.y} stroke="#0891b2" strokeWidth={hl} vectorEffect="non-scaling-stroke" />}
                            {a.in && <circle cx={a.in.x} cy={a.in.y} r={hs * 0.55} fill="#fff" stroke="#0891b2" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
                            {a.out && <circle cx={a.out.x} cy={a.out.y} r={hs * 0.55} fill="#fff" stroke="#0891b2" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
                            <rect x={a.p.x - hs} y={a.p.y - hs} width={hs * 2} height={hs * 2}
                              fill={active ? "#2f7df6" : "#fff"} stroke="#0891b2" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </g>
            );
          })()}
          {effTool === "image" && activeImagePlacement && imageHandles && (
            <g data-image-transform="true">
              <rect x={imageX} y={imageY} width={imageW} height={imageH} fill="none" stroke="#2f7df6"
                strokeWidth={Math.max(1, cur.vw * 0.001)} vectorEffect="non-scaling-stroke"
                strokeDasharray="7 4" transform={imageTransform} style={{ pointerEvents: "none" }} />
              {IMAGE_HANDLES.map((handle) => {
                const point = imageHandles[handle];
                const size = Math.max(8, 10 * (cur.vw / Math.max(1, cw)));
                return <rect key={handle} x={point.x - size / 2} y={point.y - size / 2} width={size} height={size}
                  fill="#fff" stroke="#2f7df6" strokeWidth={1.5} vectorEffect="non-scaling-stroke"
                  data-image-handle={handle} aria-label={`Resize image ${handle}`}
                  style={{ cursor: handle === "n" || handle === "s" ? "ns-resize" : handle === "e" || handle === "w" ? "ew-resize" : "nwse-resize" }} />;
              })}
              {imageRotateHandle && <>
                <line x1={imageHandles.n.x} y1={imageHandles.n.y} x2={imageRotateHandle.x} y2={imageRotateHandle.y}
                  stroke="#2f7df6" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
                <circle cx={imageRotateHandle.x} cy={imageRotateHandle.y} r={Math.max(7, 9 * (cur.vw / Math.max(1, cw)))}
                  fill="#fff" stroke="#2f7df6" strokeWidth={2} vectorEffect="non-scaling-stroke"
                  data-image-rotate="true" aria-label="Rotate image" style={{ cursor: "grab" }} />
              </>}
            </g>
          )}
          {p.showOriginal && result && (
            <g stroke="#2f7df6" strokeWidth={cur.vw * 0.0018}>
              <line x1={imageX + imageW * wipe} y1={imageY - imageH * 0.05} x2={imageX + imageW * wipe} y2={imageY + imageH * 1.05} />
              <circle cx={imageX + imageW * wipe} cy={imageY + imageH / 2} r={cur.vw * 0.011} fill="#2f7df6" stroke="none" opacity={0.9} />
            </g>
          )}
        </svg>
      )}

      {wsNow?.rulers && p.item && (
        <>
          <div className="absolute top-0 h-[18px] vs-panel border-b vs-line z-10 overflow-hidden select-none" style={{ left: CAL, right: 0 }} aria-hidden>
            {tX.map((v) => (
              <span key={v} className="absolute top-0 h-full border-l vs-line" style={{ left: (v - (cur.cx - cur.vw / 2)) * (cw / cur.vw) }}>
                <span className="text-[9px] vs-dim leading-[18px] pl-1 whitespace-nowrap">{unitShort(v)}</span>
              </span>
            ))}
          </div>
          <div className="absolute left-0 w-[18px] vs-panel border-r vs-line z-10 overflow-hidden select-none" style={{ top: CAL, bottom: 0 }} aria-hidden>
            {tY.map((v) => (
              <span key={v} className="absolute left-0 w-full border-t vs-line" style={{ top: (v - (cur.cy - vh / 2)) * (ch / Math.max(1, vh)) }}>
                <span className="block text-[9px] vs-dim pl-0.5 whitespace-nowrap" style={{ writingMode: "vertical-rl" }}>{unitShort(v)}</span>
              </span>
            ))}
          </div>
          <div className="absolute top-0 left-0 vs-panel border-b border-r vs-line z-10" style={{ width: CAL, height: CAL }} aria-hidden />
        </>
      )}

      {!p.item && (
        <div className="absolute inset-0 grid place-items-center p-6">
          <div className="text-center max-w-md">
            <div className="flex justify-center mb-3"><LogoMark size={52} /></div>
            <h1 className="text-xl font-semibold mb-1">{p.t.appName}</h1>
            <p className="vs-dim text-sm mb-1">{p.t.dropTitle}</p>
            <p className="vs-dim text-xs mb-5">{p.t.dropSub}</p>
            <div className="flex flex-wrap gap-2 justify-center">
              <button className="vs-touch h-11 px-5 rounded-lg vs-accent font-medium inline-flex items-center gap-2" onClick={p.onBrowse}>
                <IconUpload size={18} />{p.t.open}
              </button>
              <button className="vs-touch h-11 px-5 rounded-lg border vs-line vs-panel font-medium" onClick={p.onSample}>
                {p.t.trySample}
              </button>
            </div>
          </div>
        </div>
      )}

      {p.item && p.selected.size > 0 && (
        <div data-vs-ui
          className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 vs-panel border vs-line rounded-2xl sm:rounded-full px-2 py-1.5 shadow-lg max-w-[97%] overflow-x-auto vs-scroll"
          onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <span className="text-xs px-1.5 whitespace-nowrap flex-none">{p.selected.size} {p.t.selectedN}</span>
          <label className="relative w-9 h-9 rounded-full border vs-line flex-none cursor-pointer overflow-hidden" style={{ background: pickColor }} title={p.t.applyColor}>
            <input type="color" value={pickColor} aria-label={p.t.applyColor}
              onChange={(e) => setPickColor(e.target.value.toUpperCase())}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full" />
          </label>
          <BarBtn label={p.t.applyColor} onClick={() => p.onRecolorSel(pickColor)} />
          <BarBtn label={p.t.group} onClick={p.onGroupSel} />
          <BarBtn label={p.t.ungroup} onClick={p.onUngroupSel} />
          <BarBtn label={p.t.separateObjects} onClick={p.onSeparateSel} />
          {!p.isolatedGroup && p.onIsolateSel && <BarBtn label={p.t.isolateGroup} onClick={p.onIsolateSel} />}
          {p.onSimplifySel && <BarBtn label={p.t.simpSimplify} onClick={p.onSimplifySel} />}
          {p.onStraightenSel && <BarBtn label={p.t.simpStraighten} onClick={p.onStraightenSel} />}
          <button className="vs-touch min-h-[36px] px-3 rounded-full text-sm font-medium whitespace-nowrap flex-none text-white"
            style={{ background: "var(--danger)" }} onClick={p.onDeleteSel}>{p.t.delete}</button>
        </div>
      )}

      {p.item?.status === "tracing" && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 vs-busy vs-panel border vs-line rounded-full px-4 h-9 grid place-items-center text-sm shadow-lg z-10">
          {p.t.tracing}
        </div>
      )}
      {p.isolatedGroup && p.onExitIsolation && (
        <div data-vs-ui className="absolute top-12 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 vs-panel border vs-line rounded-full px-3 py-1.5 shadow-lg text-sm">
          <span className="whitespace-nowrap">{p.t.isolating}</span>
          <button className="vs-touch px-3 min-h-[32px] rounded-full vs-accent font-medium whitespace-nowrap" onClick={p.onExitIsolation}>
            {p.t.exitIsolation}
          </button>
        </div>
      )}
      {p.item?.status === "error" && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full px-4 h-9 grid place-items-center text-sm shadow-lg z-10 text-white"
          style={{ background: "var(--danger)" }}>
          {p.item.error}
        </div>
      )}
    </div>
  );
});

export default Artboard;
