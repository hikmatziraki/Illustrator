import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000/";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pass = 0, fail = 0;
const row = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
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

async function clickText(source, exact = false) {
  return page.evaluate((src, ex) => {
    const rx = new RegExp(src, "i");
    const button = [...document.querySelectorAll("button")].find((item) => {
      const text = (item.textContent || "").trim();
      return item.getClientRects().length && (ex ? text === src.replace(/^\^/, "").replace(/\$$/, "") : rx.test(text));
    });
    if (!button) return null;
    button.click();
    return button.textContent.trim();
  }, source, exact);
}
async function openPanel(label) {
  const clicked = await page.evaluate((name) => {
    const button = [...document.querySelectorAll(".vs-panel-rail-button")].find((item) => (item.textContent || "").trim() === name);
    if (!button) return false;
    button.click(); return true;
  }, label);
  await sleep(350);
  return clicked;
}
async function setInput(selector, value, nth = 0) {
  const inputs = await page.$$(selector);
  const input = inputs[nth] || inputs[0];
  if (!input) return false;
  const type = await input.evaluate((element) => element.getAttribute("type"));
  if (type === "color" || type === "range") {
    await input.evaluate((element, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      setter?.call(element, String(val));
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
    await sleep(350);
    return true;
  }
  await input.click();
  await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control");
  await page.keyboard.type(String(value));
  await page.keyboard.press("Tab");
  await sleep(350);
  return true;
}
async function geom() {
  return page.evaluate(() => {
    const svg = [...document.querySelectorAll("svg")].find((item) => {
      const viewBox = item.getAttribute("viewBox"); return viewBox && Number(viewBox.split(" ")[2]) > 50;
    });
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, viewBox: svg.getAttribute("viewBox").split(" ").map(Number) };
  });
}
async function point(fx, fy) {
  const g = await geom();
  if (!g) return null;
  const scale = Math.min(g.width / g.viewBox[2], g.height / g.viewBox[3]);
  return {
    x: g.left + (g.width - g.viewBox[2] * scale) / 2 + (g.viewBox[0] + g.viewBox[2] * fx) * scale,
    y: g.top + (g.height - g.viewBox[3] * scale) / 2 + (g.viewBox[1] + g.viewBox[3] * fy) * scale,
  };
}
async function drag(a, b) {
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 12, a.y + (b.y - a.y) * i / 12);
  await page.mouse.up(); await sleep(500);
}
const firstPath = () => page.evaluate(() => {
  const path = document.querySelector("svg path[data-layer]");
  if (!path) return null;
  const box = path.getBBox();
  return { fill: path.getAttribute("fill"), stroke: path.getAttribute("stroke"), width: path.getAttribute("stroke-width"), d: path.getAttribute("d"), opacity: path.getAttribute("opacity"), style: path.getAttribute("style"), box: { width: box.width, height: box.height } };
});

