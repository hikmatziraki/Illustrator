#!/usr/bin/env node
/**
 * Vector Studio browser test — drives the real UI in Chromium and checks
 * every control. Prints a markdown table: control | expected | PASS/FAIL.
 *
 * Prerequisites (test-only, not app dependencies):
 *   npm i -D puppeteer-core @sparticuz/chromium
 * Run (app must be serving):
 *   BASE_URL=http://localhost:3000 node scripts/browser-test.mjs
 * In the Arena sandbox Chromium needs its bundled libs extracted:
 *   AWS_EXECUTION_ENV=AWS_Lambda_nodejs22.x node scripts/browser-test.mjs
 */
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { execSync } from "node:child_process";

const BASE = process.env.BASE_URL || "http://localhost:3000/";
const ROOT = process.env.VS_ROOT || new URL("..", import.meta.url).pathname;
const DL = process.env.DOWNLOAD_DIR || "/tmp/vs-browser-downloads";
mkdirSync(DL, { recursive: true });
for (const f of readdirSync(DL)) { try { execSync(`rm -f "${DL}/${f}"`); } catch {} }
const rows = [];
const notTestedRows = [];
function row(control, expected, pass, detail = "") {
  rows.push({ control, expected, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${control} — ${expected}${detail ? `  [${detail}]` : ""}`);
}
function notTested(control, expected, detail = "") {
  notTestedRows.push({ control, expected, detail });
  console.log(`NOT TESTED  ${control} — ${expected}${detail ? `  [${detail}]` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const exe = await chromium.executablePath();
for (let i = 0; i < 60 && !existsSync("/tmp/al2023/lib/libnspr4.so"); i++) await sleep(500);
const browser = await puppeteer.launch({
  executablePath: exe,
  headless: true,
  args: [...chromium.args, "--no-sandbox", "--disable-dev-shm-usage"],
  env: { ...process.env, LD_LIBRARY_PATH: "/tmp/al2023/lib:/tmp/al2023/lib64" },
});
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("  [pageerror]", String(e).slice(0, 160)));
const cdp = await page.createCDPSession();
await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DL });
const seenDownloads = new Map(readdirSync(DL).map((f) => [f, 0]));

async function waitDownload(suffix, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    for (const f of readdirSync(DL)) {
      if (!f.endsWith(suffix)) continue;
      let mt = 0;
      try { mt = statSync(`${DL}/${f}`).mtimeMs; } catch {}
      if ((seenDownloads.get(f) || 0) < mt) { seenDownloads.set(f, mt); return f; }
    }
    await sleep(400);
  }
  return null;
}
/** Sample alpha channel of a PNG/SVG (base64) at fractional points, in-page. */
async function sampleImageAlphas(b64, points, mime = "image/png") {
  return page.evaluate(async (b64, points, mime) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = `data:${mime};base64,` + b64; });
    const c = document.createElement("canvas");
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return points.map(([fx, fy]) => {
      const x = Math.min(c.width - 1, Math.max(0, Math.floor(fx * c.width)));
      const y = Math.min(c.height - 1, Math.max(0, Math.floor(fy * c.height)));
      return ctx.getImageData(x, y, 1, 1).data[3];
    });
  }, b64, points, mime);
}
async function footerText() {
  return (await page.evaluate(() => document.querySelector("footer")?.textContent || "")).replace(/\s+/g, " ").trim();
}
async function svgPathCount() {
  return page.evaluate(() => document.querySelectorAll("svg path[data-oid], svg g > path, svg path").length);
}
async function waitTraced(label) {
  // Snapshot at entry: a debounced (650ms) re-trace may not have STARTED yet
  // when we poll, so a stale "Ready" footer must not satisfy the wait.
  // Accept only: (a) we saw Tracing then Ready, or (b) footer/path-count
  // actually changed since entry and it is Ready now.
  const f0 = await footerText();
  const c0 = await svgPathCount();
  const t0 = Date.now();
  let sawTracing = false;
  let stableSince = 0;
  while (Date.now() - t0 < 90000) {
    const f = await footerText();
    if (/Tracing/.test(f)) { sawTracing = true; stableSince = 0; }
    if (/Ready/.test(f) && !/Tracing/.test(f)) {
      if (sawTracing) return f;
      const c = await svgPathCount();
      if (c > 0 && (c !== c0 || f !== f0)) { const f2 = await footerText(); if (/paths/.test(f2)) return f2; }
      if (c > 0 && /paths/.test(f)) {
        // Fast trace (drop/paste) may finish before our first poll: accept
        // once Ready with path counts has been stable >1.2s (past the 650ms
        // debounce — a pending re-trace would have shown Tracing by then).
        // (/paths/ required: the initial empty footer also starts "Ready".)
        if (!stableSince) stableSince = Date.now();
        else if (Date.now() - stableSince > 1200) return f;
      } else stableSince = 0;
    }
    await sleep(200);
  }
  throw new Error(`timeout waiting traced (${label}); footer=${await footerText()}`);
}

/** Poll rendered path count until stable (no trace in flight / pending). */
async function waitStableCount() {
  let prev = -1, stable = 0;
  for (let i = 0; i < 50; i++) {
    const c = await page.evaluate(() => document.querySelectorAll("svg path[data-layer]").length);
    const f = await footerText();
    if (c === prev && !/Tracing/.test(f)) { if (++stable >= 3) return c; } else stable = 0;
    prev = c;
    await sleep(300);
  }
  return prev;
}
async function waitReadyAfterChange(prevFooter, label) {
  const t0 = Date.now();
  let sawTracing = false;
  while (Date.now() - t0 < 90000) {
    const f = await footerText();
    if (/Tracing/.test(f)) sawTracing = true;
    if (sawTracing && /Ready/.test(f) && f !== prevFooter) return f;
    await sleep(350);
  }
  throw new Error(`timeout waiting retrace (${label})`);
}
async function clickButtonByText(re, exact = false) {
  const ok = await page.evaluate((src, exact) => {
    const rx = new RegExp(src);
    const btns = [...document.querySelectorAll("button")].filter((b) => b.offsetParent !== null || b.getClientRects().length);
    const b = btns.find((x) => exact ? rx.test((x.textContent || "").trim()) : rx.test(x.textContent || ""));
    if (b) { b.click(); return true; }
    return false;
  }, re.source, exact);
  return ok;
}
async function setSlider(label, value) {
  const ok = await page.evaluate((label, value) => {
    const inputs = [...document.querySelectorAll('input[type="range"]')];
    const inp = inputs.find((i) => (i.parentElement?.textContent || "").includes(label));
    if (!inp || inp.disabled) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(inp, String(value));
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, label, value);
  return ok;
}
async function sliderValue(label) {
  return page.evaluate((label) => {
    const inputs = [...document.querySelectorAll('input[type="range"]')];
    const inp = inputs.find((i) => (i.parentElement?.textContent || "").includes(label));
    return inp ? { value: inp.value, disabled: inp.disabled } : null;
  }, label);
}
async function zoomPct() {
  return page.evaluate(() => {
    const btns = [...document.querySelectorAll("footer button")];
    const t = btns.map((b) => b.textContent || "").find((x) => /%\s*$/.test(x.trim()));
    return t ? parseFloat(t) : NaN;
  });
}
async function viewBox() {
  return page.evaluate(() => {
    const svgs = [...document.querySelectorAll("svg")].filter((x) => { const v = x.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50; });
    return svgs[0]?.getAttribute("viewBox") || "";
  });
}
async function visibleButtons() {
  return page.evaluate(() =>
    [...document.querySelectorAll("button")].filter((b) => b.getClientRects().length && !b.disabled || b.getClientRects().length)
      .map((b) => (b.textContent || "").trim()).filter(Boolean));
}

/* ================= Desktop phase ================= */
await page.setViewport({ width: 1440, height: 900 });
await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });

