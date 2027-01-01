#!/usr/bin/env node
/* Focused browser regression for the raster-to-vector redesign.
 * Run with the app serving: BASE_URL=http://localhost:3000 node scripts/browser-test-redesign.mjs
 */
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL || "http://localhost:3000/";
const ROOT = process.env.VS_ROOT || new URL("..", import.meta.url).pathname;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const executablePath = await chromium.executablePath();
for (let i = 0; i < 60 && !existsSync("/tmp/al2023/lib/libnspr4.so"); i++) await sleep(500);
const browser = await puppeteer.launch({
  executablePath, headless: true,
  args: [...chromium.args, "--no-sandbox", "--disable-dev-shm-usage"],
  env: { ...process.env, LD_LIBRARY_PATH: "/tmp/al2023/lib:/tmp/al2023/lib64" },
});
const page = await browser.newPage();
const downloadDir = "/tmp/vector-studio-redesign-downloads";
rmSync(downloadDir, { recursive: true, force: true });
mkdirSync(downloadDir, { recursive: true });
const cdp = await page.createCDPSession();
await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
const click = async (pattern) => {
  const found = await page.evaluate((source) => {
    const rx = new RegExp(source);
    const button = [...document.querySelectorAll("button")].find((candidate) =>
      candidate.getClientRects().length && rx.test((candidate.textContent || "").trim()));
    if (!button) return false;
    button.click(); return true;
  }, pattern.source);
  assert.ok(found, `Missing button: ${pattern}`);
  await sleep(250);
};
const footer = () => page.evaluate(() => document.querySelector("footer")?.textContent || "");
const pathSignature = () => page.evaluate(() =>
  [...document.querySelectorAll("svg path[data-layer]")].map((path) => path.getAttribute("d") || "").join("|"));
const waitForRetrace = (previous) => page.waitForFunction((previousSignature) => {
  const text = document.querySelector("footer")?.textContent || "";
  const signature = [...document.querySelectorAll("svg path[data-layer]")]
    .map((path) => path.getAttribute("d") || "").join("|");
  return /Ready/.test(text) && signature !== previousSignature;
}, { timeout: 30000, polling: 200 }, previous);
const placedBackgroundPresent = () => page.evaluate(() => {
  const number = (label) => Number(document.querySelector(`input[aria-label="${label}"]`)?.value);
  const x = number("Image X"), y = number("Image Y");
  const w = number("Image width"), h = number("Image height");
  return [...document.querySelectorAll("svg path[data-layer]")].some((path) => {
    const b = path.getBBox();
    return b.width >= w * 0.95 && b.height >= h * 0.95
      && b.x <= x + w * 0.05 && b.y <= y + h * 0.05
      && b.x + b.width >= x + w * 0.95 && b.y + b.height >= y + h * 0.95;
  });
});
const transparentExportOn = () => page.evaluate(() => {
  const toggle = [...document.querySelectorAll('[role="switch"]')]
    .find((node) => (node.parentElement?.textContent || "").includes("Transparent background"));
  return toggle?.getAttribute("aria-checked") === "true";
});
const waitReady = async (dimensions) => {
  await page.waitForFunction((dimensions) => {
    const text = document.querySelector("footer")?.textContent || "";
    return /Ready/.test(text) && !/Tracing/.test(text) && text.includes(dimensions)
      && document.querySelectorAll("svg path[data-layer]").length > 0;
  }, { timeout: 30000, polling: 200 }, dimensions);
};
const downloadSvg = async () => {
  // Chromium may overwrite the same suggested filename instead of adding a
  // suffix. Remove the prior assertion's download so completion is unambiguous.
  for (const file of readdirSync(downloadDir)) {
    if (file.endsWith(".svg") || file.endsWith(".crdownload")) rmSync(`${downloadDir}/${file}`, { force: true });
  }
  await click(/^Download SVG$/);
  for (let i = 0; i < 100; i++) {
    const name = readdirSync(downloadDir).find((file) => file.endsWith(".svg"));
    if (name) {
      await sleep(100);
      return readFileSync(`${downloadDir}/${name}`, "utf8");
    }
    await sleep(100);
  }
  throw new Error("SVG download did not finish");
};

