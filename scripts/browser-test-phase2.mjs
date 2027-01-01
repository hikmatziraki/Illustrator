// Phase 2 (Core drawing & editing) browser checks for Vector Studio.
// Run like the other suites:
//   cd /tmp/browsertest && AWS_EXECUTION_ENV=AWS_Lambda_nodejs22.x \
//     VS_ROOT=/home/user/Illustrator/ BASE_URL=http://localhost:3000/ \
//     LD_LIBRARY_PATH=/tmp/al2023/lib:/tmp/al2023/lib64 node browser-test-phase2.mjs
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://localhost:3000/";
const ROOT = process.env.VS_ROOT || new URL("..", import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const row = (name, expect, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${expect}  ${detail ? `[${detail}]` : ""}`);
  ok ? pass++ : fail++;
};

const exe = await chromium.executablePath();
for (let i = 0; i < 60 && !existsSync("/tmp/al2023/lib/libnspr4.so"); i++) await sleep(500);
const browser = await puppeteer.launch({
  executablePath: exe,
  headless: true,
  args: [...chromium.args, "--no-sandbox", "--disable-dev-shm-usage", "--window-size=1440,900"],
  env: { ...process.env, LD_LIBRARY_PATH: "/tmp/al2023/lib:/tmp/al2023/lib64" },
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

async function waitTraced(tag) {
  const t0 = Date.now();
  let last = -1, stable = 0;
  while (Date.now() - t0 < 90000) {
    const n = await page.evaluate(() => {
      const f = document.querySelector("footer");
      const m = f?.textContent?.match(/([\d,]+)\s*paths/);
      const ready = /Ready/.test(f?.textContent || "");
      return ready && m ? parseInt(m[1].replace(/,/g, ""), 10) : 0;
    }).catch(() => 0);
    if (n > 0 && n === last) { if (++stable >= 2) return n; } else stable = 0;
    last = n;
    await sleep(600);
  }
  throw new Error(`waitTraced timeout (${tag}), last=${last}`);
}
async function upload(rel) {
  const input = await page.$("input[type=file]");
  await input.uploadFile(`${ROOT}${rel}`);
  return waitTraced(rel);
}
const svgPaths = () => page.evaluate(() => document.querySelectorAll("svg path[data-layer]").length);
const selCount = () => page.evaluate(() => {
  const m = document.body.innerText.match(/(\d+)\s+selected/);
  return m ? parseInt(m[1], 10) : 0;
});
const pathDs = () => page.evaluate(() =>
  [...document.querySelectorAll("svg path[data-layer]")].map((p) => p.getAttribute("d") || ""));
const anchorCount = (d) => (d.match(/[MLCZ]/g) || []).length;

/** SVG geometry: viewBox + rect, with correct preserveAspectRatio="meet" math. */
async function geom() {
  return page.evaluate(() => {
    const s = [...document.querySelectorAll("svg")].find((x) => {
      const v = x.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50;
    });
    const r = s.getBoundingClientRect();
    return { left: r.left, top: r.top, w: r.width, h: r.height, vb: s.getAttribute("viewBox").split(" ").map(Number) };
  });
}
const docToClient = (g, x, y) => {
  const scale = Math.min(g.w / g.vb[2], g.h / g.vb[3]);
  const ox = g.left + (g.w - g.vb[2] * scale) / 2;
  const oy = g.top + (g.h - g.vb[3] * scale) / 2;
  return { x: ox + (x - g.vb[0]) * scale, y: oy + (y - g.vb[1]) * scale };
};
const vbFrac = async (fx, fy) => {
  const g = await geom();
  return docToClient(g, g.vb[0] + g.vb[2] * fx, g.vb[1] + g.vb[3] * fy);
};
async function drag(a, b, steps = 12) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps);
  await page.mouse.up();
  await sleep(550);
}
const clickTool = (titleSub) => page.evaluate((sub) => {
  const b = [...document.querySelectorAll("button.vs-tool")].find((x) => (x.getAttribute("title") || "").includes(sub));
  if (b) { b.click(); return true; }
  return false;
}, titleSub);
const toolActive = (titleSub) => page.evaluate((sub) => {
  const b = [...document.querySelectorAll("button.vs-tool")].find((x) => (x.getAttribute("title") || "").includes(sub));
  return b ? b.getAttribute("data-active") === "true" : false;
}, titleSub);
async function clickText(re, exact = false) {
  const label = await page.evaluate((src, flags, ex) => {
    const rx = new RegExp(src, flags);
    const b = [...document.querySelectorAll("button")].find((x) => {
      const t = (x.textContent || "").trim();
      return x.getClientRects().length && (ex ? t === src.replace(/^\^/, "").replace(/\$$/, "") : rx.test(t));
    });
    if (b) { b.click(); return b.textContent.trim(); }
    return null;
  }, re.source, re.flags, exact);
  await sleep(300);
  return label;
}
/** Set a React-controlled input's value the native way + fire events. */
async function setInputValue(selector, value, nth = 0) {
  return page.evaluate((sel, val, idx) => {
    const els = [...document.querySelectorAll(sel)];
    const el = els[idx] || els[0];
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, val);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, selector, value, nth);
}

await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
await sleep(800);
const n0 = await upload("public/samples/gap-silhouette.png");
row("Sample traced", "paths > 0", n0 > 0, `paths=${n0}`);

/* ---- toolbar presence ---- */
for (const [sub, label] of [
  ["Direct Selection", "Direct"], ["Pen", "Pen"], ["Pencil", "Pencil"],
  ["Rectangle", "Rectangle"], ["Ellipse", "Ellipse"], ["Polygon", "Polygon"],
  ["Star", "Star"], ["Line", "Line"],
]) {
  const has = await page.evaluate((s) =>
    [...document.querySelectorAll("button.vs-tool")].some((x) => (x.getAttribute("title") || "").includes(s)), sub);
  row(`Toolbar → ${label}`, "button present with shortcut title", has);
}

/* ---- shortcut remap ---- */
await page.mouse.click(1150, 200); await sleep(200); // focus canvas area
await page.keyboard.press("m"); await sleep(250);
row("Key M → Rectangle tool", "rect active", await toolActive("Rectangle"));
await page.keyboard.press("l"); await sleep(250);
row("Key L → Ellipse tool", "ellipse active", await toolActive("Ellipse"));
await page.keyboard.press("q"); await sleep(250);
row("Key Q → Lasso tool", "lasso active", await toolActive("Lasso"));
await page.keyboard.press("p"); await sleep(250);
row("Key P → Pen tool", "pen active", await toolActive("Pen"));
await page.keyboard.press("a"); await sleep(250);
row("Key A → Direct Selection", "direct active", await toolActive("Direct Selection"));
await page.keyboard.down("Shift"); await page.keyboard.press("e"); await page.keyboard.up("Shift"); await sleep(250);
row("Shift+E → Magic eraser", "eraser active", await toolActive("Magic eraser"));

/* ---- draw defaults fill (Properties) ---- */
await clickText(/^Properties$/i, true);
await sleep(400);
const FILL = "#12AB34";
const setOk = await setInputValue('input[type=color][aria-label="Fill"]', FILL, 0);
await sleep(400);
row("Draw-defaults Fill settable", "color input accepts value", setOk);

/* ---- shapes ---- */
let before = await svgPaths();
await clickTool("Rectangle");
await drag(await vbFrac(0.55, 0.12), await vbFrac(0.75, 0.30));
let after = await svgPaths();
row("Rectangle drag draws a path", "+1 path", after === before + 1, `${before}->${after}`);
const rectFill = await page.evaluate((f) =>
  [...document.querySelectorAll("svg path[data-layer]")].filter((p) => (p.getAttribute("fill") || "").toUpperCase() === f).length, FILL);
row("Drawn rect uses draw-default fill", ">=1 path with fill", rectFill >= 1, `fillPaths=${rectFill}`);

before = after;
await clickTool("Ellipse");
await drag(await vbFrac(0.82, 0.12), await vbFrac(0.96, 0.30));
after = await svgPaths();
row("Ellipse drag draws a path", "+1 path", after === before + 1, `${before}->${after}`);

before = after;
await clickTool("Polygon");
await drag(await vbFrac(0.55, 0.45), await vbFrac(0.72, 0.62));
after = await svgPaths();
row("Polygon drag draws a path", "+1 path", after === before + 1, `${before}->${after}`);

before = after;
await clickTool("Star");
await drag(await vbFrac(0.82, 0.45), await vbFrac(0.96, 0.62));
after = await svgPaths();
row("Star drag draws a path", "+1 path", after === before + 1, `${before}->${after}`);

before = after;
await clickTool("Line");
await drag(await vbFrac(0.20, 0.82), await vbFrac(0.42, 0.92));
after = await svgPaths();
const lineStroke = await page.evaluate(() =>
  [...document.querySelectorAll("svg path[data-layer]")].some((p) => (p.getAttribute("stroke") || "none") !== "none"));
row("Line drag draws a stroked path", "+1 path & stroke set", after === before + 1 && lineStroke, `${before}->${after}`);

/* undo removes the line */
await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
await sleep(500);
const afterUndo = await svgPaths();
row("Ctrl+Z undoes last draw", "count back down", afterUndo === after - 1, `${after}->${afterUndo}`);
after = afterUndo;

/* second rect with same fill (for Select Same) */
before = await svgPaths();
await clickTool("Rectangle");
await drag(await vbFrac(0.55, 0.68), await vbFrac(0.75, 0.84));
after = await svgPaths();
row("Second rect drawn", "+1 path", after === before + 1, `${before}->${after}`);

/* ---- pen: open path via clicks + Enter ---- */
before = await svgPaths();
await clickTool("Pen");
await page.mouse.click(...Object.values(await vbFrac(0.20, 0.15)));
await sleep(200);
await page.mouse.click(...Object.values(await vbFrac(0.32, 0.15)));
await sleep(200);
const p3 = await vbFrac(0.26, 0.28);
await page.mouse.move(p3.x, p3.y); await page.mouse.down();
await page.mouse.move(p3.x + 14, p3.y - 20, { steps: 6 });
await page.mouse.up(); await sleep(250);
await page.keyboard.press("Enter"); await sleep(550);
after = await svgPaths();
row("Pen clicks+drag+Enter draws open path", "+1 path", after === before + 1, `${before}->${after}`);

/* ---- pen: closed path by clicking first anchor ---- */
before = after;
const tA = await vbFrac(0.62, 0.88), tB = await vbFrac(0.74, 0.88), tC = await vbFrac(0.68, 0.97);
await page.mouse.click(tA.x, tA.y); await sleep(200);
await page.mouse.click(tB.x, tB.y); await sleep(200);
await page.mouse.click(tC.x, tC.y); await sleep(200);
await page.mouse.click(tA.x, tA.y); await sleep(550);
after = await svgPaths();
const dsAfterPen = await pathDs();
row("Pen close-on-first-anchor draws closed path", "+1 path, d ends Z", after === before + 1 && /Z\s*$/.test(dsAfterPen[dsAfterPen.length - 1] || ""), `${before}->${after}`);

/* ---- pencil scribble ---- */
before = after;
await clickTool("Pencil");
const sc = await vbFrac(0.30, 0.62);
await page.mouse.move(sc.x, sc.y); await page.mouse.down();
for (let i = 1; i <= 24; i++) {
  await page.mouse.move(sc.x + i * 9, sc.y + Math.sin(i / 2.2) * 26);
  await sleep(16);
}
await page.mouse.up(); await sleep(550);
after = await svgPaths();
row("Pencil drag draws freehand path", "+1 path", after === before + 1, `${before}->${after}`);
const pencilIdx = await page.evaluate(() => {
  const ps = [...document.querySelectorAll("svg path[data-layer]")];
  let best = -1, bestN = 0;
  ps.forEach((p, i) => { const n = (p.getAttribute("d")?.match(/[MLC]/g) || []).length; if (n > bestN) { bestN = n; best = i; } });
  return { idx: best, n: bestN };
});

/* ---- direct selection: drag an anchor ---- */
await page.keyboard.press("a"); await sleep(300);
const anchorInfo = await page.evaluate(() => {
  const ps = [...document.querySelectorAll("svg path[data-layer]")];
  const anchorsOf = (d) => [...d.matchAll(/[MLC]\s?([-\d.]+)[ ,]([-\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2] }));
  const all = ps.flatMap((p) => anchorsOf(p.getAttribute("d") || ""));
  for (let i = 0; i < ps.length; i++) {
    const a = anchorsOf(ps[i].getAttribute("d") || "");
    if (!a.length) continue;
    const p0 = a[0];
    const isolated = all.every((q) => Math.hypot(q.x - p0.x, q.y - p0.y) > 28 || (q.x === p0.x && q.y === p0.y));
    if (isolated) return { idx: i, pt: p0 };
  }
  return null;
});
let directOk = false;
if (anchorInfo) {
  const g = await geom();
  const c = docToClient(g, anchorInfo.pt.x, anchorInfo.pt.y);
  const dBefore = (await pathDs())[anchorInfo.idx];
  await page.mouse.move(c.x, c.y); await page.mouse.down();
  await page.mouse.move(c.x + 30, c.y + 16, { steps: 8 });
  await page.mouse.up(); await sleep(600);
  const dAfter = (await pathDs())[anchorInfo.idx];
  directOk = dBefore !== dAfter;
  row("Direct: drag anchor moves it", "path d changes", directOk, `idx=${anchorInfo.idx}`);
  /* Alt-click toggle smooth/corner on the same anchor */
  const m2 = dAfter.match(/M\s*([-\d.]+)[ ,]([-\d.]+)/);
  if (m2) {
    const c2 = docToClient(g, +m2[1], +m2[2]);
    await page.keyboard.down("Alt");
    await page.mouse.click(c2.x, c2.y);
    await page.keyboard.up("Alt");
    await sleep(550);
    const dAlt = (await pathDs())[anchorInfo.idx];
    row("Direct: Alt-click toggles smooth/corner", "path d changes", dAlt !== dAfter);
  } else {
    row("Direct: Alt-click toggles smooth/corner", "path d changes", false, "no anchor");
  }
} else {
  row("Direct: drag anchor moves it", "path d changes", false, "no isolated anchor found");
  row("Direct: Alt-click toggles smooth/corner", "path d changes", false, "skipped");
}

/* ---- select same fill ---- */
await page.keyboard.press("v"); await sleep(250);
const rectCenter = await page.evaluate((f) => {
  const ps = [...document.querySelectorAll("svg path[data-layer]")];
  const p = ps.find((x) => (x.getAttribute("fill") || "").toUpperCase() === f);
  if (!p) return null;
  const bb = p.getBBox();
  const pt = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
  return pt;
}, FILL);
if (rectCenter) {
  const g = await geom();
  const c = docToClient(g, rectCenter.x, rectCenter.y);
  await page.mouse.click(c.x, c.y); await sleep(450);
  const n1 = await selCount();
  await clickText(/^Select$/i, true);
  await sleep(300);
  await clickText(/Select Same Fill/);
  await sleep(450);
  const n2 = await selCount();
  row("Select Same Fill selects all matching", "1 -> 2 selected", n1 === 1 && n2 >= 2, `${n1}->${n2}`);
} else {
  row("Select Same Fill selects all matching", "1 -> 2 selected", false, "rect not found");
}

/* ---- group + isolate + move + exit ---- */
{
  const grouped = await clickText(/^Group$/i, true);
  await sleep(450);
  await page.mouse.click(1150, 200); await sleep(300); // canvas focus (deselect via Esc below)
  await page.keyboard.press("Escape"); await sleep(350);
  // dblclick first fill-rect
  const rc = await page.evaluate((f) => {
    const ps = [...document.querySelectorAll("svg path[data-layer]")];
    const p = ps.find((x) => (x.getAttribute("fill") || AprillSafe(x)) === f);
    function AprillSafe(x) { return (x.getAttribute("fill") || "").toUpperCase(); }
    if (!p) return null;
    const bb = p.getBBox();
    return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
  }, FILL);
  let isoOk = false, moveOk = false;
  if (rc) {
    const g = await geom();
    const c = docToClient(g, rc.x, rc.y);
    const dPre = (await pathDs()).join("|");
    await page.mouse.click(c.x, c.y, { count: 2 }); await sleep(600);
    isoOk = await page.evaluate(() => [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("Exit Isolation") && b.getClientRects().length));
    row("Double-click group enters isolation", "Exit Isolation chip visible", isoOk);
    await drag({ x: c.x, y: c.y }, { x: c.x + 36, y: c.y + 10 });
    await page.keyboard.press("Escape"); await sleep(600);
    const dPost = (await pathDs()).join("|");
    moveOk = dPre !== dPost;
    row("Isolation edit persists after exit", "geometry changed", moveOk);
  } else {
    row("Double-click group enters isolation", "Exit Isolation chip visible", false, "rect not found");
    row("Isolation edit persists after exit", "geometry changed", false, "skipped");
  }
  void grouped;
}

/* ---- transform panel: nudge X ---- */
await page.keyboard.press("v"); await sleep(250);
const rc2 = await page.evaluate((f) => {
  const ps = [...document.querySelectorAll("svg path[data-layer]")];
  const p = ps.find((x) => (x.getAttribute("fill") || "").toUpperCase() === f);
  if (!p) return null;
  const bb = p.getBBox();
  return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2, d: p.getAttribute("d") };
}, FILL);
if (rc2) {
  const g = await geom();
  const c = docToClient(g, rc2.x, rc2.y);
  await page.mouse.click(c.x, c.y); await sleep(450);
  const nSel = await selCount();
  const xBefore = parseFloat((rc2.d.match(/M\s*([-\d.]+)/) || [])[1]);
  const curX = await page.evaluate(() => {
    const el = [...document.querySelectorAll('input[aria-label="X (px)"]')].pop();
    return el ? parseFloat(el.value) : NaN;
  });
  await setInputValue('input[aria-label="X (px)"]', String(Math.round(curX) + 25));
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('input[aria-label="X (px)"]')].pop();
    el?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    el?.blur();
  });
  await sleep(600);
  const rc3 = await page.evaluate((f) => {
    const ps = [...document.querySelectorAll("svg path[data-layer]")];
    const p = ps.find((x) => (x.getAttribute("fill") || "").toUpperCase() === f);
    return p ? p.getAttribute("d") : "";
  }, FILL);
  const xAfter = parseFloat((rc3.match(/M\s*([-\d.]+)/) || [])[1]);
  row("Transform panel X applies", "selection moved +25", nSel >= 1 && Math.abs((xAfter - xBefore) - 25) < 3, `x ${xBefore}->${xAfter} sel=${nSel}`);
} else {
  row("Transform panel X applies", "selection moved +25", false, "rect not found");
}

/* ---- simplify pencil path ---- */
await page.keyboard.press("v"); await sleep(250);
const pencilPt = await page.evaluate((idx) => {
  const ps = [...document.querySelectorAll("svg path[data-layer]")];
  const p = ps[idx];
  if (!p) return null;
  const L = p.getTotalLength();
  const pt = p.getPointAtLength(L * 0.45);
  return { x: pt.x, y: pt.y, cmds: (p.getAttribute("d")?.match(/[MLC]/g) || []).length };
}, pencilIdx.idx);
if (pencilPt && pencilPt.cmds > 8) {
  const g = await geom();
  const c = docToClient(g, pencilPt.x, pencilPt.y);
  await page.mouse.click(c.x, c.y); await sleep(450);
  const nSel = await selCount();
  await clickText(/^Simplify$/i, true);
  await sleep(550);
  const simpNow = await page.evaluate((idx) => {
    const ps = [...document.querySelectorAll("svg path[data-layer]")];
    const p = ps[idx];
    return p ? (p.getAttribute("d")?.match(/[MLC]/g) || []).length : -1;
  }, pencilIdx.idx);
  row("Simplify reduces pencil anchors", "fewer commands", nSel >= 1 && simpNow >= 2 && simpNow < pencilPt.cmds, `${pencilPt.cmds}->${simpNow} sel=${nSel}`);
} else {
  row("Simplify reduces pencil anchors", "fewer commands", false, `pencilIdx=${JSON.stringify(pencilIdx)} pt=${JSON.stringify(pencilPt)}`);
}

/* ---- keyboard nudge ---- */
{
  const rcN = await page.evaluate((f) => {
    const ps = [...document.querySelectorAll("svg path[data-layer]")];
    const p = ps.find((x) => (x.getAttribute("fill") || "").toUpperCase() === f);
    if (!p) return null;
    const bb = p.getBBox();
    return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2, d: p.getAttribute("d") };
  }, FILL);
  if (rcN) {
    const g = await geom();
    const c = docToClient(g, rcN.x, rcN.y);
    await page.mouse.click(c.x, c.y); await sleep(450);
    const x0 = parseFloat((rcN.d.match(/M\s*([-\d.]+)/) || [])[1]);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await sleep(550);
    const dNow = await page.evaluate((f) => {
      const ps = [...document.querySelectorAll("svg path[data-layer]")];
      const p = ps.find((x) => (x.getAttribute("fill") || "").toUpperCase() === f);
      return p ? p.getAttribute("d") : "";
    }, FILL);
    const x1 = parseFloat((dNow.match(/M\s*([-\d.]+)/) || [])[1]);
    row("Arrow-key nudge moves selection (+3)", "first anchor x +3", Math.abs((x1 - x0) - 3) < 0.6, `${x0}->${x1}`);
  } else {
    row("Arrow-key nudge moves selection (+3)", "first anchor x +3", false, "rect not found");
  }
}

/* ---- blank doc draw (insertPath creates layer) ---- */
await clickText(/^File$/i, true);
await sleep(350);
await clickText(/^New$/i, true);
await sleep(700);
await page.keyboard.press("m"); await sleep(300);
const bb0 = await svgPaths();
await drag(await vbFrac(0.3, 0.3), await vbFrac(0.55, 0.55));
const bb1 = await svgPaths();
row("Blank doc: first draw creates path", "0 -> 1 paths", bb0 === 0 && bb1 === 1, `${bb0}->${bb1}`);

row("No page errors", "0 errors", errors.length === 0, errors.slice(0, 3).join(" | "));

console.log(`\nPhase2: ${pass}/${pass + fail} checks passed`);
await browser.close();
process.exit(fail ? 1 : 0);
