import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import JSZip from "jszip";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000/";
const ROOT = process.env.VS_ROOT || new URL("..", import.meta.url).pathname;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const downloadDir = "/tmp/vector-studio-image-export-downloads";
rmSync(downloadDir, { recursive: true, force: true }); mkdirSync(downloadDir, { recursive: true });
const executablePath = await chromium.executablePath();
for (let i = 0; i < 60 && !existsSync("/tmp/al2023/lib/libnspr4.so"); i++) await sleep(500);
const browser = await puppeteer.launch({ executablePath, headless: true,
  args: [...chromium.args, "--no-sandbox", "--disable-dev-shm-usage"],
  env: { ...process.env, LD_LIBRARY_PATH: "/tmp/al2023/lib:/tmp/al2023/lib64" } });
const page = await browser.newPage();
const cdp = await page.createCDPSession();
await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });

const click = async (pattern) => {
  const found = await page.evaluate((source) => {
    const rx = new RegExp(source);
    const button = [...document.querySelectorAll("button")].find((candidate) =>
      candidate.getClientRects().length && rx.test((candidate.textContent || "").trim()));
    if (!button) return false;
    button.click(); return true;
  }, pattern.source);
  assert.ok(found, `Missing button: ${pattern}`); await sleep(300);
};
const value = (label) => page.$eval(`input[aria-label="${label}"]`, (node) => node.value);
const setNumber = async (label, next) => {
  const selector = `input[aria-label="${label}"]`;
  await page.focus(selector);
  await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control");
  await page.keyboard.type(String(next)); await page.keyboard.press("Enter"); await sleep(450);
};
const pathSignature = () => page.evaluate(() =>
  [...document.querySelectorAll("svg path[data-layer]")].map((path) => path.getAttribute("d") || "").join("|"));
const waitReady = () => page.waitForFunction(() => {
  const text = document.querySelector("footer")?.textContent || "";
  return /Ready/.test(text) && !/Tracing/.test(text) && document.querySelectorAll("svg path[data-layer]").length > 0;
}, { timeout: 45000, polling: 200 });
const download = async (extension, label = extension === ".png" ? "Download PNG" : "Download SVG") => {
  for (const file of readdirSync(downloadDir)) if (file.endsWith(extension) || file.endsWith(".crdownload")) rmSync(`${downloadDir}/${file}`, { force: true });
  await click(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  for (let i = 0; i < 120; i++) {
    const name = readdirSync(downloadDir).find((file) => file.endsWith(extension));
    if (name) { await sleep(150); return readFileSync(`${downloadDir}/${name}`); }
    await sleep(100);
  }
  throw new Error(`Download did not finish: ${extension}`);
};
const tap = async (selector) => {
  const point = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element || !element.getClientRects().length) return null;
    element.scrollIntoView({ block: "nearest", inline: "center" });
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, selector);
  assert.ok(point, `Missing touch target: ${selector}`);
  await page.touchscreen.tap(point.x, point.y); await sleep(400);
};

