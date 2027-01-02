import assert from "node:assert/strict";
import {
  cropForTrace,
} from "../src/lib/trace";
import {
  fullImageCrop, placementDeltaMatrix, processingPlacementMatrix, resizeImagePlacement,
  rotatedImageHandlePoints, sourcePlacementMatrix,
} from "../src/lib/image-transform";
import { applyMatrix } from "../src/lib/geometry";
import { blankDoc, updateArtboard, updateSourceImagePlacement } from "../src/lib/doc";
import { buildSvg, parsePath } from "../src/lib/svg";
import { buildEps } from "../src/lib/eps";

const close = (actual: number, expected: number, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
const pointClose = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
  close(actual.x, expected.x); close(actual.y, expected.y);
};

const full = {
  sourceWidth: 800, sourceHeight: 400, x: 100, y: 50,
  width: 400, height: 200, scale: 0.5,
};
const fullMatrix = sourcePlacementMatrix(full);
pointClose(applyMatrix(fullMatrix, { x: 0, y: 0 }), { x: 100, y: 50 });
pointClose(applyMatrix(fullMatrix, { x: 800, y: 400 }), { x: 500, y: 250 });

const cropped = {
  ...full, x: 10, y: 20, width: 200, height: 100, scale: 0.5,
  crop: { x: 100, y: 50, width: 400, height: 200 },
};
const cropMatrix = sourcePlacementMatrix(cropped);
pointClose(applyMatrix(cropMatrix, { x: 100, y: 50 }), { x: 10, y: 20 });
pointClose(applyMatrix(cropMatrix, { x: 500, y: 250 }), { x: 210, y: 120 });

const rotated = {
  sourceWidth: 100, sourceHeight: 50, x: 0, y: 0,
  width: 100, height: 50, scale: 1, rotation: 90,
};
pointClose(applyMatrix(sourcePlacementMatrix(rotated), { x: 0, y: 0 }), { x: 75, y: -25 });
pointClose(applyMatrix(processingPlacementMatrix(rotated, { width: 100, height: 50 }), { x: 100, y: 50 }), { x: 25, y: 75 });

const previous = { ...full, x: 10, y: 20, width: 100, height: 50, scale: 0.125 };
const next = { ...previous, x: 30, y: 40, width: 200, height: 100, scale: 0.25 };
const delta = placementDeltaMatrix(previous, next);
pointClose(applyMatrix(delta, { x: 10, y: 20 }), { x: 30, y: 40 });
pointClose(applyMatrix(delta, { x: 110, y: 70 }), { x: 230, y: 140 });

const resized = resizeImagePlacement(previous, "se", { x: 210, y: 120 }, true);
close(resized.width, 200); close(resized.height, 100);
close(resized.x, 10); close(resized.y, 20);
const independent = resizeImagePlacement(previous, "e", { x: 160, y: 999 }, false);
close(independent.width, 150); close(independent.height, 50);

const rotatedOriginal = { ...rotated, x: 0, y: 0, width: 100, height: 50 };
const rotatedResize = resizeImagePlacement(rotatedOriginal, "se", { x: -25, y: 175 }, true);
close(rotatedResize.width, 200); close(rotatedResize.height, 100);
const originalHandles = rotatedImageHandlePoints(rotatedOriginal);
const resizedHandles = rotatedImageHandlePoints(rotatedResize);
pointClose(resizedHandles.nw, originalHandles.nw);

// Every handle must keep its opposite anchor fixed, including after rotation.
const opposite = { nw: "se", n: "s", ne: "sw", e: "w", se: "nw", s: "n", sw: "ne", w: "e" } as const;
for (const angle of [0, 30, 90, 180, 275]) {
  const placement = { ...rotatedOriginal, rotation: angle };
  const handles = rotatedImageHandlePoints(placement);
  for (const handle of Object.keys(opposite) as (keyof typeof opposite)[]) {
    const pointer = { x: handles[handle].x + 37, y: handles[handle].y - 21 };
    const next = resizeImagePlacement(placement, handle, pointer, true);
    pointClose(rotatedImageHandlePoints(next)[opposite[handle]], handles[opposite[handle]]);
  }
}

const rgba = new Uint8ClampedArray(4 * 4 * 4);
for (let i = 0; i < 16; i++) { rgba[i * 4] = i; rgba[i * 4 + 3] = 255; }
const before = rgba.slice();
const croppedPixels = cropForTrace(rgba, 4, 4, 4, 4, { x: 1, y: 1, width: 2, height: 2 });
assert.equal(croppedPixels.width, 2); assert.equal(croppedPixels.height, 2);
assert.equal(croppedPixels.pixels[0], 5); assert.equal(croppedPixels.pixels[4], 6);
assert.deepEqual(rgba, before, "crop must not mutate the original decoded buffer");
assert.throws(() => cropForTrace(rgba, 4, 4, 4, 4, { x: 3, y: 0, width: 2, height: 2 }), /crop/i);

