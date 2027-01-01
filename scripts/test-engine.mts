/**
 * Engine test: runs the vendored VTracer WASM (same bytes the browser worker
 * fetches) over four synthetic cases, builds SVG + EPS through the app's own
 * exporters, validates EPS constraints, and writes outputs to test-output/.
 * Run: npm run test:engine   (then: python3 scripts/render-eps.py)
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { initVtracer, vectorize_rgba } from "../src/lib/vtracer/vtracer_wasm.mjs";
import { PRESET_DEFAULTS, toVtracerOptions, artboardLongSide } from "../src/lib/presets";
import { buildSvg, parseSvgToLayers, countAnchors, layerPathCount, punchWhiteHoles, pathContainsPoint, pathBBox, filterBackgroundLayers, translatePathD, slicePathByLine, flattenPath } from "../src/lib/svg";
import { buildEps } from "../src/lib/eps";
import type { PresetId } from "../src/lib/types";

type RGBA = { data: Uint8ClampedArray; w: number; h: number };
function canvas(w: number, h: number, fill: [number, number, number] = [255, 255, 255, 255] as never): RGBA {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = fill[0]; d[i * 4 + 1] = fill[1]; d[i * 4 + 2] = fill[2]; d[i * 4 + 3] = 255; }
  return { data: d, w, h };
}
const setPx = (c: RGBA, x: number, y: number, col: [number, number, number]) => {
  if (x < 0 || y < 0 || x >= c.w || y >= c.h) return;
  const i = (y * c.w + x) * 4; c.data[i] = col[0]; c.data[i + 1] = col[1]; c.data[i + 2] = col[2]; c.data[i + 3] = 255;
};
function disc(c: RGBA, cx: number, cy: number, r: number, col: [number, number, number]) {
  for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++)
    if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) setPx(c, x, y, col);
}
function rect(c: RGBA, x0: number, y0: number, x1: number, y1: number, col: [number, number, number]) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setPx(c, x, y, col);
}
function poly(c: RGBA, pts: [number, number][], col: [number, number, number]) {
  const inside = (x: number, y: number) => {
    let ins = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  };
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++)
    for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) if (inside(x, y)) setPx(c, x, y, col);
}

// 1 — silhouette with a counter (hole), transparency background via alpha path is tested separately
function silhouette(): RGBA {
  const c = canvas(600, 600);
  disc(c, 300, 115, 55, [0, 0, 0]);
  poly(c, [[300, 180], [215, 330], [245, 560], [285, 560], [300, 400], [320, 560], [365, 560], [390, 330]], [0, 0, 0]);
  disc(c, 300, 125, 14, [255, 255, 255]); // eye hole
  return c;
}
// 2 — flat logo
function logo(): RGBA {
  const c = canvas(800, 500);
  rect(c, 60, 60, 420, 300, [20, 99, 216]);
  poly(c, [[240, 110], [335, 255], [150, 255]], [255, 194, 28]);
  rect(c, 470, 110, 720, 160, [230, 59, 46]);
  disc(c, 585, 265, 65, [25, 169, 116]);
  return c;
}
// 3 — flat illustration
function illustration(): RGBA {
  const c = canvas(900, 700, [191, 227, 255]);
  disc(c, 200, 220, 120, [255, 140, 66]);
  disc(c, 450, 180, 90, [123, 211, 137]);
  disc(c, 650, 300, 140, [90, 169, 230]);
  disc(c, 300, 480, 110, [229, 99, 153]);
  disc(c, 600, 520, 80, [255, 209, 102]);
  poly(c, [[0, 700], [200, 470], [420, 700]], [63, 125, 83]);
  poly(c, [[330, 700], [560, 520], [760, 700]], [45, 90, 61]);
  rect(c, 0, 640, 900, 700, [36, 64, 46]);
  return c;
}
// 4 — photo-ish noisy gradient + blobs (deterministic PRNG)
function photo(): RGBA {
  const c = canvas(900, 650, [120, 120, 130]);
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const n = (rnd() - 0.5) * 28;
    setPx(c, x, y, [
      Math.round(90 + (120 * x) / c.w + n),
      Math.round(80 + (100 * y) / c.h + n),
      Math.round(150 - (60 * (x + y)) / (c.w + c.h) + n),
    ]);
  }
  disc(c, 250, 220, 110, [220, 120, 60]);
  disc(c, 550, 350, 160, [60, 140, 90]);
  disc(c, 700, 170, 80, [200, 190, 80]);
  return c;
}

const cases: { name: string; preset: PresetId; img: () => RGBA }[] = [
  { name: "silhouette", preset: "silhouette", img: silhouette },
  { name: "logo", preset: "logo", img: logo },
  { name: "illustration", preset: "illustration", img: illustration },
  { name: "photo", preset: "photo", img: photo },
];

await initVtracer(readFileSync(new URL("../public/vtracer_wasm_bg.wasm", import.meta.url)));
mkdirSync(new URL("../test-output", import.meta.url), { recursive: true });

let failures = 0;
for (const tc of cases) {
  const started = Date.now();
  const settings = PRESET_DEFAULTS[tc.preset];
  const img = tc.img();
  const svgRaw = vectorize_rgba(img.data as unknown as Uint8Array, img.w, img.h, toVtracerOptions(settings));
  const parsed = parseSvgToLayers(svgRaw);
  const layers = parsed.layers;
  const paths = layerPathCount(layers);
  const anchors = countAnchors(layers);
  const longSide = artboardLongSide(settings, parsed.width, parsed.height);
  const svg = buildSvg(layers, parsed.width, parsed.height, longSide);
  const eps = buildEps(layers, parsed.width, parsed.height, longSide, tc.name);

  const issues: string[] = [];
  if (paths === 0) issues.push("no paths traced");
  if (/<image/.test(svg)) issues.push("SVG embeds a raster image");
  if (!eps.startsWith("%!PS-Adobe-3.0 EPSF-3.0")) issues.push("EPS header wrong");
  const bbox = eps.match(/%%BoundingBox: 0 0 (\d+) (\d+)/);
  if (!bbox) issues.push("EPS BoundingBox missing");
  else if (Math.max(+bbox[1], +bbox[2]) !== 4096) issues.push(`EPS BoundingBox long side ${Math.max(+bbox[1], +bbox[2])} != 4096`);
  for (const banned of ["setalpha", "findfont", "ashow", "stroke", "shfill"]) {
    if (new RegExp(`(^|\\n)[^%]*\\b${banned}\\b`).test(eps.replace(/%%[^\n]*/g, ""))) issues.push(`EPS contains banned operator: ${banned}`);
  }
  if (!/setrgbcolor/.test(eps)) issues.push("EPS has no setrgbcolor fills");

  writeFileSync(new URL(`../test-output/${tc.name}.svg`, import.meta.url), svg);
  writeFileSync(new URL(`../test-output/${tc.name}.eps`, import.meta.url), eps);

  const status = issues.length ? "FAIL" : "OK";
  if (issues.length) failures++;
  console.log(
    `${status} ${tc.name.padEnd(13)} ${parsed.width}x${parsed.height} colors=${layers.length} paths=${paths} anchors=${anchors} ` +
    `svg=${svg.length}B eps=${eps.length}B ${Date.now() - started}ms` +
    (issues.length ? `\n   -> ${issues.join("; ")}` : ""),
  );
}

