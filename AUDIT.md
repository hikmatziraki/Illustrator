# Vector Studio — Phase 0 audit

> **Historical audit:** This document records the original Phase 0 inspection only. Subsequent local-first hardening and its executed results are summarized in `FEATURES.md` section 9; this audit is not a current feature-completion claim.
>
> **Current working-tree addendum (2027-01-01):** The requested Typography increment now has bundled local font outlining, editable text metadata, per-document history, IndexedDB/native-project recovery, mobile editing, and SVG/EPS/PNG/ZIP outline exports. Current checks include `test:all` (19 Phase 1, 33 Phase 2, 20 Phase 3, 20 Typography engine checks), Typography Chromium **21/21**, touch **10/10**, and the other focused browser suites listed in `FEATURES.md`. The broad suite is **76/77** solely because `/tmp/tests/portrait.jpg` is absent; real AI removal remains unverified. EPS remains a limited Level 2 subset, and cross-browser/device, real PostScript-renderer, offline/PWA, and large-path performance claims remain untested.

**Audit date:** 2027-01-01 (UTC)  
**Product:** Vector Studio  
**Repository:** `hikmatziraki/Illustrator`  
**Current session branch:** `arena/c145c009-illustrator` at `cd1920e`  
**Application source inspected:** read-only remote ref `origin/arena/282ce664-illustrator` at `f13796b` (`Phase 2 (Master): core drawing & editing`)  
**Live URL supplied for inspection:** `https://vector-studio-beta.vercel.app`

## 0. Evidence rules and scope

This is a Phase 0 audit only. No feature was implemented, no source/dependency/configuration/deployment file was changed, no dependency was installed, no deployment was performed, no Phase 1 was started, and no Supabase project or service was created, configured, migrated, paused, modified, or contacted.

The checkout and the application source are deliberately distinguished:

- The current branch started clean with only `README.md` at `cd1920e`.
- The fetched remote branch contains the 55-file application tree at `f13796b`. It was inspected with `git show`, `git ls-tree`, and `git log`; it was not checked out.
- `AUDIT.md`, `FEATURES.md`, `ARCHITECTURE.md`, and `PLAN.md` already exist on that remote branch and describe earlier work, including a different commit (`987a712`) and historical test claims. Those documents are **not** treated as evidence for this audit. This session did not rerun their tests or benchmarks.

Evidence is labeled as follows:

- **Fact:** directly observed in the current checkout, the fetched source tree, a command result, or a fetched page.
- **Source finding:** visible in source, but not executed in a browser or test runner.
- **Assumption:** a planning assumption, not a verified fact.
- **Suspicion:** a plausible defect or risk that requires reproduction or measurement.
- Test results use exactly `PASS`, `FAIL`, and `NOT TESTED`. A source-only capability is not called verified. No benchmark numbers, screenshots, browser results, or test outcomes are invented.

## 1. What was inspected and what could not be inspected

| Area | Inspection performed | Result / limitation |
|---|---|---|
| Git structure and history | Branch, tree, commit history, file sizes, remote refs | Fact: current branch has only `README.md`; remote application ref has 55 files and history through `f13796b`. |
| Application source | `app/page.tsx`, `app/layout.tsx`, `app/globals.css`, the application modules under `src/components`, `src/lib`, and `src/worker` | Relevant source was inspected, including the Artboard rendering tail through line 1176; generated vendored glue was reviewed at API/header level and the WASM binary was not executed. Runtime behavior was not tested. |
| Geometry and exporters | `doc.ts`, `svg.ts`, `path-edit.ts`, `eps.ts`, presets, types | Source inspection completed; no geometry suite was run. |
| Worker and WASM | `trace.worker.ts`, vendored VTracer glue/declaration, `public/vtracer_wasm_bg.wasm`, vendoring script | Source and asset presence inspected; WASM execution was not tested. |
| Persistence and cloud-related code | `idb.ts`, `supabase.ts`, `.env.example`, Supabase config/migration file names and contents | Local storage code inspected. Supabase files were read only as repository artifacts; no project interaction occurred. |
| Localization and visual system | `i18n.ts`, `icons.tsx`, `globals.css`, responsive component markup | English/Dari dictionaries, RTL direction switching, original inline icons, themes, and CSS breakpoints inspected; rendered layouts were not tested. |
| Tests and CI | All three browser scripts, two engine scripts, EPS Python script, package scripts, lockfile, workflow/config file inventory | Test code and declared commands inspected. No test/build command was executed. No `.github/workflows`, Vercel config, Playwright/Vitest/Jest config, or service-worker config was found in the fetched tree. |
| Dependencies and licenses | `package.json`, `package-lock.json`, npm registry metadata, repository license notices | Direct versions and lockfile license metadata inspected. This is not a complete legal review or `npm audit`; no installed `node_modules` tree exists in the current checkout. |
| Live application | Static `fetch_page` retrieval of `https://vector-studio-beta.vercel.app/` | **PASS** for static retrieval only. It returned title `Vector Studio — Raster to SVG & EPS` and the empty-state text “Drop images here — or click to browse” plus PNG/JPG/WEBP and guest-mode text. |
| Live JavaScript and interaction | No browser automation or interactive session was available/run | **NOT TESTED:** initial JavaScript loading, actual layout, desktop/mobile interaction, drawing, tracing, upload/processing, exports, transparency, saving/recovery, error states, console errors, responsive behavior, and English/Dari rendering. |
| External references | W3C SVG 2, MDN Web Workers and IndexedDB, Adobe Illustrator workspace/web/iPad/file-format documentation, npm and GitHub metadata | Used only as reference material for planning; no Adobe product behavior was copied or claimed as Vector Studio functionality. |

