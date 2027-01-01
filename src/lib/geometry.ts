/** Small, dependency-free geometry primitives shared by the editor. */

export interface Point { x: number; y: number }
export interface BBox { minX: number; minY: number; maxX: number; maxY: number }
export interface AffineMatrix { a: number; b: number; c: number; d: number; e: number; f: number }

export const identityMatrix = (): AffineMatrix => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
export const applyMatrix = (m: AffineMatrix, p: Point): Point => ({
  x: m.a * p.x + m.c * p.y + m.e,
  y: m.b * p.x + m.d * p.y + m.f,
});
export const multiplyMatrix = (m: AffineMatrix, n: AffineMatrix): AffineMatrix => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f,
});
export const translateMatrix = (dx: number, dy: number): AffineMatrix => ({ ...identityMatrix(), e: dx, f: dy });
export const scaleMatrix = (sx: number, sy: number, cx = 0, cy = 0): AffineMatrix => ({
  a: sx, b: 0, c: 0, d: sy,
  e: cx - sx * cx,
  f: cy - sy * cy,
});
export const rotateMatrix = (degrees: number, cx = 0, cy = 0): AffineMatrix => {
  const r = (degrees * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  return {
    a: cos, b: sin, c: -sin, d: cos,
    e: cx - cos * cx + sin * cy,
    f: cy - sin * cx - cos * cy,
  };
};
export const reflectMatrix = (angleDegrees: number, pivot: Point): AffineMatrix => {
  const a = (angleDegrees * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  return {
    a: cos * cos - sin * sin,
    b: 2 * sin * cos,
    c: 2 * sin * cos,
    d: sin * sin - cos * cos,
    e: pivot.x - (cos * cos - sin * sin) * pivot.x - 2 * sin * cos * pivot.y,
    f: pivot.y - 2 * sin * cos * pivot.x - (sin * sin - cos * cos) * pivot.y,
  };
};
export const isIdentityMatrix = (m: AffineMatrix): boolean =>
  Math.abs(m.a - 1) < 1e-9 && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 &&
  Math.abs(m.d - 1) < 1e-9 && Math.abs(m.e) < 1e-9 && Math.abs(m.f) < 1e-9;

export function bboxOf(points: Point[]): BBox | null {
  if (!points.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}
export function unionBBox(a: BBox | null, b: BBox | null): BBox | null {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}
export function transformBBox(box: BBox, m: AffineMatrix): BBox {
  const points = [
    applyMatrix(m, { x: box.minX, y: box.minY }), applyMatrix(m, { x: box.maxX, y: box.minY }),
    applyMatrix(m, { x: box.minX, y: box.maxY }), applyMatrix(m, { x: box.maxX, y: box.maxY }),
  ];
  return bboxOf(points)!;
}
export function boxesIntersect(a: BBox, b: BBox, padding = 0): boolean {
  return a.minX <= b.maxX + padding && a.maxX + padding >= b.minX && a.minY <= b.maxY + padding && a.maxY + padding >= b.minY;
}
export function boxContainsPoint(box: BBox, p: Point): boolean {
  return p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY;
}

/** A tiny spatial hash used to avoid scanning every path during pointer hit tests. */
export class SpatialIndex<T extends { id: string; box: BBox }> {
  private readonly cellSize: number;
  private readonly cells = new Map<string, Set<T>>();
  private readonly values = new Map<string, T>();
  constructor(cellSize = 256) { this.cellSize = Math.max(1, cellSize); }
  clear() { this.cells.clear(); this.values.clear(); }
  add(value: T) {
    this.values.set(value.id, value);
    for (const key of this.keys(value.box)) {
      let cell = this.cells.get(key);
      if (!cell) { cell = new Set(); this.cells.set(key, cell); }
      cell.add(value);
    }
  }
  remove(id: string) {
    const old = this.values.get(id);
    if (!old) return;
    this.values.delete(id);
    for (const key of this.keys(old.box)) this.cells.get(key)?.delete(old);
  }
  query(box: BBox, padding = 0): T[] {
    const found = new Map<string, T>();
    for (const key of this.keys({ minX: box.minX - padding, minY: box.minY - padding, maxX: box.maxX + padding, maxY: box.maxY + padding })) {
      for (const value of this.cells.get(key) ?? []) if (boxesIntersect(value.box, box, padding)) found.set(value.id, value);
    }
    return [...found.values()];
  }
  all(): T[] { return [...this.values.values()]; }
  private keys(box: BBox): string[] {
    const x0 = Math.floor(box.minX / this.cellSize), x1 = Math.floor(box.maxX / this.cellSize);
    const y0 = Math.floor(box.minY / this.cellSize), y1 = Math.floor(box.maxY / this.cellSize);
    const keys: string[] = [];
    // Avoid unbounded allocation for corrupt or enormous coordinates.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 100000) return [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) keys.push(`${x}:${y}`);
    return keys;
  }
}
