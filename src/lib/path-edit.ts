import { parsePath, segsToPath, type Pt, type Seg } from "./svg";

/**
 * Anchor-level path editing + primitive shape generation (Phase 2).
 *
 * Everything works on the existing Seg model (absolute M/L/C/Z from
 * `parsePath`). Anchor-based ops convert to an anchor list
 * ({p, in?, out?} per on-curve point), mutate, and serialize back —
 * lossless for single-subpath M/L/C/Z paths. Multi-subpath paths are
 * edited on their first subpath only (documented limitation; traced
 * compound holes arrive as separate DocPaths in practice).
 */

export interface Anchor { p: Pt; in?: Pt; out?: Pt }

export interface Matrix { a: number; b: number; c: number; d: number; e: number; f: number }
export const identityMatrix = (): Matrix => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
export const applyMatrix = (m: Matrix, p: Pt): Pt => ({
  x: m.a * p.x + m.c * p.y + m.e,
  y: m.b * p.x + m.d * p.y + m.f,
});
export const translateMatrix = (dx: number, dy: number): Matrix => ({ a: 1, b: 0, c: 0, d: 1, e: dx, f: dy });
export function rotateMatrix(deg: number, cx: number, cy: number): Matrix {
  const r = (deg * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  return { a: cos, b: sin, c: -sin, d: cos, e: cx - cos * cx + sin * cy, f: cy - sin * cx - cos * cy };
}
export const scaleMatrix = (sx: number, sy: number, cx: number, cy: number): Matrix => ({
  a: sx, b: 0, c: 0, d: sy, e: cx - sx * cx, f: cy - sy * cy,
});
/** Reflect across the line through `pivot` with direction angle `angle` (rad). */
export function reflectMatrix(angle: number, pivot: Pt): Matrix {
  const c = Math.cos(2 * angle), s = Math.sin(2 * angle);
  return {
    a: c, b: s, c: s, d: -c,
    e: pivot.x - c * pivot.x - s * pivot.y,
    f: pivot.y - s * pivot.x + c * pivot.y,
  };
}

const lerp = (p: Pt, q: Pt, t: number): Pt => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);

/* ---------- conversions ---------- */

export function isClosedSegs(segs: Seg[]): boolean {
  return segs.some((s) => s.t === "Z" && segs.indexOf(s) === segs.length - 1) || segs[segs.length - 1]?.t === "Z";
}

/** First subpath only (see module note). Returns anchors + closed flag. */
export function segsToAnchors(segs: Seg[]): { anchors: Anchor[]; closed: boolean } {
  const anchors: Anchor[] = [];
  let closed = false;
  for (const s of segs) {
    if (s.t === "M") { if (anchors.length) break; anchors.push({ p: { ...s.p } }); }
    else if (s.t === "L") anchors.push({ p: { ...s.p } });
    else if (s.t === "C") {
      const cur = anchors[anchors.length - 1];
      if (cur) cur.out = { ...s.c1 };
      anchors.push({ p: { ...s.p }, in: { ...s.c2 } });
    } else if (s.t === "Z") { closed = true; break; }
  }
  return { anchors, closed };
}

export function anchorsToSegs(anchors: Anchor[], closed: boolean): Seg[] {
  if (!anchors.length) return [];
  const segs: Seg[] = [{ t: "M", p: { ...anchors[0].p } }];
  const n = anchors.length;
  const segTo = (a: Anchor, b: Anchor) => {
    if (a.out || b.in) {
      segs.push({
        t: "C",
        c1: a.out ? { ...a.out } : lerp(a.p, b.p, 1 / 3),
        c2: b.in ? { ...b.in } : lerp(b.p, a.p, 1 / 3),
        p: { ...b.p },
      });
    } else {
      segs.push({ t: "L", p: { ...b.p } });
    }
  };
  for (let i = 0; i < n - 1; i++) segTo(anchors[i], anchors[i + 1]);
  if (closed) {
    // Closing segment: emit only if curved — a straight L back to the start
    // point would duplicate the M anchor on re-parse (anchor drift).
    const a = anchors[n - 1], b = anchors[0];
    if (a.out || b.in) segTo(a, b);
    segs.push({ t: "Z" });
  }
  return segs;
}

export const anchorsToD = (anchors: Anchor[], closed: boolean): string =>
  segsToPath(anchorsToSegs(anchors, closed));