try {
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
  await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: "networkidle2" });
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await click(/^File$/); await click(/^New$/);
  await page.select('select[aria-label="Artboard preset"]', "landscape");
  await click(/^Create document$/);
  const input = await page.$('input[type="file"]');
  await input.uploadFile(`${ROOT}public/samples/logo.png`); await waitReady();
  await page.click('button[data-panel="trace"]'); await sleep(300);
  assert.ok(await page.$("[data-image-controls]"), "Image controls are visible after import");

  await page.evaluate(() => {
    const button = [...document.querySelectorAll('[data-tool="image"]')].find((node) => node.getClientRects().length);
    if (!button) throw new Error("Image tool missing"); button.click();
  }); await sleep(300);
  assert.equal(await page.$$eval("[data-image-handle]", (nodes) => nodes.length), 8, "Eight image resize handles");
  assert.ok(await page.$('[data-image-rotate="true"]'), "Rotation handle is visible");
  const beforeWidth = Number(await value("Image width"));
  const beforePaths = await pathSignature();
  const handle = await page.$eval('[data-image-handle="se"]', (node) => {
    const r = node.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(handle.x, handle.y); await page.mouse.down();
  await page.mouse.move(handle.x + 55, handle.y + 35, { steps: 10 }); await page.mouse.up(); await sleep(700);
  const afterWidth = Number(await value("Image width"));
  assert.ok(afterWidth > beforeWidth, `Canvas resize changes image width (${beforeWidth} -> ${afterWidth})`);
  assert.notEqual(await pathSignature(), beforePaths, "Canvas resize transforms editable paths");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control"); await sleep(500);
  assert.equal(Number(await value("Image width")), beforeWidth, "Undo restores canvas image resize");

  const rotationBefore = Number(await value("Image rotation (degrees)"));
  const rotateHandle = await page.$eval('[data-image-rotate="true"]', (node) => {
    const r = node.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(rotateHandle.x, rotateHandle.y); await page.mouse.down();
  await page.mouse.move(rotateHandle.x + 65, rotateHandle.y + 25, { steps: 10 }); await page.mouse.up(); await sleep(600);
  assert.notEqual(Number(await value("Image rotation (degrees)")), rotationBefore, "Rotation handle rotates the image");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control"); await sleep(450);

  await page.evaluate(() => {
    const summary = [...document.querySelectorAll("summary")].find((node) => /Crop source image/.test(node.textContent || ""));
    if (!summary) throw new Error("Crop section missing"); summary.click();
  }); await sleep(200);
  await setNumber("Crop width", 400); await sleep(150); await waitReady();
  await setNumber("Crop X", 40); await sleep(150); await waitReady();
  assert.equal(Number(await value("Crop X")), 40, "Crop control updates native source crop");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Preserve original")?.getAttribute("aria-pressed")), "true",
    "Cropping preserves the original background mode");
  await click(/^Reset crop$/); await sleep(150); await waitReady();
  assert.equal(Number(await value("Crop X")), 0, "Reset crop restores the full source region");

  await page.click('[aria-label="Scale image to 150%"]'); await sleep(450);
  assert.notEqual(Number(await value("Image width")), beforeWidth, "Percentage scale control changes real placement");
  await page.click('input[aria-label="Lock image aspect ratio"]');
  await setNumber("Image width", 500); await setNumber("Image height", 300);
  assert.equal(Number(await value("Image width")), 500); assert.equal(Number(await value("Image height")), 300,
    "Unlocked width and height remain independent");

  const imageBeforeArtboard = Number(await value("Image width"));
  await page.click('button[data-panel="artboards"]'); await sleep(250);
  await page.select("#vs-ab-active-preset", "web");
  await click(/^Resize active$/);
  await page.click('button[data-panel="trace"]'); await sleep(300);
  assert.match(await page.$eval("footer", (node) => node.textContent || ""), /1440 × 900/, "Artboard preset changes sheet dimensions");
  const imageAfterArtboard = Number(await value("Image width"));
  assert.equal(imageAfterArtboard, imageBeforeArtboard, "Artboard resize never stretches the placed image");

  await page.click('button[data-panel="export"]'); await sleep(250);
  await page.click('input[aria-label="Custom output dimensions"]'); await sleep(250);
  await setNumber("Output width (px)", 640);
  assert.equal(Number(await value("Output height (px)")), 400, "Locked export height follows output width");
  const png = await download(".png");
  assert.equal(png.subarray(1, 4).toString("ascii"), "PNG", "PNG download has a raster signature");
  assert.equal(png.readUInt32BE(16), 640); assert.equal(png.readUInt32BE(20), 400, "PNG IHDR matches requested dimensions");
  const svg = (await download(".svg")).toString("utf8");
  assert.match(svg, /<svg[^>]*width="640"[^>]*height="400"/, "SVG uses the requested vector output dimensions");
  assert.match(svg, /<path\b/, "SVG contains editable vector paths");
  const lockedEps = (await download(".eps", "Download EPS (Illustrator 10)")).toString("utf8");
  assert.match(lockedEps, /%%BoundingBox: 0 0 640 400/, "EPS uses the locked output dimensions");

  await page.click('input[aria-label="Lock export aspect ratio"]'); await sleep(200);
  await setNumber("Output width (px)", 800); await setNumber("Output height (px)", 300);
  assert.equal(Number(await value("Output width (px)")), 800);
  assert.equal(Number(await value("Output height (px)")), 300, "Unlocked export dimensions stay independent");
  const freePng = await download(".png");
  assert.equal(freePng.readUInt32BE(16), 800); assert.equal(freePng.readUInt32BE(20), 300, "Unlocked PNG uses both requested dimensions");
  const freeSvg = (await download(".svg")).toString("utf8");
  assert.match(freeSvg, /<svg[^>]*width="800"[^>]*height="300"[^>]*preserveAspectRatio="none"/, "Unlocked SVG uses a non-uniform viewport");
  const freeEps = (await download(".eps", "Download EPS (Illustrator 10)")).toString("utf8");
  assert.match(freeEps, /%%BoundingBox: 0 0 800 300/, "Unlocked EPS uses both requested dimensions");

  const zipBytes = await download(".zip", "Batch ZIP (all images)");
  const archive = await JSZip.loadAsync(zipBytes);
  const entries = Object.values(archive.files).filter((entry) => !entry.dir);
  const zipPngEntry = entries.find((entry) => entry.name.endsWith(".png"));
  const zipSvgEntry = entries.find((entry) => entry.name.endsWith(".svg"));
  assert.ok(zipPngEntry && zipSvgEntry, "ZIP contains PNG and SVG deliverables");
  const zipPng = await zipPngEntry.async("nodebuffer");
  assert.equal(zipPng.readUInt32BE(16), 800); assert.equal(zipPng.readUInt32BE(20), 300, "ZIP PNG matches requested dimensions");
  assert.match((await zipSvgEntry.async("string")), /width="800"[^>]*height="300"/, "ZIP SVG matches requested dimensions");

  await page.click('input[aria-label="Lock export aspect ratio"]'); await sleep(200);
  assert.equal(Number(await value("Output width (px)")), 800);
  assert.equal(Number(await value("Output height (px)")), 500, "Re-locking immediately restores the artboard ratio");

  // Ctrl+E must not bypass the export panel's disabled state while a retrace
  // is debounced or running. Start from a clean download directory so any
  // stale SVG download is unambiguous.
  for (const file of readdirSync(downloadDir)) rmSync(`${downloadDir}/${file}`, { force: true });
  await page.click('button[data-panel="trace"]'); await sleep(250);
  const changedPreset = await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((candidate) =>
      candidate.getClientRects().length && candidate.textContent?.trim() === "High Detail");
    if (!button) return false;
    button.click(); return true;
  });
  assert.ok(changedPreset, "Trace preset control is available for the stale-export check");
  await page.keyboard.down("Control"); await page.keyboard.press("e"); await page.keyboard.up("Control");
  await sleep(1400);
  assert.equal(readdirSync(downloadDir).filter((file) => file.endsWith(".svg")).length, 0,
    "Keyboard export does not download a stale SVG during retracing");
  await sleep(1000); await waitReady();

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }); await sleep(500);
  await page.evaluate(() => document.querySelectorAll("nextjs-portal").forEach((node) => node.remove()));
  const layout = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  assert.ok(layout.scroll <= layout.width, `Mobile has no horizontal page overflow (${layout.scroll}/${layout.width})`);
  await tap(".vs-mobile-panel-fab");
  await tap('button[data-panel="trace"]');
  assert.ok(await page.$("[data-image-controls]"), "Image controls open in the mobile bottom sheet");
  const touchSizes = await page.$$eval('[data-image-controls] button', (nodes) => nodes.filter((node) => node.getClientRects().length)
    .map((node) => node.getBoundingClientRect().height));
  assert.ok(touchSizes.length > 0 && touchSizes.every((height) => height >= 42), "Mobile image actions have large touch targets");

  await tap(".vs-panel-mobile-close"); await sleep(350);
  const canvasView = () => page.$eval("svg[aria-label][viewBox]", (node) => {
    const [x, y, width, height] = (node.getAttribute("viewBox") || "").split(/\s+/).map(Number);
    const r = node.getBoundingClientRect();
    return { x, y, width, height, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  const twoFinger = async (from, to) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: from });
    for (let i = 1; i <= 8; i++) {
      const points = from.map((point, index) => ({
        x: point.x + (to[index].x - point.x) * i / 8,
        y: point.y + (to[index].y - point.y) * i / 8,
      }));
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points });
      await sleep(25);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(550);
  };
  const beforePan = await canvasView();
  const cx = (beforePan.left + beforePan.right) / 2;
  const cy = beforePan.top + (beforePan.bottom - beforePan.top) * 0.42;
  const panFrom = [{ x: cx - 35, y: cy }, { x: cx + 35, y: cy }];
  await twoFinger(panFrom, panFrom.map((point) => ({ x: point.x + 35, y: point.y + 20 })));
  const afterPan = await canvasView();
  assert.ok(Math.abs(afterPan.x - beforePan.x) > 1 || Math.abs(afterPan.y - beforePan.y) > 1,
    `Two-finger movement pans the canvas (${JSON.stringify(beforePan)} -> ${JSON.stringify(afterPan)})`);
  assert.ok(Math.abs(afterPan.width - beforePan.width) < 1, "Two-finger panning does not change zoom");
  const pinchFrom = [{ x: cx - 35, y: cy }, { x: cx + 35, y: cy }];
  await twoFinger(pinchFrom, [{ x: cx - 80, y: cy }, { x: cx + 80, y: cy }]);
  const afterPinch = await canvasView();
  assert.ok(afterPinch.width < afterPan.width * 0.85, `Pinch zoom changes the canvas view (${afterPan.width} -> ${afterPinch.width})`);
  assert.deepEqual(errors, [], `No browser runtime errors: ${errors.slice(0, 3).join(" | ")}`);
  console.log("image/export browser: canvas transforms, undo, scale, artboard independence, export dimensions, PNG/ZIP verification, and mobile controls/gestures passed");
} finally { await browser.close(); }