const doc = blankDoc("image-transform", "Image transform", 400, 200);
doc.sourceImage = full;
doc.layers = [{ id: "l1", color: "#000000", visible: true, paths: [
  { id: "source-path", d: "M 100 50 L 500 50 L 500 250 Z", sourceImage: true },
] }];
const originalPath = doc.layers[0].paths[0].d;
const resizedArtboard = updateArtboard(doc, doc.activeArtboardId, { w: 800, h: 400 });
assert.deepEqual(resizedArtboard.sourceImage, doc.sourceImage);
assert.equal(resizedArtboard.layers[0].paths[0].d, originalPath, "artboard resize must not stretch source paths");
const movedDoc = updateSourceImagePlacement(doc, { ...full, x: 120, mode: "custom" });
assert.equal(movedDoc.sourceImage?.x, 120);
assert.notEqual(movedDoc.layers[0].paths[0].d, originalPath);
assert.equal(parsePath(movedDoc.layers[0].paths[0].d)[0].t, "M");
assert.deepEqual(fullImageCrop(800, 400), { x: 0, y: 0, width: 800, height: 400 });

const exportLayers = [{ color: "#000000", visible: true, paths: ["M 0 0 L 100 0 L 100 50 L 0 50 Z"] }];
const customSvg = buildSvg(exportLayers, 100, 50, 100, { outputWidth: 800, outputHeight: 300, stretch: true });
assert.match(customSvg, /width="800" height="300" preserveAspectRatio="none"/);
const customEps = buildEps(exportLayers, 100, 50, 100, "custom", { x: 0, y: 0 }, { outputWidth: 800, outputHeight: 300 });
assert.match(customEps, /%%BoundingBox: 0 0 800 300/);
assert.match(customEps, /800 300 lineto/, "EPS scales both axes independently");

const strokedLayers = [{ color: "#000000", visible: true, paths: ["M 0 0 L 100 0"] }];
const strokedEps = buildEps(strokedLayers, 100, 50, 100, "stroked-custom", { x: 0, y: 0 }, {
  outputWidth: 800, outputHeight: 300,
  pathMeta: [[{ group: null, fill: "none", stroke: "#00FF00", strokeWidth: 2 }]],
});
assert.match(strokedEps, /8 0 0 -6 0 300 concat/, "EPS applies the non-uniform viewport to strokes");
assert.match(strokedEps, /2 setlinewidth/, "EPS keeps source stroke units under the CTM");
assert.match(strokedEps, /0 0 moveto\n100 0 lineto\nstroke\ngrestore/, "EPS stroke geometry uses the transformed path");
const uniformEps = buildEps(strokedLayers, 100, 50, 200, "stroked-uniform", { x: 0, y: 0 }, {
  pathMeta: [[{ group: null, fill: "none", stroke: "#00FF00", strokeWidth: 2 }]],
});
assert.match(uniformEps, /4 setlinewidth/, "Uniform EPS scaling still scales stroke width");
assert.doesNotMatch(uniformEps, / concat/, "Uniform EPS output does not need a CTM");

// 3:2 cannot be represented exactly by a 2x1 pixel viewport. Locked output
// uses SVG's centered meet transform (0.5 scale, 0.25 x offset), not a stretch.
const roundedLayers = [{ color: "#000000", visible: true, paths: ["M 0 0 L 3 2"] }];
const roundedMeta = {
  outputWidth: 2, outputHeight: 1, stretch: false,
  pathMeta: [[{ group: null, fill: "none", stroke: "#00FF00", strokeWidth: 2 }]],
};
const roundedSvg = buildSvg(roundedLayers, 3, 2, 3, roundedMeta);
assert.doesNotMatch(roundedSvg, /preserveAspectRatio="none"/);
const roundedEps = buildEps(roundedLayers, 3, 2, 3, "rounded-locked", { x: 0, y: 0 }, roundedMeta);
assert.match(roundedEps, /0.25 1 moveto\n1.75 0 lineto/, "Locked EPS matches SVG's rounded uniform viewport");
assert.match(roundedEps, /1 setlinewidth/, "Locked EPS uses the same uniform stroke scale");

console.log("image-transform: all focused checks passed");
