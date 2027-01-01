import { parseHexColor, hexToRgb, rgbToHsl, hslToHex, hslToRgb, rgbToHex } from "../src/lib/color";
import {
  blankDoc, insertPath, createGradient, updateGradient, applyGradient, normalizeGradient,
  updatePathStyles, parseDoc, serializeDoc,
} from "../src/lib/doc";
import { rectD } from "../src/lib/path-edit";
import { buildSvg } from "../src/lib/svg";
import { buildEps } from "../src/lib/eps";
import { importSvgDocument } from "../src/lib/svg-import";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean, detail = "") => {
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (condition) pass++; else fail++;
};

ok("hex parser accepts short and long hex", parseHexColor("#abc") === "#AABBCC" && parseHexColor("#12ab34") === "#12AB34");
ok("hex parser accepts rgb and rejects malformed values", parseHexColor("rgb(18, 171, 52)") === "#12AB34" && parseHexColor("rgb(999, 0, 0)") === null && parseHexColor("url(#g1)") === null);
ok("RGB/HSL conversion round-trips primary colors", ["#FF0000", "#00FF00", "#0000FF", "#FFFFFF", "#000000"].every((hex) => {
  const rgb = hexToRgb(hex)!;
  return hslToHex(rgbToHsl(rgb)) === hex;
}));
ok("HSL clamps invalid percentages", hslToHex({ h: 120, s: 200, l: 50 }) === rgbToHex(hslToRgb({ h: 120, s: 100, l: 50 })));

let doc = blankDoc("appearance-test", "Appearance", 200, 100);
const inserted = insertPath(doc, rectD(10, 10, 100, 60, 0), { fill: "#FF0000", stroke: null, strokeWidth: 1, opacity: 1 });
doc = inserted.doc;
ok("insertPath creates stable path ID", inserted.id.length > 0);

doc = updatePathStyles(doc, [inserted.id], {
  fill: "url(#missing)", stroke: "#00FF00", strokeWidth: 4, opacity: 0.5,
  fillRule: "evenodd", strokeLinecap: "round", strokeLinejoin: "bevel",
  strokeDasharray: "8 4", strokeDashoffset: 2, strokeMiterlimit: 6, blendMode: "multiply",
});
const styled = doc.layers[0].paths[0];
ok("style transaction preserves extended appearance", styled.fill === "url(#missing)" && styled.strokeDasharray === "8 4" && styled.strokeDashoffset === 2 && styled.strokeMiterlimit === 6 && styled.blendMode === "multiply");
ok("document validation rejects missing gradient references", parseDoc(serializeDoc(doc)) === null);

doc = updatePathStyles(doc, [inserted.id], { fill: "#FF0000" });
const created = createGradient(doc, {
  type: "linear", x1: 0, y1: 0, x2: 1, y2: 1, gradientUnits: "objectBoundingBox",
  stops: [{ offset: 0, color: "#000000", opacity: 1 }, { offset: 1, color: "#FFFFFF", opacity: 0.5 }],
});
ok("gradient creation returns safe unique ID and document", !!created && /^g\d+$/.test(created.gradient.id) && created.gradient.id !== inserted.id && created.doc.gradients.length === 1, created?.gradient.id);
if (created) {
  doc = applyGradient(created.doc, [inserted.id], created.gradient.id);
  ok("gradient application uses paint-server reference", doc.layers[0].paths[0].fill === `url(#${created.gradient.id})`);
  const updated = updateGradient(doc, created.gradient.id, { stops: [{ offset: 0.25, color: "#12AB34", opacity: 0.8 }, { offset: 1, color: "#FFFFFF" }] });
  ok("gradient updates preserve ID and validate stops", updated.gradients[0].id === created.gradient.id && updated.gradients[0].stops[0].offset === 0.25);
  doc = updated;
}
ok("gradient validator rejects fewer than two stops", normalizeGradient({ id: "g9", type: "linear", stops: [{ offset: 0, color: "#000000" }] }) === null);
ok("gradient validator rejects canvas reserved IDs", normalizeGradient({ id: "vs-grid", type: "linear", stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#FFFFFF" }] }) === null);
ok("document gradient survives serialization", parseDoc(serializeDoc(doc))?.gradients.length === 1);

const layers = docToLayers(doc);
const svg = buildSvg(layers, 200, 100, 200, { pathMeta: docToMeta(doc), gradients: doc.gradients });
ok("SVG export includes gradient definitions", svg.includes(`<linearGradient id="${doc.gradients[0].id}"`) && svg.includes(`fill="url(#${doc.gradients[0].id})"`));
ok("SVG export includes extended stroke and blend", svg.includes('stroke-dasharray="8 4"') && svg.includes('stroke-dashoffset="2"') && svg.includes('stroke-miterlimit="6"') && svg.includes('mix-blend-mode:multiply'));
const gradientRoundTrip = importSvgDocument(svg, "Gradient round trip");
const roundTripGradient = gradientRoundTrip.doc.gradients?.[0];
const roundTripPath = gradientRoundTrip.doc.layers.flatMap((layer) => layer.paths).find((path) => path.fill === `url(#${created?.gradient.id})`);
ok("SVG import preserves validated gradient paint servers", !!roundTripGradient && !!roundTripPath && roundTripGradient.stops.length === 2 && roundTripGradient.x2 === 1);
const unresolvedPaint = importSvgDocument('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path d="M0 0H10V10Z" fill="url(#missing)"/></svg>', "Unresolved paint");
ok("SVG import rejects unresolved paint servers safely", unresolvedPaint.warnings.some((warning) => warning.code === "paint-server") && unresolvedPaint.doc.layers[0].paths[0].fill !== "url(#missing)");
const eps = buildEps(layers, 200, 100, 200, "Appearance", { x: 0, y: 0 }, { pathMeta: docToMeta(doc) });
ok("EPS does not silently export gradient as flat layer fill", !eps.includes("url(#") && eps.includes("setlinewidth"));

const imported = importSvgDocument(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path d="M0 0H10V10Z" fill="#123456" stroke="#abcdef" stroke-width="2" stroke-dasharray="4 2" stroke-dashoffset="1" stroke-miterlimit="5" stroke-linecap="round" stroke-linejoin="bevel" fill-rule="evenodd" mix-blend-mode="screen"/></svg>`, "Import test");
const importedPath = imported.doc.layers[0]?.paths[0];
ok("SVG import round-trips extended appearance", importedPath?.stroke === "#ABCDEF" && importedPath.strokeDasharray === "4 2" && importedPath.strokeDashoffset === 1 && importedPath.strokeMiterlimit === 5 && importedPath.strokeLinecap === "round" && importedPath.strokeLinejoin === "bevel" && importedPath.fillRule === "evenodd" && importedPath.blendMode === "screen");
const importedSvg = buildSvg(imported.doc.layers as never, 100, 100, 100, { pathMeta: imported.doc.layers.map((layer) => layer.paths.map((path) => ({ group: null, ...path }))) } as never);
ok("imported appearance survives SVG export", importedSvg.includes('stroke-dasharray="4 2"') && importedSvg.includes('mix-blend-mode:screen'));

function docToLayers(value: typeof doc) {
  return value.layers.map((layer) => ({ color: layer.color, visible: layer.visible, paths: layer.paths.map((path) => path.d) }));
}
function docToMeta(value: typeof doc) {
  return value.layers.map((layer) => layer.paths.map((path) => ({ group: path.group, ...path })));
}

console.log(`\nphase3-appearance: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
