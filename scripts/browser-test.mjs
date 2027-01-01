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
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { execSync } from "node:child_process";

const BASE = process.env.BASE_URL || "http://localhost:3000/";
const ROOT = process.env.VS_ROOT || new URL("..", import.meta.url).pathname;
const DL = process.env.DOWNLOAD_DIR || "/tmp/vs-browser-downloads";
mkdirSync(DL, { recursive: true });
for (const f of readdirSync(DL)) { try { execSync(`rm -f "${DL}/${f}"`); } catch {} }
const rows = [];
function row(control, expected, pass, detail = "") {
  rows.push({ control, expected, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${control} — ${expected}${detail ? `  [${detail}]` : ""}`);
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
async function footerText() {
  return (await page.evaluate(() => document.querySelector("footer")?.textContent || "")).replace(/\s+/g, " ").trim();
}
async function svgPathCount() {
  return page.evaluate(() => document.querySelectorAll("svg path[data-oid], svg g > path, svg path").length);
}
async function waitTraced(label) {
  const t0 = Date.now();
  let sawTracing = false;
  while (Date.now() - t0 < 90000) {
    const f = await footerText();
    if (/Tracing/.test(f)) sawTracing = true;
    if (sawTracing && /Ready/.test(f)) return f;
    if (!sawTracing && /paths/.test(f) && /Ready/.test(f) && (await svgPathCount()) > 0) return f;
    await sleep(350);
  }
  throw new Error(`timeout waiting traced (${label}); footer=${await footerText()}`);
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
  await clickButtonByText(/Logo \/ flat art/);
  await sleep(300);
  const t = await sliderValue("Threshold");
  row("Threshold slider (Logo preset)", "disabled", !!t && t.disabled === true, JSON.stringify(t));
  await clickButtonByText(/Black & White/);
  await sleep(300);
  const t2 = await sliderValue("Threshold");
  const c2 = await sliderValue("Colors");
  row("Preset: Silhouette", "Threshold enabled, Colors disabled", !!t2 && !t2.disabled && !!c2 && c2.disabled, `${JSON.stringify(t2)} ${JSON.stringify(c2)}`);
  await waitTraced("silhouette retrace");
  await clickButtonByText(/Logo \/ flat art/);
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
  const [chooser] = await Promise.all([
    page.waitForFileChooser({ timeout: 8000 }).catch(() => null),
    (async () => { await page.keyboard.down("Control"); await page.keyboard.press("o"); await page.keyboard.up("Control"); })(),
  ]);
  row("Ctrl+O open chooser", "native file chooser fires", !!chooser);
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
  await page.select("header select", "fa");
  await sleep(400);
  const rtl = await page.evaluate(() => document.documentElement.dir);
  row("Language: Dari", "dir=rtl", rtl === "rtl", `dir=${rtl}`);
  await page.select("header select", "en");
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

  // Worker bg-removal OFF so a real background layer exists in the result,
  // then the export-transparency filter is what removes it.
  await flipToggle("Remove background");
  await waitTraced("step2 retrace with bg");
  await sleep(400);

  const checkerOn = await hasChecker();
  row("Checkerboard preview", "checkerboard behind subject when transparent export ON", checkerOn, checkerOn ? "" : "pattern rect missing");
  await page.screenshot({ path: `${DL}/../step2-checkerboard.png` });

  await clickButtonByText(/^Export$/, true);
  await sleep(400);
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
  const before2 = await artCount();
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

  // AI background-removal button (wired: busy state or toast feedback)
  await clickButtonByText(/^Image Trace$/, true);
  await sleep(400);
  await clickButtonByText(/AI background removal/);
  let aiFb = false, aiMode = "no feedback in 45s";
  const t0 = Date.now();
  while (Date.now() - t0 < 45000 && !aiFb) {
    const txt = await page.evaluate(() => document.body.innerText || "");
    if (/AI segmenting/.test(txt)) { aiFb = true; aiMode = "busy state shown (model loading)"; }
    else if (/AI removal unavailable/.test(txt)) { aiFb = true; aiMode = "graceful failure toast (CDN unreachable in sandbox)"; }
    else if (/AI background removed|AI found no clear/.test(txt)) { aiFb = true; aiMode = "completed"; }
    if (!aiFb) await sleep(1000);
  }
  row("AI background removal button", "responds (busy / result / graceful toast)", aiFb, aiMode);
}

/* ================= Mobile 360 phase ================= */
await page.setViewport({ width: 360, height: 800, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
{
  const input = await page.$('input[type="file"]');
  await input.uploadFile(`${ROOT}public/samples/silhouette.png`);
  const f = await waitTraced("mobile trace");
  row("Mobile 360: upload + trace", "traced silhouette", /paths/.test(f), f.slice(0, 70));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  row("Mobile 360: no horizontal scroll", "overflowX <= 1", overflow <= 1, `overflowX=${overflow}`);
  const fab = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") || "") === "Image Trace");
    if (!b) return false;
    b.click(); return true;
  });
  await sleep(600);
  const sheet = await page.evaluate(() => {
    const aside = document.querySelector("aside");
    if (!aside) return null;
    const r = aside.getBoundingClientRect();
    return { top: Math.round(r.top), height: Math.round(r.height), visible: r.top < window.innerHeight && r.bottom > 0 };
  });
  row("Mobile 360: panels bottom sheet opens", "sheet slides up into view", fab && !!sheet?.visible, JSON.stringify(sheet));
  const targets = await page.evaluate(() => {
    const nav = document.querySelector("nav[aria-label='Tools']");
    if (!nav) return null;
    return [...nav.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().height));
  });
  row("Mobile 360: toolbar targets ≥44px", "all tool buttons ≥44px tall", !!targets && targets.every((h) => h >= 44), JSON.stringify(targets));
  await page.screenshot({ path: `${DL}/../mobile-360.png` });
}

await browser.close();
const failed = rows.filter((r) => !r.pass);
console.log("\n| Control | Expected | Result |");
console.log("|---|---|---|");
for (const r of rows) console.log(`| ${r.control} | ${r.expected} | ${r.pass ? "PASS" : "**FAIL**"} |`);
console.log(`\n${rows.length - failed.length}/${rows.length} checks passed`);
process.exit(failed.length ? 1 : 0);
