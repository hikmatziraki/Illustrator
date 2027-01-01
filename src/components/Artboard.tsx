import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, Fragment,
} from "react";
import type { QueueItem } from "../lib/types";
import { anchorsOf, backgroundPathKeys, pathBBox, type Pt } from "../lib/svg";
import { docBounds, formatLen, unitFactor, type Doc } from "../lib/doc";
import { LogoMark, IconUpload } from "./icons";
import type { Tool } from "./chrome";
import type { Dict } from "../lib/i18n";

export interface ArtboardHandle {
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
  onGuideCreate?: (axis: "x" | "y", pos: number) => void;
  onGuideMove?: (id: string, pos: number) => void;
  onGuideDelete?: (id: string) => void;
  onArtboardSelect?: (id: string) => void;
  onArtboardCreate?: (x: number, y: number, w: number, h: number) => void;
}

const CAL = 18; // ruler thickness (px)

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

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
  const mode = useRef<"pan" | "wipe" | "box" | "lasso" | "knife" | "move" | "guideNew" | "guideMove" | "abNew" | null>(null);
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
  const dragKeys = useRef<string[]>([]);
  const shiftAtDown = useRef(false);
  const [pickColor, setPickColor] = useState("#FF0000");

  const result = p.item?.result;
  const iw = result?.width ?? p.item?.width ?? 800;
  const ih = result?.height ?? p.item?.height ?? 600;
  const { cw, ch } = size;
  const vhRatio = ch / Math.max(1, cw);
  const bnds = p.doc ? docBounds(p.doc) : null;
  const bw = bnds && bnds.w > 0 ? bnds.w : iw;
  const bh = bnds && bnds.h > 0 ? bnds.h : ih;
  const bcx = bnds ? bnds.x + bnds.w / 2 : iw / 2;
  const bcy = bnds ? bnds.y + bnds.h / 2 : ih / 2;
  // viewBox width that fits the whole canvas (all artboards) in the container
  const fitVw = Math.max(bw, bh / vhRatio) * 1.04;
  const effTool: Tool = p.spaceHeld ? "hand" : p.tool;

  const cur = view ?? { cx: bcx, cy: bcy, vw: fitVw };
  const vh = cur.vw * vhRatio;
  const zoomPct = clamp((fitVw / cur.vw) * 100, 5, 6400);

  useEffect(() => { p.onZoomPct(zoomPct); /* eslint-disable-next-line */ }, [zoomPct]);

  useEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ cw: el.clientWidth, ch: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset to fit when switching images
  useEffect(() => { setView(null); setWipe(0.5); }, [p.item?.id]);

  const zoomAt = useCallback((newVw: number, ax: number, ay: number) => {
    setView((v) => {
      const base = v ?? { cx: bcx, cy: bcy, vw: fitVw };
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

  useImperativeHandle(ref, () => ({
    fit: () => setView(null),
    zoomBy: (f: number) => apiZoom(f),
    zoomTo: (f: number) => zoomAt(fitVw / Math.max(0.01, f), cw / 2, ch / 2),
    zoomToPct: (pct: number) => zoomAt(fitVw / (clamp(pct, 5, 6400) / 100), cw / 2, ch / 2),
    actual100: () => zoomAt(fitVw, cw / 2, ch / 2),
  }), [apiZoom, zoomAt, fitVw, cw, ch]);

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

  // Paths hidden by the transparent-export filter (true background only;
  // enclosed white islands stay visible when keepWhite is on). Indices into
  // result.layers are preserved everywhere — paths are skipped, not removed.
  const bgHidden = useMemo(
    () => (p.exportTransparent && result ? backgroundPathKeys(result.layers, result.width, result.height) : new Set<string>()),
    [result, p.exportTransparent]
  );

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      mode.current = null;
      return;
    }
    // Divider grab (before/after wipe)
    if (p.showOriginal && result) {
      const sx = ((wipe * iw - (cur.cx - cur.vw / 2)) / cur.vw) * cw;
      if (Math.abs(pt.x - sx) < 18) { mode.current = "wipe"; setDragging(true); return; }
    }
    const ws = p.doc?.workspace;
    const docPerPx = cur.vw / Math.max(1, cw);
    if (effTool === "select" && ws?.rulers && p.onGuideCreate && pointers.current.size === 1) {
      if (pt.y < CAL && pt.x >= CAL) {
        const sp = svgPoint(e);
        guideDrag.current = { axis: "x" };
        setGuidePreview({ axis: "x", pos: sp.x });
        mode.current = "guideNew"; setDragging(true);
        return;
      }
      if (pt.x < CAL && pt.y >= CAL) {
        const sp = svgPoint(e);
        guideDrag.current = { axis: "y" };
        setGuidePreview({ axis: "y", pos: sp.y });
        mode.current = "guideNew"; setDragging(true);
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
        mode.current = "guideMove"; setDragging(true);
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
      mode.current = "abNew"; setDragging(true);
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
      mode.current = "knife"; setDragging(true);
      return;
    }
    if (effTool === "lasso") {
      setLassoPts([svgPoint(e)]);
      shiftAtDown.current = e.shiftKey;
      mode.current = "lasso"; setDragging(true);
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
          mode.current = "move"; setDragging(true);
          return;
        }
      } else if (e.pointerType === "mouse") {
        const sp = svgPoint(e);
        setBox({ x0: sp.x, y0: sp.y, x1: sp.x, y1: sp.y });
        shiftAtDown.current = e.shiftKey;
        mode.current = "box"; setDragging(true);
        return;
      }
    }
    if (effTool === "zoom" && e.pointerType === "mouse") {
      zoomAt(cur.vw * (e.shiftKey ? 1.7 : 1 / 1.7), pt.x, pt.y);
      pointers.current.delete(e.pointerId);
      return;
    }
    mode.current = "pan"; setDragging(true);
  };

  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) && mode.current !== "wipe") return;
    const pt = local(e);
    if (pointers.current.size === 2 && pinch.current) {
      pointers.current.set(e.pointerId, pt);
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (pinch.current.dist > 0) zoomAt(cur.vw * (pinch.current.dist / dist), mx, my);
      pinch.current = { dist, mx, my };
      return;
    }
    pointers.current.set(e.pointerId, pt);
    if (mode.current === "wipe" && result) {
      const svgX = cur.cx - cur.vw / 2 + (pt.x / cw) * cur.vw;
      setWipe(clamp(svgX / iw, 0.02, 0.98));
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
    if (mode.current === "pan") {
      const prev = (onMove as { _prev?: { x: number; y: number } })._prev;
      if (prev) {
        const dx = (pt.x - prev.x) * (cur.vw / cw);
        const dy = (pt.y - prev.y) * (vh / ch);
        setView({ cx: cur.cx - dx, cy: cur.cy - dy, vw: cur.vw });
      }
      (onMove as { _prev?: { x: number; y: number } })._prev = pt;
    }
  };

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) {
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
      if (mode.current === "guideNew" && guidePreview) p.onGuideCreate?.(guidePreview.axis, guidePreview.pos);
      if (mode.current === "guideMove" && guidePreview && guideDrag.current?.id && guideDrag.current.from !== undefined && Math.abs(guidePreview.pos - guideDrag.current.from) > 0.01) {
        p.onGuideMove?.(guideDrag.current.id, guidePreview.pos);
      }
      if (mode.current === "abNew" && abRect) {
        const ax0 = Math.min(abRect.x0, abRect.x1), ay0 = Math.min(abRect.y0, abRect.y1);
        const aw = Math.abs(abRect.x1 - abRect.x0), ah = Math.abs(abRect.y1 - abRect.y0);
        if (aw > 10 && ah > 10) p.onArtboardCreate?.(ax0, ay0, aw, ah);
      }
      mode.current = null; setDragging(false);
      setBox(null); setLassoPts(null); setKnifePts(null); setDragDelta(null);
      setGuidePreview(null); setAbRect(null); setSmart(null);
      guideDrag.current = null; dragBBox.current = null;
      dragStart.current = null; dragKeys.current = [];
      (onMove as { _prev?: { x: number; y: number } })._prev = undefined;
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
    const steps = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    const step = steps.find((v) => v * ppd >= 56) ?? 20000;
    const out: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi && out.length < 220; v += step) out.push(v);
    return out;
  };
  const tX = rulerTicks(cur.cx - cur.vw / 2, cur.cx + cur.vw / 2, cw / cur.vw);
  const tY = rulerTicks(cur.cy - vh / 2, cur.cy + vh / 2, ch / Math.max(1, vh));
  const unitShort = (v: number) => {
    const u = p.doc?.units ?? "px";
    const n = v / unitFactor(u);
    return `${Number.isInteger(n) ? n : n.toFixed(1)}${u}`;
  };

  const cursor = dragging && mode.current !== "move" && mode.current !== "box" && mode.current !== "lasso" && mode.current !== "knife" ? "grabbing"
    : effTool === "hand" ? "grab" : effTool === "zoom" ? "zoom-in"
    : effTool === "eraser" || effTool === "knife" || effTool === "lasso" || effTool === "artboard" ? "crosshair" : "default";
  const showChecker = !!result && (p.exportTransparent || p.removeBackground);
  const tile = Math.max(6, iw * 0.022);
  const viewBox = `${cur.cx - cur.vw / 2} ${cur.cy - vh / 2} ${cur.vw} ${vh}`;

  return (
    <div ref={wrapRef} className="relative flex-1 min-h-0 overflow-hidden vs-checker touch-none"
      style={{ cursor }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onDoubleClick={(e) => {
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
          <defs>
            <clipPath id="vs-wipe">
              <rect x={0} y={0} width={iw * wipe} height={ih} />
            </clipPath>
            <pattern id="vs-check" width={tile} height={tile} patternUnits="userSpaceOnUse">
              <rect x={0} y={0} width={tile} height={tile} fill="#ffffff" />
              <rect x={0} y={0} width={tile / 2} height={tile / 2} fill="#cfd3da" />
              <rect x={tile / 2} y={tile / 2} width={tile / 2} height={tile / 2} fill="#cfd3da" />
            </pattern>
            {gridVisible && (
              <pattern id="vs-grid" width={gridG} height={gridG} patternUnits="userSpaceOnUse">
                <path d={`M ${gridG} 0 H 0 V ${gridG}`} fill="none" stroke="rgba(110,135,160,0.4)" strokeWidth={Math.max(0.6, cur.vw * 0.0007)} />
              </pattern>
            )}
          </defs>
          {/* artboard sheets */}
          {p.doc && p.doc.artboards.length > 0 ? p.doc.artboards.map((a) => {
            const isActive = a.id === p.doc!.activeArtboardId;
            const overlapsImg = a.x < iw && a.x + a.w > 0 && a.y < ih && a.y + a.h > 0;
            const label = `${a.name} · ${Math.round(a.w)}×${Math.round(a.h)}`;
            const fs = Math.max(cur.vw * 0.016, 8);
            return (
              <Fragment key={a.id}>
                <rect x={a.x + a.w * 0.012} y={a.y + a.h * 0.02} width={a.w} height={a.h} fill="#000" opacity={0.25} style={{ pointerEvents: "none" }} />
                <rect x={a.x} y={a.y} width={a.w} height={a.h}
                  fill={showChecker && overlapsImg ? "url(#vs-check)" : "var(--artboard)"}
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
          {/* original raster (before), clipped to the left of the wipe */}
          {p.showOriginal && (
            <image href={p.item.objectUrl} x={0} y={0} width={iw} height={ih}
              preserveAspectRatio="none" clipPath="url(#vs-wipe)" />
          )}
          {gridVisible && (
            <rect x={cur.cx - cur.vw / 2} y={cur.cy - vh / 2} width={cur.vw} height={vh}
              fill="url(#vs-grid)" style={{ pointerEvents: "none" }} />
          )}
          {/* traced vector */}
          {result && result.layers.map((l, li) =>
            l.visible ? (
              <g key={li} fill={l.color}>
                {l.paths.map((d, di) => {
                  const key = keyOf(li, di);
                  if (bgHidden.has(key)) return null;
                  const dim = !!p.activeGroup && metaOf(li, di) !== p.activeGroup;
                  const tr = dragDelta && dragDelta.keys.includes(key) ? `translate(${dragDelta.dx} ${dragDelta.dy})` : undefined;
                  return <path key={di} d={d} data-layer={li} data-pi={di} opacity={dim ? 0.22 : undefined} transform={tr} />;
                })}
              </g>
            ) : null,
          )}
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
          {p.showOriginal && result && (
            <g stroke="#2f7df6" strokeWidth={cur.vw * 0.0018}>
              <line x1={iw * wipe} y1={-ih * 0.05} x2={iw * wipe} y2={ih * 1.05} />
              <circle cx={iw * wipe} cy={ih / 2} r={cur.vw * 0.011} fill="#2f7df6" stroke="none" opacity={0.9} />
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
          <button className="vs-touch min-h-[36px] px-3 rounded-full text-sm font-medium whitespace-nowrap flex-none text-white"
            style={{ background: "var(--danger)" }} onClick={p.onDeleteSel}>{p.t.delete}</button>
        </div>
      )}

      {p.item?.status === "tracing" && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 vs-busy vs-panel border vs-line rounded-full px-4 h-9 grid place-items-center text-sm shadow-lg z-10">
          {p.t.tracing}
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
