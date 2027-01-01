import type { ColorLayer } from "./types";

export interface Pt { x: number; y: number }
export type Seg =
  | { t: "M"; p: Pt }
  | { t: "L"; p: Pt }
  | { t: "C"; c1: Pt; c2: Pt; p: Pt }
  | { t: "Z" };

export function normalizeColor(c: string): string {
  c = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(c)) c = "#" + [...c.slice(1)].map((ch) => ch + ch).join("");
  if (/^#[0-9a-f]{6}$/.test(c)) return c.toUpperCase();
  if (c === "black") return "#000000";
  if (c === "white") return "#FFFFFF";
  return "#000000";
}

/** Parse a VTracer SVG (or one of our grouped exports) into color layers. */
export function parseSvgToLayers(svg: string): { width: number; height: number; layers: ColorLayer[] } {
  const wm = svg.match(/width="([\d.]+)"/);
  const hm = svg.match(/height="([\d.]+)"/);
  const width = wm ? parseFloat(wm[1]) : 0;
  const height = hm ? parseFloat(hm[1]) : 0;

  const byColor = new Map<string, string[]>();
  const order: string[] = [];
  // Walk tags in document order so group fills (our export) are inherited.
  const tagRe = /<g\b[^>]*>|<\/g\s*>|<path\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  let groupFill: string | null = null;
  const stack: (string | null)[] = [];
  while ((m = tagRe.exec(svg)) !== null) {
    const tag = m[0];
    if (tag.startsWith("</g")) {
      groupFill = stack.pop() ?? null;
    } else if (/^<g\b/i.test(tag)) {
      stack.push(groupFill);
      const fm = tag.match(/fill="([^"]+)"/i);
      if (fm) groupFill = normalizeColor(fm[1]);
      if (/\/>\s*$/.test(tag)) groupFill = stack.pop() ?? null;
    } else {
      const dm = tag.match(/\bd="([^"]+)"/i);
      if (!dm) continue;
      const fm = tag.match(/fill="([^"]+)"/i);
      const color = normalizeColor(fm ? fm[1] : groupFill ?? "#000000");
      if (!byColor.has(color)) { byColor.set(color, []); order.push(color); }
      byColor.get(color)!.push(dm[1].trim());
    }
  }
  const layers: ColorLayer[] = order.map((color) => ({
    color,
    paths: byColor.get(color)!,
    visible: true,
  }));
  return { width, height, layers };
}

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;

