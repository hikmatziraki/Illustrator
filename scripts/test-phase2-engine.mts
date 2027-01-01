/**
 * Phase 2 engine tests: path-edit geometry, Doc style ops + isolation
 * round-trip, SVG/EPS per-path style export.
 * Run: npx tsx scripts/test-phase2-engine.mts
 */
import {
  anchorList, anchorsToD, convertAnchorD, deleteAnchorD, ellipseD, freehandD, isSmoothAt,
  lineD, moveAnchorD, moveHandleD, nearestAnchor, nearestSegment, polygonD, rectD,
  simplifyAnchorsD, splitSegmentD, starD, straightenD, transformPathD, rotateMatrix,
} from "../src/lib/path-edit";
import { parsePath, segsToPath, pathBBox, buildSvg } from "../src/lib/svg";
import { buildEps } from "../src/lib/eps";
import {
  blankDoc, insertPath, updatePathStyles, replacePathD, buildIsolatedDoc, commitIsolatedDoc,
  docFromResult, type Doc,
} from "../src/lib/doc";
import type { TraceResult } from "../src/lib/types";

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  cond ? pass++ : fail++;
};
const near = (a: number, b: number, eps = 1.5) => Math.abs(a - b) <= eps;

/* shapes */
{
  const bb = pathBBox(rectD(10, 20, 100, 50, 0));
  ok("rectD bbox", !!bb && near(bb.minX, 10) && near(bb.minY, 20) && near(bb.maxX, 110) && near(bb.maxY, 70), JSON.stringify(bb));
  const bbr = pathBBox(rectD(0, 0, 100, 100, 20));
  ok("rectD rounded stays in box", !!bbr && near(bbr.minX, 0) && near(bbr.maxX, 100) && (bbr.maxX - bbr.minX) <= 100.01);
  const bbe = pathBBox(ellipseD(50, 60, 30, 20));
  ok("ellipseD bbox", !!bbe && near(bbe.minX, 20) && near(bbe.minY, 40) && near(bbe.maxX, 80) && near(bbe.maxY, 80), JSON.stringify(bbe));
  const bbp = pathBBox(polygonD(0, 0, 50, 6));
  ok("polygonD hexagon in circle", !!bbp && near(bbp.maxY - bbp.minY, 100, 2) && near(bbp.maxX - bbp.minX, 86.6, 2), JSON.stringify(bbp));
  const bbs = pathBBox(starD(0, 0, 50, 5, 0.5));
  ok("starD bbox within r=50", !!bbs && Math.abs(bbs.minX) <= 50.01 && near(bbs.minY, -50));
  const ddl = lineD({ x: 1, y: 2 }, { x: 3, y: 4 });
  ok("lineD open 2 anchors", anchorList(ddl).anchors.length === 2 && !anchorList(ddl).closed);
}

/* anchor round-trip + edits */
{
  const d = "M10 10 C30 0 40 20 50 10 L70 30 Z";
  const { anchors, closed } = anchorList(d);
  ok("anchorList cubic+line", anchors.length === 3 && closed && !!anchors[0].out && !!anchors[1].in, JSON.stringify(anchors.length));
  const rt = anchorsToD(anchors, closed);
  const a2 = anchorList(rt).anchors;
  ok("round-trip preserves anchors", a2.length === 3 && near(a2[1].p.x, 50) && near(a2[0].out!.x, 30) && near(a2[0].out!.y, 0));
  const moved = moveAnchorD(d, 1, 5, -5);
  const ma = anchorList(moved).anchors;
  ok("moveAnchorD moves anchor+handles", near(ma[1].p.x, 55) && near(ma[1].p.y, 5) && near(ma[1].in!.x, 45) && near(ma[1].in!.y, 15));
  const del = deleteAnchorD(d, 1);
  ok("deleteAnchorD drops anchor", anchorList(del).anchors.length === 2);
  const cornered = convertAnchorD(d, 1, false);
  const ca = anchorList(cornered).anchors;
  ok("convert corner removes handles", ca.length === 3 && !ca[1].out && !!ca[1].in && !!ca[0].out);
  const smoothed = convertAnchorD("M0 0 L50 10 L100 0", 1, true);
  const sa = anchorList(smoothed).anchors;
  ok("convert smooth adds collinear handles", !!sa[1].in && !!sa[1].out && isSmoothAt(smoothed, 1));
  const hMoved = moveHandleD(d, 0, "out", { x: 99, y: 99 });
  ok("moveHandleD sets handle", near(anchorList(hMoved).anchors[0].out!.x, 99));
}

