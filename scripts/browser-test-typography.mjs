import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync, readFileSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import JSZip from "jszip";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000/";
const downloadDir = "/tmp/vs-typography-export";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pass = 0, fail = 0;
const row = (name, condition, detail = "") => {
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (condition) pass++; else fail++;
};
const exe = await chromium.executablePath();
for (let i = 0; i < 60 && !existsSync("/tmp/al2023/lib/libnspr4.so"); i++) await sleep(500);
const browser = await puppeteer.launch({
  executablePath: exe, headless: true,
  args: [...chromium.args, "--no-sandbox", "--disable-dev-shm-usage", "--window-size=1440,900"],
  env: { ...process.env, LD_LIBRARY_PATH: "/tmp/al2023/lib:/tmp/al2023/lib64" },
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => { if (message.type() === "error") errors.push(`${message.text()} @ ${JSON.stringify(message.location())}`); });
const fontRequests = [];
page.on("request", (request) => { if (/\/fonts\/[^?]+\.ttf(?:\?|$)/.test(request.url())) fontRequests.push(request.url()); });

async function clickText(source, exact = false) {
  return page.evaluate((src, ex) => {
    const rx = new RegExp(src, "i");
    const button = [...document.querySelectorAll("button")].find((item) => {
      const text = (item.textContent || "").trim();
      return item.getClientRects().length && (ex ? text === src.replace(/^\^/, "").replace(/\$$/, "") : rx.test(text));
    });
    if (!button) return null;
    button.click(); return button.textContent.trim();
  }, source, exact);
}
async function openPanel(label) {
  const clicked = await page.evaluate((name) => {
    const button = [...document.querySelectorAll(".vs-panel-rail-button")].find((item) => item.title === name || (item.textContent || "").trim() === name);
    if (!button) return false;
    button.click(); return true;
  }, label);
  await sleep(450);
  return clicked;
}
async function setInput(selector, value) {
  const input = await page.$(selector);
  if (!input) return false;
  await input.click();
  await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control");
  await page.keyboard.type(String(value));
  await page.keyboard.press("Tab");
  await sleep(300);
  return true;
}
async function visibleButton(label) {
  return page.evaluate((name) => {
    const button = [...document.querySelectorAll("button")].find((item) => item.getClientRects().length && (item.getAttribute("aria-label") === name || (item.textContent || "").trim() === name));
    if (!button) return false;
    button.click(); return true;
  }, label);
}
const pathState = () => page.evaluate(() => {
  const path = document.querySelector("svg path[data-layer]");
  if (!path) return null;
  const box = path.getBBox();
  return { d: path.getAttribute("d"), fill: path.getAttribute("fill"), box: { x: box.x, y: box.y, width: box.width, height: box.height } };
});
const pathCount = () => page.evaluate(() => document.querySelectorAll("svg path[data-layer]").length);
async function waitDownload(suffix, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const name = readdirSync(downloadDir).find((file) => file.endsWith(suffix));
    if (name) {
      try { if (statSync(`${downloadDir}/${name}`).size > 0) return name; } catch { /* still writing */ }
    }
    await sleep(200);
  }
  return null;
}