try {
  await page.evaluateOnNewDocument(() => {
    window.__vsBadRects = [];
    const record = (target) => {
      const rects = target?.nodeType === 1 && target.tagName === "rect" ? [target] : target?.querySelectorAll?.("rect") || [];
      for (const rect of rects) {
        if ([...rect.attributes].some((attr) => /Infinity|NaN/.test(attr.value))) window.__vsBadRects.push(rect.outerHTML);
      }
    };
    const observer = new MutationObserver((mutations) => mutations.forEach((mutation) => record(mutation.target)));
    observer.observe(document, { subtree: true, attributes: true, childList: true });
  });
  await page.goto(BASE, { waitUntil: "networkidle0", timeout: 60000 });
  await sleep(700);
  await clickText("^File$", true); await sleep(200);
  await clickText("^New$", true); await sleep(250);
  await clickText("^Create document$", true); await sleep(600);
  const start = await point(0.42, 0.25), end = await point(0.68, 0.48);
  if (!start || !end) throw new Error("Canvas geometry was not available");
  await page.keyboard.press("m"); await sleep(250);
  await drag(start, end);
  row("Rectangle tool creates a path", !!(await firstPath()));
  await page.keyboard.press("v"); await sleep(250);
  await clickText("^Select$", true); await sleep(200);
  const selectAll = await clickText("^All", false); await sleep(350);
  if (!selectAll) console.log("SELECT_DEBUG", await page.evaluate(() => [...document.querySelectorAll("button")].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim()).filter((text) => /Select|All/.test(text))));
  row("Select All provides a real selection", !!selectAll && await page.evaluate(() => document.body.innerText.includes("1 selected")));

  row("Color panel destination opens", await openPanel("Color"));
  await setInput('input[aria-label="Fill value"]', "#12AB34");
  row("Solid color updates the canvas path", (await firstPath())?.fill === "#12AB34", (await firstPath())?.fill);
  await setInput('input[aria-label="Fill value"]', "not-a-color");
  const invalid = await page.$eval('input[aria-label="Fill value"]', (input) => input.getAttribute("aria-invalid"));
  row("Invalid hex is rejected without changing paint", invalid === "true" && (await firstPath())?.fill === "#12AB34", invalid);
  await setInput('input[aria-label="Fill value"]', "#12AB34");

  row("Stroke panel destination opens", await openPanel("Stroke"));
  await setInput('input[aria-label="Stroke value"]', "#FF0000");
  await setInput('input[aria-label="Stroke width"]', "6");
  await page.select('select[aria-label="Stroke line cap"]', "round");
  await page.select('select[aria-label="Stroke line join"]', "bevel"); await sleep(300);
  await setInput('input[aria-label="Dash pattern"]', "8 4");
  await setInput('input[aria-label="Dash offset"]', "2");
  const stroked = await firstPath();
  row("Stroke color and width reach SVG", stroked?.stroke === "#FF0000" && stroked?.width === "6", `${stroked?.stroke}/${stroked?.width}`);
  row("Dash pattern and offset reach SVG", await page.$eval('svg path[data-layer]', (path) => path.getAttribute("stroke-dasharray") === "8 4" && path.getAttribute("stroke-dashoffset") === "2"));
  row("Line cap and join reach SVG", await page.$eval('svg path[data-layer]', (path) => path.getAttribute("stroke-linecap") === "round" && path.getAttribute("stroke-linejoin") === "bevel"));

  row("Appearance panel destination opens", await openPanel("Appearance"));
  await setInput('input[aria-label="Opacity %"]', "50");
  await page.select('select[aria-label="Blend mode"]', "multiply");
  await page.select('select[aria-label="Fill rule"]', "evenodd"); await sleep(350);
  row("Opacity and blend mode reach SVG", (await firstPath())?.opacity === "0.5" && (await firstPath())?.style?.includes("mix-blend-mode: multiply"), (await firstPath())?.style);
  row("Fill rule reaches SVG", await page.$eval('svg path[data-layer]', (path) => path.getAttribute("fill-rule") === "evenodd"));

  row("Gradient panel destination opens", await openPanel("Gradient"));
  await clickText("Create & apply", true); await sleep(500);
  const gradient = await page.evaluate(() => {
    const def = document.querySelector("svg linearGradient");
    const path = document.querySelector("svg path[data-layer]");
    return { id: def?.id, stops: def?.querySelectorAll("stop").length, fill: path?.getAttribute("fill") };
  });
  row("Gradient creation adds a real paint server", !!gradient.id && gradient.stops === 2 && gradient.fill === `url(#${gradient.id})`, JSON.stringify(gradient));
  await setInput('input[aria-label="Stop 1 offset"]', "0.25");
  row("Gradient stop editing updates definition", await page.$eval("svg linearGradient stop", (stop) => stop.getAttribute("offset") === "0.25"));
  await openPanel("Export");
  row("EPS compatibility warning is explicit for gradients", await page.$eval("[data-eps-warning]", (node) => node.textContent.includes("gradients are not preserved")));
  await page.screenshot({ path: "test-output/workspace-desktop-appearance.png", fullPage: true });

  row("Transform panel destination opens", await openPanel("Transform"));
  const beforeMove = await firstPath();
  const x = await page.$eval('input[aria-label="X (px)"]', (input) => Number(input.value));
  await setInput('input[aria-label="X (px)"]', String(x + 10));
  row("Transform X moves selected geometry", (await firstPath())?.d !== beforeMove?.d, `${beforeMove?.d?.slice(0, 35)} -> ${(await firstPath())?.d?.slice(0, 35)}`);
  const beforeScale = await firstPath();
  const width = await page.$eval('input[aria-label="W (px)"]', (input) => Number(input.value));
  await setInput('input[aria-label="W (px)"]', String(Math.round(width * 1.2 * 100) / 100));
  const afterScale = await firstPath();
  const oldRatio = beforeScale.box.width / beforeScale.box.height;
  const newRatio = afterScale.box.width / afterScale.box.height;
  row("Linked transform preserves aspect ratio", Math.abs(oldRatio - newRatio) < 0.03, `${oldRatio.toFixed(3)} -> ${newRatio.toFixed(3)}`);

  const selectionState = () => page.evaluate(() => ({
    selected: document.body.innerText.match(/(\d+) selected/)?.[1] ?? "0",
    paths: document.querySelectorAll("svg path[data-layer]").length,
    panel: document.querySelector(".vs-panel-titlebar strong")?.textContent,
  }));
  console.log("SELECTION_BEFORE_MOBILE", await selectionState());
  // Changing isMobile/hasTouch makes this Puppeteer version reload the page.
  // Resize only here to verify responsive layout without destroying state.
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 }); await sleep(600);
  console.log("SELECTION_AFTER_RESIZE", await selectionState());
  await page.click('button[aria-label="Open properties"]'); await sleep(350);
  console.log("SELECTION_AFTER_PROPERTIES", await selectionState());
  await openPanel("Stroke"); await sleep(350);
  console.log("SELECTION_AFTER_STROKE", await selectionState());
  await page.screenshot({ path: "test-output/workspace-mobile-appearance.png", fullPage: true });
  const mobile = await page.evaluate(() => ({
    open: !!document.querySelector(".vs-panel-dock.is-mobile-open"),
    overflow: document.documentElement.scrollWidth > window.innerWidth,
    railTargets: [...document.querySelectorAll(".vs-panel-rail-button")].filter((item) => item.getClientRects().length).map((item) => item.getBoundingClientRect().height),
    fieldHeights: [...document.querySelectorAll(".vs-panel-body .vs-edit-field > input")].filter((item) => item.getClientRects().length).map((item) => item.getBoundingClientRect().height),
  }));
  row("Mobile panel opens without horizontal overflow", mobile.open && !mobile.overflow, JSON.stringify({ open: mobile.open, overflow: mobile.overflow }));
  row("Mobile panel and field touch targets are usable", mobile.railTargets.length > 0 && mobile.fieldHeights.length > 0 && mobile.railTargets.every((height) => height >= 44) && mobile.fieldHeights.every((height) => height >= 42), JSON.stringify(mobile));
  await page.evaluate(() => document.querySelector(".vs-panel-mobile-close")?.click()); await sleep(300);
  const more = await page.$(".vs-mobile-more");
  if (more) {
    await page.click(".vs-mobile-more"); await sleep(250);
    row("Mobile More opens a real tool flyout", await page.evaluate(() => {
      const flyout = document.querySelector('.vs-tool-flyout[data-open="true"]');
      return !!flyout && flyout.getClientRects().length > 0 && flyout.querySelectorAll("button").length > 0;
    }));
  } else row("Mobile More control exists", false);
  console.log("INFINITE_RECTS", await page.evaluate(() => [...document.querySelectorAll("rect")].filter((rect) => [...rect.attributes].some((attr) => /Infinity|NaN/.test(attr.value))).map((rect) => rect.outerHTML).slice(0, 8)));
  console.log("MUTATED_BAD_RECTS", await page.evaluate(() => window.__vsBadRects?.slice(0, 8)));
  row("No browser runtime errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (error) {
  console.log("DEBUG_BODY", (await page.evaluate(() => document.body.innerText)).slice(0, 1800));
  console.log("DEBUG_ERRORS", errors);
  await page.screenshot({ path: "test-output/appearance-debug.png", fullPage: true });
  row("Browser suite completed", false, error instanceof Error ? error.stack : String(error));
} finally {
  await browser.close();
}
console.log(`\nAppearance browser: ${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);