{ // Sign in / Save hidden
  const labels = await visibleButtons();
  row("Sign in button", "hidden", !labels.some((l) => /sign in/i.test(l)), labels.filter((l) => /sign/i.test(l)).join(","));
  row("Save project button", "hidden", !labels.some((l) => /save project/i.test(l)));
}
{ // File menu items
  await clickButtonByText(/^File$/);
  await sleep(300);
  const labels = await visibleButtons();
  row("File menu → Open", "item present", labels.some((l) => /open/i.test(l)));
  row("File menu → Save/My projects", "absent", !labels.some((l) => /save project|my projects/i.test(l)));
  await page.keyboard.press("Escape");
  await page.mouse.click(700, 450); // close menu
  await sleep(200);
}
// Open via the empty-state Open button (trusted click -> real file chooser)
{
  const btn = await page.evaluateHandle(() => {
    return [...document.querySelectorAll("button")].find((b) => /Open image/.test(b.textContent || ""));
  });
  let usedChooser = false;
  try {
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 8000 }),
      btn.asElement().click(),
    ]);
    await chooser.accept([`${ROOT}public/samples/logo.png`]);
    usedChooser = true;
  } catch { /* fall through to direct upload */ }
  if (!usedChooser) {
    const input = await page.$('input[type="file"]');
    await input.uploadFile(`${ROOT}public/samples/logo.png`);
  }
  const f = await waitTraced("initial logo trace");
  row("Open image → auto-trace", "vector paths in preview + counts in status bar", /paths/.test(f) && /anchors/.test(f), f.slice(0, 90));
}
// Presets
{
  await clickButtonByText(/Illustration/, true);
  await sleep(300);
  const c = await sliderValue("Colors");
  row("Preset: Illustration", "Colors slider becomes 16", !!c && c.value === "16", JSON.stringify(c));
  await waitTraced("illustration retrace");
  await clickButtonByText(/Logo and Icon/);
  await sleep(300);
  const t = await sliderValue("Threshold");
  row("Threshold slider (Logo preset)", "disabled", !!t && t.disabled === true, JSON.stringify(t));
  await clickButtonByText(/Black & White/);
  await sleep(300);
  const t2 = await sliderValue("Threshold");
  const c2 = await sliderValue("Colors");
  row("Preset: Silhouette", "Threshold enabled, Colors disabled", !!t2 && !t2.disabled && !!c2 && c2.disabled, `${JSON.stringify(t2)} ${JSON.stringify(c2)}`);
  await waitTraced("silhouette retrace");
  await clickButtonByText(/Logo and Icon/);
  await waitTraced("back to logo");
}
// Sliders cause retrace
for (const [label, val] of [["Path detail", 85], ["Corner smoothness", 70], ["Speckle removal", 10], ["Colors", 6]]) {
  const before = await footerText();
  const ok = await setSlider(label, val);
  let pass = false, detail = `set=${ok}`;
  try { const f = await waitReadyAfterChange(before, label); pass = /Ready/.test(f); detail += ` ${f.slice(0, 60)}`; }
  catch (e) { detail = String(e).slice(0, 120); }
  row(`Slider: ${label}`, "preview re-traces and settles Ready", pass, detail);
}
// Remove-background toggle
{
  const info = await page.evaluate(() => {
    const sw = [...document.querySelectorAll('[role="switch"]')][0];
    return sw ? sw.getAttribute("aria-checked") : null;
  });
  await page.evaluate(() => [...document.querySelectorAll('[role="switch"]')][0]?.click());
  await sleep(400);
  const after = await page.evaluate(() => [...document.querySelectorAll('[role="switch"]')][0]?.getAttribute("aria-checked"));
  row("Remove background toggle", "aria-checked flips", info !== null && after !== info, `${info} -> ${after}`);
  await waitTraced("bg toggle retrace");
  await page.evaluate(() => [...document.querySelectorAll('[role="switch"]')][0]?.click()); // restore
  await waitTraced("bg toggle restore");
}
// Artboard 8K segmented (affects export; checked at EPS step)
await clickButtonByText(/^8K/);
// Zoom controls
{
  const z0 = await zoomPct();
  await clickButtonByText(/^View$/); await sleep(250);
  await clickButtonByText(/Zoom in/); await sleep(300);
  const z1 = await zoomPct();
  row("View → Zoom in", "zoom % increases", z1 > z0, `${z0}% -> ${z1}%`);
  await page.keyboard.down("Control"); await page.keyboard.press("="); await page.keyboard.up("Control");
  await sleep(300);
  const z2 = await zoomPct();
  row("Ctrl+= zoom in", "zoom % increases", z2 > z1, `${z1}% -> ${z2}%`);
  await page.keyboard.down("Control"); await page.keyboard.press("0"); await page.keyboard.up("Control");
  await sleep(300);
  const z3 = await zoomPct();
  row("Ctrl+0 fit", "zoom back to ~100%", Math.abs(z3 - 100) <= 2, `${z3}%`);
}
// Hand tool drag pan + Space pan + wheel zoom + zoom tool
{
  const vb0 = await viewBox();
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.getAttribute("title") || "").startsWith("Hand"))?.click();
  });
  await sleep(200);
  await page.mouse.move(700, 450); await page.mouse.down(); await page.mouse.move(780, 480, { steps: 8 }); await page.mouse.up();
  await sleep(250);
  const vb1 = await viewBox();
  row("Hand tool drag", "viewBox changes (pan)", vb0 !== vb1, `${vb0} -> ${vb1}`);
  await page.keyboard.down("Space"); await sleep(100);
  await page.mouse.move(700, 450); await page.mouse.down(); await page.mouse.move(640, 420, { steps: 8 }); await page.mouse.up();
  await page.keyboard.up("Space");
  await sleep(250);
  const vb2 = await viewBox();
  row("Space + drag pan", "viewBox changes", vb1 !== vb2);
  const zBefore = await zoomPct();
  await page.mouse.move(720, 450); await page.mouse.wheel({ deltaY: -240 }); await sleep(350);
  const zAfter = await zoomPct();
  row("Mouse wheel zoom", "zoom % changes", zAfter !== zBefore, `${zBefore}% -> ${zAfter}%`);
  await clickButtonByText(/Zoom/); // zoom tool (first match may be View menu item if open; toolbar title attr)
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.getAttribute("title") || "").startsWith("Zoom") && b.closest("nav"))?.click();
  });
  const zB = await zoomPct();
  await page.mouse.click(720, 450); await sleep(300);
  const zA = await zoomPct();
  row("Zoom tool click", "zoom % increases", zA > zB, `${zB}% -> ${zA}%`);
}
// Double-click fit + select tool button
{
  await page.mouse.click(720, 450, { count: 2 }); await sleep(300);
  const z = await zoomPct();
  row("Double-click artboard", "fit (~100%)", Math.abs(z - 100) <= 2, `${z}%`);
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.getAttribute("title") || "").startsWith("Select"))?.click();
  });
}
// Before/after: toolbar toggle + hold B
{
  const hasImg = () => page.evaluate(() => !!document.querySelector('svg image'));
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => /before\s*\/\s*after/i.test(b.getAttribute("title") || "") && b.closest("nav"))?.click();
  });
  await sleep(300);
  row("Before/After toggle", "original <image> shown in SVG", await hasImg());
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => /before\s*\/\s*after/i.test(b.getAttribute("title") || "") && b.closest("nav"))?.click();
  });
  await sleep(250);
  const off = !(await hasImg());
  await page.keyboard.down("b"); await sleep(300);
  const held = await hasImg();
  await page.keyboard.up("b"); await sleep(250);
  const released = !(await hasImg());
  row("Hold B before/after", "shown while held, hidden on release", off && held && released, `off=${off} held=${held} released=${released}`);
}
// Outline view
{
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.getAttribute("title") || "").startsWith("Outline") && b.closest("nav"))?.click();
  });
  await sleep(300);
  const circles = await page.evaluate(() => document.querySelectorAll("svg circle").length);
  row("Outline view", "anchor point circles rendered", circles > 0, `circles=${circles}`);
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.getAttribute("title") || "").startsWith("Outline") && b.closest("nav"))?.click();
  });
  await sleep(200);
}
// Layers tab + eye toggle + Undo/Redo
{
  await clickButtonByText(/Color layers/);
  await sleep(350);
  const before = await svgPathCount();
  const eyeOk = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('button[aria-label="hide"], button[aria-label="show"]')];
    if (!btns.length) return false;
    btns[0].click();
    return btns[0].getAttribute("aria-pressed");
  });
  await sleep(350);
  const afterToggle = await svgPathCount();
  row("Color layer eye toggle", "layer paths removed from preview", afterToggle < before, `${before} -> ${afterToggle} paths`);
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await sleep(450);
  const afterUndo = await svgPathCount();
  row("Ctrl+Z undo (layer toggle)", "paths restored", afterUndo === before, `${afterToggle} -> ${afterUndo}`);
  await page.keyboard.down("Control"); await page.keyboard.down("Shift"); await page.keyboard.press("Z"); await page.keyboard.up("Shift"); await page.keyboard.up("Control");
  await sleep(450);
  const afterRedo = await svgPathCount();
  row("Ctrl+Shift+Z redo", "layer hidden again", afterRedo === afterToggle, `${afterUndo} -> ${afterRedo}`);
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await sleep(400);
}
// Export tab: name + SVG + EPS(8K bbox) + ZIP
{
  await clickButtonByText(/^Export$/, true);
  await sleep(350);
  const nameInput = await page.$('input[placeholder]');
  if (nameInput) { await nameInput.click({ clickCount: 3 }); await nameInput.type("browser-check"); await page.keyboard.press("Tab"); await sleep(250); }
  row("Project name input", "accepts filename text", !!nameInput);
  await clickButtonByText(/Download SVG/);
  const svgFile = await waitDownload(".svg");
  let svgOk = false, svgDetail = "no file";
  if (svgFile) { const t = readFileSync(`${DL}/${svgFile}`, "utf8"); svgOk = /<svg/.test(t) && !/<image/.test(t); svgDetail = `${svgFile} ${t.length}B`; }
  row("Download SVG", "valid SVG, no embedded raster", svgOk, svgDetail);
  await clickButtonByText(/Download EPS/);
  const epsFile = await waitDownload(".eps");
  let epsOk = false, epsDetail = "no file";
  if (epsFile) { const t = readFileSync(`${DL}/${epsFile}`, "utf8"); const bb = t.match(/%%BoundingBox: 0 0 (\d+) (\d+)/); epsOk = t.startsWith("%!PS-Adobe-3.0") && !!bb && Math.max(+bb[1], +bb[2]) === 8192; epsDetail = `${epsFile} bbox=${bb ? bb[0] : "none"}`; }
  row("Download EPS (8K artboard)", "PS header + BoundingBox long side 8192", epsOk, epsDetail);
  await clickButtonByText(/Batch ZIP|ZIP/);
  const zipFile = await waitDownload(".zip", 60000);
  let zipOk = false, zipDetail = "no file";
  if (zipFile) {
    try {
      const listing = execSync(`python3 -c "import zipfile;print('\\n'.join(zipfile.ZipFile('${DL}/${zipFile}').namelist()))"`).toString();
      zipOk = /\.svg/.test(listing) && /\.eps/.test(listing);
      zipDetail = listing.replace(/\n/g, ", ").slice(0, 110);
    } catch (e) { zipDetail = String(e).slice(0, 100); }
  }
  row("Batch ZIP download", "contains .svg and .eps", zipOk, zipDetail);
}
// Ctrl+E exports SVG; Ctrl+O opens chooser
{
  await page.keyboard.down("Control"); await page.keyboard.press("e"); await page.keyboard.up("Control");
  const f = await waitDownload(".svg", 15000);
  row("Ctrl+E export SVG", "SVG downloaded", !!f, f || "");
  const pressCtrlO = async () => {
    const [c] = await Promise.all([
      page.waitForFileChooser({ timeout: 8000 }).catch(() => null),
      (async () => { await page.keyboard.down("Control"); await page.keyboard.press("o"); await page.keyboard.up("Control"); })(),
    ]);
    return c;
  };
  let chooser = await pressCtrlO();
  let chooserInfo = "";
  if (!chooser) { // one retry — headless CDP sometimes drops fileChooserOpened
    chooserInfo = "retry; focus=" + await page.evaluate(() => document.activeElement?.tagName + "/" + (document.activeElement?.getAttribute("role") || ""));
    chooser = await pressCtrlO();
  }
  row("Ctrl+O open chooser", "native file chooser fires", !!chooser, chooserInfo);
  if (chooser) await chooser.cancel().catch(() => {});
}
// Theme toggle
{
  const before = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.evaluate(() => {
    [...document.querySelectorAll("header button")].find((b) => (b.getAttribute("aria-label") || b.title || "").toLowerCase().includes("theme"))?.click();
  });
  await sleep(300);
  const after = await page.evaluate(() => document.documentElement.dataset.theme);
  row("Theme toggle", "data-theme flips", before !== after, `${before} -> ${after}`);
  await page.evaluate(() => {
    [...document.querySelectorAll("header button")].find((b) => (b.getAttribute("aria-label") || b.title || "").toLowerCase().includes("theme"))?.click();
  });
  await sleep(200);
}
// Queue: add second file, switch, remove
{
  const input = await page.$('input[type="file"]');
  await input.uploadFile(`${ROOT}public/samples/silhouette.png`);
  await page.waitForFunction(() => document.querySelectorAll("main button img").length >= 2, { timeout: 20000, polling: 400 }).catch(() => {});
  await waitTraced("queue second file");
  const thumbs = await page.evaluate(() => document.querySelectorAll("main button img").length);
  row("Queue add second image", "2 thumbnails", thumbs >= 2, `thumbs=${thumbs}`);
  const dims1 = await footerText();
  await page.evaluate(() => {
    const imgs = [...document.querySelectorAll("main button img")];
    imgs[0]?.closest("button")?.click();
  });
  await sleep(600);
  const dims2 = await footerText();
  row("Queue switch active", "status dims change", dims1 !== dims2, `${dims2.slice(0, 50)}`);
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll("main button")];
    const rm = btns.find((b) => (b.getAttribute("aria-label") || "") === "Delete" && b.closest("div")?.parentElement?.querySelector("img"));
    rm?.click();
  });
  await sleep(500);
  const thumbs2 = await page.evaluate(() => document.querySelectorAll("main button img").length);
  row("Queue remove item", "thumbnail count drops", thumbs2 === thumbs - 1, `${thumbs} -> ${thumbs2}`);
}
// Drag & drop + paste (synthetic events with real File objects)
{
  const dropped = await page.evaluate(async () => {
    const res = await fetch("/samples/silhouette.png");
    const blob = await res.blob();
    const file = new File([blob], "dropped.png", { type: "image/png" });
    const dt = new DataTransfer(); dt.items.add(file);
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    return true;
  });
  let pass = false, detail = "";
  try { await sleep(1200); const f = await waitTraced("drop"); pass = /paths/.test(f); detail = f.slice(0, 60); }
  catch (e) { detail = String(e).slice(0, 100); }
  row("Drag & drop file", "image added + traced", pass && dropped, detail);
  const removed = await page.evaluate(() => {
    const btns = [...document.querySelectorAll("main button")];
    const rm = [...btns].reverse().find((b) => (b.getAttribute("aria-label") || "") === "Delete");
    rm?.click(); return !!rm;
  });
  await sleep(400);
}
{
  const pasted = await page.evaluate(async () => {
    const res = await fetch("/samples/logo.png");
    const blob = await res.blob();
    const file = new File([blob], "pasted.png", { type: "image/png" });
    const dt = new DataTransfer(); dt.items.add(file);
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    return true;
  });
  let pass = false, detail = "";
  try { await sleep(1200); const f = await waitTraced("paste"); pass = /paths/.test(f); detail = f.slice(0, 60); }
  catch (e) { detail = String(e).slice(0, 100); }
  row("Paste (Ctrl+V) image", "image added + traced", pass && pasted, detail);
}
// Language switch to Dari (RTL) and back
{
  await page.select('header select:has(option[value="fa"])', "fa");
  await sleep(400);
  const rtl = await page.evaluate(() => document.documentElement.dir);
  row("Language: Dari", "dir=rtl", rtl === "rtl", `dir=${rtl}`);
  await page.select('header select:has(option[value="fa"])', "en");
  await sleep(300);
}


