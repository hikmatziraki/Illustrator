import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState,
} from "react";
import type { QueueItem } from "../lib/types";
import { anchorsOf, isBackgroundLayer } from "../lib/svg";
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
  onErasePath: (layerIdx: number, pathIdx: number) => void;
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

const Artboard = forwardRef<ArtboardHandle, Props>(function Artboard(p, ref) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ cw: 800, ch: 600 });
  const [view, setView] = useState<{ cx: number; cy: number; vw: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [wipe, setWipe] = useState(0.5);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mx: number; my: number } | null>(null);
  const mode = useRef<"pan" | "wipe" | null>(null);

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

  const onDown = (e: React.PointerEvent) => {
    if (!p.item) return;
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
        p.onErasePath(Number(pth.getAttribute("data-layer")), Number(pth.getAttribute("data-pi")));
        pointers.current.delete(e.pointerId);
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
      mode.current = null; setDragging(false);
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

  const cursor = dragging ? "grabbing" : effTool === "hand" ? "grab" : effTool === "zoom" ? "zoom-in" : effTool === "eraser" ? "crosshair" : "default";
  const showChecker = !!result && (p.exportTransparent || p.removeBackground);
  const tile = Math.max(6, iw * 0.022);
  const viewBox = `${cur.cx - cur.vw / 2} ${cur.cy - vh / 2} ${cur.vw} ${vh}`;

  return (
    <div ref={wrapRef} className="relative flex-1 min-h-0 overflow-hidden vs-checker touch-none"
      style={{ cursor }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onDoubleClick={() => setView(null)}>
      {p.item && (
        <svg className="absolute inset-0 w-full h-full" viewBox={viewBox} preserveAspectRatio="xMidYMid meet" aria-label={p.item.name}>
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
            l.visible && !(p.exportTransparent && isBackgroundLayer(l, iw, ih)) ? (
              <g key={li} fill={l.color}>
                {l.paths.map((d, di) => <path key={di} d={d} data-layer={li} data-pi={di} />)}
              </g>
            ) : null,
          )}
          {/* outline overlay: real path strokes + anchor points */}
          {p.outline && result && (
            <g fill="none" stroke="#22d3ee" vectorEffect="non-scaling-stroke" strokeWidth={1.4} style={{ pointerEvents: "none" }}>
              {result.layers.map((l, li) =>
                l.visible && !(p.exportTransparent && isBackgroundLayer(l, iw, ih)) ? l.paths.map((d, di) => <path key={`${li}-${di}`} d={d} />) : null,
              )}
              {anchorPts.map((a, i) => (
                <circle key={i} cx={a.x} cy={a.y} r={cur.vw * 0.0035}
                  fill="#fff" stroke="#0891b2" strokeWidth={1.1} vectorEffect="non-scaling-stroke" />
              ))}
            </g>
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