// Alpha/background behaviour: transparent surround must yield no background shape.
{
  const c = canvas(200, 200);
  for (let i = 3; i < c.data.length; i += 4) c.data[i] = 0;
  disc(c, 100, 100, 45, [200, 30, 30]);
  const svgRaw = vectorize_rgba(c.data as unknown as Uint8Array, c.w, c.h, toVtracerOptions(PRESET_DEFAULTS.logo));
  const layers = parseSvgToLayers(svgRaw).layers;
  const hasBg = layers.some((l) => l.color === "#FFFFFF" && l.paths.some((d) => d.includes("M0,0")));
  console.log(`${hasBg ? "FAIL" : "OK"} alpha-bg      transparent surround -> ${layers.length} color(s), no full-canvas bg path: ${!hasBg}`);
  if (hasBg) failures++;
}

// Enclosed-gap behaviour (hand on hip): the white triangle between arm and
// torso must be see-through (a hole), never a white fill — in both the B&W
// trace and the color trace after hole-punching. keepWhite must keep it.
function handOnHip(): RGBA {
  const c = canvas(600, 700);
  disc(c, 300, 105, 52, [0, 0, 0]);
  poly(c, [[255, 175], [345, 175], [355, 520], [245, 520]], [0, 0, 0]);
  poly(c, [[250, 510], [295, 510], [290, 690], [255, 690]], [0, 0, 0]);
  poly(c, [[310, 510], [350, 510], [355, 690], [320, 690]], [0, 0, 0]);
  poly(c, [[242, 182], [138, 312], [238, 492], [276, 464], [186, 330], [266, 212]], [0, 0, 0]);
  return c;
}
const GAP = { x: 232, y: 340 };
const TORSO = { x: 300, y: 350 };
const gapFilled = (layers: ReturnType<typeof parseSvgToLayers>["layers"]) =>
  layers.some((l) => l.paths.some((d) => pathContainsPoint(d, GAP.x, GAP.y)));
