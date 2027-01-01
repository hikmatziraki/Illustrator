import type { ColorLayer } from "./types";
import { normalizeColor, parsePath, type Pt } from "./svg";

/**
 * EPS export targeting Adobe Illustrator 10 compatibility:
 *  - PostScript Level 2 (`%!PS-Adobe-3.0 EPSF-3.0`)
 *  - flat RGB fills only, via `setrgbcolor` grouped per color
 *  - NO transparency, gradients, strokes or fonts
 *  - `closepath fill` for every closed shape (no hairline gaps)
 *  - correct %%BoundingBox matching the scaled artboard
 *
 * SVG's y-down coordinates are flipped into PostScript's y-up space.
 */
export function buildEps(
  layers: ColorLayer[],
  width: number,
  height: number,
  longSide: number,
  title: string,
  /** Phase 1: export origin (artboard x/y) subtracted before scaling. */
  origin: { x: number; y: number } = { x: 0, y: 0 },
): string {
  const scale = longSide > 0 ? longSide / Math.max(width, height) : 1;
  const W = Math.max(1, Math.round(width * scale));
  const H = Math.max(1, Math.round(height * scale));
  const f = (n: number) => {
    const s = (Math.round(n * 100) / 100).toString();
    return s === "-0" ? "0" : s;
  };
  const X = (p: Pt) => f((p.x - origin.x) * scale);
  const Y = (p: Pt) => f(H - (p.y - origin.y) * scale);

  const out: string[] = [
    "%!PS-Adobe-3.0 EPSF-3.0",
    `%%Creator: Vector Studio`,
    `%%Title: ${title.replace(/[^\x20-\x7e]/g, "_")}`,
    `%%CreationDate: ${new Date().toISOString()}`,
    `%%Pages: 1`,
    `%%BoundingBox: 0 0 ${W} ${H}`,
    `%%EndComments`,
    `%%BeginProlog`,
    `%%EndProlog`,
    `%%Page: 1 1`,
    `0 0 ${W} ${H} rectclip`,
  ];

  for (const layer of layers) {
    if (!layer.visible || layer.paths.length === 0) continue;
    const hex = normalizeColor(layer.color).slice(1);
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    out.push(`${f3(r)} ${f3(g)} ${f3(b)} setrgbcolor`);
    for (const d of layer.paths) {
      const segs = parsePath(d);
      if (segs.length === 0) continue;
      out.push("newpath");
      for (const s of segs) {
        if (s.t === "M") out.push(`${X(s.p)} ${Y(s.p)} moveto`);
        else if (s.t === "L") out.push(`${X(s.p)} ${Y(s.p)} lineto`);
        else if (s.t === "C")
          out.push(`${X(s.c1)} ${Y(s.c1)} ${X(s.c2)} ${Y(s.c2)} ${X(s.p)} ${Y(s.p)} curveto`);
        else if (s.t === "Z") out.push("closepath");
      }
      out.push("closepath fill");
    }
  }

  out.push("showpage", "%%Trailer", "%%EOF", "");
  return out.join("\n");
}

function f3(n: number): string {
  return (Math.round(n * 1000) / 1000).toString();
}