The live page fetch proves only that a page response and its static text were retrievable. It does **not** prove that the deployed JavaScript bundle is healthy or that any editing workflow works.

## 2. Actual repository structure

The following is the fetched application tree, not the current branch's working tree:

| Path | Contents and audit relevance |
|---|---|
| `app/page.tsx` | Main client component: queue/document state, tracing orchestration, history, editing commands, export, autosave, keyboard handling, MediaPipe segmentation, and workspace markup. |
| `app/layout.tsx` | Next.js root layout and metadata; identifies the product as a raster-to-SVG/EPS studio. |
| `app/globals.css` | Tailwind import, light/dark tokens, checkerboard, controls, RTL toggle adjustment, and the `max-width: 767px` 44px touch-target rule. |
| `src/components/Artboard.tsx` | SVG canvas, viewBox zoom/pan, pointer/gesture state machine, rulers, guides, grid, selection, drawing, direct anchor editing, and overlays. |
| `src/components/chrome.tsx` | Top menus, toolbar, status bar, modal, and dormant auth/history modal components. |
| `src/components/panels.tsx` | Trace, layers, export, queue, properties, align, artboards, and history panels. |
| `src/components/icons.tsx` | Original inline SVG icons and logo mark; no Adobe icon asset was found in this module. |
| `src/lib/doc.ts` | `Doc`, artboards, color layers, paths, workspace settings, immutable document operations, serialization, and group isolation helpers. |
| `src/lib/svg.ts` | SVG path parser/serializer, SVG/EPS-support geometry, color-layer parsing, bounding boxes, background filtering, white-hole punching, translation, and knife slicing. |
| `src/lib/path-edit.ts` | Anchor/handle operations, matrices, freehand smoothing, primitive shape generators, simplification, and transforms. |
| `src/lib/eps.ts` | PostScript Level 2 EPS writer for a flat RGB/path subset. |
| `src/lib/idb.ts` | IndexedDB `vector-studio` database with `docs`, `files`, and `meta` object stores. |
| `src/lib/i18n.ts` | English and Dari (`fa`) dictionaries and RTL helper. |
| `src/lib/presets.ts` | Silhouette/logo/illustration/photo trace presets and VTracer option mapping. |
| `src/lib/types.ts` | Trace, queue, path metadata, and worker message types. |
| `src/lib/supabase.ts` | Optional Supabase client and cloud project/storage functions; not mounted by the main page in the inspected source. |
| `src/lib/vtracer/` | Vendored VTracer JavaScript/WASM glue and TypeScript declarations. |
| `src/worker/trace.worker.ts` | Dedicated worker for preprocessing, background removal, VTracer WASM, SVG parsing, and white-hole processing. |
| `public/vtracer_wasm_bg.wasm` | Vendored VTracer WASM binary. |
| `public/selfie/` | Self-hosted MediaPipe selfie-segmentation JS/WASM/model assets. |
| `public/samples/` | PNG sample images used by the UI and browser scripts. |
| `scripts/test-engine.mts` | Synthetic VTracer/SVG/EPS engine checks; writes test outputs when run. |
| `scripts/test-phase2-engine.mts` | Path-editing, document-style, isolation, SVG, and EPS checks. |
| `scripts/browser-test*.mjs` | Puppeteer browser suites requiring a running app and test-only browser dependencies. |
| `scripts/render-eps.py` | Pure-Python PostScript-subset/SVG comparison using Pillow; it explicitly is not Ghostscript. |
| `scripts/fetch-vtracer.mjs` | Network-based VTracer re-vendoring script; not run. |
| `package.json`, `package-lock.json` | Direct dependencies, scripts, exact locked versions, and license metadata. |
| `tsconfig.json`, `next.config.ts`, `postcss.config.mjs` | Strict TypeScript, Next configuration, WASM content-type header, and Tailwind PostCSS configuration. |
| `.env.example`, `README.md`, `LICENSE` | Environment placeholders, historical product documentation, and MIT project license. |
| `supabase/` | Repository-local config and migration artifacts; no live project was accessed. |