/* segment split + nearest */
{
  const d = "M0 0 L100 0";
  const sp = splitSegmentD(d, 0, 0.5);
  const a = anchorList(sp).anchors;
  ok("splitSegmentD line adds midpoint", a.length === 3 && near(a[1].p.x, 50) && near(a[1].p.y, 0));
  const dc = "M0 0 C30 40 70 -40 100 0";
  const spc = splitSegmentD(dc, 0, 0.5);
  const mpt = anchorList(spc).anchors[1].p;
  ok("splitSegmentD cubic midpoint ~50,0", anchorList(spc).anchors.length === 3 && near(mpt.x, 50, 2) && near(mpt.y, 0, 6), JSON.stringify(mpt));
  ok("nearestAnchor", nearestAnchor(d, { x: 97, y: 3 }, 10) === 1 && nearestAnchor(d, { x: 50, y: 50 }, 10) === -1);
  const ns = nearestSegment(dc, { x: 50, y: 2 });
  ok("nearestSegment cubic", !!ns && ns.seg === 0 && ns.dist < 6, JSON.stringify(ns));
}

/* freehand / simplify / straighten / transform */
{
  const pts = Array.from({ length: 40 }, (_, i) => ({ x: i * 5, y: Math.sin(i / 4) * 30 }));
  const d = freehandD(pts, 1.5);
  const n = anchorList(d).anchors.length;
  ok("freehandD smooths to fewer anchors", n >= 4 && n < 40, `anchors=${n}`);
  const zig = "M0 0 L10 2 L20 0 L30 2 L40 0 L50 0";
  const simp = simplifyAnchorsD(zig, 3);
  ok("simplifyAnchorsD removes wobble", anchorList(simp).anchors.length < 6, `n=${anchorList(simp).anchors.length}`);
  const tri = "M0 0 L50 40 L100 0 Z";
  const st = straightenD(tri, 1);
  const sa = anchorList(st).anchors;
  ok("straightenD pulls apex toward chord", sa[1].p.y < 40 && near(sa[1].p.y, 20, 1), `y=${sa[1].p.y}`);
  const rot = transformPathD(rectD(40, 40, 20, 20, 0), rotateMatrix(90, 50, 50));
  const rb = pathBBox(rot);
  ok("rotate 90° square in place", !!rb && near(rb.minX, 40) && near(rb.minY, 40) && near(rb.maxX, 60) && near(rb.maxY, 60));
}

/* Doc ops: insert with style, update styles, replace */
function fixtureDoc(): Doc {
  const result: TraceResult = {
    width: 200, height: 200, pathCount: 2, anchorCount: 6, ms: 1,
    layers: [
      { color: "#FF0000", visible: true, paths: ["M0 0 L10 0 L10 10 Z", "M20 20 L30 20 L30 30 Z"] },
      { color: "#0000FF", visible: true, paths: ["M50 50 L60 50 L60 60 Z"] },
    ],
  };
  return docFromResult("fixture", "t.png", result);
}
{
  const doc = fixtureDoc();
  const { doc: nd, id } = insertPath(doc, rectD(100, 100, 20, 20, 0), { fill: "#00FF00", stroke: "#111111", strokeWidth: 3, opacity: 0.5 });
  const p = nd.layers.flatMap((l) => l.paths).find((x) => x.id === id);
  ok("insertPath carries style", !!p && p.fill === "#00FF00" && p.stroke === "#111111" && p.strokeWidth === 3 && p.opacity === 0.5);
  const styled = updatePathStyles(nd, [id], { fill: null });
  const p2 = styled.layers.flatMap((l) => l.paths).find((x) => x.id === id);
  ok("updatePathStyles null clears fill", !!p2 && p2.fill === undefined);
  const rep = replacePathD(styled, id, rectD(0, 0, 5, 5, 0));
  const p3 = rep.layers.flatMap((l) => l.paths).find((x) => x.id === id);
  ok("replacePathD keeps id+style", !!p3 && p3.d === rectD(0, 0, 5, 5, 0) && p3.stroke === "#111111");
}