/** Tokenize a path `d` into absolute M / L / C / Z segments. Arcs become cubics. */
export function parsePath(d: string): Seg[] {
  const tokens: string[] = [];
  const re = /([MLHVCSQTAZmlhvcsqtaz])|(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) tokens.push(m[0]);
  const nums = () => {
    const out: number[] = [];
    while (i < tokens.length && /[-0-9.]/.test(tokens[i][0]) && !/[A-Za-z]/.test(tokens[i])) {
      out.push(parseFloat(tokens[i]));
      i++;
    }
    return out;
  };
  let i = 0;
  let cmd = "";
  let cur: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  let prevC2: Pt | null = null;
  let prevQ: Pt | null = null;
  const segs: Seg[] = [];
  const P = (n: number[]) => ({ x: n[0], y: n[1] });

  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) { cmd = tokens[i]; i++; }
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    if (up === "Z") {
      segs.push({ t: "Z" });
      cur = { ...start };
      prevC2 = prevQ = null;
      continue;
    }
    if (up === "M") {
      const n = nums(); if (n.length < 2) break;
      cur = rel ? { x: cur.x + n[0], y: cur.y + n[1] } : P(n);
      start = { ...cur };
      segs.push({ t: "M", p: { ...cur } });
      cmd = rel ? "l" : "L";
      if (n.length > 2) { // implicit linetos
        for (let k = 2; k + 1 < n.length; k += 2) {
          cur = rel ? { x: cur.x + n[k], y: cur.y + n[k + 1] } : { x: n[k], y: n[k + 1] };
          segs.push({ t: "L", p: { ...cur } });
        }
      }
      prevC2 = prevQ = null;
      continue;
    }
    if (up === "L") {
      const n = nums();
      for (let k = 0; k + 1 < n.length; k += 2) {
        cur = rel ? { x: cur.x + n[k], y: cur.y + n[k + 1] } : { x: n[k], y: n[k + 1] };
        segs.push({ t: "L", p: { ...cur } });
      }
      prevC2 = prevQ = null;
    } else if (up === "H") {
      const n = nums();
      for (const v of n) { cur = { x: rel ? cur.x + v : v, y: cur.y }; segs.push({ t: "L", p: { ...cur } }); }
      prevC2 = prevQ = null;
    } else if (up === "V") {
      const n = nums();
      for (const v of n) { cur = { x: cur.x, y: rel ? cur.y + v : v }; segs.push({ t: "L", p: { ...cur } }); }
      prevC2 = prevQ = null;
    } else if (up === "C") {
      const n = nums();
      for (let k = 0; k + 5 < n.length; k += 6) {
        const c1 = rel ? { x: cur.x + n[k], y: cur.y + n[k + 1] } : { x: n[k], y: n[k + 1] };
        const c2 = rel ? { x: cur.x + n[k + 2], y: cur.y + n[k + 3] } : { x: n[k + 2], y: n[k + 3] };
        const p = rel ? { x: cur.x + n[k + 4], y: cur.y + n[k + 5] } : { x: n[k + 4], y: n[k + 5] };
        segs.push({ t: "C", c1, c2, p });
        prevC2 = c2; prevQ = null; cur = p;
      }
    } else if (up === "S") {
      const n = nums();
      for (let k = 0; k + 3 < n.length; k += 4) {
        const c1 = prevC2 ? { x: 2 * cur.x - prevC2.x, y: 2 * cur.y - prevC2.y } : { ...cur };
        const c2 = rel ? { x: cur.x + n[k], y: cur.y + n[k + 1] } : { x: n[k], y: n[k + 1] };
        const p = rel ? { x: cur.x + n[k + 2], y: cur.y + n[k + 3] } : { x: n[k + 2], y: n[k + 3] };
        segs.push({ t: "C", c1, c2, p });
        prevC2 = c2; prevQ = null; cur = p;
      }
    } else if (up === "Q") {
      const n = nums();
      for (let k = 0; k + 3 < n.length; k += 4) {
        const q = rel ? { x: cur.x + n[k], y: cur.y + n[k + 1] } : { x: n[k], y: n[k + 1] };
        const p = rel ? { x: cur.x + n[k + 2], y: cur.y + n[k + 3] } : { x: n[k + 2], y: n[k + 3] };
        segs.push({ t: "C", c1: { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) },
          c2: { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) }, p });
        prevQ = q; prevC2 = null; cur = p;
      }
    } else if (up === "T") {
      const n = nums();
      for (let k = 0; k + 1 < n.length; k += 2) {
        const q: Pt = prevQ ? { x: 2 * cur.x - prevQ.x, y: 2 * cur.y - prevQ.y } : { ...cur };
        const p = rel ? { x: cur.x + n[k], y: cur.y + n[k + 1] } : { x: n[k], y: n[k + 1] };
        segs.push({ t: "C", c1: { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) },
          c2: { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) }, p });
        prevQ = q; prevC2 = null; cur = p;
      }
    } else if (up === "A") {
      const n = nums();
      for (let k = 0; k + 6 < n.length; k += 7) {
        const rx = Math.abs(n[k]), ry = Math.abs(n[k + 1]);
        const rot = (n[k + 2] * Math.PI) / 180;
        const largeArc = !!n[k + 3], sweep = !!n[k + 4];
        const p = rel ? { x: cur.x + n[k + 5], y: cur.y + n[k + 6] } : { x: n[k + 5], y: n[k + 6] };
        for (const c of arcToCubics(cur, p, rx, ry, rot, largeArc, sweep)) segs.push(c);
        prevC2 = prevQ = null; cur = p;
      }
    } else break;
  }
  return segs;
}