try {
  await page.goto(BASE, { waitUntil: "networkidle0", timeout: 60000 });
  await sleep(700);
  await clickText("^File$", true); await sleep(200);
  await clickText("^New$", true); await sleep(250);
  await clickText("^Create document$", true); await sleep(600);
  row("Typography destination opens", await openPanel("Typography"));
  await page.waitForFunction(() => {
    const button = document.querySelector('button[aria-label="Add text to artboard"]');
    return button && !button.disabled;
  }, { timeout: 15000 });
  row("Local font loads without a remote font request", fontRequests.length > 0 && fontRequests.every((url) => url.startsWith(BASE)) && await page.evaluate(() => !!document.querySelector('[data-typography-panel]')), fontRequests.join(","));

  await setInput('textarea[aria-label="Text content"]', "Hello\nVector");
  await page.select('select[aria-label="Font family"]', "Roboto Mono");
  await page.select('select[aria-label="Font weight"]', "700");
  await setInput('input[aria-label="Font size"]', "42");
  await setInput('input[aria-label="Tracking"]', "2");
  await setInput('input[aria-label="Leading ×"]', "1.3");
  await page.select('select[aria-label="Text alignment"]', "center");
  await sleep(400);
  row("Typography metrics update before commit", await page.$eval('[data-typography-metrics]', (node) => node.textContent.includes("2 lines")));
  await clickText("Add text to artboard", true); await sleep(1000);
  const created = await pathState();
  row("Add text creates a real vector path", (await pathCount()) === 1 && !!created?.d && created.d.length > 100, `${created?.d?.length ?? 0} path characters`);
  row("Created text retains editable metadata in the panel", await page.$eval('textarea[aria-label="Text content"]', (input) => input.value === "Hello\nVector"));

  const beforeEdit = created?.d;
  await setInput('textarea[aria-label="Text content"]', "Hello edited");
  await page.select('select[aria-label="Font family"]', "Inter");
  await page.select('select[aria-label="Font weight"]', "400");
  await setInput('input[aria-label="Font size"]', "56");
  await setInput('input[aria-label="Tracking"]', "4");
  await setInput('input[aria-label="Leading ×"]', "1.1");
  await page.select('select[aria-label="Text alignment"]', "right");
  await clickText("Apply typography", true); await sleep(1000);
  const edited = await pathState();
  row("Typography apply regenerates outlines and preserves the path", (await pathCount()) === 1 && edited?.d !== beforeEdit && !!edited?.d);
  row("Edited text metadata is visible", await page.$eval('textarea[aria-label="Text content"]', (input) => input.value === "Hello edited"));

  await visibleButton("Undo"); await sleep(700);
  const undone = await pathState();
  row("Undo restores the previous text outline", undone?.d === beforeEdit);
  await visibleButton("Redo"); await sleep(700);
  row("Redo restores the edited text outline", (await pathState())?.d === edited?.d);

  const xBeforeNudge = await page.$eval('input[aria-label="X"]', (input) => Number(input.value));
  await page.keyboard.press("ArrowRight"); await sleep(500);
  const xAfterNudge = await page.$eval('input[aria-label="X"]', (input) => Number(input.value));
  row("Canvas nudge keeps Typography coordinates synchronized", xAfterNudge === xBeforeNudge + 1, `${xBeforeNudge} -> ${xAfterNudge}`);
  const beforeRegenerate = await pathState();
  await clickText("Apply typography", true); await sleep(700);
  const afterRegenerate = await pathState();
  row("Applying after a canvas move preserves text position", !!beforeRegenerate && !!afterRegenerate && Math.abs(afterRegenerate.box.x - beforeRegenerate.box.x) < 0.5 && Math.abs(afterRegenerate.box.y - beforeRegenerate.box.y) < 0.5,
    beforeRegenerate && afterRegenerate ? `${beforeRegenerate.box.x},${beforeRegenerate.box.y} -> ${afterRegenerate.box.x},${afterRegenerate.box.y}` : "missing geometry");

  await sleep(1200);
  const persisted = (await pathState())?.d;
  await page.reload({ waitUntil: "networkidle0", timeout: 60000 }); await sleep(1000);
  const recoveredGeometry = (await pathCount()) === 1 && (await pathState())?.d === persisted;
  await clickText("^Select$", true); await sleep(150);
  await clickText("^All", false); await sleep(250);
  row("Autosave recovery restores vector text geometry and metadata", recoveredGeometry && await openPanel("Typography") && await page.$eval('textarea[aria-label="Text content"]', (input) => input.value === "Hello edited"));

  rmSync(downloadDir, { recursive: true, force: true });
  mkdirSync(downloadDir, { recursive: true });
  const client = await page.createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
  row("Export destination opens", await openPanel("Export"));

  await clickText("Download SVG", true);
  const svgName = await waitDownload(".svg");
  const exported = svgName ? readFileSync(`${downloadDir}/${svgName}`, "utf8") : "";
  row("SVG download contains outlines and no font-dependent text", !!svgName && exported.includes("<path") && !exported.includes("<text") && exported.length > 100, svgName || "no SVG");

  await clickText("Download EPS", false);
  const epsName = await waitDownload(".eps");
  const eps = epsName ? readFileSync(`${downloadDir}/${epsName}`, "utf8") : "";
  row("EPS download contains text outlines without font references", !!epsName && eps.startsWith("%!PS-Adobe") && /moveto|curveto/.test(eps) && !eps.includes("<text") && !eps.includes("Inter"), epsName || "no EPS");

  await clickText("Download PNG", true);
  const pngName = await waitDownload(".png");
  const png = pngName ? readFileSync(`${downloadDir}/${pngName}`) : Buffer.alloc(0);
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  row("PNG download is a real raster image of the outlines", !!pngName && png.length > 1000 && png.subarray(0, 8).equals(pngSignature), pngName || "no PNG");

  await clickText("Batch ZIP", false);
  const zipName = await waitDownload(".zip");
  let zipHasSvg = false, zipHasEps = false, zipHasTextElement = false;
  if (zipName) {
    const zip = await JSZip.loadAsync(readFileSync(`${downloadDir}/${zipName}`));
    const svgEntry = zip.file(/\.svg$/)[0];
    const epsEntry = zip.file(/\.eps$/)[0];
    zipHasSvg = !!svgEntry && (await svgEntry.async("string")).includes("<path");
    zipHasEps = !!epsEntry && (await epsEntry.async("string")).includes("moveto");
    zipHasTextElement = !!svgEntry && (await svgEntry.async("string")).includes("<text");
  }
  row("Batch ZIP contains vector SVG and EPS outlines", !!zipName && zipHasSvg && zipHasEps && !zipHasTextElement, zipName || "no ZIP");

  await clickText("^File$", true); await sleep(200);
  await clickText("Save As", false);
  const nativeName = await waitDownload(".vstudio.json");
  let nativeDoc = null;
  if (nativeName) {
    try { nativeDoc = JSON.parse(readFileSync(`${downloadDir}/${nativeName}`, "utf8")); } catch { nativeDoc = null; }
  }
  const nativeText = nativeDoc?.layers?.flatMap((layer) => layer.paths).find((path) => path.text)?.text;
  row("Native project saves versioned text metadata", nativeDoc?.schemaVersion === 3 && nativeText?.content === "Hello edited", nativeName || "no project");
  if (nativeDoc) {
    const reopened = { ...nativeDoc, id: "typography-reopened", title: "Typography reopened" };
    const reopenedPath = `${downloadDir}/reopened.vstudio.json`;
    writeFileSync(reopenedPath, JSON.stringify(reopened));
    const projectInput = await page.$('input[accept*="vstudio"]');
    if (projectInput) await projectInput.uploadFile(reopenedPath);
    await sleep(1200);
    row("Native project Open restores editable text geometry", await pathCount() === 1 && !!(await pathState())?.d);
    await clickText("^Select$", true); await sleep(150);
    await clickText("^All", false); await sleep(250);
    row("Reopened text metadata drives the Typography panel", await openPanel("Typography") && await page.$eval('textarea[aria-label="Text content"]', (input) => input.value === "Hello edited"));
  }

  row("No browser runtime errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.screenshot({ path: "test-output/workspace-desktop-typography.png", fullPage: true });
} catch (error) {
  row("Typography browser scenario completed", false, error instanceof Error ? error.stack : String(error));
} finally {
  await browser.close();
}
console.log(`\ntypography-browser: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
