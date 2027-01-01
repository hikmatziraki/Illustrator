#!/usr/bin/env node
/**
 * Re-vendor the official VTracer WebAssembly build (@visioncortex/vtracer,
 * MIT OR Apache-2.0) into this repo for browser use.
 *
 * Why: the npm package ships a wasm-pack *Node.js* target whose glue reads
 * the .wasm via `fs.readFileSync(__dirname + ...)`. Browsers have no fs, so
 * we copy the same .wasm and glue, and patch only the loader tail to accept
 * bytes fetched by the worker (`initVtracer(arrayBuffer)`). The tracing
 * code itself is untouched upstream code.
 *
 * Usage: npm run vendor:vtracer    (needs network + tar)
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = process.argv[2] || "1.1.0";
const tarball = `https://registry.npmjs.org/@visioncortex/vtracer/-/vtracer-${VERSION}.tgz`;
const work = join(tmpdir(), `vtracer-vendor-${VERSION}`);
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

console.log(`Fetching ${tarball}`);
const res = await fetch(tarball);
if (!res.ok) throw new Error(`HTTP ${res.status} fetching VTracer tarball`);
writeFileSync(join(work, "vt.tgz"), Buffer.from(await res.arrayBuffer()));
execFileSync("tar", ["xzf", join(work, "vt.tgz"), "-C", work], { stdio: "inherit" });

const pkg = join(work, "package");
mkdirSync(join(root, "public"), { recursive: true });
mkdirSync(join(root, "src/lib/vtracer"), { recursive: true });

writeFileSync(join(root, "public/vtracer_wasm_bg.wasm"), readFileSync(join(pkg, "pkg/vtracer_wasm_bg.wasm")));

let glue = readFileSync(join(pkg, "pkg/vtracer_wasm.js"), "utf8");
const nodeLoader = [
  "const wasmPath = `${__dirname}/vtracer_wasm_bg.wasm`;",
  "const wasmBytes = require('fs').readFileSync(wasmPath);",
  "const wasmModule = new WebAssembly.Module(wasmBytes);",
  "let wasmInstance = new WebAssembly.Instance(wasmModule, __wbg_get_imports());",
  "let wasm = wasmInstance.exports;",
  "wasm.__wbindgen_start();",
].join("\n");
const webLoader = `let wasm;
export async function initVtracer(data) {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    const wasmModule = new WebAssembly.Module(bytes);
    const wasmInstance = new WebAssembly.Instance(wasmModule, __wbg_get_imports());
    wasm = wasmInstance.exports;
    wasm.__wbindgen_start();
    return wasm;
}`;
if (!glue.includes(nodeLoader)) throw new Error("Upstream glue loader not found — VTracer layout changed; adapt this script.");
glue = glue
  .replace(nodeLoader, webLoader)
  .replace("exports.vectorize_bytes = vectorize_bytes;", "export { vectorize_bytes };")
  .replace("exports.vectorize_rgba = vectorize_rgba;", "export { vectorize_rgba };");

const header = `/* Vendored from @visioncortex/vtracer@${VERSION} (MIT OR Apache-2.0),\n   https://github.com/visioncortex/vtracer — see scripts/fetch-vtracer.mjs.\n   Only the Node-only fs loader at the tail was patched for the browser. */\n`;
writeFileSync(join(root, "src/lib/vtracer/vtracer_wasm.mjs"), header + glue);
console.log("Wrote public/vtracer_wasm_bg.wasm and src/lib/vtracer/vtracer_wasm.mjs");
if (!existsSync(join(work, "package/LICENSE"))) console.log("Note: check license files in the tarball (MIT OR Apache-2.0 per package.json).");
