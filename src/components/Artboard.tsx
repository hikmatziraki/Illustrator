import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState,
} from "react";
import type { QueueItem } from "../lib/types";
import { anchorsOf, backgroundPathKeys, pathBBox, type Pt } from "../lib/svg";
import { LogoMark, IconUpload } from "./icons";
import type { Tool } from "./chrome";
import type { Dict } from "../lib/i18n";

export interface ArtboardHandle {
  fit: () => void;
  zoomBy: (factor: number) => void;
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
}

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
  const mode = useRef<"pan" | "wipe" | "box" | "lasso" | "knife" | "move" | null>(null);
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
  // viewBox width that fits the whole image inside the container
  const fitVw = Math.max(iw, ih / vhRatio) * 1.04;
  const effTool: Tool = p.spaceHeld ? "hand" : p.tool;

  const cur = view ?? { cx: iw / 2, cy: ih / 2, vw: fitVw };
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
      const base = v ?? { cx: iw / 2, cy: ih / 2, vw: fitVw };
      const vw = clamp(newVw, fitVw / 64, fitVw * 20); // 6400% .. 5%
      const fx = ax / Math.max(1, cw) - 0.5;
      const fy = ay / Math.max(1, ch) - 0.5;
      return {
        vw,
        cx: base.cx + fx * (base.vw - vw),
        cy: base.cy + fy * (base.vw * vhRatio - vw * vhRatio),
      };
    });
  }, [iw, ih, fitVw, cw, ch, vhRatio]);

  const apiZoom = useCallback((factor: number) => {
    zoomAt(cur.vw / factor, cw / 2, ch / 2);
  }, [zoomAt, cur.vw, cw, ch]);

  useImperativeHandle(ref, () => ({
    fit: () => setView(null),
    zoomBy: (f: number) => apiZoom(f),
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

  const local = (e: React.PointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** Precise pointer -> SVG user units (honours preserveAspectRatio meet). */
  const svgPoint = (e: React.PointerEvent): Pt => {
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
    if (mode.current === "move" && dragStart.current) {
      const now = svgPoint(e);
      setDragDelta({ dx: now.x - dragStart.current.x, dy: now.y - dragStart.current.y, keys: dragKeys.current });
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
      mode.current = null; setDragging(false);
      setBox(null); setLassoPts(null); setKnifePts(null); setDragDelta(null);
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

  const cursor = dragging && mode.current !== "move" && mode.current !== "box" && mode.current !== "lasso" && mode.current !== "knife" ? "grabbing"
    : effTool === "hand" ? "grab" : effTool === "zoom" ? "zoom-in"
    : effTool === "eraser" || effTool === "knife" || effTool === "lasso" ? "crosshair" : "default";
  const showChecker = !!result && (p.exportTransparent || p.removeBackground);
  const tile = Math.max(6, iw * 0.022);
  const viewBox = `${cur.cx - cur.vw / 2} ${cur.cy - vh / 2} ${cur.vw} ${vh}`;

  return (
    <div ref={wrapRef} className="relative flex-1 min-h-0 overflow-hidden vs-checker touch-none"
      style={{ cursor }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onDoubleClick={(e) => {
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
          </defs>
          {/* artboard sheet + shadow */}
          <rect x={iw * 0.012} y={ih * 0.018} width={iw} height={ih} fill="#000" opacity={0.28} />
          <rect x={0} y={0} width={iw} height={ih}
            fill={showChecker ? "url(#vs-check)" : "var(--artboard)"} />
          {/* original raster (before), clipped to the left of the wipe */}
          {p.showOriginal && (
            <image href={p.item.objectUrl} x={0} y={0} width={iw} height={ih}
              preserveAspectRatio="none" clipPath="url(#vs-wipe)" />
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
