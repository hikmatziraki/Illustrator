// Phase 1 (Workspace) browser checks for Vector Studio.
// Run like the main suite:
//   cd /tmp/browsertest && AWS_EXECUTION_ENV=AWS_Lambda_nodejs22.x \
//     VS_ROOT=/home/user/Illustrator/ BASE_URL=http://localhost:3000/ \
//     LD_LIBRARY_PATH=/tmp/al2023/lib:/tmp/al2023/lib64 node browser-test-phase1.mjs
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

const btnText = (re) => page.evaluate((src) => {
  const rx = new RegExp(src);
  const b = [...document.querySelectorAll("button")].find((x) => rx.test((x.textContent || "").trim()) && x.getClientRects().length);
  return b ? b.textContent.trim() : null;
}, re.source);
async function clickText(re, exact = false) {
  const label = await page.evaluate((src, flags, ex) => {
    const rx = new RegExp(src, flags);
    const b = [...document.querySelectorAll("button")].find((x) => {
      const t = (x.textContent || "").trim();
      return x.getClientRects().length && (ex ? t === src.replace(/^\\^|\\$$/g, "") : rx.test(t));
    });
    if (b) { b.click(); return b.textContent.trim(); }
    return null;
  }, re.source, re.flags, exact);
  await sleep(300);
  return label;
}
async function menuLabels() {
  return page.evaluate(() =>
    [...document.querySelectorAll("button")].filter((b) => b.getClientRects().length).map((b) => (b.textContent || "").trim()).filter(Boolean));
}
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

await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
await sleep(800);

/* ---- menus ---- */
for (const m of ["File", "Edit", "Object", "Select", "View", "Window", "Help"]) {
  const lbl = await btnText(new RegExp(`^${m}$`));
  row(`Menu present: ${m}`, "top-bar button", lbl === m, lbl || "missing");
}
{
  // The workspace rail also has a short “Type” label; only the desktop header
  // represents top-level menus for this assertion.
  const topLabels = await page.evaluate(() => [...document.querySelectorAll('.vs-desktop-header button')]
    .filter((button) => button.getClientRects().length).map((button) => (button.textContent || '').trim()));
  row("Type/Effect menus hidden until Phase 4", "absent", !topLabels.some((l) => /^(Type|Effect)$/.test(l)), topLabels.filter((l) => /Type|Effect/.test(l)).join(","));
}
await clickText(/^Edit$/);
let labels = await menuLabels();
for (const item of ["Undo", "Redo", "Cut", "Copy", "Paste", "Duplicate"]) {
  row(`Edit menu → ${item}`, "item present", labels.some((l) => l.includes(item)));
}
await page.mouse.click(1100, 300); await sleep(250);
await clickText(/^Object$/);
labels = await menuLabels();
for (const item of ["Group", "Lock", "Bring to Front", "Align"]) {
  row(`Object menu → ${item}…`, "item present", labels.some((l) => l.toLowerCase().includes(item.toLowerCase())));
}
await page.mouse.click(1100, 300); await sleep(250);
await clickText(/^View$/);
labels = await menuLabels();
for (const item of ["Rulers", "Show grid", "Snap to grid", "Smart guides", "Outline"]) {
  row(`View menu → ${item}`, "item present", labels.some((l) => l.toLowerCase().includes(item.toLowerCase())));
}
await page.mouse.click(1100, 300); await sleep(250);
await clickText(/^Window$/);
labels = await menuLabels();
for (const item of ["Image Trace", "Color layers", "Properties", "Align", "Artboards", "History"]) {
  row(`Window menu → ${item}`, "panel entry present", labels.some((l) => l.includes(item)));
}
await page.mouse.click(1100, 300); await sleep(250);

/* ---- trace a sample ---- */
const n0 = await upload("public/samples/gap-silhouette.png");
row("Sample traced", "paths > 0", n0 > 0, `paths=${n0}`);

/* ---- rulers ---- */
{
  const has = await page.evaluate(() => !!document.querySelector("div[aria-hidden]"));
  const topBar = await page.evaluate(() => {
    const svg = document.querySelector("svg[viewBox]");
    return svg ? getComputedStyle(svg).display : "";
  });
  const rulerCount = await page.evaluate(() =>
    [...document.querySelectorAll("div")].filter((d) => d.style.height === "18px" && d.className.includes("vs-panel")).length);
  row("Rulers shown by default", "top ruler bar present", rulerCount >= 1, `rulers=${rulerCount} svg=${topBar}`);
}
await clickText(/^View$/);
await clickText(/Rulers/);
await sleep(400);
{
  const rulerCount = await page.evaluate(() =>
    [...document.querySelectorAll("div")].filter((d) => d.style.height === "18px" && d.className.includes("vs-panel")).length);
  row("View → Rulers toggles rulers off", "ruler bar gone", rulerCount === 0, `rulers=${rulerCount}`);
}
await clickText(/^View$/);
await clickText(/Rulers/);
await sleep(400);

/* ---- grid ---- */
await clickText(/^View$/);
await clickText(/show grid/i);
await sleep(400);
{
  const grid = await page.evaluate(() => !!document.querySelector("svg pattern#vs-grid"));
  row("View → Show grid renders grid pattern", "pattern#vs-grid present", grid);
}
await clickText(/^View$/);
await clickText(/show grid/i);
await sleep(300);

