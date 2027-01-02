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
  meta?: { pathMeta?: PathMeta[][]; outputWidth?: number; outputHeight?: number; stretch?: boolean },
): string {
  const scale = longSide > 0 ? longSide / Math.max(width, height) : 1;
  const W = meta?.outputWidth && meta.outputWidth > 0
    ? Math.max(1, Math.round(meta.outputWidth))
    : Math.max(1, Math.round(width * scale));
  const H = meta?.outputHeight && meta.outputHeight > 0
    ? Math.max(1, Math.round(meta.outputHeight))
    : Math.max(1, Math.round(height * scale));
  const hasExplicitOutput = !!(meta?.outputWidth && meta.outputWidth > 0 || meta?.outputHeight && meta.outputHeight > 0);
  const viewportScaleX = W / width;
  const viewportScaleY = H / height;
  // SVG defaults to xMidYMid meet. A custom unlocked viewport opts into
  // preserveAspectRatio="none"; locked/rounded outputs must use the same
  // centered uniform transform in EPS rather than stretching each axis.
  const stretch = meta?.stretch ?? (hasExplicitOutput && Math.abs(viewportScaleX - viewportScaleY) > 1e-9);
  const scaleX = stretch ? viewportScaleX : Math.min(viewportScaleX, viewportScaleY);
  const scaleY = stretch ? viewportScaleY : scaleX;
  const offsetX = stretch ? 0 : (W - width * scaleX) / 2;
  const offsetY = stretch ? 0 : (H - height * scaleY) / 2;
  const nonUniform = Math.abs(scaleX - scaleY) > 1e-9;
  const f = (n: number) => {
    const s = (Math.round(n * 100) / 100).toString();
    return s === "-0" ? "0" : s;
  };
  const X = (p: Pt) => f((p.x - origin.x) * scaleX + offsetX);
  const Y = (p: Pt) => f(H - ((p.y - origin.y) * scaleY + offsetY));
  const makePaintPath = (segs: ReturnType<typeof parsePath>, rawCoordinates = false) => {
    const point = (p: Pt) => rawCoordinates
      ? `${f(p.x - origin.x)} ${f(p.y - origin.y)}`
      : `${X(p)} ${Y(p)}`;
    const paintPath: string[] = ["newpath"];
    for (const s of segs) {
      if (s.t === "M") paintPath.push(`${point(s.p)} moveto`);
      else if (s.t === "L") paintPath.push(`${point(s.p)} lineto`);
      else if (s.t === "C")
        paintPath.push(`${point(s.c1)} ${point(s.c2)} ${point(s.p)} curveto`);
      else if (s.t === "Z") paintPath.push("closepath");
    }
    return paintPath;
  };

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
      const sourceStrokeWidth = m?.strokeWidth ?? 1;
      const strokeW = sourceStrokeWidth * scaleX;
      const paintPath = makePaintPath(segs);
      const fillRgb = !effFill.startsWith("url(") ? hexToRgb(effFill) : null;
      if (effFill !== "none" && fillRgb) {
        setColor(effFill);
        out.push(...paintPath, "closepath fill");
      }
      if (effStroke || effFill === "none" || (effFill !== "none" && !fillRgb)) {
        // Fill "none" with no stroke would be invisible — fall back to a
        // 1-unit hairline in the layer color so nothing is silently lost.
        setColor(hexToRgb(effStroke ?? layer.color) ? (effStroke ?? layer.color) : layer.color);
        if (nonUniform) {
          // SVG's preserveAspectRatio="none" transforms the stroke outline as
          // well as its geometry. Construct the stroke in source units under
          // the equivalent PostScript CTM instead of giving it one uniform
          // width. The fill above stays in device coordinates for compatibility
          // with existing EPS readers.
          out.push(
            "gsave",
            `${f(scaleX)} 0 0 ${f(-scaleY)} ${f(offsetX)} ${f(H - offsetY)} concat`,
            `${f(Math.max(0.01, sourceStrokeWidth))} setlinewidth`,
            ...makePaintPath(segs, true),
            "stroke",
            "grestore",
          );
        } else {
          out.push(`${f(Math.max(0.01, strokeW))} setlinewidth`, ...paintPath, "stroke");
        }
      }
    });
  });

  out.push("showpage", "%%Trailer", "%%EOF", "");
  return out.join("\n");
}

function f3(n: number): string {
  return (Math.round(n * 1000) / 1000).toString();
}
