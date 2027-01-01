#!/usr/bin/env node
/** Focused local-first intake, persistence, and worker-staleness checks. */
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";

const ROOT = process.env.VS_ROOT || new URL("..", import.meta.url).pathname;
const BASE = process.env.BASE_URL || "http://localhost:3000/";
const DL = process.env.DOWNLOAD_DIR || "/tmp/vs-hardening-downloads";
const TMP = "/tmp/vs-hardening-fixtures";
mkdirSync(DL, { recursive: true });
mkdirSync(TMP, { recursive: true });
for (const dir of [DL, TMP]) for (const file of readdirSync(dir)) rmSync(`${dir}/${file}`, { force: true });

const safeSvg = `${TMP}/safe.svg`;
writeFileSync(safeSvg, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g transform="translate(5 5)"><path d="M0 0L20 0L20 20Z" fill="#ff0000"/></g></svg>`);
const maliciousSvg = `${TMP}/malicious.svg`;
writeFileSync(maliciousSvg, `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><path d="M0 0L1 1"/></svg>`);
const invalidProject = `${TMP}/invalid.vstudio.json`;
writeFileSync(invalidProject, `{not json`);

let pass = 0, fail = 0;
const row = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  [${detail}]` : ""}`);
  ok ? pass++ : fail++;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
const cdp = await page.createCDPSession();
await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DL });

// Observe the real worker protocol and optionally deliver the first completion
// late. This makes stale-result suppression deterministic without changing app code.
await page.evaluateOnNewDocument(() => {
  const NativeWorker = window.Worker;
  window.__traceRequests = [];
  window.__traceEvents = [];
  window.__holdFirstDone = false;
  window.__heldDone = null;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", (event) => {
        const data = event.data;
        if (data?.type === "done" || data?.type === "error") window.__traceEvents.push(data);
      });
    }
    postMessage(message, transfer) {
      if (message?.type === "trace") window.__traceRequests.push({ id: message.id, settings: message.settings });
      return super.postMessage(message, transfer);
    }
    set onmessage(handler) {
      super.onmessage = (event) => {
        const data = event.data;
        if (window.__holdFirstDone && data?.type === "done" && !window.__heldDone) {
          window.__heldDone = data.id;
          setTimeout(() => handler?.call(this, event), 1400);
          return;
        }
        handler?.call(this, event);
      };
    }
    get onmessage() { return super.onmessage; }
  };
});

async function clickButton(source, exact = false) {
  return page.evaluate((source, exact) => {
    const rx = new RegExp(source);
    const button = [...document.querySelectorAll("button")].find((candidate) => {
      const text = (candidate.textContent || "").trim();
      return candidate.getClientRects().length && (exact ? rx.test(text) : rx.test(text));
    });
    if (!button) return false;
    button.click();
    return true;
  }, source, exact);
}
async function footer() {
  return page.evaluate(() => (document.querySelector("footer")?.textContent || "").replace(/\s+/g, " ").trim());
}
async function pathCount() {
  return page.evaluate(() => document.querySelectorAll("svg path[data-layer]").length);
}
async function toast() {
  return page.evaluate(() => [...document.querySelectorAll("div")].filter((element) => element.className?.includes?.("z-[90]")).map((element) => element.textContent).join(" | "));
}
async function waitFor(fn, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await fn();
    if (value) return value;
    await sleep(150);
  }
  return null;
}
async function upload(selector, file) {
  const input = await page.$(selector);
  if (!input) throw new Error(`Missing input ${selector}`);
  await input.uploadFile(file);
}
async function waitDownload(suffix, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const file = readdirSync(DL).find((name) => name.endsWith(suffix));
    if (file) {
      try { if (statSync(`${DL}/${file}`).size > 0) return file; } catch { /* still writing */ }
    }
    await sleep(200);
  }
  return null;
}

await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
await sleep(500);

await upload('input[accept*="svg"]', safeSvg);
await sleep(500);
row("sanitized SVG import renders vector paths", await pathCount() > 0, `paths=${await pathCount()}`);
const beforeMalicious = await pathCount();
await upload('input[accept*="svg"]', maliciousSvg);
await sleep(500);
row("active SVG content is rejected", (await pathCount()) === beforeMalicious && /Could not import SVG/.test(await toast()), await toast());

await page.evaluate(() => {
  const input = document.querySelector('input[accept*="svg"]');
  const transfer = new DataTransfer();
  transfer.items.add(new File([new Uint8Array(20 * 1024 * 1024 + 1)], "too-large.svg", { type: "image/svg+xml" }));
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
});
await sleep(500);
row("SVG import enforces the 20 MB limit", /20 MB import limit/.test(await toast()), await toast());

await clickButton("^File$", true);
await sleep(200);
await clickButton("Save As…", true);
const nativeName = await waitDownload(".vstudio.json");
row("native project Save As downloads JSON", !!nativeName, nativeName || "no download");
let nativeDoc = null;
if (nativeName) {
  nativeDoc = JSON.parse(readFileSync(`${DL}/${nativeName}`, "utf8"));
  row("native project contains a versioned document", nativeDoc.schemaVersion === 3 && nativeDoc.layers?.some((layer) => layer.paths.length > 0), `schema=${nativeDoc.schemaVersion}`);
}

// Remove the in-memory/autosaved original so the same native file can be opened
// without triggering the intentional duplicate-ID protection.
await page.evaluate(() => {
  const button = [...document.querySelectorAll('button[aria-label^="Delete"]')].find((candidate) => candidate.getClientRects().length);
  button?.click();
});
await sleep(500);
if (nativeName) await upload('input[accept*="vstudio"]', `${DL}/${nativeName}`);
await sleep(600);
row("native project Open restores editable paths", await pathCount() > 0, `paths=${await pathCount()}`);
const beforeInvalid = await pathCount();
await upload('input[accept*="vstudio"]', invalidProject);
await sleep(400);
row("invalid native project is rejected without replacing the document", (await pathCount()) === beforeInvalid && /Could not open project/.test(await toast()), await toast());

// Force two traces to complete out of order. The first result is held until
// after the second; only the second settings/result may reach the document.
await page.evaluate(() => {
  window.__traceRequests = [];
  window.__traceEvents = [];
  window.__heldDone = null;
  window.__holdFirstDone = true;
});
await upload('input[accept*="image/png"]', `${ROOT}public/samples/logo.png`);
await waitFor(() => page.evaluate(() => window.__traceRequests.length >= 1), 15000);
await clickButton("^Illustration$", true);
const requested = await waitFor(() => page.evaluate(() => window.__traceRequests.length >= 2), 15000);
await waitFor(() => page.evaluate(() => window.__traceEvents.filter((event) => event.type === "done").length >= 2), 30000);
await sleep(1800);
const protocol = await page.evaluate(() => ({ requests: window.__traceRequests, events: window.__traceEvents, held: window.__heldDone }));
const latestRequest = protocol.requests.at(-1);
const latestDone = protocol.events.find((event) => event.type === "done" && event.id === latestRequest?.id);
const finalFooter = await footer();
const footerMs = Number(finalFooter.match(/(\d+)\s*ms/)?.[1]);
row("settings changed during a trace starts a new request", !!requested && latestRequest?.settings?.preset === "illustration", `requests=${protocol.requests.length}`);
row("late stale trace cannot replace the latest result", !!protocol.held && !!latestDone && footerMs === latestDone.result?.ms, `held=${!!protocol.held} footerMs=${footerMs} latestMs=${latestDone?.result?.ms}`);
await page.evaluate(() => { window.__holdFirstDone = false; });

// The visible Cancel action must invalidate the request and leave a usable
// idle document rather than leaving the footer stuck in Tracing.
await page.evaluate(() => {
  window.__traceRequests = [];
  window.__traceEvents = [];
  window.__heldDone = null;
  window.__holdFirstDone = true;
});
await clickButton("Silhouette");
await waitFor(() => page.evaluate(() => window.__traceRequests.length >= 1), 15000);
await waitFor(() => page.evaluate(() => /Tracing/.test(document.querySelector("footer")?.textContent || "")), 5000).catch(() => null);
const cancelClicked = await page.evaluate(() => {
  const button = [...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === "Cancel" && candidate.getClientRects().length);
  if (!button) return false;
  button.click();
  return true;
});
await sleep(500);
row("Cancel action stops the visible trace", cancelClicked && !/Tracing/.test(await footer()), await footer());
await sleep(1600);
await page.evaluate(() => { window.__holdFirstDone = false; });

row("no uncaught browser errors", errors.length === 0, errors.slice(0, 3).join(" ; ").slice(0, 300));
console.log(`\nHardening: ${pass}/${pass + fail} checks passed`);
await browser.close();
process.exit(fail ? 1 : 0);
