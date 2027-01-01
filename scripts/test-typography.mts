import { readFileSync } from "node:fs";
import {
  blankDoc, insertPath, setTextStyle, updateTextStyle, replacePathGeometry, replacePathD,
  movePaths, transformDocPaths, replacePaths, parseDoc, serializeDoc, type Doc,
} from "../src/lib/doc";
import { defaultTextStyle } from "../src/lib/types";
import { outlineText, parseTextFont, validateTextStyle } from "../src/lib/typography";
import { buildSvg } from "../src/lib/svg";
import { buildEps } from "../src/lib/eps";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean, detail = "") => {
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (condition) pass++; else fail++;
};
const fontBuffer = (name: string) => {
  const buffer = readFileSync(`public/fonts/${name}`);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
};
const inter = parseTextFont(fontBuffer("inter-400.ttf"));
const monoBold = parseTextFont(fontBuffer("roboto-mono-700.ttf"));
const style = defaultTextStyle(20, 100);

const regular = outlineText(style, inter);
ok("local Inter font parses and generates vector outlines", inter.unitsPerEm > 0 && regular.d.length > 20 && !!regular.bounds);
ok("outline bounds and dimensions are finite", !!regular.bounds && [regular.width, regular.height, regular.bounds.minX, regular.bounds.maxY].every(Number.isFinite));
const tracked = outlineText({ ...style, tracking: 8 }, inter);
ok("tracking changes glyph advance width", tracked.width > regular.width);
const leading = outlineText({ ...style, content: "One\nTwo", leading: 1.5 }, inter);
ok("multiline layout uses line count and leading", leading.lineCount === 2 && leading.height === 144 && leading.d !== regular.d);
const centered = outlineText({ ...style, content: "One\nTwo", align: "center" }, inter);
const right = outlineText({ ...style, content: "One\nTwo", align: "right" }, inter);
ok("alignment produces distinct positioned outlines", centered.d !== right.d);
ok("whitespace-only text has no invalid path", outlineText({ ...style, content: "  \n " }, inter).d === "");
ok("font selection changes generated outlines", outlineText({ ...style, fontFamily: "Roboto Mono", fontWeight: 700 }, monoBold).d !== regular.d);
ok("style validation rejects unsafe numbers", validateTextStyle({ ...style, fontSize: Number.NaN }) !== null && validateTextStyle({ ...style, leading: 0 }) !== null);

let doc: Doc = blankDoc("typography-test", "Typography", 400, 300);
const inserted = insertPath(doc, regular.d, { fill: "#123456", stroke: null, strokeWidth: 1, opacity: 1 });
doc = setTextStyle(inserted.doc, inserted.id, style);
ok("text metadata is attached to a stable vector path", doc.layers[0].paths[0].id === inserted.id && doc.layers[0].paths[0].text?.content === "Text");
const restored = parseDoc(serializeDoc(doc));
ok("text metadata survives document serialization", restored?.layers[0].paths[0].text?.fontFamily === "Inter" && restored.layers[0].paths[0].d === regular.d);
const invalid = structuredClone(restored!) as Doc;
invalid.layers[0].paths[0].text = { ...style, fontSize: -1 };
ok("document validation rejects invalid text metadata", parseDoc(JSON.stringify(invalid)) === null);
const patched = updateTextStyle(doc, inserted.id, { content: "Hello", fontSize: 64, tracking: 2 });
ok("text style updates preserve path identity", patched.layers[0].paths[0].id === inserted.id && patched.layers[0].paths[0].text?.content === "Hello");
const transformed = replacePathGeometry(patched, inserted.id, regular.d);
ok("geometry replacement clears stale live transform", transformed.layers[0].paths[0].transform === undefined && transformed.layers[0].paths[0].originalD === undefined);

const movedText = movePaths(doc, new Set([inserted.id]), 12, -7);
const movedStyle = movedText.layers[0].paths[0].text;
ok("translation keeps text baseline metadata synchronized", movedStyle?.x === 32 && movedStyle?.y === 93);
const scaledText = transformDocPaths(movedText, new Set([inserted.id]), { a: 2, b: 0, c: 0, d: 2, e: 5, f: 7 });
const scaledStyle = scaledText.layers[0].paths[0].text;
ok("uniform scale updates font metrics and baseline together", scaledStyle?.fontSize === 96 && scaledStyle?.x === 69 && scaledStyle?.y === 193);
const rotatedText = transformDocPaths(doc, new Set([inserted.id]), { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 });
ok("unsupported rotation detaches stale text metadata", rotatedText.layers[0].paths[0].text === undefined);
const directlyEditedText = replacePathD(doc, inserted.id, "M0 0 L10 0 L10 10 Z");
ok("direct anchor editing detaches stale text metadata", directlyEditedText.layers[0].paths[0].text === undefined);
const splitText = replacePaths(doc, new Set([inserted.id]), () => [regular.d, regular.d]);
ok("splitting text outlines does not duplicate live text metadata", splitText.doc.layers.flatMap((layer) => layer.paths).every((path) => path.text === undefined));
const svg = buildSvg(doc.layers.map((layer) => ({ color: layer.color, visible: layer.visible, paths: layer.paths.map((path) => path.d) })), 400, 300, 400,
  { pathMeta: doc.layers.map((layer) => layer.paths.map((path) => ({ group: path.group, ...path }))) });
ok("SVG export contains vector paths and no font-dependent text element", svg.includes("<path") && !svg.includes("<text") && svg.includes("#123456"));
const eps = buildEps(doc.layers.map((layer) => ({ color: layer.color, visible: layer.visible, paths: layer.paths.map((path) => path.d) })), 400, 300, 400, "Typography", { x: 0, y: 0 },
  { pathMeta: doc.layers.map((layer) => layer.paths.map((path) => ({ group: path.group, ...path }))) });
ok("EPS compatibility export contains text outlines without font references", eps.includes("moveto") && !eps.includes("Inter") && !eps.includes("Roboto"));

console.log(`\ntypography: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
