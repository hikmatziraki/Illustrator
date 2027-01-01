import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000/";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pass = 0, fail = 0;
const row = (name, condition, detail = "") => {
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (condition) pass++; else fail++;
};
const exe = await chromium.executablePath();
for (let i = 0; i < 60 && !existsSync("/tmp/al2023/lib/libnspr4.so"); i++) await sleep(500);
const browser = await puppeteer.launch({ executablePath: exe, headless: true,
  args: [...chromium.args, "--no-sandbox", "--disable-dev-shm-usage"],
  env: { ...process.env, LD_LIBRARY_PATH: "/tmp/al2023/lib:/tmp/al2023/lib64" } });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
const client = await page.createCDPSession();

async function tapElement(selector, index = 0) {
  const point = await page.evaluate((sel, i) => {
    const element = document.querySelectorAll(sel)[i];
    if (!element || !element.getClientRects().length) return null;
    element.scrollIntoView({ block: "nearest", inline: "center" });
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, selector, index);
  if (!point) return false;
  await page.touchscreen.tap(point.x, point.y); await sleep(350); return true;
}
async function tapText(source, exact = false) {
  const point = await page.evaluate((src, ex) => {
    const rx = new RegExp(src, "i");
    const button = [...document.querySelectorAll("button")].find((item) => {
      const text = (item.textContent || "").trim();
      return item.getClientRects().length && (ex ? text === src.replace(/^\^/, "").replace(/\$$/, "") : rx.test(text));
    });
    if (!button) return null;
    button.scrollIntoView({ block: "nearest", inline: "center" });
    const rect = button.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, source, exact);
  if (!point) return false;
  await page.touchscreen.tap(point.x, point.y); await sleep(350); return true;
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
async function touchDrag(a, b) {
  if (!a || !b) return false;
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: a.x, y: a.y }] });
  for (let i = 1; i <= 12; i++) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: a.x + (b.x - a.x) * i / 12, y: a.y + (b.y - a.y) * i / 12 }] });
    await sleep(16);
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(600); return true;
}
const pathCount = () => page.evaluate(() => document.querySelectorAll("svg path[data-layer]").length);
const paths = () => page.evaluate(() => [...document.querySelectorAll("svg path[data-layer]")].map((path) => path.getAttribute("d")));

try {
  await page.goto(BASE, { waitUntil: "networkidle0", timeout: 60000 }); await sleep(700);
  // Open the mobile menu with a real touch and create a clean document.
  await tapElement('button[aria-label="Menu"]');
  await tapText("^New$", true);
  await tapText("^Create document$", true);
  row("Mobile menu creates a document by touch", (await tabsCount()) === 1 || (await pathCount()) === 0);
  // Open More tools and choose Rectangle using touch only.
  await tapElement(".vs-mobile-more");
  await tapElement('[data-tool="rect"]');
  const g = await geom();
  const point = (fx, fy) => {
    if (!g) return null;
    const scale = Math.min(g.width / g.viewBox[2], g.height / g.viewBox[3]);
    return { x: g.left + (g.width - g.viewBox[2] * scale) / 2 + (g.viewBox[0] + g.viewBox[2] * fx) * scale,
      y: g.top + (g.height - g.viewBox[3] * scale) / 2 + (g.viewBox[1] + g.viewBox[3] * fy) * scale };
  };
  await touchDrag(point(0.3, 0.3), point(0.7, 0.55));
  row("Touch drag draws a vector path", (await pathCount()) > 0, `paths=${await pathCount()}`);

  await tapElement(".vs-mobile-panel-fab");
  await tapElement('.vs-panel-rail-button[title="Typography"]');
  const mobile = await page.evaluate(() => ({
    open: !!document.querySelector(".vs-panel-dock.is-mobile-open"),
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    fields: [...document.querySelectorAll(".vs-panel-body input, .vs-panel-body textarea, .vs-panel-body select")].filter((item) => item.getClientRects().length).map((item) => item.getBoundingClientRect().height),
    title: document.querySelector(".vs-panel-titlebar strong")?.textContent,
  }));
  row("Touch opens the Typography mobile sheet", mobile.open && mobile.title === "Typography", JSON.stringify(mobile));
  row("Mobile typography controls are usable touch targets", mobile.fields.length > 0 && mobile.fields.every((height) => height >= 42) && !mobile.overflow, JSON.stringify(mobile));
  await tapElement('textarea[aria-label="Text content"]');
  await page.keyboard.type("Touch text"); await sleep(250);
  await tapText("Add text to artboard", true); await sleep(900);
  row("Touch-opened typography panel creates vector text", (await pathCount()) > 1, `paths=${await pathCount()}`);
  const touchCreated = await paths();
  await tapElement('textarea[aria-label="Text content"]');
  await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control");
  await page.keyboard.type("Touch edited"); await sleep(200);
  await tapText("Apply typography", true); await sleep(900);
  const touchEdited = await paths();
  row("Touch typography edits regenerate the existing outline", touchEdited.length === touchCreated.length && JSON.stringify(touchEdited) !== JSON.stringify(touchCreated));
  await tapElement('header.vs-mobile-header button[aria-label="Undo"]'); await sleep(700);
  row("Mobile undo restores the previous text outline", JSON.stringify(await paths()) === JSON.stringify(touchCreated));
  await tapElement('header.vs-mobile-header button[aria-label="Redo"]'); await sleep(700);
  row("Mobile redo restores the edited text outline", JSON.stringify(await paths()) === JSON.stringify(touchEdited));
  const touchPersisted = await paths();
  await sleep(1200);
  await page.reload({ waitUntil: "networkidle0", timeout: 60000 }); await sleep(1000);
  row("Mobile recovery restores edited vector text", JSON.stringify(await paths()) === JSON.stringify(touchPersisted));
  await page.screenshot({ path: "test-output/workspace-mobile-typography.png", fullPage: true });
  row("No touch scenario runtime errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (error) {
  row("Touch scenario completed", false, error instanceof Error ? error.stack : String(error));
} finally { await browser.close(); }
console.log(`\ntouch-browser: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);

async function tabsCount() {
  return page.evaluate(() => document.querySelectorAll(".vs-document-tab").length);
}