const torsoFilled = (layers: ReturnType<typeof parseSvgToLayers>["layers"]) =>
  layers.some((l) => l.paths.some((d) => pathContainsPoint(d, TORSO.x, TORSO.y)));
{
  const img = handOnHip();
  const gi = (GAP.y * img.w + GAP.x) * 4;
  const srcWhite = img.data[gi] === 255;
  // B&W trace: hole must already be see-through
  const bwRaw = vectorize_rgba(new Uint8ClampedArray(img.data) as unknown as Uint8Array, img.w, img.h, toVtracerOptions(PRESET_DEFAULTS.silhouette));
  const bwLayers = parseSvgToLayers(bwRaw).layers;
  const bwOk = srcWhite && !gapFilled(bwLayers) && torsoFilled(bwLayers);
  console.log(`${bwOk ? "OK" : "FAIL"} gap-bw        enclosed gap is a hole; torso filled: ${bwOk}`);
  if (!bwOk) failures++;
  writeFileSync(new URL("../test-output/gap-bw.svg", import.meta.url), buildSvg(bwLayers, 600, 700, 4096));
  writeFileSync(new URL("../test-output/gap-bw.eps", import.meta.url), buildEps(bwLayers, 600, 700, 4096, "gap-bw"));
  // Color trace: punch enclosed white into a hole
  const colRaw = vectorize_rgba(new Uint8ClampedArray(img.data) as unknown as Uint8Array, img.w, img.h, toVtracerOptions(PRESET_DEFAULTS.logo));
  const colLayers = parseSvgToLayers(colRaw).layers;
  const preFilled = gapFilled(colLayers);
  const punched = punchWhiteHoles(colLayers);
  // Judge what a transparent export would show: background layer filtered out.
  const punchOk = !gapFilled(filterBackgroundLayers(punched, 600, 700)) && torsoFilled(filterBackgroundLayers(punched, 600, 700));
  console.log(`${punchOk ? "OK" : "FAIL"} gap-color     color trace enclosed white punched to hole (pre-punch filled=${preFilled}): ${punchOk}`);
  if (!punchOk) failures++;
  writeFileSync(new URL("../test-output/gap-color.svg", import.meta.url), buildSvg(punched, 600, 700, 4096));
  writeFileSync(new URL("../test-output/gap-color.eps", import.meta.url), buildEps(punched, 600, 700, 4096, "gap-color"));
  // keepWhite: no punching -> gap stays white-filled
  const keepOk = torsoFilled(colLayers) && (preFilled || !colLayers.some((l) => l.color === "#FFFFFF"));
  console.log(`${keepOk ? "OK" : "FAIL"} gap-keepwhite unpunched color trace keeps white gap (filled=${preFilled}): ${keepOk}`);
  if (!keepOk) failures++;
}

