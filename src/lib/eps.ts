import type { ColorLayer, PathMeta } from "./types";
import { normalizeColor, parsePath, type Pt } from "./svg";
import { hexToRgb } from "./color";

/**
 * EPS export targeting Adobe Illustrator 10 compatibility:
 *  - PostScript Level 2 (`%!PS-Adobe-3.0 EPSF-3.0`)
 *  - flat RGB fills via `setrgbcolor`; per-path strokes via
 *    `setlinewidth`/`stroke` when styled (Phase 2)
 *  - NO transparency (per-path opacity is dropped), gradients or fonts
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
  /** Phase 2: per-path styles. Opacity is NOT representable in EPS Level 2
   *  and is dropped (documented in the UI export note). */
  meta?: { pathMeta?: PathMeta[][] },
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

  let curColor = "";
  const setColor = (hexColor: string) => {
    const norm = normalizeColor(hexColor);
    if (norm === curColor) return;
    curColor = norm;
    const hex = norm.slice(1);
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    out.push(`${f3(r)} ${f3(g)} ${f3(b)} setrgbcolor`);
  };

  layers.forEach((layer, li) => {
    if (!layer.visible || layer.paths.length === 0) return;
    layer.paths.forEach((d, pi) => {
      const segs = parsePath(d);
      if (segs.length === 0) return;
      const m = meta?.pathMeta?.[li]?.[pi];
      if (m?.visible === false) return;
      const effFill = m?.fill ?? layer.color;
      const effStroke = m?.stroke;
      const strokeW = (m?.strokeWidth ?? 1) * scale;
      const paintPath: string[] = ["newpath"];
      for (const s of segs) {
        if (s.t === "M") paintPath.push(`${X(s.p)} ${Y(s.p)} moveto`);
        else if (s.t === "L") paintPath.push(`${X(s.p)} ${Y(s.p)} lineto`);
        else if (s.t === "C")
          paintPath.push(`${X(s.c1)} ${Y(s.c1)} ${X(s.c2)} ${Y(s.c2)} ${X(s.p)} ${Y(s.p)} curveto`);
        else if (s.t === "Z") paintPath.push("closepath");
      }
      const fillRgb = !effFill.startsWith("url(") ? hexToRgb(effFill) : null;
      if (effFill !== "none" && fillRgb) {
        setColor(effFill);
        out.push(...paintPath, "closepath fill");
      }
      if (effStroke || effFill === "none" || (effFill !== "none" && !fillRgb)) {
        // Fill "none" with no stroke would be invisible — fall back to a
        // 1-unit hairline in the layer color so nothing is silently lost.
        setColor(hexToRgb(effStroke ?? layer.color) ? (effStroke ?? layer.color) : layer.color);
        out.push(`${f(Math.max(0.01, strokeW))} setlinewidth`, ...paintPath, "stroke");
      }
    });
  });

  out.push("showpage", "%%Trailer", "%%EOF", "");
  return out.join("\n");
}

function f3(n: number): string {
  return (Math.round(n * 1000) / 1000).toString();
}
