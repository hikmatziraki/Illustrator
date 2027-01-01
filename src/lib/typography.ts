import * as opentype from "opentype.js";
import type { Font } from "opentype.js";
import type { TextFontFamily, TextStyle } from "./types";

/** Self-hosted, open-licensed fonts. The TTF files are converted from the
 *  corresponding Fontsource WOFF2 files at development time so opentype.js can
 *  read them directly in the browser without a network font service. */
export const TEXT_FONT_CATALOG: readonly {
  family: TextFontFamily;
  label: string;
  weights: readonly (400 | 700)[];
  license: string;
}[] = [
  { family: "Inter", label: "Inter", weights: [400, 700], license: "/fonts/Inter-LICENSE.txt" },
  { family: "Roboto Mono", label: "Roboto Mono", weights: [400, 700], license: "/fonts/Roboto-Mono-LICENSE.txt" },
];

export function textFontAsset(family: TextFontFamily, weight: 400 | 700): string {
  return `/fonts/${family === "Inter" ? "inter" : "roboto-mono"}-${weight}.ttf`;
}

const fontCache = new Map<string, Promise<Font>>();

/** Parse a font buffer explicitly; useful for tests and for callers that already
 *  have a local font asset. No font data is fetched from a third party. */
export function parseTextFont(buffer: ArrayBuffer): Font {
  return opentype.parse(buffer);
}

export function loadTextFont(family: TextFontFamily, weight: 400 | 700): Promise<Font> {
  const key = `${family}:${weight}`;
  const cached = fontCache.get(key);
  if (cached) return cached;
  const request = fetch(textFontAsset(family, weight)).then(async (response) => {
    if (!response.ok) throw new Error(`Could not load ${family} ${weight}.`);
    return parseTextFont(await response.arrayBuffer());
  }).catch((error) => {
    fontCache.delete(key);
    throw error;
  });
  fontCache.set(key, request);
  return request;
}

export interface TextFontSnapshot {
  font: Font | null;
  error: string | null;
}

const fontSnapshots = new Map<string, TextFontSnapshot>();
const fontListeners = new Set<() => void>();
const snapshotKey = (family: TextFontFamily, weight: 400 | 700) => `${family}:${weight}`;

export function getTextFontSnapshot(family: TextFontFamily, weight: 400 | 700): TextFontSnapshot {
  const key = snapshotKey(family, weight);
  let snapshot = fontSnapshots.get(key);
  if (!snapshot) {
    snapshot = { font: null, error: null };
    fontSnapshots.set(key, snapshot);
  }
  return snapshot;
}

export function subscribeToTextFont(family: TextFontFamily, weight: 400 | 700, listener: () => void): () => void {
  const key = snapshotKey(family, weight);
  fontListeners.add(listener);
  void loadTextFont(family, weight).then((font) => {
    fontSnapshots.set(key, { font, error: null });
    fontListeners.forEach((notify) => notify());
  }).catch((error: unknown) => {
    fontSnapshots.set(key, { font: null, error: error instanceof Error ? error.message : String(error) });
    fontListeners.forEach((notify) => notify());
  });
  return () => { fontListeners.delete(listener); };
}

export interface TextOutline {
  /** SVG path data in document coordinates. Empty when there are no visible
   *  glyphs (for example, a string containing only whitespace). */
  d: string;
  /** Maximum line advance width, excluding tracking after the final glyph. */
  width: number;
  /** Layout height, including the configured leading. */
  height: number;
  lineCount: number;
  /** Actual outline bounds, useful for validating finite canvas geometry. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

interface LineLayout {
  glyphs: ReturnType<Font["charToGlyph"]>[];
  width: number;
}

function layoutLine(font: Font, line: string, style: TextStyle): LineLayout {
  const characters = Array.from(line);
  const glyphs = characters.map((character) => font.charToGlyph(character));
  const scale = style.fontSize / font.unitsPerEm;
  let width = 0;
  glyphs.forEach((glyph, index) => {
    if (index > 0) {
      const previous = glyphs[index - 1];
      width += font.getKerningValue(previous, glyph) * scale + style.tracking;
    }
    width += (glyph.advanceWidth ?? font.unitsPerEm / 2) * scale;
  });
  return { glyphs, width };
}

/**
 * Convert text to vector outlines using font metrics rather than browser text
 * measurement. Each glyph is placed from its own advance and kerning values;
 * tracking is applied between glyphs and leading between baselines. The result
 * is ordinary SVG path data, so it works in canvas, SVG, PNG and ZIP exports.
 */
export function outlineText(style: TextStyle, font: Font): TextOutline {
  const lines = style.content.replace(/\r\n?/g, "\n").split("\n");
  const layouts = lines.map((line) => layoutLine(font, line, style));
  const maxWidth = layouts.reduce((max, line) => Math.max(max, line.width), 0);
  const scale = style.fontSize / font.unitsPerEm;
  const path = new opentype.Path();
  let hasGeometry = false;

  layouts.forEach((layout, lineIndex) => {
    const alignmentOffset = style.align === "center" ? (maxWidth - layout.width) / 2
      : style.align === "right" ? maxWidth - layout.width : 0;
    let penX = style.x + alignmentOffset;
    const baseline = style.y + lineIndex * style.fontSize * style.leading;
    layout.glyphs.forEach((glyph, glyphIndex) => {
      if (glyphIndex > 0) {
        penX += font.getKerningValue(layout.glyphs[glyphIndex - 1], glyph) * scale + style.tracking;
      }
      const glyphPath = glyph.getPath(penX, baseline, style.fontSize);
      if (glyphPath.commands.length) {
        path.extend(glyphPath);
        hasGeometry = true;
      }
      penX += (glyph.advanceWidth ?? font.unitsPerEm / 2) * scale;
    });
  });

  const bounds = hasGeometry ? path.getBoundingBox() : null;
  return {
    d: hasGeometry ? path.toPathData(3) : "",
    width: maxWidth,
    height: lines.length * style.fontSize * style.leading,
    lineCount: lines.length,
    bounds: bounds ? { minX: bounds.x1, minY: bounds.y1, maxX: bounds.x2, maxY: bounds.y2 } : null,
  };
}

/** Validate a style at the engine boundary as well as in the document schema. */
export function validateTextStyle(style: TextStyle): string | null {
  if (!style.content.length || style.content.length > 10000) return "Enter up to 10,000 characters.";
  if (!Number.isFinite(style.fontSize) || style.fontSize <= 0 || style.fontSize > 2000) return "Font size must be between 0 and 2000.";
  if (!Number.isFinite(style.tracking) || Math.abs(style.tracking) > 2000) return "Tracking is outside the supported range.";
  if (!Number.isFinite(style.leading) || style.leading < 0.5 || style.leading > 4) return "Leading must be between 0.5 and 4.";
  if (!Number.isFinite(style.x) || !Number.isFinite(style.y)) return "Text position must be finite.";
  return null;
}