// Step 3 geometry: translate + knife slicing preserve area and membership.
{
  const signedArea = (paths: string[]) => {
    let total = 0;
    for (const d of paths) for (const poly of flattenPath(d)) {
      let a = 0;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
      total += a / 2;
    }
    return total;
  };
  const filledBy = (paths: string[], x: number, y: number) => paths.filter((d) => pathContainsPoint(d, x, y)).length;
  const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

  const rect = "M0,0L100,0L100,100L0,100Z";
  const moved = translatePathD(rect, 10, 5);
  const mb = pathBBox(moved);
  const tOk = !!mb && mb.minX === 10 && mb.minY === 5 && mb.maxX === 110;
  console.log(`${tOk ? "OK" : "FAIL"} translate     bbox shifted by (+10,+5): ${tOk}`);
  if (!tOk) failures++;

  const cut1 = slicePathByLine(rect, 50, -10, 50, 110);
  const a1 = signedArea([rect]), a1c = signedArea(cut1);
  const s1Ok = cut1.length === 2 && close(Math.abs(a1c), Math.abs(a1), 1) &&
    filledBy(cut1, 25, 50) === 1 && filledBy(cut1, 75, 50) === 1 && filledBy(cut1, 50, 50) <= 1;
  console.log(`${s1Ok ? "OK" : "FAIL"} knife-rect    vertical cut -> 2 pieces, area preserved: ${s1Ok} (pieces=${cut1.length} area ${a1c.toFixed(1)} vs ${a1})`);
  if (!s1Ok) failures++;

  const k = 0.5522847498 * 50, cx = 100, cy = 100;
  const circle = [
    `M${cx + 50},${cy}`, `C${cx + 50},${cy + k} ${cx + k},${cy + 50} ${cx},${cy + 50}`,
    `C${cx - k},${cy + 50} ${cx - 50},${cy + k} ${cx - 50},${cy}`,
    `C${cx - 50},${cy - k} ${cx - k},${cy - 50} ${cx},${cy - 50}`,
    `C${cx + k},${cy - 50} ${cx + 50},${cy - k} ${cx + 50},${cy}Z`,
  ].join("");
  const cut2 = slicePathByLine(circle, 0, 100, 200, 100);
  const s2Ok = cut2.length === 2 && close(Math.abs(signedArea(cut2)), Math.PI * 2500, 2500 * 0.04) &&
    filledBy(cut2, 100, 65) === 1 && filledBy(cut2, 100, 135) === 1 && filledBy(cut2, 100, 100) <= 1;
  console.log(`${s2Ok ? "OK" : "FAIL"} knife-circle  horizontal cut -> 2 halves: ${s2Ok} (pieces=${cut2.length})`);
  if (!s2Ok) failures++;

  const uShape = "M20,20L80,20L80,80L65,80L65,40L35,40L35,80L20,80Z";
  const cut3 = slicePathByLine(uShape, 0, 60, 100, 60);
  const s3Ok = cut3.length >= 2 && close(Math.abs(signedArea(cut3)), Math.abs(signedArea([uShape])), 1) &&
    filledBy(cut3, 27, 30) === 1 && filledBy(cut3, 50, 70) === 0 && filledBy(cut3, 27, 70) === 1;
  console.log(`${s3Ok ? "OK" : "FAIL"} knife-u       cut through both arms keeps area + gap: ${s3Ok} (pieces=${cut3.length})`);
  if (!s3Ok) failures++;

  const cut4 = slicePathByLine(rect, -10, -50, 110, -50);
  const s4Ok = cut4.length === 1 && filledBy(cut4, 50, 50) === 1;
  console.log(`${s4Ok ? "OK" : "FAIL"} knife-miss    line outside shape leaves it intact: ${s4Ok}`);
  if (!s4Ok) failures++;
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nAll engine checks passed. Render-compare EPS next: python3 scripts/render-eps.py");
process.exit(failures ? 1 : 0);