There is no separate hooks directory, additional route, state-management library, rendering engine package, native document parser, PDF parser, service worker, PWA manifest, OPFS integration, File System Access API integration, or CI workflow in the fetched tree. The application state is primarily React state in `app/page.tsx`.

## 3. Stack, build configuration, and deployment facts

### Verified manifest/configuration facts

| Item | Fact from the fetched source |
|---|---|
| Framework | Next.js `16.5.3` locked; React and React DOM `19.3.1`; TypeScript `5.9.3` locked. |
| Styling | Tailwind CSS `4.3.5` through `@tailwindcss/postcss`; custom CSS variables in `app/globals.css`. |
| Language/runtime | TypeScript strict mode, ES2022 target, bundler resolution, DOM and WebWorker libraries. |
| Runtime dependencies | `@mediapipe/selfie_segmentation`, `@supabase/supabase-js`, `jszip`, Next, React, React DOM. |
| Build scripts | `dev: next dev`, `build: next build`, `start: next start`, `lint: next lint`, `typecheck: tsc --noEmit`, `test:engine: tsx scripts/test-engine.mts`, `vendor:vtracer: node scripts/fetch-vtracer.mjs`. |
| WASM configuration | `next.config.ts` sets `Content-Type: application/wasm` for `/vtracer_wasm_bg.wasm`. |
| Environment | `.env.example` contains Supabase URL/anon-key placeholders and says guest mode works without keys. No actual environment values were inspected or changed. |
| Project license | MIT for Vector Studio source; third-party components retain their own licenses. |
| Deployment configuration | No `vercel.json` or GitHub workflow was found. The README describes importing the repository into Vercel, but the actual Vercel project settings and deployment pipeline were not inspected. |

### Commands and results in this Phase 0 session

No application test, build, lint, typecheck, benchmark, or browser command was executed. The current checkout has no `package.json` or installed dependencies, and the environment check found Node `v22.22.3` and npm `10.9.8`, but no `tsc`, `tsx`, Chromium, Puppeteer, `@sparticuz/chromium`, or Pillow.

| Command or check | Result | Honest reason / evidence |
|---|---|---|
| Static retrieval of the supplied live URL | **PASS** | `fetch_page` returned the page title and empty-state text. This is not an interaction test. |
| `npm run dev` | **NOT TESTED** | Not run; no installed application dependency tree in the current checkout. |
| `npm run build` | **NOT TESTED** | Not run; no dependencies installed and Phase 0 prohibits installation. |
| `npm run start` | **NOT TESTED** | Not run; no production build or server was started. |
| `npm run lint` | **NOT TESTED** | Not run; no dependencies installed. Compatibility of the script with the locked Next version was not verified. |
| `npm run typecheck` | **NOT TESTED** | Not run; `tsc` is not installed in the current environment. |
| `npm run test:engine` | **NOT TESTED** | Not run; `tsx` and the application dependency tree are absent. The script itself was inspected. |
| `npx tsx scripts/test-phase2-engine.mts` | **NOT TESTED** | Not run; this would require the missing TypeScript runner/dependencies and was not installed. |
| `python3 scripts/render-eps.py` | **NOT TESTED** | Not run; Pillow is not installed. The script is a subset renderer, not Ghostscript. |
| `node scripts/browser-test.mjs` | **NOT TESTED** | Not run; Puppeteer, `@sparticuz/chromium`, a browser executable, and a running app are absent. |
| `node scripts/browser-test-phase1.mjs` | **NOT TESTED** | Same missing browser/test environment. |
| `node scripts/browser-test-phase2.mjs` | **NOT TESTED** | Same missing browser/test environment. |
| Reproducible 100/1,000/5,000-path benchmarks | **NOT TESTED** | No benchmark was executed; see `ARCHITECTURE.md`. No performance claim is made. |
| Live desktop/mobile/editing/export/console checks | **NOT TESTED** | Only static live-page text was retrieved; no browser interaction occurred. |

The browser scripts import `puppeteer-core` and `@sparticuz/chromium`, but those packages are not declared in `package.json` or the lockfile. Their headers describe test-only prerequisites. The Phase 2 engine and browser scripts are not exposed as package scripts. These are repository/test-infrastructure gaps, not test failures.

## 4. Rendering, document, and application-state architecture

### Observed processing flow

