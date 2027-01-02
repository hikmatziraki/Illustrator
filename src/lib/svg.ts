import type { ColorLayer, PathMeta } from "./types";
import type { DocGradient } from "./doc";

export interface Pt { x: number; y: number }
export type Seg =
  | { t: "M"; p: Pt }
  | { t: "L"; p: Pt }
  | { t: "C"; c1: Pt; c2: Pt; p: Pt }
  | { t: "Z" };

export function normalizeColor(c: string): string {
  c = String(c ?? "").trim().toLowerCase();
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

const PATH_COMMANDS = "MLHVCSQTAZmlhvcsqtaz";
const isPathCommandToken = (token: string) => token.length === 1 && PATH_COMMANDS.includes(token);
const PATH_NUMBER_AT = /[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:e[+-]?\d+)?/iy;

/** Tokenize the complete input; unlike a regex global match, this cannot skip junk. */
function tokenizePathData(d: string): string[] | null {
  if (typeof d !== "string" || !d) return null;
  const tokens: string[] = [];
  let i = 0;
  while (i < d.length) {
    const ch = d[i];
    if (/\s/.test(ch) || ch === ",") { i++; continue; }
    if (PATH_COMMANDS.includes(ch)) { tokens.push(ch); i++; continue; }
    PATH_NUMBER_AT.lastIndex = i;
    const match = PATH_NUMBER_AT.exec(d);
    if (!match) return null;
    tokens.push(match[0]);
    i = PATH_NUMBER_AT.lastIndex;
  }
  return tokens.length ? tokens : null;
}

/** Check command arity and repetition before handing untrusted data to the editor. */
function validPathTokens(tokens: string[]): boolean {
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
  let i = 0;
  let first = true;
  let sawMove = false;
  while (i < tokens.length) {
    const command = tokens[i++];
    if (!isPathCommandToken(command)) return false;
    const upper = command.toUpperCase();
    if (upper === "Z") {
      if (!sawMove) return false;
      first = false;
      continue;
    }
    const count = arity[upper];
    if (!count || (first && upper !== "M")) return false;
    first = false;
    if (upper === "M") sawMove = true;
    let groups = 0;
    while (i < tokens.length && !isPathCommandToken(tokens[i])) {
      if (i + count > tokens.length) return false;
      const group = tokens.slice(i, i + count);
      if (group.some(isPathCommandToken)) return false;
      if (upper === "A" && ((group[3] !== "0" && group[3] !== "1") || (group[4] !== "0" && group[4] !== "1"))) return false;
      i += count;
      groups++;
    }
    if (!groups) return false;
  }
  return sawMove;
}

/** Tokenize a path `d` into absolute M / L / C / Z segments. Arcs become cubics. */
export function parsePath(d: string): Seg[] {
  const tokens = tokenizePathData(d);
  if (!tokens) return [];
  const nums = () => {
    const out: number[] = [];
    while (i < tokens.length && !isPathCommandToken(tokens[i])) {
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
    if (isPathCommandToken(tokens[i])) { cmd = tokens[i]; i++; }
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    if (up === "Z") {
      segs.push({ t: "Z" });
      cur = { ...start };
      prevC2 = prevQ = null;
      cmd = "";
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

/** Conservative path-data gate for untrusted native projects and SVG import. */
export function isValidPathData(d: string): boolean {
  if (typeof d !== "string" || !d || /[<>&"'`]/.test(d)) return false;
  const tokens = tokenizePathData(d);
  return !!tokens && validPathTokens(tokens) && parsePath(d).length > 0;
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

export interface SvgMeta {
  pathMeta?: PathMeta[][];
  groupNames?: Record<string, string>;
  gradients?: DocGradient[];
  /** Exact raster/vector viewport dimensions. When omitted, longSide keeps
   * the existing aspect-preserving behavior. */
  outputWidth?: number;
  outputHeight?: number;
  /** Allow independent output width/height to scale the viewBox non-uniformly. */
  stretch?: boolean;
}

/** Per-path appearance attributes for SVG output (Phase 2 styles).
 *  Only present fields are emitted; layer `<g fill>` provides the default. */
export function pathStyleAttrs(m: PathMeta | undefined): string {
  if (!m) return "";
  const attrs: string[] = [];
  const safe = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paint = (value: string) => {
    if (typeof value !== "string") return "#000000";
    if (value === "none") return "none";
    if (/^url\(#[A-Za-z0-9_-]+\)$/.test(value)) return value;
    return normalizeColor(value);
  };
  if (m.fill) attrs.push(`fill="${safe(paint(m.fill))}"`);
  if (m.stroke) attrs.push(`stroke="${safe(paint(m.stroke))}"`);
  if (m.strokeWidth !== undefined && Number.isFinite(m.strokeWidth)) attrs.push(`stroke-width="${m.strokeWidth}"`);
  if (m.opacity !== undefined && Number.isFinite(m.opacity) && m.opacity !== 1) attrs.push(`opacity="${Math.max(0, Math.min(1, m.opacity))}"`);
  if (m.fillRule === "nonzero" || m.fillRule === "evenodd") attrs.push(`fill-rule="${m.fillRule}"`);
  if (m.strokeLinecap === "butt" || m.strokeLinecap === "round" || m.strokeLinecap === "square") attrs.push(`stroke-linecap="${m.strokeLinecap}"`);
  if (m.strokeLinejoin === "miter" || m.strokeLinejoin === "round" || m.strokeLinejoin === "bevel") attrs.push(`stroke-linejoin="${m.strokeLinejoin}"`);
  if (typeof m.strokeDasharray === "string" && /^[\d.\s,-]+$/.test(m.strokeDasharray)) attrs.push(`stroke-dasharray="${safe(m.strokeDasharray)}"`);
  if (m.strokeDashoffset !== undefined && Number.isFinite(m.strokeDashoffset)) attrs.push(`stroke-dashoffset="${m.strokeDashoffset}"`);
  if (m.strokeMiterlimit !== undefined && Number.isFinite(m.strokeMiterlimit) && m.strokeMiterlimit > 0) attrs.push(`stroke-miterlimit="${m.strokeMiterlimit}"`);
  if (typeof m.blendMode === "string" && /^[A-Za-z-]+$/.test(m.blendMode)) attrs.push(`style="mix-blend-mode:${m.blendMode}"`);
  if (typeof m.maskId === "string" && /^[A-Za-z0-9_-]+$/.test(m.maskId)) attrs.push(`mask="url(#${m.maskId})"`);
  return attrs.length ? " " + attrs.join(" ") : "";
}

const slugify = (s: string): string =>
  String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "layer";

const escAttr = (s: string): string =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function gradientDefinitions(gradients: DocGradient[] | undefined): string[] {
  if (!gradients?.length) return [];
  const out: string[] = [];
  for (const gradient of gradients) {
    if (!/^[A-Za-z0-9_-]+$/.test(gradient.id) || !Array.isArray(gradient.stops) || gradient.stops.length < 2) continue;
    const stops = gradient.stops.map((stop) => {
      const offset = Number.isFinite(stop.offset) ? Math.max(0, Math.min(1, stop.offset)) : 0;
      const opacity = Number.isFinite(stop.opacity) ? Math.max(0, Math.min(1, stop.opacity!)) : 1;
      return `<stop offset="${fmt(offset)}" stop-color="${normalizeColor(stop.color)}" stop-opacity="${fmt(opacity)}"/>`;
    }).join("");
    const units = gradient.gradientUnits === "userSpaceOnUse" ? "userSpaceOnUse" : "objectBoundingBox";
    const number = (value: number | undefined, fallback: number) => Number.isFinite(value) ? fmt(value!) : fmt(fallback);
    if (gradient.type === "linear") {
      out.push(`<linearGradient id="${escAttr(gradient.id)}" gradientUnits="${units}" x1="${number(gradient.x1, 0)}" y1="${number(gradient.y1, 0)}" x2="${number(gradient.x2, 1)}" y2="${number(gradient.y2, 0)}">${stops}</linearGradient>`);
    } else if (gradient.type === "radial") {
      out.push(`<radialGradient id="${escAttr(gradient.id)}" gradientUnits="${units}" cx="${number(gradient.cx, 0.5)}" cy="${number(gradient.cy, 0.5)}" r="${number(gradient.r, 0.5)}">${stops}</radialGradient>`);
    }
  }
  return out.length ? [`<defs>${out.join("")}</defs>`] : [];
}

/** A real, optional artboard sheet layer for SVG/EPS/PNG export. The canvas
 * checkerboard is deliberately not included. */
export function artboardBackgroundLayer(artboard: {
  x: number; y: number; w: number; h: number;
  background?: { mode: "white" | "transparent" | "color"; color?: string; includeLayer?: boolean };
}): ColorLayer | null {
  const background = artboard.background;
  if (!background?.includeLayer || background.mode === "transparent") return null;
  const color = background.mode === "color" && /^#[0-9a-f]{6}$/i.test(background.color ?? "")
    ? normalizeColor(background.color!) : "#FFFFFF";
  const { x, y, w, h } = artboard;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  return {
    color, name: "Artboard background", visible: true,
    paths: [`M ${fmt(x)} ${fmt(y)} H ${fmt(x + w)} V ${fmt(y + h)} H ${fmt(x)} Z`],
  };
}

/** Build a standalone SVG string grouped by color. Scales by transform if needed.
 *  With meta, layers carry data-layer names and grouped paths are nested in
 *  named <g> elements (Illustrator keeps these as groups). */
export function buildSvg(layers: ColorLayer[], width: number, height: number, longSide: number, meta?: SvgMeta): string {
  const scale = longSide > 0 ? longSide / Math.max(width, height) : 1;
  const W = meta?.outputWidth && meta.outputWidth > 0
    ? Math.max(1, Math.round(meta.outputWidth))
    : Math.max(1, Math.round(width * scale));
  const H = meta?.outputHeight && meta.outputHeight > 0
    ? Math.max(1, Math.round(meta.outputHeight))
    : Math.max(1, Math.round(height * scale));
  const hasExplicitOutput = !!(meta?.outputWidth && meta.outputWidth > 0 || meta?.outputHeight && meta.outputHeight > 0);
  const stretch = meta?.stretch ?? (hasExplicitOutput && Math.abs(W / width - H / height) > 1e-9);
  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="0 0 ${fmt(width)} ${fmt(height)}" width="${W}" height="${H}"${stretch ? ' preserveAspectRatio="none"' : ""}>`,
    ...gradientDefinitions(meta?.gradients),
  ];
  const inner: string[] = [];
  layers.forEach((l, li) => {
    if (!l.visible || l.paths.length === 0) return;
    const layerName = l.name || l.color;
    inner.push(`<g fill="${normalizeColor(l.color)}" id="${slugify(layerName)}" data-layer="${escAttr(layerName)}">`);
    const row = meta?.pathMeta?.[li];
    if (!row) {
      for (const d of l.paths) inner.push(`<path d="${escAttr(d)}"/>`);
    } else {
      const byGroup = new Map<string, number[]>();
      const ungrouped: number[] = [];
      l.paths.forEach((_, pi) => {
        const g = row[pi]?.group;
        if (!g) ungrouped.push(pi);
        else { if (!byGroup.has(g)) byGroup.set(g, []); byGroup.get(g)!.push(pi); }
      });
      for (const pi of ungrouped) if (row[pi]?.visible !== false) inner.push(`<path d="${escAttr(l.paths[pi])}"${pathStyleAttrs(row[pi])}/>`);
      for (const [gid, pis] of byGroup) {
        const visible = pis.filter((pi) => row[pi]?.visible !== false);
        if (!visible.length) continue;
        const gname = meta?.groupNames?.[gid] || gid;
        inner.push(`<g id="${slugify(gname)}" data-group="${escAttr(gname)}">`);
        for (const pi of visible) inner.push(`<path d="${escAttr(l.paths[pi])}"${pathStyleAttrs(row[pi])}/>`);
        inner.push(`</g>`);
      }
    }
    inner.push(`</g>`);
  });
  // NOTE: no wrapper <g transform="scale(s)"> — viewBox is in trace units and
  // width/height attrs already scale it to the artboard size. Adding a scale
  // transform on top double-scales in standards-compliant renderers (browsers
  // cropped exports to the top-left quadrant when PNG-rasterized).
  parts.push(...inner);
  parts.push(`</svg>`, "");
  return parts.join("\n");
}

export interface BBox { minX: number; minY: number; maxX: number; maxY: number }
export function pathBBox(d: string): BBox | null {
  const segs = parsePath(d);
  if (!segs.length) return null;
  const points: Pt[] = [];
  let current: Pt | null = null, start: Pt | null = null;
  const cubicPoint = (a: Pt, c1: Pt, c2: Pt, b: Pt, t: number): Pt => {
    const u = 1 - t;
    return {
      x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
    };
  };
  const roots = (a: number, b: number, c: number): number[] => {
    const eps = 1e-10;
    if (Math.abs(a) < eps) return Math.abs(b) < eps ? [] : [-c / b];
    const disc = b * b - 4 * a * c;
    if (disc < -eps) return [];
    const root = Math.sqrt(Math.max(0, disc));
    return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
  };
  for (const seg of segs) {
    if (seg.t === "M") {
      current = seg.p; start = seg.p; points.push(seg.p);
    } else if (seg.t === "L") {
      if (current) points.push(current, seg.p);
      current = seg.p;
    } else if (seg.t === "C") {
      if (!current) continue;
      const a = current, b = seg.p;
      points.push(a, b);
      // Derivative coefficients for each cubic coordinate. Include only
      // interior stationary points; endpoints were already added.
      for (const axis of ["x", "y"] as const) {
        const A = -a[axis] + 3 * seg.c1[axis] - 3 * seg.c2[axis] + b[axis];
        const B = 2 * a[axis] - 4 * seg.c1[axis] + 2 * seg.c2[axis];
        const C = -a[axis] + seg.c1[axis];
        for (const t of roots(A, B, C)) if (t > 1e-8 && t < 1 - 1e-8) points.push(cubicPoint(a, seg.c1, seg.c2, b, t));
      }
      current = b;
    } else if (seg.t === "Z" && start) {
      points.push(start); current = start;
    }
  }
  if (!points.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pt of points) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    minX = Math.min(minX, pt.x); minY = Math.min(minY, pt.y);
    maxX = Math.max(maxX, pt.x); maxY = Math.max(maxY, pt.y);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/** A layer is the (edge-connected) background if one of its paths covers
 *  essentially the whole canvas and touches all four edges. Interior white
 *  regions (eyes, teeth, clothes) never qualify. */
export function isBackgroundPath(d: string, w: number, h: number): boolean {
  if (!w || !h) return false;
  const b = pathBBox(d);
  if (!b) return false;
  return (
    b.minX <= w * 0.02 && b.minY <= h * 0.02 &&
    b.maxX >= w * 0.98 && b.maxY >= h * 0.98 &&
    b.maxX - b.minX >= w * 0.92 && b.maxY - b.minY >= h * 0.92
  );
}

export function isBackgroundLayer(layer: ColorLayer, w: number, h: number): boolean {
  if (!w || !h) return false;
  return layer.paths.some((d) => isBackgroundPath(d, w, h));
}

/**
 * Keys ("li.pi") of paths that are the page background: full-canvas paths,
 * plus any path covering >=75% of the canvas inside a background layer
 * (VTracer sometimes splits the background into several large chunks).
 * Enclosed white islands (kept when keepWhite is on) are small, so they
 * survive — only the true background is dropped for transparent exports.
 */
export function backgroundPathKeys(layers: ColorLayer[], w: number, h: number): Set<string> {
  const keys = new Set<string>();
  if (!w || !h) return keys;
  layers.forEach((l, li) => {
    const layerBg = isBackgroundLayer(l, w, h);
    l.paths.forEach((d, pi) => {
      if (isBackgroundPath(d, w, h)) { keys.add(`${li}.${pi}`); return; }
      if (layerBg) {
        const b = pathBBox(d);
        if (b && (b.maxX - b.minX) * (b.maxY - b.minY) >= w * h * 0.75) keys.add(`${li}.${pi}`);
      }
    });
  });
  return keys;
}

export function filterBackgroundLayers(layers: ColorLayer[], w: number, h: number): ColorLayer[] {
  return layers.filter((l) => !isBackgroundLayer(l, w, h));
}

/* ---------------- Subpath surgery (Step 3) ---------------- */

const fmtN = (n: number): string => {
  const s = (Math.round(n * 100) / 100).toString();
  return s === "-0" ? "0" : s;
};

export function segsToPath(segs: Seg[]): string {
  let out = "";
  for (const s of segs) {
    if (s.t === "M") out += `M${fmtN(s.p.x)},${fmtN(s.p.y)}`;
    else if (s.t === "L") out += `L${fmtN(s.p.x)},${fmtN(s.p.y)}`;
    else if (s.t === "C") out += `C${fmtN(s.c1.x)},${fmtN(s.c1.y)} ${fmtN(s.c2.x)},${fmtN(s.c2.y)} ${fmtN(s.p.x)},${fmtN(s.p.y)}`;
    else out += "Z";
  }
  return out;
}

/** Split one path into its separate subpaths (each starting at M). */
export function splitSubpaths(d: string): string[] {
  const segs = parsePath(d);
  const subs: Seg[][] = [];
  let cur: Seg[] | null = null;
  for (const s of segs) {
    if (s.t === "M") { cur = [s]; subs.push(cur); }
    else if (cur) cur.push(s);
  }
  return subs.filter((x) => x.length >= 2).map((x) => segsToPath(x));
}

/** Reverse every subpath (flips winding) — used to turn a shape into a hole. */
export function reverseSubpathD(d: string): string {
  return splitSubpaths(d).map((sub) => {
    const segs = parsePath(sub);
    const m = segs.find((s) => s.t === "M");
    if (!m || m.t !== "M") return sub;
    const hasZ = segs.some((s) => s.t === "Z");
    const body = segs.filter((s) => s.t === "M" || s.t === "Z" ? false : true);
    const starts: Pt[] = [m.p];
    const ends: Pt[] = [];
    for (const s of body) {
      const e = s.t === "C" ? s.p : s.t === "L" ? s.p : starts[starts.length - 1];
      ends.push(e); starts.push(e);
    }
    if (!ends.length) return sub;
    const out: Seg[] = [{ t: "M", p: ends[ends.length - 1] }];
    for (let k = body.length - 1; k >= 0; k--) {
      const s = body[k];
      if (s.t === "L") out.push({ t: "L", p: starts[k] });
      else if (s.t === "C") out.push({ t: "C", c1: s.c2, c2: s.c1, p: starts[k] });
    }
    if (hasZ) out.push({ t: "Z" });
    return segsToPath(out);
  }).join("");
}

/** Flatten a path into one polygon per subpath (cubics sampled). */
export function flattenPath(d: string, curveSteps = 20): Pt[][] {
  const segs = parsePath(d);
  const polys: Pt[][] = [];
  let poly: Pt[] = [];
  let cur: Pt = { x: 0, y: 0 };
  let start: Pt = cur;
  for (const s of segs) {
    if (s.t === "M") {
      if (poly.length) polys.push(poly);
      poly = [s.p]; cur = s.p; start = s.p;
    } else if (s.t === "L") {
      poly.push(s.p); cur = s.p;
    } else if (s.t === "C") {
      const p0 = cur;
      for (let k = 1; k <= curveSteps; k++) {
        const t = k / curveSteps, u = 1 - t;
        poly.push({
          x: u * u * u * p0.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.p.x,
          y: u * u * u * p0.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.p.y,
        });
      }
      cur = s.p;
    } else {
      if (poly.length) polys.push(poly);
      poly = []; cur = start;
    }
  }
  if (poly.length) polys.push(poly);
  return polys;
}

/** Nonzero-winding point-in-fill test over all subpaths of `d`. */
export function pathContainsPoint(d: string, x: number, y: number): boolean {
  let wn = 0;
  for (const p of flattenPath(d)) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const xi = p[i].x, yi = p[i].y, xj = p[j].x, yj = p[j].y;
      const cross = (xj - xi) * (y - yi) - (x - xi) * (yj - yi);
      if (yi <= y) { if (yj > y && cross > 0) wn++; }
      else if (yj <= y && cross < 0) wn--;
    }
  }
  return wn !== 0;
}

function isNearWhite(color: string): boolean {
  const hex = normalizeColor(color).slice(1);
  const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
  return r >= 248 && g >= 248 && b >= 248;
}

function subpathSamplePoint(d: string): Pt | null {
  const polys = flattenPath(d);
  if (!polys.length) return null;
  let best = polys[0], bestA = -1;
  for (const p of polys) {
    let a = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j].x * p[i].y - p[i].x * p[j].y;
    if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = p; }
  }
  let A = 0, cx = 0, cy = 0;
  for (let i = 0, j = best.length - 1; i < best.length; j = i++) {
    const f = best[j].x * best[i].y - best[i].x * best[j].y;
    A += f; cx += (best[j].x + best[i].x) * f; cy += (best[j].y + best[i].y) * f;
  }
  if (Math.abs(A) < 1e-9) return best[0];
  A *= 0.5; cx /= 6 * A; cy /= 6 * A;
  const c = { x: cx, y: cy };
  if (pathContainsPoint(d, c.x, c.y)) return c;
  const v = best[0];
  const n = { x: c.x * 0.7 + v.x * 0.3, y: c.y * 0.7 + v.y * 0.3 };
  if (pathContainsPoint(d, n.x, n.y)) return n;
  return best[0];
}

/**
 * Enclosed near-white regions are paper, not ink: turn each white path that
 * lies fully inside the fill of non-white paths into a real hole (reversed
 * subpaths appended to every containing path), so transparent exports show
 * see-through gaps instead of white fills. White shapes that sit inside an
 * existing hole (e.g. a shirt inside a torso outline) are left untouched,
 * as is the outer background (the export filter's job).
 */
export function punchWhiteHoles(input: ColorLayer[]): ColorLayer[] {
  const layers = input.map((l) => ({ ...l, paths: [...l.paths] }));
  const whiteIdx = new Set<number>();
  layers.forEach((l, i) => { if (isNearWhite(l.color)) whiteIdx.add(i); });
  if (!whiteIdx.size) return layers;
  const emptied = new Set<number>();
  layers.forEach((layer, li) => {
    if (!whiteIdx.has(li)) return;
    const keep: string[] = [];
    // VTracer often bundles the outer background and enclosed islands in a
    // single path string — judge each subpath on its own.
    for (const d of layer.paths) {
      for (const sub of splitSubpaths(d)) {
        const pt = subpathSamplePoint(sub);
        const wb = pathBBox(sub);
        let punched = false;
        if (pt && wb) {
          const rev = reverseSubpathD(sub);
          layers.forEach((other, lj) => {
            if (whiteIdx.has(lj)) return;
            other.paths = other.paths.map((p) => {
              const b = pathBBox(p);
              if (!b) return p;
              const m = 2;
              if (b.minX > wb.minX - m || b.minY > wb.minY - m || b.maxX < wb.maxX + m || b.maxY < wb.maxY + m) return p;
              if (!pathContainsPoint(p, pt.x, pt.y)) return p;
              punched = true;
              return p + rev;
            });
          });
        }
        if (!punched) keep.push(sub);
      }
    }
    layer.paths = keep;
    if (keep.length === 0) emptied.add(li);
  });
  return layers.filter((_, i) => !emptied.has(i));
}

/* ---------------- Move + knife (Step 3) ---------------- */

/** Bake a translation into a path's coordinates. */
export function translatePathD(d: string, dx: number, dy: number): string {
  if (!dx && !dy) return d;
  const segs = parsePath(d).map((s): Seg => {
    if (s.t === "M" || s.t === "L") return { t: s.t, p: { x: s.p.x + dx, y: s.p.y + dy } } as Seg;
    if (s.t === "C") return { t: "C", c1: { x: s.c1.x + dx, y: s.c1.y + dy }, c2: { x: s.c2.x + dx, y: s.c2.y + dy }, p: { x: s.p.x + dx, y: s.p.y + dy } };
    return s;
  });
  return segsToPath(segs);
}

interface Cubic { a: Pt; c1: Pt; c2: Pt; b: Pt }
const cubicAt = (c: Cubic, t: number): Pt => {
  const u = 1 - t;
  return {
    x: u * u * u * c.a.x + 3 * u * u * t * c.c1.x + 3 * u * t * t * c.c2.x + t * t * t * c.b.x,
    y: u * u * u * c.a.y + 3 * u * u * t * c.c1.y + 3 * u * t * t * c.c2.y + t * t * t * c.b.y,
  };
};
function splitCubic(c: Cubic, t: number): [Cubic, Cubic] {
  const ler = (p: Pt, q: Pt) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const p01 = ler(c.a, c.c1), p12 = ler(c.c1, c.c2), p23 = ler(c.c2, c.b);
  const p012 = ler(p01, p12), p123 = ler(p12, p23);
  const mid = ler(p012, p123);
  return [
    { a: c.a, c1: p01, c2: p012, b: mid },
    { a: mid, c1: p123, c2: p23, b: c.b },
  ];
}

interface RingEdge { a: Pt; b: Pt; seg: Seg }

/** Split a closed subpath by a straight line; returns 0..2 replacement paths
 *  (Sutherland–Hodgman on segment-split edges, so curves stay curves). */
function sliceClosedSubpath(segs: Seg[], ax: number, ay: number, bx: number, by: number): string[] {
  const dx = bx - ax, dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return [segsToPath(segs)];
  const nx = -dy / len, ny = dx / len;
  const side = (p: Pt) => nx * (p.x - ax) + ny * (p.y - ay);
  const EPS = 1e-6;

  const m = segs.find((s) => s.t === "M");
  if (!m || m.t !== "M") return [segsToPath(segs)];
  const start = m.p;
  const edges: RingEdge[] = [];
  let cur: Pt = start;
  for (const s of segs) {
    if (s.t === "M") { cur = s.p; continue; }
    if (s.t === "Z") {
      if (Math.hypot(cur.x - start.x, cur.y - start.y) > EPS) edges.push({ a: cur, b: start, seg: { t: "L", p: start } });
      cur = start;
      continue;
    }
    if (s.t === "L") { edges.push({ a: cur, b: s.p, seg: { t: "L", p: s.p } }); cur = s.p; continue; }
    // C: subdivide at line crossings (sample + bisect)
    const cub: Cubic = { a: cur, c1: s.c1, c2: s.c2, b: s.p };
    const N = 33;
    const ts: number[] = [];
    let prevT = 0, prevS = side(cub.a);
    for (let k = 1; k <= N; k++) {
      const t = k / N;
      const sv = side(cubicAt(cub, t));
      if ((prevS > 0 && sv <= 0) || (prevS < 0 && sv >= 0) || (sv === 0 && prevS !== 0)) {
        let lo = prevT, hi = t, slo = prevS;
        for (let it = 0; it < 24; it++) {
          const mid = (lo + hi) / 2;
          const sm = side(cubicAt(cub, mid));
          if ((slo > 0 && sm <= 0) || (slo < 0 && sm >= 0) || sm === 0) hi = mid;
          else { lo = mid; slo = sm; }
        }
        ts.push((lo + hi) / 2);
      }
      prevT = t; prevS = sv;
    }
    let rest = cub;
    let restT0 = 0;
    for (const tc of ts) {
      const local = (tc - restT0) / Math.max(1e-9, 1 - restT0);
      if (local <= 0 || local >= 1) continue;
      const [left, right] = splitCubic(rest, local);
      edges.push({ a: left.a, b: left.b, seg: { t: "C", c1: left.c1, c2: left.c2, p: left.b } });
      rest = right; restT0 = tc;
    }
    edges.push({ a: rest.a, b: rest.b, seg: { t: "C", c1: rest.c1, c2: rest.c2, p: rest.b } });
    cur = s.p;
  }
  const endPt = edges.length ? edges[edges.length - 1].b : cur;
  if (Math.hypot(endPt.x - start.x, endPt.y - start.y) > EPS) {
    edges.push({ a: endPt, b: start, seg: { t: "L", p: start } });
  }

  const crossOf = (e: RingEdge): Pt => {
    const sa0 = side(e.a), sb0 = side(e.b);
    if (Math.abs(sa0) <= EPS) return e.a;
    if (Math.abs(sb0) <= EPS) return e.b;
    if (e.seg.t === "C") {
      const cub: Cubic = { a: e.a, c1: e.seg.c1, c2: e.seg.c2, b: e.b };
      let lo = 0, hi = 1, slo = side(e.a);
      for (let it = 0; it < 24; it++) {
        const mid = (lo + hi) / 2;
        const sm = side(cubicAt(cub, mid));
        if ((slo > 0 && sm <= 0) || (slo < 0 && sm >= 0) || sm === 0) hi = mid;
        else { lo = mid; slo = sm; }
      }
      return cubicAt(cub, (lo + hi) / 2);
    }
    const sa = side(e.a), sb = side(e.b);
    const t = Math.abs(sa - sb) < 1e-12 ? 0 : sa / (sa - sb);
    const tt = Math.min(1, Math.max(0, t));
    return { x: e.a.x + (e.b.x - e.a.x) * tt, y: e.a.y + (e.b.y - e.a.y) * tt };
  };

  const clip = (sign: number): string | null => {
    const inside = (p: Pt) => side(p) * sign >= -EPS;
    const out: { p: Pt; segIn: Seg; from: Pt; orig: boolean }[] = [];
    for (const e of edges) {
      const ain = inside(e.a), bin = inside(e.b);
      if (bin) {
        if (!ain) {
          const x = crossOf(e);
          out.push({ p: x, segIn: { t: "L", p: x }, from: e.a, orig: false });
          // Arrive at e.b from the crossing with a straight segment: the
          // original edge starts at e.a, which was not emitted.
          out.push({ p: e.b, segIn: { t: "L", p: e.b }, from: x, orig: false });
        } else {
          out.push({ p: e.b, segIn: e.seg, from: e.a, orig: true });
        }
      } else if (ain) {
        const x = crossOf(e);
        out.push({ p: x, segIn: { t: "L", p: x }, from: e.a, orig: false });
      }
    }
    if (out.length < 3) return null;
    const segsOut: Seg[] = [{ t: "M", p: out[0].p }];
    for (let k = 1; k < out.length; k++) segsOut.push(out[k].segIn);
    const first = out[0], last = out[out.length - 1];
    if (first.orig && Math.hypot(first.from.x - last.p.x, first.from.y - last.p.y) < 1e-4) {
      segsOut.push(first.segIn);
    } else {
      segsOut.push({ t: "L", p: first.p });
    }
    segsOut.push({ t: "Z" });
    // degenerate sliver check (shoelace on flattened outline)
    const polys = flattenPath(segsToPath(segsOut));
    let area = 0;
    for (const p of polys) for (let i = 0, j = p.length - 1; i < p.length; j = i++) area += p[j].x * p[i].y - p[i].x * p[j].y;
    if (Math.abs(area) < 0.02) return null;
    return segsToPath(segsOut);
  };

  const pieces: string[] = [];
  const left = clip(1), right = clip(-1);
  if (left) pieces.push(left);
  if (right) pieces.push(right);
  return pieces.length ? pieces : [segsToPath(segs)];
}

/** Knife cut: slice every subpath of `d` by the line a→b.
 *  Returns replacement path strings (1 = unchanged, 2+ = cut). */
export function slicePathByLine(d: string, ax: number, ay: number, bx: number, by: number): string[] {
  if (Math.hypot(bx - ax, by - ay) < 1e-9) return [d];
  const segs = parsePath(d);
  const subs: Seg[][] = [];
  let curArr: Seg[] | null = null;
  for (const s of segs) {
    if (s.t === "M") { curArr = [s]; subs.push(curArr); }
    else if (curArr) curArr.push(s);
  }
  const out: string[] = [];
  for (const sub of subs) {
    const m = sub.find((s) => s.t === "M");
    const last = [...sub].reverse().find((s) => s.t === "L" || s.t === "C");
    const closed = sub.some((s) => s.t === "Z") ||
      (m && m.t === "M" && last && (last.t === "L" || last.t === "C") &&
        Math.hypot(last.p.x - m.p.x, last.p.y - m.p.y) < 1e-6);
    if (!closed || sub.length < 3) { out.push(segsToPath(sub)); continue; }
    for (const piece of sliceClosedSubpath(sub, ax, ay, bx, by)) out.push(piece);
  }
  return out.length ? out : [d];
}
