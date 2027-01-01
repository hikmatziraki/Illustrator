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
  args: [...chromium.args, "--no-sandbox", "--disable-dev-shm-usage", "--window-size=1440,900"],
  env: { ...process.env, LD_LIBRARY_PATH: "/tmp/al2023/lib:/tmp/al2023/lib64" } });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });

async function clickText(source, exact = false) {
  return page.evaluate((src, ex) => {
    const rx = new RegExp(src, "i");
    const button = [...document.querySelectorAll("button")].find((item) => {
      const text = (item.textContent || "").trim();
      return item.getClientRects().length && (ex ? text === src.replace(/^\^/, "").replace(/\$$/, "") : rx.test(text));
    });
    if (!button) return null; button.click(); return button.textContent.trim();
  }, source, exact);
}
async function newDoc() {
  await clickText("^File$", true); await sleep(150);
  await clickText("^New$", true); await sleep(250);
  await clickText("^Create document$", true); await sleep(450);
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
const docToClient = (g, x, y) => {
  const scale = Math.min(g.width / g.viewBox[2], g.height / g.viewBox[3]);
  return { x: g.left + (g.width - g.viewBox[2] * scale) / 2 + (x - g.viewBox[0]) * scale,
    y: g.top + (g.height - g.viewBox[3] * scale) / 2 + (y - g.viewBox[1]) * scale };
};
async function fraction(fx, fy) { const g = await geom(); return g ? docToClient(g, g.viewBox[0] + g.viewBox[2] * fx, g.viewBox[1] + g.viewBox[3] * fy) : null; }
async function drag(a, b) {
  if (!a || !b) return false;
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 12, a.y + (b.y - a.y) * i / 12);
  await page.mouse.up(); await sleep(500); return true;
}
const paths = () => page.evaluate(() => [...document.querySelectorAll("svg path[data-layer]")].map((path) => path.getAttribute("d")));
const tabs = () => page.evaluate(() => [...document.querySelectorAll(".vs-document-tab")].map((tab) => ({ active: tab.getAttribute("data-active"), name: tab.querySelector(".vs-document-tab-name")?.textContent?.trim() })));
async function selectTab(index) {
  return page.evaluate((i) => { const tab = document.querySelectorAll(".vs-document-tab-name")[i]; if (!tab) return false; tab.click(); return true; }, index);
}
async function closeTab(index) {
  return page.evaluate((i) => { const tab = document.querySelectorAll(".vs-document-tab-close")[i]; if (!tab) return false; tab.click(); return true; }, index);
}
async function visibleButton(label) {
  return page.evaluate((name) => { const button = [...document.querySelectorAll("button")].find((item) => item.getClientRects().length && item.getAttribute("aria-label") === name); if (!button) return false; button.click(); return true; }, label);
}

try {
  await page.goto(BASE, { waitUntil: "networkidle0", timeout: 60000 }); await sleep(600);
  await newDoc();
  await page.keyboard.press("m"); await sleep(150);
  await drag(await fraction(0.35, 0.3), await fraction(0.6, 0.5));
  const original = (await paths())[0];
  row("First document draws a path", !!original);
  await page.keyboard.press("v"); await sleep(150);
  await clickText("^Select$", true); await sleep(150); await clickText("^All", false); await sleep(250);
  await clickText("^Object$", true); await sleep(150); await clickText("^Group$", true); await sleep(350);
  const g = await geom();
  const center = await page.evaluate(() => { const path = document.querySelector("svg path[data-layer]"); if (!path) return null; const b = path.getBBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
  if (g && center) {
    const point = docToClient(g, center.x, center.y);
    await page.mouse.click(point.x, point.y, { count: 2 }); await sleep(500);
  }
  const isolated = await page.evaluate(() => [...document.querySelectorAll("button")].some((button) => button.getClientRects().length && (button.textContent || "").includes("Exit Isolation")));
  row("Group isolation opens before a document switch", isolated);
  if (isolated && center && g) {
    const point = docToClient(g, center.x, center.y);
    await drag(point, { x: point.x + 35, y: point.y + 15 });
  }
  const isolatedPath = (await paths())[0];
  await newDoc();
  row("New document preserves the first tab", (await tabs()).length === 2);
  await page.keyboard.press("l"); await sleep(150);
  await drag(await fraction(0.4, 0.35), await fraction(0.65, 0.55));
  const secondPath = (await paths())[0];
  row("Second document has independent geometry", !!secondPath && secondPath !== original);
  await selectTab(0); await sleep(450);
  row("Switching back restores the first document", (await paths()).length === 1 && (await paths())[0] === isolatedPath, `${(await paths())[0]?.slice(0, 30)}`);
  await visibleButton("Undo"); await sleep(500);
  row("Isolation fold-back is one undoable transaction", (await paths())[0] === original);
  await visibleButton("Redo"); await sleep(500);
  row("Redo restores the folded isolation edit", (await paths())[0] === isolatedPath);

  await closeTab(1); await sleep(400);
  row("Removing an inactive tab preserves the active document", (await tabs()).length === 1 && (await paths()).length === 1);
  await newDoc(); await page.keyboard.press("m"); await sleep(150);
  await drag(await fraction(0.3, 0.3), await fraction(0.5, 0.45));
  row("A third tab can be created after removal", (await tabs()).length === 2 && (await paths()).length === 1);
  await closeTab(1); await sleep(400);
  const finalTabs = await tabs();
  row("Removing the active tab selects a real fallback", finalTabs.length === 1 && finalTabs[0]?.active === "true" && (await paths()).length === 1, JSON.stringify(finalTabs));
  row("No document scenario runtime errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (error) {
  row("Document scenario completed", false, error instanceof Error ? error.stack : String(error));
} finally { await browser.close(); }
console.log(`\ndocuments-browser: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