/* ================= Step 2: transparent export / PNG / eraser / AI ================= */
{
  await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
  const input2 = await page.$('input[type="file"]');
  await input2.uploadFile(`${ROOT}public/samples/logo.png`);
  await waitTraced("step2 logo trace");

  const flipToggle = (label) => page.evaluate((label) => {
    const sw = [...document.querySelectorAll('[role="switch"]')]
      .find((x) => (x.parentElement?.textContent || "").includes(label));
    if (sw) { sw.click(); return true; }
    return false;
  }, label);
  const switchState = (label) => page.evaluate((label) => {
    const sw = [...document.querySelectorAll('[role="switch"]')]
      .find((x) => (x.parentElement?.textContent || "").includes(label));
    return sw ? sw.getAttribute("aria-checked") : null;
  }, label);
  const hasChecker = () => page.evaluate(() => !!document.querySelector('[fill="url(#vs-check)"]'));
  // True if any path in the SVG covers >=92% of the viewBox in both
  // dimensions and touches the top-left corner region (the background).
  const bgPresent = (svgText) => page.evaluate((svgText) => {
    const m = svgText.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    if (!m) return false;
    const W = parseFloat(m[1]), H = parseFloat(m[2]);
    const div = document.createElement("div");
    div.innerHTML = svgText;
    div.style.position = "absolute"; div.style.left = "-99999px";
    document.body.appendChild(div);
    let found = false;
    for (const pth of div.querySelectorAll("path")) {
      try {
        const b = pth.getBBox();
        if (b.width >= W * 0.92 && b.height >= H * 0.92 && b.x <= W * 0.03 && b.y <= H * 0.03) { found = true; break; }
      } catch {}
    }
    div.remove();
    return found;
  }, svgText);

  // Keep worker bg-removal OFF so a real background layer exists in the
  // result; the export-transparency filter is the behavior under test.
  // Set the state explicitly instead of blindly toggling a persisted setting.
  if ((await switchState("Remove background")) === "true") {
    await flipToggle("Remove background");
    await waitTraced("step2 retrace with bg preserved");
  }
  await clickButtonByText(/^Export$/, true);
  await sleep(400);
  if ((await switchState("Transparent background (exports)")) !== "true") {
    await flipToggle("Transparent background (exports)");
    await sleep(400);
  }

  const checkerOn = await hasChecker();
  row("Checkerboard preview", "checkerboard behind subject when transparent export ON", checkerOn, checkerOn ? "" : "pattern rect missing");
  await page.screenshot({ path: `${DL}/../step2-checkerboard.png` });

  await clickButtonByText(/Download SVG/);
  const fOn = await waitDownload(".svg", 20000);
  const svgOn = fOn ? readFileSync(`${DL}/${fOn}`, "utf8") : "";
  row("Transparent SVG export", "ON: no full-canvas background path in file", !!fOn && svgOn.length > 0 && !(await bgPresent(svgOn)), fOn || "no download");

  const tgl = await flipToggle("Transparent background (exports)");
  await sleep(700);
  const checkerOff = await hasChecker();
  row("Transparent toggle OFF", "checkerboard disappears", tgl && !checkerOff, `clicked=${tgl}`);
  await clickButtonByText(/Download SVG/);
  const fOff = await waitDownload(".svg", 20000);
  const svgOff = fOff ? readFileSync(`${DL}/${fOff}`, "utf8") : "";
  row("Opaque SVG export", "OFF: background path present in file", !!fOff && svgOff.length > 0 && (await bgPresent(svgOff)), fOff || "no download");
  await flipToggle("Transparent background (exports)");
  await sleep(500);

  // Phase 1 persists trace settings across reloads (8K from the EPS check);
  // explicitly pick 4K so the raster-size expectation is deterministic.
  await clickButtonByText(/^Image Trace$/, true);
  await sleep(250);
  await clickButtonByText(/^4K/);
  await sleep(700);
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  await clickButtonByText(/Download PNG/);
  const fPng = await waitDownload(".png", 30000);
  let pngOk = false, pngInfo = "no download";
  if (fPng) {
    const buf = readFileSync(`${DL}/${fPng}`);
    const sig = buf.subarray(0, 4).toString("hex") === "89504e47";
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    pngInfo = `sig=${sig} ${w}x${h} colorType=${buf[25]} size=${buf.length}`;
    pngOk = sig && w === 4096 && h === 2560;
  }
  row("Download PNG (4K artboard)", "real PNG 4096x2560", pngOk, pngInfo);

  // Magic eraser
  const artCount = () => page.evaluate(() => document.querySelectorAll("svg path[data-layer]").length);
  const before2 = await waitStableCount();
  await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("title") || "").includes("Magic eraser"));
    b?.click();
  });
  await sleep(300);
  const hit = await page.evaluate(() => {
    const svg = [...document.querySelectorAll("svg")].find((x) => { const v = x.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50; });
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    for (let gy = 0.08; gy < 0.95; gy += 0.04) for (let gx = 0.08; gx < 0.95; gx += 0.04) {
      const el = document.elementFromPoint(r.left + r.width * gx, r.top + r.height * gy);
      if (el && el.tagName.toLowerCase() === "path" && el.hasAttribute("data-layer")) return { x: r.left + r.width * gx, y: r.top + r.height * gy };
    }
    return null;
  });
  if (hit) await page.mouse.click(hit.x, hit.y);
  await sleep(900);
  const after2 = await artCount();
  row("Magic eraser", "clicking a path deletes it", !!hit && after2 < before2, `hit=${!!hit} paths ${before2}->${after2}`);
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await sleep(700);
  const restored = await artCount();
  row("Eraser undo", "Ctrl+Z restores erased path", restored === before2, `${restored} vs ${before2}`);

  // AI background removal — must REALLY segment a portrait photo (Step 3 req)
  const PORTRAIT = process.env.PORTRAIT || "/tmp/tests/portrait.jpg";
  if (existsSync(PORTRAIT)) {
    const input3 = await page.$('input[type="file"]');
    await input3.uploadFile(PORTRAIT);
    await waitTraced("portrait trace");
    await clickButtonByText(/^Image Trace$/, true);
    await sleep(300);
    await clickButtonByText(/AI background removal/);
    let aiDone = false, aiWhy = "timeout (no completion toast in 150s)";
    const t0 = Date.now();
    while (Date.now() - t0 < 150000 && !aiDone) {
      const txt = await page.evaluate(() => document.body.innerText || "");
      if (/AI background removed/.test(txt)) { aiDone = true; aiWhy = "toast: AI background removed"; }
      else if (/AI removal unavailable/.test(txt)) aiWhy = "unavailable: " + (/AI removal unavailable[^\n]*/.exec(txt)?.[0] || "");
      else if (/AI found no clear/.test(txt)) aiWhy = "model ran but found no subject";
      if (!aiDone) await sleep(1500);
    }
    row("AI background removal (real)", "portrait segmented, background actually removed", aiDone, aiWhy);
    if (aiDone) {
      await clickButtonByText(/^Export$/, true);
      await sleep(300);
      await clickButtonByText(/Download PNG/);
      const fP = await waitDownload(".png", 30000);
      let cornerOk = false, info = fP || "no png";
      if (fP) {
        const b64 = readFileSync(`${DL}/${fP}`).toString("base64");
        const alphas = await sampleImageAlphas(b64, [[0.05, 0.08], [0.95, 0.08], [0.04, 0.5], [0.96, 0.5], [0.5, 0.42]]);
        cornerOk = alphas.slice(0, 4).every((a) => a < 10) && alphas[4] > 200;
        info = `alphas TL,TR,ML,MR,face = ${alphas.join(",")}`;
      }
      row("AI result transparency", "PNG corners transparent, subject opaque", cornerOk, info);
    }
  } else {
    notTested("AI background removal (real)", "portrait fixture supplied", `missing ${PORTRAIT}; supply PORTRAIT to run`);
  }
}