/* isolation round-trip */
{
  let doc = fixtureDoc();
  const ids = doc.layers[0].paths.map((p) => p.id);
  const all = doc.layers.flatMap((l) => l.paths.map((p) => p.id));
  doc = { ...doc, groups: { g1: "Group 1" }, layers: doc.layers.map((l, li) => li === 0 ? { ...l, paths: l.paths.map((p) => ({ ...p, group: "g1" })) } : l) };
  const iso = buildIsolatedDoc(doc, "g1");
  const isoL1 = iso.layers[1];
  ok("buildIsolatedDoc locks+hides others", isoL1.locked === true && isoL1.visible === false && iso.layers[0].locked === false);
  // edit first group path, delete second, within isolation
  let edited = replacePathD(iso, ids[0], rectD(5, 5, 8, 8, 0));
  edited = { ...edited, layers: edited.layers.map((l, li) => li === 0 ? { ...l, paths: l.paths.filter((p) => p.id !== ids[1]) } : l) };
  const committed = commitIsolatedDoc(doc, "g1", edited);
  const cpaths = committed.layers.flatMap((l) => l.paths);
  const stillOther = committed.layers[1].paths.map((p) => p.id);
  ok("commitIsolatedDoc applies edit + deletion", cpaths.some((p) => p.id === ids[0] && p.d === rectD(5, 5, 8, 8, 0)) && !cpaths.some((p) => p.id === ids[1]));
  ok("commitIsolatedDoc preserves others", stillOther.length === 1 && committed.layers[1].visible === true && !committed.layers[1].locked);
  void all;
}

/* blank doc insert guard */
{
  const bd = blankDoc(100, 100);
  const ins = insertPath(bd, "M0 0 L1 1", { fill: null, stroke: null, strokeWidth: 2, opacity: 1 });
  ok("blankDoc gets a layer on first draw", ins.doc.layers.length >= 1 && ins.id.length > 0 && ins.doc.layers[0].paths.length === 1);
}

/* SVG + EPS style export */
{
  const layers = [
    { color: "#FF0000", visible: true, paths: ["M0 0 L10 0 L10 10 Z", "M20 20 L30 20"] },
  ];
  const meta = [[
    { group: null, fill: "none", stroke: "#00FF00", strokeWidth: 3 },
    { group: null, fill: "#0000FF", opacity: 0.5 },
  ]];
  const svg = buildSvg(layers as never, 100, 100, 100, { pathMeta: meta as never });
  ok("buildSvg emits per-path fill/stroke", svg.includes(`fill="none"`) && svg.includes(`stroke="#00FF00"`) && svg.includes(`stroke-width="3"`), svg.split("\n").filter((l) => l.includes("path")).join(" | "));
  ok("buildSvg emits opacity", svg.includes(`opacity="0.5"`));
  const eps = buildEps(layers as never, 100, 100, 100, "t", { x: 0, y: 0 }, { pathMeta: meta as never });
  ok("buildEps strokes styled path", eps.includes("setlinewidth") && eps.includes("stroke"), eps.split("\n").filter((l) => l.includes("stroke") || l.includes("setrgb")).join(" | "));
  const epsPlain = buildEps(layers as never, 100, 100, 100, "t");
  ok("buildEps unstyled unchanged (fill only)", !epsPlain.includes("setlinewidth"));
  const segs = parsePath("M0 0 L5 5");
  ok("parsePath sanity", segs.length === 2 && segsToPath(segs).startsWith("M0,0"));
}
void blankDoc;
console.log(`\nphase2-engine: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