export function anchorList(d: string): { anchors: Anchor[]; closed: boolean } {
  return segsToAnchors(parsePath(d));
}

export function subpathCount(d: string): number {
  return parsePath(d).filter((s) => s.t === "M").length;
}

function subpathSegments(d: string): Seg[][] {
  const chunks: Seg[][] = [];
  let current: Seg[] = [];
  for (const segment of parsePath(d)) {
    if (segment.t === "M" && current.length) { chunks.push(current); current = []; }
    current.push(segment);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export interface AnchorRef { anchor: Anchor; subpath: number; index: number; globalIndex: number; closed: boolean }

/** Anchor references in document order, including every compound subpath. */
export function anchorRefs(d: string): AnchorRef[] {
  const refs: AnchorRef[] = [];
  subpathSegments(d).forEach((segments, subpath) => {
    const { anchors, closed } = segsToAnchors(segments);
    anchors.forEach((anchor, index) => refs.push({ anchor, subpath, index, globalIndex: refs.length, closed }));
  });
  return refs;
}

export function anchorListAll(d: string): Anchor[] {
  return anchorRefs(d).map((ref) => ref.anchor);
}

function updateAnchor(d: string, index: number, update: (anchors: Anchor[], localIndex: number, closed: boolean) => void): string {
  if (index < 0) return d;
  let global = 0;
  let changed = false;
  const output: string[] = [];
  for (const segments of subpathSegments(d)) {
    const { anchors, closed } = segsToAnchors(segments);
    const start = global;
    global += anchors.length;
    if (!changed && index >= start && index < global) {
      update(anchors, index - start, closed);
      output.push(segsToPath(anchorsToSegs(anchors, closed)));
      changed = true;
    } else output.push(segsToPath(segments));
  }
  return changed ? output.join("") : d;
}

/* ---------- anchor ops (operate on `d`, return new `d`) ---------- */

export function moveAnchorD(d: string, index: number, dx: number, dy: number): string {
  return updateAnchor(d, index, (anchors, localIndex) => {
    const a = anchors[localIndex];
    const mv = (pt: Pt) => ({ x: pt.x + dx, y: pt.y + dy });
    a.p = mv(a.p);
    if (a.in) a.in = mv(a.in);
    if (a.out) a.out = mv(a.out);
  });
}

export function moveHandleD(d: string, index: number, which: "in" | "out", pt: Pt): string {
  return updateAnchor(d, index, (anchors, localIndex) => { anchors[localIndex][which] = { ...pt }; });
}

export function deleteAnchorD(d: string, index: number): string {
  if (index < 0) return d;
  let global = 0;
  const output: string[] = [];
  let changed = false;
  for (const segments of subpathSegments(d)) {
    const { anchors, closed } = segsToAnchors(segments);
    const start = global;
    global += anchors.length;
    if (!changed && index >= start && index < global && anchors.length > 2) {
      anchors.splice(index - start, 1);
      output.push(segsToPath(anchorsToSegs(anchors, closed)));
      changed = true;
    } else output.push(segsToPath(segments));
  }
  return changed ? output.join("") : d;
}

export function isSmoothAt(d: string, index: number): boolean {
  const a = anchorRefs(d)[index]?.anchor;
  if (!a?.in || !a.out) return false;
  const v1 = { x: a.p.x - a.in.x, y: a.p.y - a.in.y };
  const v2 = { x: a.out.x - a.p.x, y: a.out.y - a.p.y };
  const cross = Math.abs(v1.x * v2.y - v1.y * v2.x);
  const mag = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
  return mag > 0 && cross / mag < 0.02;
}

/** Smooth: symmetric collinear handles along neighbor direction.
 *  Corner: drop handles (adjacent segments become straight). */
export function convertAnchorD(d: string, index: number, smooth: boolean): string {
  return updateAnchor(d, index, (anchors, localIndex, closed) => {
    const a = anchors[localIndex];
    if (!smooth) { delete a.in; delete a.out; return; }
    const n = anchors.length;
    const prev = closed || localIndex > 0 ? anchors[(localIndex - 1 + n) % n] : a;
    const next = closed || localIndex < n - 1 ? anchors[(localIndex + 1) % n] : a;
    let dir = { x: next.p.x - prev.p.x, y: next.p.y - prev.p.y };
    const len = Math.hypot(dir.x, dir.y);
    if (len < 1e-6) dir = { x: 1, y: 0 }; else { dir = { x: dir.x / len, y: dir.y / len }; }
    const lIn = a.in ? dist(a.in, a.p) : Math.max(4, dist(prev.p, a.p) / 3);
    const lOut = a.out ? dist(a.out, a.p) : Math.max(4, dist(a.p, next.p) / 3);
    a.in = { x: a.p.x - dir.x * lIn, y: a.p.y - dir.y * lIn };
    a.out = { x: a.p.x + dir.x * lOut, y: a.p.y + dir.y * lOut };
  });
}

/* ---------- segment ops ---------- */

interface Cubic { a: Pt; c1: Pt; c2: Pt; b: Pt }
const cubicAt = (c: Cubic, t: number): Pt => {
  const u = 1 - t;
  return {
    x: u * u * u * c.a.x + 3 * u * u * t * c.c1.x + 3 * u * t * t * c.c2.x + t * t * t * c.b.x,
    y: u * u * u * c.a.y + 3 * u * u * t * c.c1.y + 3 * u * t * t * c.c2.y + t * t * t * c.b.y,
  };
};
function splitCubic(c: Cubic, t: number): [Cubic, Cubic] {
  const L = (p: Pt, q: Pt) => lerp(p, q, t);
  const p01 = L(c.a, c.c1), p12 = L(c.c1, c.c2), p23 = L(c.c2, c.b);
  const p012 = L(p01, p12), p123 = L(p12, p23);
  const mid = L(p012, p123);
  return [{ a: c.a, c1: p01, c2: p012, b: mid }, { a: mid, c1: p123, c2: p23, b: c.b }];
}

/** Point at parameter t on drawing segment `segIndex` (0 = first segment after M). */
export function segmentPointAt(segs: Seg[], segIndex: number, t: number): { point: Pt; from: Pt } | null {
  let cur: Pt | null = null;
  let drawing = -1;
  for (const s of segs) {
    if (s.t === "M") { cur = s.p; continue; }
    if (s.t === "Z") continue;
    drawing++;
    if (drawing === segIndex && cur) {
      if (s.t === "L") return { point: lerp(cur, s.p, t), from: { ...cur } };
      return { point: cubicAt({ a: cur, c1: s.c1, c2: s.c2, b: s.p }, t), from: { ...cur } };
    }
    cur = s.t === "L" ? s.p : s.p;
  }
  return null;
}

/** Insert an anchor into drawing segment `segIndex` at parameter t. */
export function splitSegmentD(d: string, segIndex: number, t: number): string {
  const segs = parsePath(d);
  let cur: Pt | null = null;
  let drawing = -1;
  const out: Seg[] = [];
  for (const s of segs) {
    if (s.t === "M") { cur = s.p; out.push(s); continue; }
    if (s.t === "Z") { out.push(s); continue; }
    drawing++;
    if (drawing === segIndex && cur) {
      if (s.t === "L") {
        const mid = lerp(cur, s.p, t);
        out.push({ t: "L", p: mid }, { t: "L", p: s.p });
      } else {
        const [c1, c2] = splitCubic({ a: cur, c1: s.c1, c2: s.c2, b: s.p }, t);
        out.push({ t: "C", c1: c1.c1, c2: c1.c2, p: c1.b }, { t: "C", c1: c2.c1, c2: c2.c2, p: c2.b });
      }
    } else {
      out.push(s);
    }
    cur = s.p;
  }
  return segsToPath(out);
}

export function nearestAnchor(d: string, pt: Pt, tol: number): number {
  let best = -1, bd = tol;
  for (const ref of anchorRefs(d)) {
    const dd = dist(ref.anchor.p, pt);
    if (dd < bd) { bd = dd; best = ref.globalIndex; }
  }
  return best;
}

export function nearestSegment(d: string, pt: Pt): { seg: number; t: number; point: Pt; dist: number } | null {
  const segs = parsePath(d);
  let cur: Pt | null = null;
  let drawing = -1;
  let best: { seg: number; t: number; point: Pt; dist: number } | null = null;
  for (const s of segs) {
    if (s.t === "M") { cur = s.p; continue; }
    if (s.t === "Z") continue;
    drawing++;
    if (!cur) { cur = s.p; continue; }
    const from = cur;
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = s.t === "L" ? lerp(from, s.p, t) : cubicAt({ a: from, c1: s.c1, c2: s.c2, b: s.p }, t);
      const dd = dist(p, pt);
      if (!best || dd < best.dist) best = { seg: drawing, t, point: p, dist: dd };
    }
    cur = s.p;
  }
  return best;
}

/* ---------- whole-path transforms ---------- */

export function mapPathD(d: string, fn: (p: Pt) => Pt): string {
  const segs = parsePath(d).map((s): Seg => {
    if (s.t === "M" || s.t === "L") return { ...s, p: fn(s.p) };
    if (s.t === "C") return { t: "C", c1: fn(s.c1), c2: fn(s.c2), p: fn(s.p) };
    return s;
  });
  return segsToPath(segs);
}

export const transformPathD = (d: string, m: Matrix): string =>
  mapPathD(d, (p) => applyMatrix(m, p));

export const isIdentity = (m: Matrix) =>
  Math.abs(m.a - 1) < 1e-9 && Math.abs(m.d - 1) < 1e-9 && Math.abs(m.b) < 1e-9 &&
  Math.abs(m.c) < 1e-9 && Math.abs(m.e) < 1e-9 && Math.abs(m.f) < 1e-9;

/* ---------- freehand ---------- */

export function simplifyPoints(pts: Pt[], tol: number): Pt[] {
  if (pts.length <= 2) return pts.slice();
  const sqTol = tol * tol;
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const pa = pts[a], pb = pts[b];
    const dx = pb.x - pa.x, dy = pb.y - pa.y;
    const len2 = dx * dx + dy * dy;
    let dmax = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const p = pts[i];
      const t = len2 > 0 ? ((p.x - pa.x) * dx + (p.y - pa.y) * dy) / len2 : 0;
      const tc = Math.max(0, Math.min(1, t));
      const ex = pa.x + tc * dx - p.x, ey = pa.y + tc * dy - p.y;
      const d2 = ex * ex + ey * ey;
      if (d2 > dmax) { dmax = d2; idx = i; }
    }
    if (dmax > sqTol && idx > 0) { keep[idx] = true; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Catmull-Rom spline through points → open cubic path (pencil smoothing). */
export function freehandD(rawPts: Pt[], tol: number): string {
  const pts = simplifyPoints(rawPts, tol);
  if (pts.length < 2) return "";
  const anchors: Anchor[] = pts.map((p, i) => {
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    const a: Anchor = { p: { ...p } };
    if (i > 0) a.in = { x: p.x - (next.x - prev.x) / 6, y: p.y - (next.y - prev.y) / 6 };
    if (i < pts.length - 1) a.out = { x: p.x + (next.x - prev.x) / 6, y: p.y + (next.y - prev.y) / 6 };
    return a;
  });
  return anchorsToD(anchors, false);
}

/* ---------- shape generators (all closed except line) ---------- */

const KAPPA = 0.5522847498;

export function rectD(x: number, y: number, w: number, h: number, r = 0): string {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr < 0.5) {
    return segsToPath([
      { t: "M", p: { x, y } }, { t: "L", p: { x: x + w, y } },
      { t: "L", p: { x: x + w, y: y + h } }, { t: "L", p: { x, y: y + h } }, { t: "Z" },
    ]);
  }
  const k = KAPPA * rr;
  const segs: Seg[] = [
    { t: "M", p: { x: x + rr, y } },
    { t: "L", p: { x: x + w - rr, y } },
    { t: "C", c1: { x: x + w - rr + k, y }, c2: { x: x + w, y: y + rr - k }, p: { x: x + w, y: y + rr } },
    { t: "L", p: { x: x + w, y: y + h - rr } },
    { t: "C", c1: { x: x + w, y: y + h - rr + k }, c2: { x: x + w - rr + k, y: y + h }, p: { x: x + w - rr, y: y + h } },
    { t: "L", p: { x: x + rr, y: y + h } },
    { t: "C", c1: { x: x + rr - k, y: y + h }, c2: { x, y: y + h - rr + k }, p: { x, y: y + h - rr } },
    { t: "L", p: { x, y: y + rr } },
    { t: "C", c1: { x, y: y + rr - k }, c2: { x: x + rr - k, y }, p: { x: x + rr, y } },
    { t: "Z" },
  ];
  return segsToPath(segs);
}

export function ellipseD(cx: number, cy: number, rx: number, ry: number): string {
  const kx = KAPPA * rx, ky = KAPPA * ry;
  return segsToPath([
    { t: "M", p: { x: cx - rx, y: cy } },
    { t: "C", c1: { x: cx - rx, y: cy - ky }, c2: { x: cx - kx, y: cy - ry }, p: { x: cx, y: cy - ry } },
    { t: "C", c1: { x: cx + kx, y: cy - ry }, c2: { x: cx + rx, y: cy - ky }, p: { x: cx + rx, y: cy } },
    { t: "C", c1: { x: cx + rx, y: cy + ky }, c2: { x: cx + kx, y: cy + ry }, p: { x: cx, y: cy + ry } },
    { t: "C", c1: { x: cx - kx, y: cy + ry }, c2: { x: cx - rx, y: cy + ky }, p: { x: cx - rx, y: cy } },
    { t: "Z" },
  ]);
}

function polyPoints(cx: number, cy: number, r: number, sides: number, innerRatio: number | null): Pt[] {
  const pts: Pt[] = [];
  const total = innerRatio === null ? sides : sides * 2;
  for (let i = 0; i < total; i++) {
    const isInner = innerRatio !== null && i % 2 === 1;
    const rad = isInner ? r * innerRatio : r;
    const a = -Math.PI / 2 + (i / total) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad });
  }
  return pts;
}