```text
PNG/JPEG/WEBP File
  -> createImageBitmap + Canvas 2D decodeToRgba (main thread)
  -> QueueItem (file, object URL, RGBA, dimensions, status)
  -> dedicated trace.worker.ts
  -> fetch /vtracer_wasm_bg.wasm + VTracer WASM
  -> VTracer SVG string
  -> parseSvgToLayers + optional punchWhiteHoles
  -> TraceResult / docFromResult(Doc)
  -> docToView adapter -> QueueItem.result/pathMeta
  -> Artboard.tsx SVG DOM preview and selection overlays
  -> buildSvg / buildEps / SVG-to-image Canvas PNG / JSZip
```

The canvas is a **derived SVG view**, not the authoritative editable document. This is a strength: the source has a `Doc` object and stable path IDs. However, the implementation is only a partial match for the requested authoritative scene graph:

- `Doc` contains `artboards`, color-oriented `layers`, `groups` as a ID-to-name record, and `paths` with `id`, SVG `d`, group ID, visibility/lock, and simple appearance fields.
- Path coordinates are baked into `d`; there is no reversible transform matrix on each object.
- Layers are primarily VTracer color buckets, not a general nested layer/sublayer hierarchy.
- Groups are string IDs on paths, not nested group nodes with independent appearance and hierarchy.
- Artboards are rectangles with position/size; they do not own separate object collections or clipping content in the model.
- There are no text, raster, symbol, pattern, repeat, blend, mask, effect, or live-shape object types in `Doc`.
- `Doc` has no schema version or migration field. `serializeDoc` is plain JSON; `parseDoc` performs only shallow shape checks and does not provide safe schema migrations or comprehensive corrupt-document validation.
- `QueueItem.result`, `pathMeta`, and `groupNames` are a derived compatibility view alongside `Doc`. Many editing and export paths read both representations, creating a drift risk that must be tested during any future model work.

### Application state and history

`app/page.tsx` owns language, theme, trace settings, queue items, active item, tool, selection, panel state, drawing defaults, and other UI state. Undo/redo uses `pastRef` and `futureRef` arrays of full `Doc` snapshots, capped at 500 entries. The history is global across queue items rather than independent per-document history. Selection uses stable document IDs in React state but converts them to `layerIndex.pathIndex` keys at the SVG boundary.

This provides a foundation for undo, but it does not satisfy the target of deterministic commands, transaction boundaries, independent document histories, or memory-safe large-document editing. Full snapshots also create a suspected memory problem for large documents; no measurement was run.

### Worker and WASM

The tracing worker fetches the WASM binary from the same origin, initializes it once, resizes small images up to a 1600px long side and large images down to 4096px, optionally denoises photo input, performs border flood-fill background removal, calls `vectorize_rgba`, parses the resulting SVG, and optionally punches enclosed white regions into holes. The main thread copies and transfers an RGBA buffer to the worker.

The worker has no progress messages, cancellation message, or explicit request timeout in the inspected code. The main thread keeps pending promises keyed by request ID. These are source findings; cancellation, error recovery, and out-of-order behavior were not executed.

MediaPipe selfie segmentation is a separate local browser path using self-hosted assets and a dynamic import. It is intended for portraits and is not a remote AI service in the mounted code. It was not executed.

## 5. Existing product capabilities found in source

The table is an inventory, not a verification claim. Every entry below is **NOT TESTED** in this session unless separately stated.