/* ================= Step 3: parts editing + gap/eraser requirements ================= */
{
  const artCount3 = () => page.evaluate(() => document.querySelectorAll("svg path[data-layer]").length);
  const selCount = () => page.evaluate(() => { const m = /(\d+) selected/.exec(document.body.innerText || ""); return m ? parseInt(m[1]) : 0; });
  const findHit = (avoidKey) => page.evaluate((avoidKey) => {
    const svg = [...document.querySelectorAll("svg")].find((s2) => { const v = s2.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50; });
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    for (let gy = 0.08; gy < 0.95; gy += 0.03) for (let gx = 0.08; gx < 0.95; gx += 0.03) {
      const el = document.elementFromPoint(r.left + r.width * gx, r.top + r.height * gy);
      if (el && el.tagName.toLowerCase() === "path" && el.hasAttribute("data-layer")) {
        const key = el.getAttribute("data-layer") + "." + el.getAttribute("data-pi");
        if (key !== avoidKey) return { x: r.left + r.width * gx, y: r.top + r.height * gy, key };
      }
    }
    return null;
  }, avoidKey || "");
  const flipSwitch3 = (label) => page.evaluate((label) => {
    const sw = [...document.querySelectorAll('[role="switch"]')].find((x) => (x.parentElement?.textContent || "").includes(label));
    if (sw) { sw.click(); return true; }
    return false;
  }, label);
  const switchState = (label) => page.evaluate((label) => {
    const sw = [...document.querySelectorAll('[role="switch"]')].find((x) => (x.parentElement?.textContent || "").includes(label));
    return sw ? sw.getAttribute("aria-checked") : null;
  }, label);
  const setColorInputAt = (sel, idx, value) => page.evaluate((sel, idx, value) => {
    const inp = [...document.querySelectorAll(sel)][idx];
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(inp, value);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, sel, idx, value);
  const freshUpload = async (file, label) => {
    await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
    const inp = await page.$('input[type="file"]');
    await inp.uploadFile(file);
    await waitTraced(label);
  };
  const selectToolBtn = () => page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("title") || "").includes("Select"));
    if (b) { b.click(); return true; }
    return false;
  });
  const barButton = (txt) => page.evaluate((txt) => {
    const bar = document.querySelector("[data-vs-ui]");
    const b = bar ? [...bar.querySelectorAll("button")].find((x) => (x.textContent || "").includes(txt)) : null;
    if (b) { b.click(); return true; }
    return false;
  }, txt);
  const svgFrac = (fx, fy) => page.evaluate((fx, fy) => {
    const svg = [...document.querySelectorAll("svg")].find((s2) => { const v = s2.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50; });
    const r = svg.getBoundingClientRect();
    return { x: r.left + r.width * fx, y: r.top + r.height * fy };
  }, fx, fy);
  const dragLine = async (a, b, steps = 10) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps);
    await page.mouse.up();
    await sleep(500);
  };

  // ---------- A. selection / move / recolor / group (logo) ----------
  await freshUpload(`${ROOT}public/samples/logo.png`, "step3 logo trace");
  await selectToolBtn();
  const hit1 = await findHit("");
  if (hit1) await page.mouse.click(hit1.x, hit1.y);
  await sleep(400);
  row("Select tool: click", "clicked path becomes the selection (bar shows 1 selected)", !!hit1 && (await selCount()) === 1, `hit=${hit1?.key}`);
  const hit2 = await findHit(hit1?.key);
  if (hit2) { await page.keyboard.down("Shift"); await page.mouse.click(hit2.x, hit2.y); await page.keyboard.up("Shift"); }
  await sleep(400);
  row("Shift+click", "second path added to selection (2 selected)", (await selCount()) === 2, `hit2=${hit2?.key}`);
  // box select
  await page.keyboard.press("Escape");
  await sleep(300);
  // A traced logo can have a full-canvas background path, leaving no empty
  // point inside the artboard. Start in the workspace's right margin instead;
  // the fallback must never land on the tool rail or another HTML control.
  const bStart = await page.evaluate(() => {
    const svg = [...document.querySelectorAll("svg")].find((s2) => { const v = s2.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50; });
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    for (const [fx, fy] of [[0.97, 0.2], [0.97, 0.5], [0.97, 0.8], [0.95, 0.35], [0.95, 0.65]]) {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      const el = document.elementFromPoint(x, y);
      // A direct SVG rect is the workspace background. Paths, artboard labels,
      // rulers, the tool rail, and selection controls must not receive the drag.
      if (el && el.parentElement === svg && el.tagName.toLowerCase() === "rect") return { x, y };
    }
    return null;
  });
  if (bStart) await dragLine(bStart, await svgFrac(0.2, 0.8));
  const boxN = await selCount();
  row("Box select", "drag rectangle selects enclosed paths (>=1)", boxN >= 1, `selected=${boxN}${bStart ? "" : "; no empty canvas start"}`);
  // lasso select
  await page.keyboard.press("Escape");
  await sleep(300);
  await page.evaluate(() => { [...document.querySelectorAll("button")].find((x) => (x.getAttribute("title") || "").includes("Lasso"))?.click(); });
  await sleep(200);
  const lc = await svgFrac(0.3, 0.45);
  await page.mouse.move(lc.x - 90, lc.y - 70);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    await page.mouse.move(lc.x + Math.cos(a) * 110, lc.y + Math.sin(a) * 80);
  }
  await page.mouse.up();
  await sleep(500);
  const lassoN = await selCount();
  row("Lasso select", "freehand loop selects paths inside (>=1)", lassoN >= 1, `selected=${lassoN}`);
  // move
  await selectToolBtn();
  const hitM = await findHit("");
  const dsBefore = await page.evaluate(() => [...document.querySelectorAll("path[data-layer]")].map((p) => p.getAttribute("d")).join("|"));
  if (hitM) await dragLine(hitM, { x: hitM.x + 45, y: hitM.y + 25 });
  await sleep(400);
  const dsAfter = await page.evaluate(() => [...document.querySelectorAll("path[data-layer]")].map((p) => p.getAttribute("d")).join("|"));
  row("Move selected (drag)", "path coordinates change after drag", !!hitM && dsBefore !== dsAfter, "");
  // recolor
  await setColorInputAt("[data-vs-ui] input[type=color]", 0, "#FF00FF");
  await sleep(200);
  await barButton("Apply color");
  await sleep(500);
  const hasMagenta = await page.evaluate(() => !!document.querySelector('g[fill="#FF00FF"]'));
  row("Recolor selection", "selected paths take the picked color", hasMagenta, "");
  // group + export check
  await page.keyboard.press("Escape");
  await sleep(250);
  const gHit1 = await findHit("");
  if (gHit1) await page.mouse.click(gHit1.x, gHit1.y);
  await sleep(300);
  const gHit2 = await findHit(gHit1?.key);
  if (gHit2) { await page.keyboard.down("Shift"); await page.mouse.click(gHit2.x, gHit2.y); await page.keyboard.up("Shift"); }
  await sleep(300);
  await barButton("Group");
  await sleep(400);
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  await clickButtonByText(/Download SVG/);
  const fGrp = await waitDownload(".svg", 20000);
  const svgGrp = fGrp ? readFileSync(`${DL}/${fGrp}`, "utf8") : "";
  row("Group paths (bar)", "exported SVG nests a named <g data-group>", svgGrp.includes("data-group="), fGrp || "no download");
  // Double-click enters the app's group-isolation view. It intentionally
  // shows only the grouped paths rather than dimming non-group paths in place.
  const isolationState = () => page.evaluate(() => ({
    exit: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("Exit Isolation") && b.getClientRects().length),
    paths: document.querySelectorAll("path[data-layer]").length,
  }));
  const pathsBeforeIsolation = await page.evaluate(() => document.querySelectorAll("path[data-layer]").length);
  if (gHit1) await page.mouse.click(gHit1.x, gHit1.y, { count: 2 });
  await sleep(500);
  const isolated = await isolationState();
  row("Double-click enter group", "isolates grouped paths and shows Exit Isolation", isolated.exit && isolated.paths >= 1 && isolated.paths < pathsBeforeIsolation, `paths=${isolated.paths}/${pathsBeforeIsolation} exit=${isolated.exit}`);
  await page.keyboard.press("Escape");
  await sleep(400);
  const exited = await isolationState();
  row("Escape exits group", "isolation closes and all paths are restored", !exited.exit && exited.paths === pathsBeforeIsolation, `paths=${exited.paths}/${pathsBeforeIsolation} exit=${exited.exit}`);
  const uHit = await findHit("");
  if (uHit) await page.mouse.click(uHit.x, uHit.y);
  await sleep(300);
  await barButton("Ungroup");
  await sleep(400);
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  await clickButtonByText(/Download SVG/);
  const fUng = await waitDownload(".svg", 20000);
  const svgUng = fUng ? readFileSync(`${DL}/${fUng}`, "utf8") : "";
  row("Ungroup", "exported SVG no longer nests the group", !!fUng && !svgUng.includes("data-group="), fUng || "no download");
  await page.keyboard.press("Escape");
  await sleep(250);
  await page.keyboard.press("Escape"); // 1st exits group, 2nd clears selection
  await sleep(300);
  const dHit = await findHit("");
  const dBefore = await waitStableCount();
  if (dHit) await page.mouse.click(dHit.x, dHit.y);
  await sleep(300);
  const dSel = await selCount();
  await page.keyboard.press("Delete");
  await sleep(500);
  const dAfter = await artCount3();
  row("Delete key", "selected path removed (-1)", dSel === 1 && dAfter === dBefore - 1, `sel=${dSel} ${dBefore} -> ${dAfter}`);

  // ---------- B. separate objects (gap silhouette) ----------
  await freshUpload(`${ROOT}public/samples/gap-silhouette.png`, "step3 gap trace");
  const sepBefore = await artCount3();
  await clickButtonByText(/Separate objects/);
  await sleep(600);
  const sepAfter = await artCount3();
  row("Separate objects", "compound path splits into one path per subpath", sepAfter > sepBefore, `${sepBefore} -> ${sepAfter}`);

  // ---------- C. knife (logo) ----------
  await freshUpload(`${ROOT}public/samples/logo.png`, "step3 knife trace");
  const knifeBefore = await artCount3();
  await page.evaluate(() => { [...document.querySelectorAll("button")].find((x) => (x.getAttribute("title") || "").includes("Knife"))?.click(); });
  await sleep(250);
  const kA = await svgFrac(0.3, 0.45), kB = await svgFrac(0.7, 0.45);
  await dragLine(kA, kB, 14);
  await sleep(600);
  const knifeAfter = await artCount3();
  row("Knife tool", "stroke across a shape splits it (path count grows)", knifeAfter > knifeBefore, `${knifeBefore} -> ${knifeAfter}`);

  // ---------- D. layers panel (logo) ----------
  await freshUpload(`${ROOT}public/samples/logo.png`, "step3 layers trace");
  await clickButtonByText(/^Color layers$/, true);
  await sleep(400);
  const renamed = await page.evaluate(() => {
    const inp = document.querySelector('aside li input[type="text"]');
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(inp, "Sky");
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  });
  await sleep(600);
  const renameVal = await page.evaluate(() => document.querySelector('aside li input[type="text"]')?.value || "");
  row("Layer rename", "name input persists after edit", renamed && renameVal === "Sky", `val=${renameVal}`);
  const hitL = await findHit("");
  const hitLi = hitL ? parseInt(hitL.key.split(".")[0]) : -1;
  const lockRes = await page.evaluate((li) => {
    const rows = [...document.querySelectorAll("aside li")];
    const btn = rows[li]?.querySelector('button[aria-label="Lock"]');
    if (btn) { btn.click(); return true; }
    return false;
  }, hitLi);
  await sleep(400);
  const cntLocked0 = await artCount3();
  await page.evaluate(() => { [...document.querySelectorAll("button")].find((x) => (x.getAttribute("title") || "").includes("Magic eraser"))?.click(); });
  await sleep(250);
  if (hitL) await page.mouse.click(hitL.x, hitL.y);
  await sleep(600);
  const cntLocked1 = await artCount3();
  await page.evaluate((li) => {
    const rows = [...document.querySelectorAll("aside li")];
    rows[li]?.querySelector('button[aria-label="Unlock"]')?.click();
  }, hitLi);
  await sleep(300);
  if (hitL) await page.mouse.click(hitL.x, hitL.y);
  await sleep(600);
  const cntUnlocked = await artCount3();
  row("Layer lock", "locked layer immune to eraser; unlocked editable", lockRes && cntLocked1 === cntLocked0 && cntUnlocked < cntLocked1, `locked ${cntLocked0}->${cntLocked1}, unlocked ->${cntUnlocked}`);
  const chip0 = await page.evaluate(() => document.querySelectorAll("aside li label")[0]?.style.background || "");
  await page.evaluate(() => { document.querySelectorAll("aside li")[0]?.querySelector('button[aria-label="move down"]')?.click(); });
  await sleep(500);
  const chip0After = await page.evaluate(() => document.querySelectorAll("aside li label")[0]?.style.background || "");
  row("Layer reorder", "move-down swaps the top row", chip0After !== chip0 && chip0After !== "", `${chip0} -> ${chip0After}`);
  await setColorInputAt('aside li input[type="color"]', 0, "#00FF00");
  await sleep(600);
  const hasGreen = await page.evaluate(() => !!document.querySelector('g[fill="#00FF00"]'));
  row("Layer recolor", "swatch recolors the whole layer", hasGreen, "");

  // ---------- E. export parts ZIP ----------
  await freshUpload(`${ROOT}public/samples/logo.png`, "step3 parts trace");
  await selectToolBtn();
  await sleep(400);
  let pHit1 = await findHit("");
  if (pHit1) await page.mouse.click(pHit1.x, pHit1.y);
  await sleep(600);
  if ((await selCount()) === 0) { // one retry (headless timing flake guard)
    pHit1 = await findHit("");
    if (pHit1) await page.mouse.click(pHit1.x, pHit1.y);
    await sleep(600);
  }
  const pHit2 = await findHit(pHit1?.key);
  if (pHit2) { await page.keyboard.down("Shift"); await page.mouse.click(pHit2.x, pHit2.y); await page.keyboard.up("Shift"); }
  await sleep(600);
  const selAtExport = await selCount();
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  await clickButtonByText(/Export selection parts/);
  const fParts = await waitDownload(".zip", 30000);
  let partsOk = false, partsInfo = fParts || "no zip";
  if (fParts) {
    const listing = execSync(`python3 -c "import zipfile,sys; print(chr(10).join(zipfile.ZipFile(sys.argv[1]).namelist()))" "${DL}/${fParts}"`, { encoding: "utf8" });
    const svgs = listing.split("\n").filter((n) => n.endsWith(".svg"));
    partsOk = svgs.length === 2 && svgs.some((n) => n.includes("part-01"));
    partsInfo = `svgs=${svgs.length} [${listing.split("\n").join("; ").slice(0, 120)}]`;
  }
  row("Export selection parts ZIP", "one SVG per selected path (2 parts)", partsOk, `sel=${selAtExport} ${partsInfo}`);
  await page.keyboard.press("Escape");
  await sleep(300);
  const allCount = await artCount3();
  await clickButtonByText(/Export all parts/);
  const fAll = await waitDownload(".zip", 30000);
  let allOk = false, allInfo = fAll || "no zip";
  if (fAll) {
    const listing = execSync(`python3 -c "import zipfile,sys; print(chr(10).join(zipfile.ZipFile(sys.argv[1]).namelist()))" "${DL}/${fAll}"`, { encoding: "utf8" });
    const svgs = listing.split("\n").filter((n) => n.endsWith(".svg"));
    allOk = svgs.length === allCount;
    allInfo = `svgs=${svgs.length} vs paths=${allCount}`;
  }
  row("Export all parts ZIP", "one SVG per path in the artwork", allOk, allInfo);

  // ---------- F. enclosed gap end-to-end ----------
  const GAPF = [232 / 600, 340 / 700], TORF = [300 / 600, 350 / 700];
  const sampleGapPng = async () => {
    // Chrome may reuse the same download filename. Remove the previous PNG
    // and its seen timestamp so this call cannot sample a stale export.
    for (const f of readdirSync(DL)) {
      if (!f.endsWith(".png")) continue;
      rmSync(`${DL}/${f}`, { force: true });
      seenDownloads.delete(f);
    }
    await clickButtonByText(/Download PNG/);
    const f = await waitDownload(".png", 30000);
    if (!f) return null;
    const b64 = readFileSync(`${DL}/${f}`).toString("base64");
    return sampleImageAlphas(b64, [GAPF, TORF]);
  };
  await freshUpload(`${ROOT}public/samples/gap-silhouette.png`, "gap bw trace");
  // A restored document may already use the silhouette preset. In that case
  // clicking it is a no-op, so reset to a color preset before testing the
  // actual B&W retrace. Wait for the worker, not for an anchor-count change.
  const bwAlreadySelected = await page.evaluate(() => [...document.querySelectorAll("button")]
    .some((b) => /Black & White/.test(b.textContent || "") && b.getAttribute("aria-pressed") === "true"));
  if (bwAlreadySelected) {
    await clickButtonByText(/Logo and Icon/);
    await waitTraced("gap preset reset");
  }
  await clickButtonByText(/Black & White/);
  await waitTraced("gap bw retrace");
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  if ((await switchState("Transparent background (exports)")) !== "true") {
    await flipSwitch3("Transparent background (exports)");
    await sleep(300);
  }
  const gapBw = await sampleGapPng();
  row("Gap see-through (B&W PNG)", "enclosed gap alpha=0, torso opaque", !!gapBw && gapBw[0] < 10 && gapBw[1] > 245, gapBw ? `gap=${gapBw[0]} torso=${gapBw[1]}` : "no png");
  await clickButtonByText(/Download SVG/);
  const fGapSvg = await waitDownload(".svg", 20000);
  let gapSvgOk = false, gapSvgInfo = fGapSvg || "no svg";
  if (fGapSvg) {
    const b64 = readFileSync(`${DL}/${fGapSvg}`).toString("base64");
    const al = await sampleImageAlphas(b64, [GAPF, TORF], "image/svg+xml");
    gapSvgOk = al[0] < 10 && al[1] > 245;
    gapSvgInfo = `gap=${al[0]} torso=${al[1]}`;
  }
  row("Gap see-through (SVG)", "enclosed gap transparent in exported SVG", gapSvgOk, gapSvgInfo);
  await clickButtonByText(/Download EPS/);
  const fGapEps = await waitDownload(".eps", 20000);
  let epsOk = false, epsInfo = fGapEps || "no eps";
  if (fGapEps) {
    const txt = readFileSync(`${DL}/${fGapEps}`, "utf8");
    epsOk = /0 0 0 setrgbcolor/.test(txt) && !/1 1 1 setrgbcolor/.test(txt);
    epsInfo = epsOk ? "single black fill, no white fill block" : "unexpected white/black fill";
  }
  row("Gap see-through (EPS)", "no white fill can paint the gap", epsOk, epsInfo);
  // color trace punch: Keep white shapes must be OFF for a punched hole.
  await clickButtonByText(/^Image Trace$/, true);
  await sleep(300);
  await clickButtonByText(/Logo and Icon/);
  await waitTraced("gap color retrace");
  if ((await switchState("Keep white shapes")) === "true") await flipSwitch3("Keep white shapes");
  await waitTraced("gap keep-white-off retrace");
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  if ((await switchState("Transparent background (exports)")) !== "true") {
    await flipSwitch3("Transparent background (exports)");
    await sleep(300);
  }
  const gapCol = await sampleGapPng();
  row("Gap punched hole (color PNG)", "Logo-preset trace: gap alpha=0 (hole, not white)", !!gapCol && gapCol[0] < 10 && gapCol[1] > 245, gapCol ? `gap=${gapCol[0]} torso=${gapCol[1]}` : "no png");
  // keep-white option
  await clickButtonByText(/^Image Trace$/, true);
  await sleep(300);
  const kwState0 = await switchState("Keep white shapes");
  if (kwState0 !== "true") await flipSwitch3("Keep white shapes");
  await waitTraced("keepwhite retrace");
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  const gapKw = await sampleGapPng();
  row("Keep white option", "ON: enclosed gap becomes opaque white again", !!gapKw && gapKw[0] > 245 && gapKw[1] > 245, gapKw ? `gap=${gapKw[0]} torso=${gapKw[1]}` : "no png");
  await clickButtonByText(/^Image Trace$/, true);
  await sleep(300);
  await flipSwitch3("Keep white shapes");
  await waitTraced("keepwhite off retrace");

  // ---------- G. eraser leaves transparency ----------
  await freshUpload(`${ROOT}public/samples/logo.png`, "eraser trace");
  if ((await switchState("Remove background")) === "true") { await flipSwitch3("Remove background"); await waitTraced("eraser bg-off retrace"); }
  const eHit = await findHit("");
  const eSvg = eHit ? await page.evaluate((cx, cy) => {
    const svg = [...document.querySelectorAll("svg")].find((s2) => { const v = s2.getAttribute("viewBox"); return v && parseFloat(v.split(" ")[2]) > 50; });
    const q = new DOMPoint(cx, cy).matrixTransform(svg.getScreenCTM().inverse());
    // q is in trace-space user units; the checkerboard rect (direct child)
    // spans exactly 0..iw x 0..ih of trace space.
    const rect = svg.querySelector(":scope > rect");
    const iw = parseFloat(rect.getAttribute("width")), ih = parseFloat(rect.getAttribute("height"));
    return { fx: q.x / iw, fy: q.y / ih };
  }, eHit.x, eHit.y) : null;
  const eBefore = await waitStableCount();
  // Proof of "leaves transparency, never reveals underneath": export with
  // transparent OFF (background included). Control PNG first (point opaque,
  // bg paints under the clicked shape), then erase and re-export: if erase
  // only removed the clicked path, the bg beneath would still paint opaque.
  if ((await switchState("Transparent background")) === "true") await flipSwitch3("Transparent background");
  await sleep(300);
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  await clickButtonByText(/Download PNG/);
  const fECtrl = await waitDownload(".png", 30000);
  let ctrlAlpha = -1;
  if (fECtrl && eSvg) {
    const b64c = readFileSync(`${DL}/${fECtrl}`).toString("base64");
    ctrlAlpha = (await sampleImageAlphas(b64c, [[eSvg.fx, eSvg.fy]]))[0];
  }
  await page.evaluate(() => { [...document.querySelectorAll("button")].find((x) => (x.getAttribute("title") || "").includes("Magic eraser"))?.click(); });
  await sleep(250);
  if (eHit) await page.mouse.click(eHit.x, eHit.y);
  await sleep(700);
  const eAfter = await artCount3();
  await clickButtonByText(/^Export$/, true);
  await sleep(300);
  await clickButtonByText(/Download PNG/);
  const fEPng = await waitDownload(".png", 30000);
  let eOk = false, eInfo = fEPng || "no png";
  if (fEPng && eSvg) {
    const b64 = readFileSync(`${DL}/${fEPng}`).toString("base64");
    const al = await sampleImageAlphas(b64, [[eSvg.fx, eSvg.fy]]);
    eOk = ctrlAlpha > 245 && al[0] < 10 && eBefore - eAfter >= 1;
    eInfo = `control=${ctrlAlpha} erased=${al[0]} rendered ${eBefore}->${eAfter}`;
  }
  row("Eraser leaves transparency", "control opaque -> erased transparent with bg exported (no reveal)", eOk, eInfo);
  if ((await switchState("Transparent background")) !== "true") await flipSwitch3("Transparent background");
}