function arcToCubics(p0: Pt, p1: Pt, rx0: number, ry0: number, phi: number, largeArc: boolean, sweep: boolean): Seg[] {
  let rx = Math.max(rx0, 1e-9), ry = Math.max(ry0, 1e-9);
  const cosP = Math.cos(phi), sinP = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2, dy = (p0.y - p1.y) / 2;
  const x1p = cosP * dx + sinP * dy, y1p = -sinP * dx + cosP * dy;
  let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; lambda = 1; }
  const num = Math.max(0, rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p);
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const co = (largeArc !== sweep ? 1 : -1) * Math.sqrt(den > 0 ? num / den : 0);
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (p0.x + p1.x) / 2;
  const cy = sinP * cxp + cosP * cyp + (p0.y + p1.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const d = Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)))));
    return (ux * vy - uy * vx < 0 ? -d : d);
  };
  const ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry;
  let dTheta = ang(ux, uy, vx, vy);
  if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI;
  if (sweep && dTheta < 0) dTheta += 2 * Math.PI;
  const theta1 = ang(1, 0, ux, uy);
  const segments = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const delta = dTheta / segments;
  const pt = (t: number): Pt => {
    const x = rx * Math.cos(t), y = ry * Math.sin(t);
    return { x: cosP * x - sinP * y + cx, y: sinP * x + cosP * y + cy };
  };
  const out: Seg[] = [];
  for (let sIdx = 0; sIdx < segments; sIdx++) {
    const t1 = theta1 + sIdx * delta, t2 = t1 + delta;
    const alpha = Math.sin(delta) * (Math.sqrt(4 + 3 * Math.tan(delta / 2) ** 2) - 1) / 3;
    const pA = pt(t1), pB = pt(t2);
    const dA = { x: -rx * Math.sin(t1), y: ry * Math.cos(t1) };
    const dB = { x: -rx * Math.sin(t2), y: ry * Math.cos(t2) };
    const rot = (v: Pt) => ({ x: cosP * v.x - sinP * v.y, y: sinP * v.x + cosP * v.y });
    const rA = rot(dA), rB = rot(dB);
    out.push({
      t: "C",
      c1: { x: pA.x + alpha * rA.x, y: pA.y + alpha * rA.y },
      c2: { x: pB.x - alpha * rB.x, y: pB.y - alpha * rB.y },
      p: pB,
    });
  }
  return out;
}

/** On-curve anchor points of a path (for outline view + counts). */
export function anchorsOf(d: string): Pt[] {
  const pts: Pt[] = [];
  for (const s of parsePath(d)) if (s.t !== "Z") pts.push(s.p);
  return pts;
}

export function countAnchors(layers: ColorLayer[]): number {
  let n = 0;
  for (const l of layers) for (const d of l.paths) n += anchorsOf(d).length;
  return n;
}

export function layerPathCount(layers: ColorLayer[]): number {
  return layers.reduce((a, l) => a + l.paths.length, 0);
}

const fmt = (n: number) => {
  const s = n.toFixed(2).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
};

/** Build a standalone SVG string grouped by color. Scales by transform if needed. */
export function buildSvg(layers: ColorLayer[], width: number, height: number, longSide: number): string {
  const scale = longSide > 0 ? longSide / Math.max(width, height) : 1;
  const W = Math.max(1, Math.round(width * scale));
  const H = Math.max(1, Math.round(height * scale));
  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="0 0 ${fmt(width)} ${fmt(height)}" width="${W}" height="${H}">`,
  ];
  const inner: string[] = [];
  for (const l of layers) {
    if (!l.visible || l.paths.length === 0) continue;
    inner.push(`<g fill="${normalizeColor(l.color)}">`);
    for (const d of l.paths) inner.push(`<path d="${d}"/>`);
    inner.push(`</g>`);
  }
  if (Math.abs(scale - 1) > 1e-9) parts.push(`<g transform="scale(${fmt(scale)})">`, ...inner, `</g>`);
  else parts.push(...inner);
  parts.push(`</svg>`, "");
  return parts.join("\n");
}

export interface BBox { minX: number; minY: number; maxX: number; maxY: number }
export function pathBBox(d: string): BBox | null {
  const pts = anchorsOf(d);
  if (!pts.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pt of pts) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return { minX, minY, maxX, maxY };
}

/** A layer is the (edge-connected) background if one of its paths covers
 *  essentially the whole canvas and touches all four edges. Interior white
 *  regions (eyes, teeth, clothes) never qualify. */
export function isBackgroundLayer(layer: ColorLayer, w: number, h: number): boolean {
  if (!w || !h) return false;
  return layer.paths.some((d) => {
    const b = pathBBox(d);
    if (!b) return false;
    return (
      b.minX <= w * 0.02 && b.minY <= h * 0.02 &&
      b.maxX >= w * 0.98 && b.maxY >= h * 0.98 &&
      b.maxX - b.minX >= w * 0.92 && b.maxY - b.minY >= h * 0.92
    );
  });
}

export function filterBackgroundLayers(layers: ColorLayer[], w: number, h: number): ColorLayer[] {
  return layers.filter((l) => !isBackgroundLayer(l, w, h));
}