| Capability | Source evidence | Current limitation / execution status |
|---|---|---|
| Raster input and queue | `addFiles`, `decodeToRgba`, `QueueBar`, drag/drop/paste | PNG/JPEG/WEBP only; 20MB file limit; browser decode support and large-file behavior not tested. |
| VTracer tracing and four presets | `trace.worker.ts`, `presets.ts`, `TracePanel` | Silhouette, logo, illustration, photo; detail/smoothness/speckle/colors/threshold controls. Not executed. |
| Edge-connected background removal | `removeBackground` in worker | Corner-color flood fill; not a general background remover. Not executed. |
| Enclosed-white hole handling | `punchWhiteHoles`, `keepWhite`, `backgroundPathKeys` | Intended transparent holes and preservation of enclosed whites; no runtime proof in this session. |
| Local MediaPipe background removal | `runAiRemove`, `public/selfie` | Portrait-oriented local segmentation; fallback and error behavior not tested. |
| SVG export | `buildSvg`, `ExportPanel` | Color/grouped SVG with simple per-path fill/stroke/width/opacity. Not executed; no general SVG import. |
| EPS export | `buildEps` | PostScript Level 2 subset, RGB fills and simple strokes; opacity, gradients, fonts, raster, blends, and advanced appearance are not representable. Not rendered with Ghostscript. |
| Transparent PNG export | `exportPng` | Rasterizes generated SVG through an image and Canvas 2D; it uses the current `buildFor` sizing path, with no separate PNG scale/selection/batch controls. Not executed; actual alpha is unverified. |
| Batch and per-part ZIP | `exportZip`, `exportPartsZip`, JSZip | SVG+EPS parts/batch; no PNG/JPEG/PDF batch export. Not executed. |
| Selection, appearance selection, and movement | `Artboard.tsx`, `doc.ts`, `chrome.tsx`, `page.tsx` | Click/shift, marquee, lasso, select all/inverse/same fill/stroke/opacity, move/nudge, numeric X/Y/W/H/rotation, cut/copy/paste, duplicate, arrange, align/distribute, lock/hide, group/ungroup. Not executed; per-path visibility and transform limitations are listed below. |
| Drawing, direct editing, and path operations | `path-edit.ts`, `svg.ts`, `Artboard.tsx`, `page.tsx` | Pen/pencil/shapes/line, anchor/handle editing, segment insertion, smooth/corner toggle, simplify/straighten, subpath separation, knife slicing, and magic eraser. First-subpath limitation for multi-subpath editing. Not executed. |
| Color layers, groups, and isolation | `LayersPanel`, `doc.ts`, `panels.tsx`, `page.tsx` | Rename/recolor/reorder/lock/show-hide color layers; flat group IDs, group/ungroup, and isolated group editing/commit-back. No general nested scene graph. Not executed. |
| Before/after comparison and workspace | `Artboard.tsx`, `chrome.tsx`, `doc.ts`, `panels.tsx` | Original-raster wipe comparison, outline overlay, multiple artboards, presets, units, rulers, guides, grid, snap flags, menus, tabs, panels, and history. Not executed. |
| Artboards and export sizing | `doc.ts`, `panels.tsx`, `page.tsx` | Artboard drawing/duplication/presets and native/4K/8K trace sizing exist. Single-artboard export sizing and per-artboard ownership need review; not executed. |
| English/Dari and themes | `i18n.ts`, `globals.css`, `page.tsx` | Dictionary-based labels, `lang`/`dir` switching, light/dark tokens. Actual RTL typography and layouts not tested. |
| Local autosave/recovery | `idb.ts`, `page.tsx` | IndexedDB docs/files/meta, debounced save, restoration on load, `.vstudio.json` download. No `.vstudio` open/migration or robust quota/corruption UX. Not executed. |
| Responsive/mobile layout | CSS and component markup | Desktop right column becomes a mobile bottom sheet; bottom toolbar and pointer pinch handling exist in source. Real touch, two-finger pan, safe areas, keyboard, and all required breakpoints are NOT TESTED. |

No product capability is labeled `Existing — verified` in `FEATURES.md` on the basis of this session's inspection. The detailed matrix uses `Existing — unverified` for source-only implementations and `Partial — explanation` where only a subset exists.

## 6. Import, export, persistence, and recovery details

| Format / operation | What the source actually does | Missing or unsafe-to-assume behavior |
|---|---|---|
| PNG / JPEG / WEBP input | File input, drag/drop, paste, `createImageBitmap`, Canvas RGBA decode | No TIFF/BMP/GIF input path; no linked/embedded raster document objects; animation/metadata/color-profile preservation not implemented or tested. |
| SVG | `parseSvgToLayers` parses VTracer-generated SVG strings internally; `buildSvg` writes SVG | No user SVG/SVGZ import, sanitizer, compatibility report, or safe general XML parser. The regex-based internal parser must not be represented as untrusted-SVG support. |
| PDF / AI / EPS input | No mounted import path found | No PDF-compatible AI import, EPS import, or compatibility report. Native `.ai` authoring/export is not implemented and must not be claimed. |
| SVG export | Generates standalone SVG from derived layers and path metadata | No round-trip import test; no preservation guarantee for masks, gradients, text, effects, or arbitrary groups. |
| EPS export | Writes a PostScript Level 2 subset with RGB fills and simple strokes | No transparency, gradients, fonts, blend modes, raster images, or advanced effects; opacity is dropped. Actual compatible-renderer testing is `NOT TESTED`. |
| PNG export | SVG -> `Image` -> Canvas 2D -> `toBlob('image/png')` | Transparency is intended through the SVG/canvas path, but actual alpha output was not tested. No JPEG/WebP/PDF/TIFF/BMP export. |
| Native project | `.vstudio.json` download of `JSON.stringify(Doc)` | No `.vstudio` open, schema version, migration, backup export, safe overwrite, or corruption report. |
| Local save/recovery | IndexedDB `docs`, `files`, `meta`; localStorage for theme/language/drawing/shape preferences | Browser storage is not cloud backup. Autosave failures are swallowed; quota, eviction, corrupt-save recovery, and interrupted-session behavior are not tested. |
| Cloud save | Dormant Supabase client/functions and auth/history components exist | No mounted cloud save/auth flow was found in `app/page.tsx`. Do not describe cloud saving as an existing working feature. No Supabase service was contacted. |

