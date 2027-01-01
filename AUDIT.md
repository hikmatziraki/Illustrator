# Vector Studio — Audit (Phase 0, Master Prompt §4)

Date: 2027-01-01 · Repository: `hikmatziraki/Illustrator` · Branch: `arena/282ce664-illustrator` (PR #1 open)
Audited HEAD: `987a712` ("Phase 1 (Workspace)…"). Production at `vector-studio-beta.vercel.app`
still serves Step 3 (`19a73ff`); the Phase 1 preview deployment exists but has **not** been
promoted to production (user action in the Vercel dashboard).

**Inspection scope (honest limits).** Inspected this session: full source tree, `package.json`
and installed `node_modules` license fields, scripts, docs, git history. Executed locally on the
production build of HEAD: TypeScript check, production build, engine suite, EPS comparator,
78-check browser suite, 45-check Phase-1 browser suite, 5,000-path benchmark (see `ARCHITECTURE.md`).
**Not inspected:** the live site (sandbox egress to `vercel.app` is blocked), Adobe Illustrator
itself, Safari/Firefox, real touch/stylus hardware, screen readers. Results below are from the
local production build of the same commit that was pushed.

---

## 1. Repository structure and actual stack

| Area | Reality |
|---|---|
| Framework | Next.js 16.5.3 (App Router, static export of `/`), React 19.3.1, TypeScript 5.9 |
| Styling | Tailwind CSS 4.3.5 (`@tailwindcss/postcss`), custom CSS tokens in `app/globals.css` |
| App code | `app/page.tsx` (1,362 lines — main editor component), `app/layout.tsx`, `app/globals.css` |
| Components | `src/components/Artboard.tsx` (791 — canvas, pointer tools, rulers/guides/grid), `chrome.tsx` (398 — TopBar menus/Toolbar/StatusBar/modals), `panels.tsx` (432 — Trace/Layers/Export + Phase-1 panels), `icons.tsx` (158 — original inline SVG icons) |
| Libraries (own code) | `src/lib/doc.ts` (546 — stable-ID document model + ops), `src/lib/svg.ts` (724 — SVG build, punch holes, knife slicer, bboxes), `src/lib/eps.ts` (75 — PostScript Level-2 writer), `src/lib/idb.ts` (111 — IndexedDB autosave), `src/lib/i18n.ts` (168 — EN + Dari dictionaries), `src/lib/presets.ts` (96 — trace presets), `src/lib/types.ts`, `src/lib/supabase.ts` (client factory, **unused in UI**), `src/lib/vtracer/` (vendored WASM glue) |
| Worker | `src/worker/trace.worker.ts` (169) — VTracer WASM tracing + background removal, 1600 px long-side cap |
| Vendored binaries | `public/vtracer_wasm_bg.wasm`; `public/selfie/` — MediaPipe selfie-segmentation JS/WASM + `.tflite` models (self-hosted, no CDN) |
| Tests | `scripts/test-engine.mts` (256), `scripts/render-eps.py` (251), `scripts/browser-test.mjs` (1,094 — 78 checks), `scripts/browser-test-phase1.mjs` (281 — 45 checks) |
| CI | **None.** No `.github/workflows`. Tests are run manually in this sandbox. |
| Deployment | Vercel project `vector-studio`; GitHub integration auto-builds a preview per branch push; production promotion is manual. No `vercel.json`. |

## 2. Existing product flows and features (with evidence)

Evidence key: **E** = engine suite, **C** = EPS comparator, **B78** = 78-check browser suite,
**B45** = 45-check Phase-1 suite, all re-run this session on the production build of `987a712`
except where marked historical.

| Capability | Evidence | Status |
|---|---|---|
| Image trace (VTracer WASM in worker), presets: silhouette/logo/illustration/photo, detail/smoothness/speckle/threshold/colors | B78, E | Working |
| Edge-connected background removal; enclosed white holes preserved (`keepWhite`) | B78 (gap PNG/SVG/EPS alpha proofs), E (`gap-bw`, `gap-color`, `gap-keepwhite`), C | Working |
| AI background removal (MediaPipe selfie segmentation, self-hosted) | B78 (corner alpha 0, face opaque) | Working |
| Transparent SVG/EPS/PNG export; checkerboard preview | B78, C | Working |
| EPS: PS Level-2 subset, RGB fills, `%%BoundingBox` at artboard size | C (mean abs diff ≤ 0.110); historical Ghostscript 10.8.1 WASM render in Steps 1–2 (not re-run this session) | Working within subset |
| Selection (click/shift/box/lasso), move, recolor, group/ungroup, separate-objects, knife slicing, eraser punch-through | B78, E (knife rect area exactly 10000; circle ≈3923.9) | Working |
| Layers: rename/lock/reorder/recolor/show-hide | B78 (fixes from Step 3 retained) | Working |
| Per-part ZIP (one SVG+EPS per path), full ZIP | B78 | Working |
| Adobe Stock–oriented preset (transparent, named layers present) | Partial: preset exists; 15–65 MP export **not possible** at current 1600 px trace cap | **Partial** (see §9) |
| English + Dari (RTL) UI | B78 (RTL layout checks) | Working |
| Doc model: artboards→layers→paths with stable IDs; immutable updates | B45 + code (`src/lib/doc.ts`) | Working |
| Menus File/Edit/Object/Select/View/Window/Help; dock panels incl. Properties/Align/Artboards/History | B45 | Working |
| Rulers, drag-created guides (move, dbl-click delete), grid, snap toggles, smart-guide snapping code | B45 (rulers/guides/grid verified; smart-snap during drag **not** asserted) | Working / Partial-verified |
| Multiple artboards + document tabs; units; presets | B45 (label + panel flow) | Working |
| IndexedDB autosave + crash recovery (docs, files, settings); `Ctrl+S` | B45 (reload-restore proof) | Working |
| Undo/redo cap 500 + History jump; clipboard; lock/hide; arrange; align/distribute; duplicate/transform-again | B45 (rename undo/redo round-trip; menu presence) | Working; depth not stress-tested |
| New blank doc, Save As `.vstudio.json`, Revert, Print | Implemented; **not exercised by any suite** | Unverified |
| Per-artboard export sizing (`buildFor` with active artboard) | Implemented; suite did not assert exported dimensions with 2 artboards | Unverified |
| Supabase auth/cloud save | Client factory in `src/lib/supabase.ts`; env unset → `null`; `AuthModal`/`HistoryModal` components exist in `chrome.tsx` but are **not mounted** anywhere (grep: no usage in `app/page.tsx`); migration SQL written in Step 1, never applied | **Off by user instruction**; dead UI code remains |
| Subscriptions/accounts | None | — |

## 3. Tests: commands and actual results (this session, HEAD `987a712`)

| Command | Result |
|---|---|
| `npm run typecheck` | Pass (no errors) |
| `npm run build` | Pass (Next.js production build, worker + WASM emitted) |
| `npm run test:engine` | **All engine checks passed** (silhouette, logo, illustration, photo, alpha-bg, gap-bw/color/keepwhite, translate, knife-rect/circle/u/miss) |
| `python3 scripts/render-eps.py` | All OK; mean abs diffs 0.000–0.110; gap/torso pixel checks pass in EPS and SVG. Renderer is the project's own PS-subset renderer, **not** Ghostscript (unavailable in sandbox) |
| `node scripts/browser-test.mjs` (prod build, headless Chromium) | **78/78 PASS**, exit 0 (`run-phase1-3.log`) |
| `node scripts/browser-test-phase1.mjs` | **45/45 PASS**, exit 0 (`phase1-run5.log`) |
| 5,000-path benchmark | Ran; method + numbers in `ARCHITECTURE.md` §4 |

Historical (prior sessions, not re-run here): Ghostscript 10.8.1 **WASM** (test-only, never
bundled) rendered the four EPS fixtures matching SVG (mean abs diff ≤ 0.43, Steps 1–2).

## 4. Bugs and gaps

### Confirmed (observed in code or tests)
1. **Dead code:** `AuthModal`/`HistoryModal` in `chrome.tsx` are never mounted; `src/lib/supabase.ts`
   ships in the bundle graph only if imported — it is imported by `chrome.tsx` types. Harmless but
   misleading; remove or gate when Supabase is revisited. (Supabase itself stays off.)
2. **No CI:** nothing runs typecheck/tests on push. Regressions depend on manual suite runs.
3. **Trace-space cap:** worker downscales to 1600 px long side. Adobe Stock 15–65 MP export is
   impossible until this is raised (memory/time engineering, Phase 6).
4. **No SVG/PDF/EPS import; no `.vstudio` open:** only raster place (PNG/JPG/WebP `accept` list)
   + IDB restore + `.vstudio.json` *download* (no re-open). Workflows needing interchange don't exist yet.
5. **EPS writer limits:** flat RGB fills only — no strokes, transparency, blends, gradients, fonts,
   or raster images. Correct for traced flat art; anything else would be silently dropped if the
   model grows those features (Phase 4 must gate or flatten with warnings).
6. **Untested surface (implemented but never machine-verified):** pinch/two-finger gestures,
   blank-doc flow, Save As download, Print, per-artboard export dimensions, smart-guide snap
   during drags, undo depth beyond a few steps, Safari/Firefox, real touch/stylus.

### Suspected (needs measurement, not yet proven)
1. **History memory:** undo stores full `structuredClone` snapshots of the Doc (cap 500).
   A 7,000-path traced doc cloned 500× could reach hundreds of MB — tab OOM risk on long
   sessions with big artwork. No structural sharing exists in practice yet.
2. **Drag-time snapping cost:** smart-guide/point-snap scans up to 8,000 anchors per pointer-move
   on large docs; jank is plausible on low-end devices.
3. **Modal accessibility:** `Modal` in `chrome.tsx` has no focus trap/restoration (inspected code);
   keyboard users can tab behind dialogs. Global `:focus-visible` styles are not defined in
   `globals.css` (grep: none) — focus indication relies on defaults.
4. **React render cost at 5k+ paths:** the benchmark (§4 of `ARCHITECTURE.md`) measures raw DOM,
   not React re-renders; in-app pan/zoom re-renders the SVG tree via React state, which will cost
   more than the benchmark's viewBox-only updates.

### Not tested at all
Adobe Illustrator 10 opening our EPS; live Supabase (off); cross-browser rendering; screen readers;
print output; offline/PWA behavior (no service worker exists).

## 5. Persistence and recovery

- **IndexedDB** (`vector-studio`, v1): stores `docs` (serialized Doc JSON + file name), `files`
  (original `File` blobs), `meta` (trace settings). Autosave debounced 800 ms after any items
  change; on load, docs are restored and shown as recovered (toast). Failures (private mode,
  quota) are swallowed — editor keeps working in memory. **There is no quota-exceeded UX**
  (no message, no export prompt) — suspected gap.
- **localStorage:** `vs-theme`, `vs-lang` only.
- **No cloud backup, no account.** Refresh/crash recovery verified (B45 reload proof).
- `.vstudio.json` Save As downloads the serialized Doc; re-opening it is **not** implemented
  (File › Open accepts images only), so it is currently a one-way backup.

## 6. Import / export behavior and known losses

| Direction | Behavior | Losses / limits |
|---|---|---|
| Import | PNG/JPEG/WebP via file picker, drag-drop, paste (images). Traced in worker at ≤1600 px. | Alpha handled (edge-connected bg removal); no SVG/PDF/EPS/AI import; no loss report needed today because no structured source exists |
| Export SVG | Structured: named layer groups, path fills, transparent by default-filter with toggle; per-artboard when >1 artboard (active only) | No strokes/gradients/text exist in model yet; nothing to lose today |
| Export EPS | PS Level 2, RGB, BoundingBox at artboard long side | Transparency/blends **cannot** be represented — current traced art is flat so no warning fires; Phase 4 must warn+flatten per spec |
| Export PNG | Rasterized from generated SVG at artboard size (up to 8K setting) | Raster by definition; labeled as PNG download |
| Export ZIP / parts ZIP | Per-document and per-path SVG+EPS | — |
| PDF / `.ai` | **Neither exists.** Never claim `.ai` export (standing rule). | Planned Phase 6 (PDF via svg2pdf.js/pdf-lib) |

## 7. Accessibility, responsive, security, performance (observations)

- **Accessibility:** controls carry `aria-label`/`aria-pressed`/`role` broadly (inspected);
  status dot is paired with text; selection has non-color cues (toolbar + counts). Gaps: dialog
  focus management and `:focus-visible` styling (§4 suspected #3). No automated a11y checks exist.
- **Responsive:** 360 px layout verified (no horizontal scroll, ≥44 px targets, bottom-sheet
  panels — B78 mobile section). Desktop/tablet/phone are distinct layouts via CSS, not scaling.
- **Security:** all processing is local (no uploads). Export file names pass through
  `sanitizeName` (strips non-word chars). No `dangerouslySetInnerHTML` of user content except
  our own generated print SVG. SVG *import* doesn't exist, so no sanitation surface yet —
  Phase 6 must add script/event-handler stripping + tests (Master acceptance #12).
- **Performance:** tracing in worker (1600 px cap). Canvas is inline SVG; hit-testing uses a
  precomputed bbox/anchor cache. Outline view caps drawn anchors at 15,000. Benchmark in
  `ARCHITECTURE.md` §4.

## 8. Code quality / architectural weaknesses (file-tied)

1. `app/page.tsx` (1,362 lines) is a god-component: queue, tracing orchestration, history,
   clipboard, exports, keyboard map, and all layout JSX in one component. Testable seams are
   limited; every feature change risks unrelated regressions (mitigated only by the two suites).
2. `src/components/Artboard.tsx` (791) mixes view math, pointer state machines (pan/pinch/box/
   lasso/knife/move/guide/artboard), snapping, and rendering. The snapping math added in Phase 1
   is the densest part and the least tested.
3. Derived-view duplication: `alignedMetaOf` (in `page.tsx`) re-derives path metadata alongside
   the Doc; two sources of truth (Doc + derived `result`) must stay in sync via `withDoc`.
   Works today; Phase 2 anchor editing should collapse this before handles arrive.
4. Undo snapshots are deep clones (no structural sharing) — see §4 suspected #1.
5. `src/lib/svg.ts` (724) blends export building, geometry (knife), bbox/anchor parsing, and
   background detection. Geometry needs its own module before Phase 3 booleans (Master §5).
6. No lint/format gate in CI (no CI at all); `npm run lint` exists but is not enforced anywhere.

## 9. Dependencies and licenses (verified from installed packages this session)

| Package | Version | License | Notes |
|---|---|---|---|
| next | 16.5.3 | MIT | framework |
| react / react-dom | 19.3.1 | MIT | |
| @supabase/supabase-js | 2.121.0 | MIT | **unused at runtime** (env-gated null); candidate for removal |
| jszip | 3.10.2 | MIT **OR** GPL-3.0-or-later | We use it under the MIT option only; license file in package states the dual terms |
| @mediapipe/selfie_segmentation | 0.1.1675465747 | Apache-2.0 | JS/WASM self-hosted in `public/selfie/` |
| MediaPipe selfie models (`.tflite`) | — | Apache-2.0 (package) | No separate model license file vendored; package license is Apache-2.0. **Flag:** confirm model-card terms before any redistribution change |
| VTracer (vendored WASM + patched glue) | 1.1.0 | MIT **or** Apache-2.0 | Upstream `@visioncortex/vtracer`; loader patched for browser (see `scripts/fetch-vtracer.mjs`) |
| Dev only: typescript, tailwindcss, postcss, tsx, @types/* | — | MIT | not shipped |

Uncertain-license flags: JSZip dual-license (MIT option is fine, keep documentation);
MediaPipe model terms (verify at next touch). **No GPL/AGPL dependencies are bundled.**
Candidate future deps (not installed): Paper.js 0.17.1 MIT, opentype.js 2.0.2 MIT,
svg2pdf.js 2.10.0 MIT, pdf.js Apache-2.0 — all verified on the npm registry in Phase 0;
licenses must be re-verified at install time.

## 10. What was not inspected

Live production site (egress blocked); Adobe Illustrator 10; real browsers/devices beyond
headless Chromium 158; the `main` branch divergence (PR #1 not merged — production promotion
pending); Vercel project settings beyond deployment check status via GitHub.