/* ---- guide create via ruler drag + dblclick delete ---- */
const rulerRect = await page.evaluate(() => {
  const d = [...document.querySelectorAll("div")].find((x) => x.className.includes("h-[18px]") && x.className.includes("vs-panel") && x.getBoundingClientRect().width > 200);
  if (!d) return null;
  const r = d.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.mouse.move(rulerRect.x, rulerRect.y);
await page.mouse.down();
await page.mouse.move(rulerRect.x, rulerRect.y + 120, { steps: 8 });
await page.mouse.move(rulerRect.x, rulerRect.y + 240, { steps: 8 });
await page.mouse.up();
await sleep(500);
{
  const guides = await page.evaluate(() => document.querySelectorAll("svg line[data-guide]").length);
  row("Drag from top ruler creates guide", "visible guide line", guides >= 1, `guides=${guides}`);
}
if (await page.evaluate(() => document.querySelectorAll("svg line[data-guide]").length)) {
  const pos = await page.evaluate(() => {
    const l = document.querySelector("svg line[data-guide]");
    const svg = [...document.querySelectorAll("svg")].find((s2) => { const v = s2.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50; });
    const pt = svg.createSVGPoint();
    pt.x = (l.x1.baseVal.value + l.x2.baseVal.value) / 2;
    pt.y = (l.y1.baseVal.value + l.y2.baseVal.value) / 2;
    const s = pt.matrixTransform(svg.getScreenCTM());
    return { x: s.x, y: s.y };
  });
  await page.mouse.click(pos.x, pos.y, { count: 2 });
  await sleep(500);
  const guides = await page.evaluate(() => document.querySelectorAll("svg line[data-guide]").length);
  row("Double-click guide deletes it", "guide removed", guides === 0, `guides=${guides}`);
}

/* ---- outline Ctrl+Y ---- */
await page.keyboard.down("Control"); await page.keyboard.press("y"); await page.keyboard.up("Control");
await sleep(500);
{
  const circles = await page.evaluate(() => document.querySelectorAll("svg circle").length);
  row("Ctrl+Y outline view", "anchor points drawn", circles > 0, `circles=${circles}`);
}
await page.keyboard.down("Control"); await page.keyboard.press("y"); await page.keyboard.up("Control");
await sleep(400);

/* ---- artboards: add preset via panel, activate, check properties ---- */
await clickText(/Artboards/); // Window menu entry or dock tab
await sleep(500);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => /Add artboard/.test(b.textContent || ""));
  btn?.click();
});
await sleep(600);
{
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll("aside li, aside div")].filter((el) => /Artboard 2|A4/.test(el.textContent || "")).length);
  const labels2 = await page.evaluate(() =>
    [...document.querySelectorAll("svg text")].map((t) => t.textContent).join(" | "));
  row("Add artboard (preset) via panel", "second artboard label on canvas", /Artboard 2|A4/.test(labels2), labels2.slice(0, 120));
}
await clickText(/Properties/);
await sleep(400);
{
  const abName = await page.evaluate(() => {
    const inp = [...document.querySelectorAll("aside input")].find((i) => /Artboard|A4/.test(i.value || ""));
    return inp ? inp.value : "";
  });
  row("Artboards panel → new artboard active in Properties", "name field shows new artboard", /Artboard|A4/.test(abName), abName);
}

/* ---- tabs: second document ---- */
await upload("public/samples/logo.png");
await sleep(600);
{
  const tabs = await page.evaluate(() => document.querySelectorAll('[role="tablist"] [role="tab"]').length);
  row("Document tabs with two docs", "2 tabs", tabs >= 2, `tabs=${tabs}`);
}

/* ---- autosave / crash recovery ---- */
await page.reload({ waitUntil: "networkidle2", timeout: 60000 });
await sleep(2500);
{
  const n = await svgPaths();
  row("Crash recovery: doc restored from IndexedDB after reload", "paths rendered without re-upload", n > 0, `paths=${n}`);
}

/* ---- deep undo/redo round-trip ---- */
await clickText(/Color layers/);
await sleep(400);
const renamed = await page.evaluate(() => {
  const inp = document.querySelector("aside input[aria-label='Layer name']");
  if (!inp) return null;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(inp, "Phase1Check");
  inp.dispatchEvent(new Event("input", { bubbles: true }));
  inp.dispatchEvent(new Event("change", { bubbles: true }));
  return inp.value;
});
await sleep(700);
async function layerName() {
  return page.evaluate(() => document.querySelector("aside input[aria-label='Layer name']")?.value ?? null);
}
row("Layer rename applied", "name = Phase1Check", renamed !== null && (await layerName()) === "Phase1Check", await layerName());
await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
await sleep(600);
const afterUndo = await layerName();
row("Ctrl+Z undoes rename (deep undo)", "name reverted", afterUndo !== "Phase1Check", afterUndo);
await page.keyboard.down("Control"); await page.keyboard.down("Shift"); await page.keyboard.press("z");
await page.keyboard.up("Shift"); await page.keyboard.up("Control");
await sleep(600);
const afterRedo = await layerName();
row("Ctrl+Shift+Z redoes rename", "name restored", afterRedo === "Phase1Check", afterRedo);

/* ---- Ctrl+S save ---- */
await page.keyboard.down("Control"); await page.keyboard.press("s"); await page.keyboard.up("Control");
await sleep(800);
{
  const toast = await page.evaluate(() => {
    const els = [...document.querySelectorAll("div")].filter((d) => d.className?.includes?.("z-[90]"));
    return els.map((e) => e.textContent).join("|");
  });
  row("Ctrl+S saves locally", "toast shown", /aved|ocal/.test(toast), toast.slice(0, 80));
}

const realErrors = errors.filter((e) => !/favicon|404/.test(e));
row("No uncaught page errors", "0 errors", realErrors.length === 0, realErrors.slice(0, 3).join(" ; ").slice(0, 200));

console.log(`\nPhase1: ${pass}/${pass + fail} checks passed`);
await browser.close();
process.exit(fail ? 1 : 0);
