# Vector Studio — Architecture (Phase 0, Master Prompt §4)

Date: 2027-01-01 · Baseline: `987a712` (Phase 1 delivered under the earlier approved plan).
This document formalizes the engine decision approved at Phase 0 (custom engine + Paper.js
geometry kernel) with fresh license verification and a reproducible benchmark. **No code or
dependencies are changed by this document.**

## 1. Requirements the engine must satisfy

- One authoritative document model (`Document → Artboards → Layers → Groups/Objects`) with
  stable IDs; canvas, panels, undo, and exporters derive from it (delivered Phase 1:
  `src/lib/doc.ts`).
- Editable Bézier paths whose anchors/handles are first-class (Phase 2), tested Boolean/
  construction geometry (Phase 3), appearance + text (Phases 4–5), interchange (Phase 6).
- Sharp rendering from 5% to 6400% zoom; usable with 5,000+ paths (Phase 8 budget).
- Exact-trace fidelity for the existing pipeline: VTracer output → editable paths → SVG/EPS/PNG
  export, with enclosed-hole transparency proven by tests.
- React UI (EN + Dari RTL), touch support, no server processing of artwork.

## 2. Candidates

### A. `@svgedit/svgcanvas` (7.5.0, MIT — verified on npm registry, Phase 0)

A complete SVG editor library: it owns an SVG DOM, object model, selection, node editing,
history, and extensions (historically including a Paper.js-based boolean extension).

- **Editing-model fit:** poor for this codebase. It would replace our Doc model, tracing
  producer, viewBox zoom, selection/lock/group system, and undo — i.e., rebuild Steps 1–3 and
  Phase 1 (123 passing browser checks) on foreign APIs for parts we already have.
- **Geometry correctness:** capable, but boolean quality would still ride on its Paper.js
  extension — the same kernel as option C, with an extra abstraction layer to debug through.
- **Import/export fidelity:** SVG-centric by design; EPS/PDF/stock preflight would still be
  custom work on top.
- **Rendering/performance:** SVG DOM like ours; desktop-first heritage — pinch/touch and our
  44 px-target mobile layout would need adaptation. Not benchmarked here (not installed;
  installing candidates for a bake-off is a dependency change reserved for an approved spike).
- **Accessibility/testability:** imperative API fights React re-renders; our current
  declarative Doc→view derivation is directly unit/browser-testable (proven by the suites).
- **Migration cost/risk:** highest. **License:** MIT, actively maintained (7.5.0, Dec 2026).
- **Verdict:** viable fallback if the custom engine ever stalls; **not recommended** now.

### B. Custom engine (current) + C. Paper.js geometry kernel — recommended

What shipped: React shell + immutable stable-ID Doc + derived inline-SVG canvas + Doc-snapshot
undo (cap 500) + IndexedDB autosave. Paper.js (0.17.1, MIT, maintained) would be added
**headless, in a Web Worker**, purely as a geometry kernel: booleans (unite/subtract/
intersect/exclude/divide/trim), intersections, simplify, split-at-point — converting to/from
our normalized absolute path `d` strings. Commits land as normal Doc snapshots (undoable).

- **Editing-model fit:** direct. The Doc already separates model from rendering; anchor
  editing (Phase 2) extends `DocPath` with handle data behind the same boundary.
- **Geometry correctness:** Paper.js is battle-tested for exactly the Pathfinder set; our own
  knife slicer (engine-tested) stays for stroke-slicing. Fallback if Paper.js fails on a
  traced-path case: martinez-polygon-clipping 0.9.1 (MIT) for polygon booleans, per Phase 0.
- **Import/export fidelity:** exporters already consume the model (`src/lib/svg.ts`,
  `src/lib/eps.ts`); Phase 6 adds SVG import to the same Doc and PDF export from it.
- **Rendering/performance:** see benchmark §4. SVG-DOM handles 5,000 paths for pan/zoom;
  React re-render cost is the known ceiling (mitigations in Phase 8: memoization, viewport
  culling, worker geometry).
- **Accessibility/testability:** every control is a React button/menu with accessible names,
  driven end-to-end by the two headless suites; geometry ops will be pure functions with
  unit/property tests (Master §5).
- **Migration cost/risk:** lowest — incremental, each phase behind the existing suites.
  **License:** MIT (Paper.js), verified; package is ~9.4 MB unpacked, but only the geometry
  modules ship, lazy-loaded in the worker.

### D. Fabric.js (7.4.0, MIT) — rejected