## 7. Accessibility, responsive design, mobile, offline, security, and performance

### Accessibility and internationalization — source facts

- Many controls have labels, titles, `aria-pressed`, `aria-checked`, `role="switch"`, tab roles, and dialog labels; icons are generally `aria-hidden`.
- `Modal` has `role="dialog"` and a close button, but no focus trap, initial-focus management, focus restoration, or `aria-modal` in the inspected component.
- Menus are click-driven button lists; full keyboard menu navigation and command search are not implemented.
- There is no explicit reduced-motion handling or contrast verification. Native color inputs are used, but advanced accessible color editing is absent.
- English and Dari dictionaries exist, and the root direction changes to RTL for `fa`. This does not establish correct Arabic-script shaping, mixed-direction text objects, exported text, or translated layout quality.
- The mobile CSS rule sets 44px minimum dimensions for elements with `.vs-touch`. Some controls do not use that class (for example the small queue remove button and the toggle's inner control), so a blanket claim of 44px targets is not supported.

### Responsive/mobile/offline — source facts and limits

- The layout uses `h-dvh`, a desktop right column at the `md` breakpoint, a mobile bottom toolbar, and a mobile bottom-sheet panel.
- Pointer state includes two-pointer pinch zoom and one-pointer pan fallback. A dedicated two-finger pan gesture, safe-area handling, virtual-keyboard management, orientation testing, stylus pressure/tilt/palm rejection, and touch alternatives to all modifiers are not implemented or verified.
- No service worker, offline app-shell cache, PWA manifest, OPFS, or File System Access API usage was found. Offline editing/export and installability are **NOT TESTED** and should not be claimed.
- Browser compatibility for Chrome, Edge, Firefox, Safari, tablets, and phones is **NOT TESTED**. No essential File System Access API dependency exists; downloads use ordinary browser blob/link mechanisms.

### Security and privacy — source facts

- The mounted raster tracing/editing/export path uses local files, blob URLs, same-origin WASM/model assets, and browser storage. No remote artwork upload was found in that path.
- Dormant Supabase code could upload files if invoked, but no mounted invocation was found. It remains outside this audit's permitted interaction and must not be treated as an approved cloud workflow.
- There is no general untrusted SVG import/sanitization implementation. Future SVG import must use a real XML parser and reject scripts, event handlers, unsafe external references, and active content before any rendering.
- `printSvg` uses `dangerouslySetInnerHTML` with generated SVG. This is not a general import vulnerability by itself, but it makes sanitization and provenance important before any future importer is connected.
- Input size is limited to 20MB, but image decode occurs before the later dimension cap; pixel/memory limits, malformed-file handling, quota errors, and malicious document handling are not fully addressed.
- No CSP/security-header review, dependency vulnerability audit, or external-request audit of a running bundle was performed.

### Performance — source facts and limits

- Preview uses SVG DOM and changes `viewBox` for zoom/pan; there is no OffscreenCanvas/WebGL renderer, spatial index, viewport culling, incremental renderer, or geometry cache.
- Hit testing builds bounding-box/anchor caches, but snapping and hit tests can scan many paths/anchors. Smart point snapping has nested selection/anchor scans capped at 8,000 candidates; large-document interaction cost is suspected, not measured.
- Undo stores full structured clones, up to 500. Memory use on large documents is suspected and **NOT TESTED**.
- No 100-, 1,000-, or 5,000-path benchmark, memory measurement, pan/zoom/selection/edit/autosave/export timing, or large-document usability result exists from this session.

## 8. Dependency inventory and license metadata

Versions below are the exact entries in the fetched `package-lock.json`; license strings are lockfile/npm metadata, not a legal conclusion about every bundled file.

| Package | Locked version | License metadata |
|---|---:|---|
| `next` | 16.5.3 | MIT |
| `react` / `react-dom` | 19.3.1 | MIT |
| `@mediapipe/selfie_segmentation` | 0.1.1675465747 | Apache-2.0 |
| `@supabase/supabase-js` | 2.121.0 | MIT |
| `jszip` | 3.10.2 | `(MIT OR GPL-3.0-or-later)` |
| `@tailwindcss/postcss` / `tailwindcss` | 4.3.5 | MIT |
| `postcss` | 8.5.35 | MIT |
| `typescript` | 5.9.3 | Apache-2.0 |
| `tsx` | 4.23.18 | MIT |
| `@types/node` | 22.20.8 | MIT |
| `@types/react` | 19.3.4 | MIT |
| `@types/react-dom` | 19.3.0 | MIT |

Additional facts:

- The lockfile contains 170 package entries. License metadata includes MIT, Apache-2.0, MPL-2.0, ISC, BSD, 0BSD, BlueOak, CC-BY-4.0, LGPL-3.0-or-later, and dual-license expressions. In particular, optional Sharp/libvips-related entries include LGPL-3.0-or-later metadata. Platform-specific optional dependencies and actual bundled contents require review before any dependency change; no such change is proposed in Phase 0.
- Vendored VTracer is identified by `scripts/fetch-vtracer.mjs`, the project license notice, and npm metadata as `@visioncortex/vtracer` 1.1.0, `MIT OR Apache-2.0`. The vendoring script downloads from npm and patches the loader; it was not run.
- MediaPipe assets are self-hosted and the npm package metadata is Apache-2.0. The model/asset license notices should be included in any future distribution review.
- JSZip's dual license includes a GPL option. The project must document the license option used and obtain written approval before introducing any new GPL/AGPL dependency, as required by the product constraints.
- No `npm audit`, license scan, or installed-package inspection was run. No dependency was added, removed, upgraded, or installed.

## 9. Findings, defects, suspicions, and untested areas

### Confirmed source facts / implementation limitations

These are confirmed by code inspection, not claimed as reproduced runtime bugs:

1. **Model is not yet the requested full scene graph.** `src/lib/doc.ts` has flat color layers, path group IDs, baked path coordinates, and no schema version, transform matrices, nested hierarchy, text/raster/advanced object types, or migration system.
2. **History is snapshot-based and global across documents.** `app/page.tsx` caps 500 full-document entries; it does not provide independent per-document command histories or deterministic command transactions.
3. **Artboards do not own content.** The model shares one layer/path collection across artboards, with no explicit per-artboard object ownership/clipping model. In `buildFor`, artboard dimensions/origin are applied only when `doc.artboards.length > 1`; a resized single artboard can therefore be ignored by the main export path. `exportPartsZip` separately uses the trace dimensions and does not apply the active artboard transform.
4. **Bounding boxes are anchor-based.** `pathBBox` in `src/lib/svg.ts` uses `anchorsOf`, not cubic extrema or control-point bounds. Curved paths can therefore have inaccurate bounds for selection, alignment, background detection, and transforms.
5. **Anchor editing is first-subpath-only.** `src/lib/path-edit.ts` explicitly documents that multi-subpath paths are edited on their first subpath only.
6. **Geometry operations are subsets.** Path parsing converts to M/L/C/Z; knife slicing targets closed subpaths and uses sampling/bisection; simplify/straighten are approximations. There is no general Boolean/Pathfinder/Shape Builder engine.
7. **No safe general SVG importer exists.** The internal regex parser is for VTracer output, not an untrusted SVG import pipeline.
8. **EPS is a limited subset.** `src/lib/eps.ts` drops opacity and cannot represent gradients/fonts/raster/blends/advanced effects; the UI notes some of these limits.
9. **Trace cancellation/progress is absent.** The worker protocol has only trace requests and done/error replies; no cancellation or progress messages were found.
10. **Persistence has no robust recovery/quota UX.** IndexedDB errors are swallowed, `parseDoc` is shallow, and there is no schema migration, corrupt-save report, or backup/restore workflow.
11. **Workspace customization is incomplete.** Panels can be shown/hidden and selected by tabs, but are not a full dockable/floating/resizable/persistent workspace system. Shortcuts are fixed; there is no command search or workspace preset manager.
12. **Mobile gestures are partial.** Pinch zoom and one-pointer pan exist in source; dedicated two-finger pan and the complete mobile acceptance workflow do not.
13. **Dormant cloud code contradicts a simple local-only reading of the repository.** Supabase client/auth/history artifacts exist, but the main page does not mount the cloud flow. This must be disclosed rather than either claiming cloud saving works or ignoring the code.
14. **Repository hygiene includes generated artifacts.** `scripts/__pycache__/render-eps.cpython-311.pyc` is tracked in the fetched tree. No deletion was performed.
15. **Per-path visibility is not consumed by the inspected render/export path.** `DocPath.visible === false` produces `hiddenKeys` in `docToView`, but `hiddenKeys` has no consumer elsewhere in the fetched source. `docToView` retains the paths, and `Artboard.tsx`/`buildSvg` do not use that set. Layer-level `visible` is consumed, but source indicates that Hide Selection may not hide individual paths in the canvas or exports; this requires browser reproduction.
16. **Group isolation commit-back is incomplete for some edits.** `commitIsolatedDoc` iterates paths from the original document and copies only geometry/fill/stroke/strokeWidth/opacity for those original IDs. Newly inserted paths and some property changes can be omitted; this is a source finding, not a reproduced user-facing failure.
17. **Clipboard and repeat-transform behavior are subsets.** `copySelection` stores path `d`, layer color, and group data, not all per-path style fields. `transformAgain` repeats the last stored translation (or duplicates when none exists), not a general scale/rotate operation. Tests must cover these limitations.
18. **Numeric transforms use approximate bounds and baked geometry.** `PropertiesPanel` exposes X/Y/W/H and rotation, but `transformSel` uses `pathsBBox`, applies matrices directly to path `d`, and has no explicit skew/flip or persistent transform node. This reinforces the need for the Phase 1 transform model.
19. **Re-tracing does not preserve all document identity.** `docFromResult` preserves selected workspace/artboard fields but rebuilds path IDs and resets `groups`; stable IDs are therefore not a cross-retrace identity guarantee.

### Suspicions requiring reproduction or measurement

- A slow or failed worker request may leave a pending promise unresolved; rapid setting changes may allow stale trace results to overwrite newer state. No concurrency test was run.
- Full-document snapshot history and repeated `docToView`/anchor counting may cause high memory/CPU use on large traced documents.
- Smart snapping's nested scans may cause pointer-move jank on large documents.
- Anchor-only bounding boxes may produce visible alignment/background/selection errors on curves; the source defect is known, but user-facing impact is not runtime-reproduced.
- Large image decoding can allocate substantial memory before the later resize cap.
- Object URLs and worker resources may not be cleaned up on every unmount/error path.
- The `next lint` script may not match the locked Next major version; this is untested, not a confirmed failure.
- React SVG rendering may be substantially slower than raw DOM/viewBox-only benchmarks; no in-app benchmark was run.

### Explicitly untested areas

Live JavaScript loading and console; all interactive editing; tracing and WASM execution; transparent PNG alpha; SVG/EPS round trips; EPS rendering in Ghostscript or Adobe Illustrator; IndexedDB recovery and quota/corruption behavior; Chrome/Edge/Firefox/Safari; real or emulated touch/stylus; screen readers and contrast; all required mobile breakpoints; offline/PWA behavior; dependency vulnerabilities; deployment settings; and every benchmark. These are `NOT TESTED`, not assumed passes or failures.

## 10. Principal technical risks

| Risk | Evidence | Consequence | Required future treatment |
|---|---|---|---|
| Authoritative model incomplete | `doc.ts` flat/color-based model and shallow serialization | Advanced editing, reliable artboards, interchange, and migration cannot be built safely on assumptions | Phase 1 versioned scene graph, stable IDs, transforms, schema/migrations, command history |
| Snapshot history memory | `page.tsx` full clones, cap 500 | Large-document tab memory growth | Measure, then command/patch-based history with transaction boundaries |
| Geometry correctness | Anchor-only bboxes, first-subpath editing, approximate slicing | Incorrect selection/transform/export on curves or compound paths | Dedicated tested geometry engine and regression tolerances |
| Import security | No general SVG sanitizer/parser | Future import could execute or reference unsafe content | Isolated XML parsing/sanitization and compatibility reports before rendering |
| Large images/worker lifecycle | Decode before cap; no cancellation/progress | Memory spikes, hangs, stale results | Pixel budgets, worker cancellation/progress, request versioning |
| Export fidelity | Limited SVG/EPS/PNG exporters | Silent loss of appearance or unsupported content | Model-driven exporters with explicit compatibility reports; no silent rasterization |
| Accessibility/mobile | Modal/focus and gesture gaps; no runtime tests | Release-blocking usability/accessibility gaps | Dedicated mobile/a11y phase with real device/browser tests |
| Dependency/license health | Dual/LGPL/other license metadata and dormant cloud code | Legal/privacy/distribution risk | Inventory actual bundles and obtain approval before changes or external services |

## 11. Phase 0 conclusion

The strongest existing foundations are the dedicated VTracer/WASM worker, real SVG path generation and export code, stable path IDs in a `Doc` object, local IndexedDB persistence, original inline icons, English/Dari dictionaries, and a substantial set of editing/workspace source modules. These are source strengths, not verified runtime claims.

The most serious limitations are the incomplete authoritative scene graph, global snapshot history, limited artboard ownership, approximate/first-subpath geometry, lack of safe general import and schema migration, limited export fidelity, and absent runtime/mobile/accessibility evidence.

The recommended direction is an incremental, custom authoritative versioned document/editor engine compatible with the existing Next/React repository, retaining the VTracer/WASM/worker path and using renderers/exporters as derived adapters. `ARCHITECTURE.md` compares alternatives and marks the 5,000-path benchmark `NOT TESTED`. `PLAN.md` proposes sequential, approval-gated phases; no Phase 1 work has begun.

**Phase 0 deliverables are `AUDIT.md`, `FEATURES.md`, `ARCHITECTURE.md`, and `PLAN.md`. Stop here and wait for written approval before Phase 1.**