/* ================= Mobile 360 phase ================= */
  await page.setViewport({ width: 360, height: 800, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
// Leave the mobile menu closed so its language selector cannot intercept the test.
{
  const input = await page.$('input[type="file"]');
  await input.uploadFile(`${ROOT}public/samples/silhouette.png`);
  const f = await waitTraced("mobile trace");
  row("Mobile 360: upload + trace", "traced silhouette", /paths/.test(f), f.slice(0, 70));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  row("Mobile 360: no horizontal scroll", "overflowX <= 1", overflow <= 1, `overflowX=${overflow}`);
  const fab = await page.evaluate(() => {
    const b = document.querySelector(".vs-mobile-panel-fab");
    if (!b || !b.getClientRects().length) return false;
    b.click(); return true;
  });
  await sleep(300);
  await page.evaluate(() => {
    const b = document.querySelector('.vs-panel-rail-button[data-panel="trace"]');
    if (b?.getClientRects().length) b.click();
  });
  await sleep(600);
  const sheet = await page.evaluate(() => {
    const aside = document.querySelector("aside.vs-panel-dock");
    if (!aside) return null;
    const r = aside.getBoundingClientRect();
    return { top: Math.round(r.top), height: Math.round(r.height), visible: r.top < window.innerHeight && r.bottom > 0 };
  });
  row("Mobile 360: panels bottom sheet opens", "sheet slides up into view", fab && !!sheet?.visible, JSON.stringify(sheet));
  const targets = await page.evaluate(() => {
    const nav = document.querySelector("nav[aria-label='Tools']");
    if (!nav) return null;
    return [...nav.querySelectorAll("button")]
      .filter((b) => b.getClientRects().length)
      .map((b) => Math.round(b.getBoundingClientRect().height));
  });
  row("Mobile 360: toolbar targets ≥44px", "all tool buttons ≥44px tall", !!targets && targets.every((h) => h >= 44), JSON.stringify(targets));
  await page.screenshot({ path: `${DL}/../mobile-360.png` });
}

await browser.close();
const failed = rows.filter((r) => !r.pass);
console.log("\n| Control | Expected | Result |");
console.log("|---|---|---|");
for (const r of rows) console.log(`| ${r.control} | ${r.expected} | ${r.pass ? "PASS" : "**FAIL**"} |`);
for (const r of notTestedRows) console.log(`| ${r.control} | ${r.expected} | NOT TESTED (${r.detail}) |`);
console.log(`\n${rows.length - failed.length}/${rows.length} checks passed; ${notTestedRows.length} NOT TESTED`);
process.exit(failed.length ? 1 : 0);