Canvas2D rendering fights the sharp-at-6400%-zoom requirement and traced-path fidelity;
no boolean ops. Not a fit as core (Phase 0 verdict, unchanged).

## 3. Comparison summary

| Axis | A. svgcanvas | B. Custom (current) | C. Paper.js kernel |
|---|---|---|---|
| Editing-model fit | Poor (replaces Doc/UI) | **Proven in production** | N/A (geometry only) |
| Path geometry correctness | Via Paper ext. | Knife proven; booleans = C | **Native Pathfinder set** |
| Import/export fidelity | SVG-first; EPS/PDF custom anyway | **Existing SVG/EPS proven** | None (not its job) |
| Rendering / 5k paths | NOT TESTED (not installed) | Benchmarked §4 (raw DOM) | Worker, off main thread |
| Accessibility / testability | Imperative, harder | **Suites drive real UI** | Pure functions → unit tests |
| Migration cost / risk | High (rewrite) | **Low (incremental)** | Low (additive, Phase 3) |
| License / health | MIT, maintained | Own code | MIT, maintained (0.17.1) |

## 4. Benchmark — 5,000-path document (run 2027-01-01, this sandbox)

**Method.** Test-only script (not app code, not committed as product code): generates a
deterministic 5,000-path SVG fixture (mulberry32 PRNG, seed 1234567; closed cubic blobs
6–10 anchors each, resembling VTracer output; 1.8 MB markup; 8 `data-layer` groups) and
injects it into a bare `<svg>` in headless Chromium. Each measurement forces a layout flush
(`getBBox()`) inside the timed region; 5–15 reps, median reported.

**Environment.** HeadlessChrome **158.0.8127.0** (via `@sparticuz/chromium`), sandbox VM
CPU (unknown vs. user hardware), software rasterization (no GPU), viewport 1440×900.

| Operation | Median | Min–max |
|---|---|---|
| Inject 5,000 paths (`innerHTML`) + layout | **31.9 ms** | 31.0–62.1 |
| Pan (viewBox shift, per step) | **0.1 ms** | 0–3.8 |
| Zoom (viewBox scale, per step) | **0.3 ms** | 0–1.8 |
| `getBBox()` scan over all 5,000 paths | **8.2 ms** | 7.7–12.6 |
| JS heap after injection | 17 MB | — |

**Reading.** Raw SVG-DOM pan/zoom over 5,000 paths is effectively free (GPU-composited
viewBox changes); one-time injection is ~32 ms. This supports keeping the inline-SVG strategy.

**Limitations (read before quoting).**
1. This measures **raw DOM**, not our React toolbar/canvas: in the app, pan/zoom mutate
   React state and re-render the SVG tree, which costs more. The app's actual 5k-path
   interaction cost is **NOT TESTED** (SVG import doesn't exist yet, so a traced 5k doc
   can't be loaded into the editor today — Phase 8 must benchmark in-app).
2. Headless software raster has no frame-presentation timing; numbers are JS/layout-side.
3. Sandbox CPU is not representative of user devices.
4. Candidates A and C were **not** benchmarked (not installed; no dependency changes in
   Phase 0). Their relative performance is therefore **NOT TESTED**, per Master §4.

## 5. Recommendation

**Adopt B + C**: continue the custom engine; add Paper.js as a worker-resident geometry
kernel in Phase 3 behind a small adapter module (`src/lib/geometry/`), with engine tests
for every operation (Master acceptance #3) and martinez-polygon-clipping (MIT) as the
documented fallback for polygon booleans Paper.js handles poorly. Revisit only if Phase 2/3
evidence contradicts this (e.g., Paper.js boolean failures on traced paths that the fallback
can't absorb, or in-app 5k-path measurements breaching the Phase 8 budget).

## 6. Supporting decisions carried into this architecture

- **Text outlines (Phase 5):** opentype.js 2.0.2 (MIT) for Latin; Arabic shaping needs
  HarfBuzz WASM — **DEC-2 license verification gate** before adoption.
- **PDF (Phase 6):** export via svg2pdf.js 2.10.0 + jspdf 4.2.1 (MIT) or pdf-lib 1.17.1 (MIT,
  stale upstream — prefer svg2pdf); import via pdf.js (Apache-2.0, version to verify at
  install). Never claim native `.ai`.
- **EPS import (Phase 6):** own PS-subset parser recommended; Ghostscript is AGPL —
  **DEC-1 gate**, default remains *avoid*.
- **Undo memory bound:** Phase 2 should measure snapshot memory on large docs and, if needed,
  move to command-based undo with coalescing (Master §5) before anchor editing multiplies
  edit frequency.