export function polygonD(cx: number, cy: number, r: number, sides: number): string {
  const pts = polyPoints(cx, cy, r, Math.max(3, Math.round(sides)), null);
  const segs: Seg[] = pts.map((p, i): Seg => (i === 0 ? { t: "M", p } : { t: "L", p }));
  segs.push({ t: "Z" });
  return segsToPath(segs);
}

export function starD(cx: number, cy: number, r: number, sides: number, innerRatio: number): string {
  const ratio = Math.max(0.05, Math.min(0.95, innerRatio));
  const pts = polyPoints(cx, cy, r, Math.max(3, Math.round(sides)), ratio);
  const segs: Seg[] = pts.map((p, i): Seg => (i === 0 ? { t: "M", p } : { t: "L", p }));
  segs.push({ t: "Z" });
  return segsToPath(segs);
}

export function lineD(a: Pt, b: Pt): string {
  return segsToPath([{ t: "M", p: { ...a } }, { t: "L", p: { ...b } }]);
}

/* ---------- simplify / straighten (approximating tools — honest names) ---------- */

/** Ramer–Douglas–Peucker over anchor points; kept anchors keep their handles.
 *  First subpath only (module note). This is an approximation by design. */
export function simplifyAnchorsD(d: string, tol: number): string {
  const { anchors, closed } = anchorList(d);
  if (anchors.length <= 2) return d;
  const pts = anchors.map((a) => a.p);
  const kept = simplifyPoints(closed ? [...pts, pts[0]] : pts, tol);
  const keepSet = new Set(kept.map((p) => `${p.x},${p.y}`));
  const out = anchors.filter((a) => keepSet.has(`${a.p.x},${a.p.y}`));
  if (out.length < 2) return d;
  return anchorsToD(out, closed);
}

/** "Straighten": pull every anchor toward the chord between its neighbours
 *  by `amount` (0..1). A gentle, reversible-by-undo reshape. */
export function straightenD(d: string, amount: number): string {
  const { anchors, closed } = anchorList(d);
  const n = anchors.length;
  if (n < 3) return d;
  const t = Math.max(0, Math.min(1, amount));
  const out = anchors.map((a, i) => {
    const prev = anchors[(i - 1 + n) % n].p, next = anchors[(i + 1) % n].p;
    const mx = (prev.x + next.x) / 2, my = (prev.y + next.y) / 2;
    const move = (pt: Pt): Pt => ({ x: pt.x + (mx - pt.x) * t * 0.5, y: pt.y + (my - pt.y) * t * 0.5 });
    const na: Anchor = { p: move(a.p) };
    if (a.in) na.in = move(a.in);
    if (a.out) na.out = move(a.out);
    return na;
  });
  return anchorsToD(out, closed);
}
