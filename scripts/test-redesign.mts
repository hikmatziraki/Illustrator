import assert from "node:assert/strict";
import { blankDoc, docFromResult, normalizeDoc, updateSourceImagePlacement } from "../src/lib/doc";
import { buildEps } from "../src/lib/eps";
import { artboardBackgroundLayer, buildSvg, parsePath } from "../src/lib/svg";
import { defaultTraceSettings, normalizeTraceSettings, PRESET_ORDER, toVtracerOptions } from "../src/lib/presets";
import { applyBackgroundOperation, computeImagePlacement, placeLayers, resizeForTrace } from "../src/lib/trace";
import type { TraceResult } from "../src/lib/types";

const close = (actual: number, expected: number, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

// Placement is based on native source dimensions, not the processing bitmap.
const artboard = { x: 100, y: 50, w: 400, h: 200 };
const fit = computeImagePlacement(800, 400, artboard, "fit");
close(fit.width, 400); close(fit.height, 200); close(fit.x, 100); close(fit.y, 50);
const fill = computeImagePlacement(800, 400, artboard, "fill");
close(fill.width, 400); close(fill.height, 200); // same aspect in this fixture
const original = computeImagePlacement(800, 400, artboard, "original");
close(original.width, 800); close(original.height, 400); close(original.scale, 1);
const wide = computeImagePlacement(800, 200, artboard, "fit");
close(wide.width, 400); close(wide.height, 100); close(wide.x, 100); close(wide.y, 100);

const placed = placeLayers([{ color: "#000000", visible: true, paths: ["M 0 0 L 10 0 L 10 10 Z"] }],
  { x: 100, y: 50, width: 400, height: 200 }, { width: 100, height: 50 });
const placedBounds = parsePath(placed[0].paths[0])[0];
assert.deepEqual(placedBounds, { t: "M", p: { x: 100, y: 50 } });
const placementDoc = blankDoc("placement", "Placement", 400, 200);
placementDoc.sourceImage = original;
const moved = updateSourceImagePlacement(placementDoc, { ...original, x: 120, width: 400, mode: "custom" });
assert.equal(moved.sourceImage?.mode, "custom");
close(moved.sourceImage?.x ?? 0, 120);

// Border-connected background removal leaves an enclosed foreground island.
const rgba = new Uint8ClampedArray(9 * 9 * 4);
for (let i = 0; i < rgba.length; i += 4) { rgba[i] = rgba[i + 1] = rgba[i + 2] = 255; rgba[i + 3] = 255; }
for (let y = 3; y <= 5; y++) for (let x = 3; x <= 5; x++) {
  const i = (y * 9 + x) * 4; rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
}
const removed = applyBackgroundOperation(rgba, 9, 9, {
  backgroundMode: "remove", customBackground: "original", backgroundColor: "",
  backgroundTolerance: 0, edgeRefine: false,
});
assert.equal(removed.pixels[(4 * 9 + 4) * 4 + 3], 255, "center foreground pixel remains opaque");
assert.equal(removed.pixels[0 + 3], 0, "border background becomes transparent");
assert.equal(applyBackgroundOperation(rgba, 9, 9, {
  backgroundMode: "preserve", customBackground: "original", backgroundColor: "",
  backgroundTolerance: 24, edgeRefine: false,
}).removed, 0, "preserve is a true no-op");

// New preset settings map to real VTracer options and migrate old settings safely.
assert.equal(PRESET_ORDER.length, 8);
for (const id of PRESET_ORDER) {
  const settings = defaultTraceSettings(id);
  assert.equal(settings.preset, id);
  assert.ok(toVtracerOptions(settings));
}
const migrated = normalizeTraceSettings({ preset: "logo", removeBackground: true, colors: 999 });
assert.equal(migrated.backgroundMode, "remove");
assert.equal(migrated.colors, 64);
assert.equal(normalizeTraceSettings({ processingMaxDimension: 1 }).processingMaxDimension, 1600);

// A prepared artboard survives a trace and optional sheet layer is explicit.
const doc = blankDoc("prepared", "Prepared", 400, 200);
doc.artboards[0].background = { mode: "color", color: "#123456", includeLayer: true };
const result: TraceResult = { width: 400, height: 200, layers: [], pathCount: 0, anchorCount: 0, ms: 1 };
const traced = docFromResult("prepared", "Prepared", result, doc, "px", { preserveArtboard: true });
assert.equal(traced.artboards[0].w, 400); assert.equal(traced.artboards[0].h, 200);
assert.equal(traced.artboards[0].background?.color, "#123456");
const background = artboardBackgroundLayer(traced.artboards[0]);
assert.ok(background); assert.equal(background.color, "#123456");
const svg = buildSvg([background, ...traced.layers], 400, 200, 400);
assert.match(svg, /Artboard background/); assert.match(svg, /#123456/);
const eps = buildEps([background, ...traced.layers], 400, 200, 400, "Prepared");
assert.match(eps, /0\.071 0\.204 0\.337 setrgbcolor/);
const withoutLayer = artboardBackgroundLayer({ ...traced.artboards[0], background: { ...traced.artboards[0].background!, includeLayer: false } });
assert.equal(withoutLayer, null, "includeLayer=false must omit the export layer");
assert.doesNotMatch(buildSvg(traced.layers, 400, 200, 400), /Artboard background/);
assert.doesNotMatch(buildEps(traced.layers, 400, 200, 400, "Prepared"), /0\.071 0\.204 0\.337 setrgbcolor/);
assert.equal(artboardBackgroundLayer({ ...traced.artboards[0], background: { mode: "transparent", includeLayer: true } }), null);
assert.equal(normalizeDoc({ ...traced, sourceImage: { sourceWidth: -1 } }), null);

// Downscaling does not change the source placement contract.
const resized = resizeForTrace(new Uint8ClampedArray(400 * 200 * 4), 400, 200, 100);
assert.equal(resized.width, 100); assert.equal(resized.height, 50);
console.log("redesign: all focused checks passed");