try {
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle2" });

  await click(/^File$/);
  await click(/^New$/);
  assert.ok(await page.$('[role="dialog"][aria-label="New Document"]'), "New Document dialog opens");
  await page.select('select[aria-label="Artboard preset"]', "landscape");
  await page.select('select[aria-label="Artboard background"]', "white");
  await click(/^Create document$/);
  assert.equal(await page.$('[role="dialog"]'), null, "Dialog closes after creation");
  assert.match(await footer(), /1920 × 1080/, "Exact artboard dimensions are shown");
  assert.equal(await page.$eval("[data-artboard-background]", (node) => node.getAttribute("data-artboard-background")), "white");

  const input = await page.$('input[type="file"]');
  await input.uploadFile(`${ROOT}public/samples/logo.png`);
  await waitReady("1920 × 1080");
  assert.match(await footer(), /1920 × 1080/, "Import does not overwrite artboard dimensions");
  await page.click('button[data-panel="trace"]');
  await sleep(250);
  assert.ok(await placedBackgroundPresent(), "Fixture starts with its placed white background");
  const originalPaths = await pathSignature();
  await click(/^Transparent$/);
  await waitForRetrace(originalPaths);
  assert.equal(await placedBackgroundPresent(), false, "Transparent mode removes the placed background");
  const removedPaths = await pathSignature();
  await click(/^Export$/);
  assert.equal(await transparentExportOn(), true, "Background removal enables transparent export preview");
  await click(/^Trace$/);
  await click(/^Undo background removal$/);
  await waitForRetrace(removedPaths);
  assert.equal(await pathSignature(), originalPaths, "Restoration reproduces the original vector geometry");
  assert.ok(await placedBackgroundPresent(), "Restoration brings the original background back");
  await click(/^Export$/);
  assert.equal(await transparentExportOn(), false, "Restoration restores opaque export state");
  await click(/^Trace$/);
  assert.equal(await page.evaluate(() =>
    [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Preserve original")?.getAttribute("aria-pressed")
  ), "true", "Restoration updates the visible background mode");
  const fitWidth = await page.$eval('input[aria-label="Image width"]', (node) => node.value);
  assert.equal(fitWidth, "1728", "Fit preserves aspect ratio inside the artboard");

  await click(/Original size/);
  assert.equal(await page.$eval('input[aria-label="Image width"]', (node) => node.value), "800");
  assert.match(await footer(), /1920 × 1080/, "Original-size placement keeps document dimensions");
  await click(/Fit inside/);
  assert.equal(await page.$eval('input[aria-label="Image width"]', (node) => node.value), "1728");

  await click(/^Export$/);
  assert.doesNotMatch(await downloadSvg(), /data-layer="Artboard background"/, "Unchecked includeLayer omits the SVG background layer");
  await click(/^Artboards$/);
  await page.click('input[aria-label="Include artboard background in export"]');
  assert.equal(await page.$eval('input[aria-label="Include artboard background in export"]', (node) => node.checked), true);
  await click(/^Export$/);
  assert.match(await downloadSvg(), /data-layer="Artboard background"/, "Checked includeLayer adds the SVG background layer");
  await click(/^Artboards$/);
  await page.click('input[aria-label="Include artboard background in export"]');
  assert.equal(await page.$eval('input[aria-label="Include artboard background in export"]', (node) => node.checked), false);

  await click(/^Export$/);
  const toggled = await page.evaluate(() => {
    const toggle = [...document.querySelectorAll('[role="switch"]')].find((node) =>
      (node.parentElement?.textContent || "").includes("Transparent background"));
    if (!toggle) return false;
    toggle.click(); return true;
  });
  assert.ok(toggled, "Transparent export toggle is available");
  await sleep(400);
  assert.ok(await page.$('[fill="url(#vs-check)"]'), "Transparent export shows a real checkerboard");

  await click(/^Artboards$/);
  await page.select('select[aria-label="Selected artboard background mode"]', "transparent");
  await sleep(300);
  assert.ok(await page.$('[fill="url(#vs-artboard-check)"]'), "Transparent artboard uses a genuine checkerboard");

  await page.setViewport({ width: 390, height: 844 });
  await sleep(500);
  const mobile = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  assert.ok(mobile.scroll <= mobile.width, `Mobile layout has no horizontal overflow (${mobile.scroll}/${mobile.width})`);
  assert.deepEqual(errors, [], "No browser runtime errors");
  console.log("redesign browser: New Document, import, placement, includeLayer SVG exports, export preview, and mobile checks passed");
} finally {
  await browser.close();
}
