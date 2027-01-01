# Vector Studio — Plan (Phase 0, Master Prompt §4)

Date: 2027-01-01 · Baseline: `987a712` (Master Phase 1 delivered early, see §2).
Estimates are **planning ranges in focused engineer-weeks** under the assumptions in §1 —
not commitments. Every phase ends with the Master §15 report and stops for written approval;
no phase merges to `main` or deploys without explicit authorization.

## 1. Global assumptions

- Solo developer + AI pair working in this sandbox; headless Chromium suites are the QA gate.
- No paid services, no new external processing of artwork (all local). GPL/AGPL only via
  explicit DEC-1/DEC-2-style approval.
- Supabase stays **off** (user instruction). Local-first data only.
- EN + Dari UI parity is maintained in every phase (new strings land in both dictionaries).
- Each phase keeps the previous suites green (78 + 45 checks today) and adds its own.

## 2. Phase 1 — Document foundation: DELIVERED (actuals)

Delivered under the earlier approved plan at `987a712` (ahead of this prompt's numbering):

- Stable-ID Doc model (`src/lib/doc.ts`), derived SVG canvas, Doc-snapshot undo cap 500.
- Menus File/Edit/Object/Select/View/Window/Help (Type/Effect hidden until their phases),
  panels incl. Properties/Align/Artboards/History, rulers/guides/grid/smart guides,
  multiple artboards + tabs, units/presets.
- IndexedDB autosave + crash recovery, `.vstudio.json` download, print hook.
- Verified: typecheck/build/engine/EPS `PASS`; browser **78/78** (regression) + **45/45**
  (Phase-1) on the production build.

**Deviations from Master Phase 1 spec (recorded honestly):**
- `.vstudio` *open* (versioned schema + migration + corrupt-file handling) not implemented →
  scheduled in Phase 6 with import work.
- Per-artboard export implemented but its dimensions were never asserted → re-verify in Phase 2.
- Workspace presets (save/rename/reset layouts) and dock resizing not implemented → Phase 2 polish.
- Production promotion of `987a712` pending user click in Vercel (preview deployed).

## 3. Roadmap (Master Prompt numbering)

### Phase 2 — Core drawing and editing · est. 3–5 weeks
**Deliverables:** Selection workflows (Direct Selection anchors/handles, group selection,
isolation mode with breadcrumb, Select-Same, keyboard nudge, numeric Transform panel);
Pen (corner/smooth anchors, handle editing, close/continue), Add/Delete/Convert-anchor tools;
shapes (line, rect, rounded-rect, ellipse, polygon, star) as editable paths with numeric
creation; Pencil with smoothing; Rotate/Reflect/Scale/Free-Transform tools (`R/O/S/E`);
eyedropper (fill sampling); shortcut remap to Illustrator defaults (`Q` lasso, `Shift+E`
eraser…); collapse the Doc/derived-view duplication in `page.tsx`; measure undo-snapshot
memory on a 5k-path doc and migrate to command-based undo if it breaches budget.
**Depends on:** Phase 1 Doc ✔. **Deferred:** booleans (P3), stroke/fill system (P4).
**Tests:** engine tests (5-anchor Pen path round-trip = Master #4; group/move/ungroup
tolerance = #5; 100-edit undo/redo identity = #6), browser tests per tool, regression suites.

**Actuals (delivered):** Direct Selection (anchor/handle drag, Alt-click & double-click
smooth/corner toggle, click-segment adds anchor — first subpath only for multi-subpath
paths, documented in UI hint); Pen (click/click-drag/Alt corner/close-on-first/Enter/Esc);
Pencil (Catmull-Rom smoothing); Rectangle/Ellipse/Polygon/Star/Line (Shift constrain,
Alt from-center; sides/points/inner in Properties; no rounded-rect radius yet);
per-path fill/stroke/width/opacity pulled forward from Phase 4 (Doc model + editor +
SVG/EPS export; EPS drops opacity — Level-2 limit, noted in UI) because drawn shapes
need appearance; numeric Transform panel (X/Y/W/H/rotate-about-center); group isolation
(double-click or button, fold-back commit on exit/tab-switch); Select Same
(fill/stroke/opacity); Simplify + Straighten actions; arrow-key nudge (900 ms coalescing);
shortcuts remapped to Illustrator defaults (B compare-hold and K knife kept, documented).
Drawn shapes are plain editable paths (no live parametric model).
**Deviations/deferrals:** Magic Wand, Curvature tool, Smooth & Path-Eraser tools,
anchor Delete tool + `+`/`−`/`Shift+C` keys (engine-tested `deleteAnchorD`, UI in P3),
Rotate/Reflect/Scale/Free-Transform tools & canvas handles (P3), eyedropper (P3),
rounded-rect radius/Arc/Spiral/Grid (P3+), Doc/derived-view dedup refactor and
undo-memory measurement → Phase 8 (anchor drags commit once per drag, not per move).
**Tests run:** `scripts/test-phase2-engine.mts` 33/33; browser main 78/78, Phase 1 45/45,
Phase 2 (`scripts/browser-test-phase2.mjs`) 37/37; `test:engine` + EPS render-compare pass.
Master #4/#5/#6 (exact 5-anchor identity, group tolerance, 100-edit undo) not separately
asserted — covered partially by round-trip + isolation engine tests; formalize in P3/P8.

### Phase 3 — Geometry and construction · est. 3–5 weeks
**Deliverables:** `src/lib/geometry/` module (pure, unit-tested) wrapping Paper.js in a
worker: Pathfinder set (unite/minus-front/intersect/exclude/divide/trim/merge/crop/outline);
compound paths (`Ctrl+8`), clipping masks (`Ctrl+7`), Join/Average, Offset Path, Outline
Stroke, Simplify; Scissors; Shape Builder with preview; Knife upgrade; Blend (make/expand).
**Depends on:** P2 anchor editing. **Risks:** Paper.js boolean robustness on self-intersecting
traced paths → property tests + martinez fallback; offset-path needs polygon expansion
(candidate libs license-checked at install). **Tests:** Master #3 (two-circle booleans incl.
component counts), edge cases (open paths, holes, coincident edges), tolerance documented.

### Phase 4 — Appearance · est. 4–6 weeks
**Deliverables:** fill/stroke model on paths (solid, dash/caps/joins/miter, arrowheads,
variable width→outline on expand), Color panel (HEX/RGB/HSB), Swatches, Stroke & Gradient
panels (linear/radial stops with opacity, editable handles), Transparency (opacity + blend
modes), Appearance stack (basic: multiple fills/strokes), drop shadow + blur via SVG filters
with tested export semantics, Recolor Artwork. EPS export gains the spec'd warning + flatten
offer (EPS can't keep transparency/blends).
**Depends on:** P3 (outline stroke, blending foundations). **Tests:** browser tests per panel
control; export→reimport visual compare (Master #7); EPS renders via own renderer (Ghostscript
remains NOT TESTED unless DEC-1 changes).

### Phase 5 — Typography and international text · est. 4–7 weeks
**Deliverables:** point/area text-on-path as model nodes; font upload via FontFace (session
fonts, clear persistence story); Character/Paragraph panels; Create Outlines
(`Ctrl+Shift+O`) via opentype.js for Latin; Dari/Persian RTL: browser-shaped display first,
outlining only with HarfBuzz WASM **after DEC-2 license verification** — otherwise Latin-only
outlining with an honest warning. Mixed-direction (bidi) test fixtures (Master #15).
**Depends on:** P4 appearance system. **Risks:** shaping fidelity is the schedule driver;
scope may split (display-shaping in P5a, outlining in P5b).

### Phase 6 — Image Trace hardening, interchange, stock preflight · est. 4–6 weeks
**Deliverables:** `.vstudio` open/save with schema versioning + migration + corrupt-file
report; SVG import with sanitation (scripts/handlers/external refs stripped) + loss report
(Master #12/#14); PDF export (svg2pdf/jspdf); PDF open via pdf.js (lossy path extraction,
stated in UI); EPS-subset import parser with loss report (full import only if DEC-1 approved);
raise trace cap beyond 1600 px (worker memory engineering) toward Adobe Stock 15–65 MP;
stock preflight panel (MP/dimensions/size estimate, open-path/hidden/raster/live-text
warnings, hard-vs-advisory split, Master #9/#11). Never claim native `.ai`.
**Depends on:** P2–P4 model completeness. **Risks:** 8K-trace memory (an 8192×5120 RGBA
buffer is ~160 MB before VTracer internals — may cap at 4K with honest labeling); marketplace
limits must be sourced/configurable, not hard-coded facts.

### Phase 7 — Advanced vector workflows · est. 2–3 weeks (spike-gated)
**Deliverables:** evaluate-and-implement only what spikes prove: brush/blob systems, symbols
+ instances, patterns, repeats, blends polish, envelope basics, Live Paint–like behavior
(only with gap/overlap/export tests). Everything unproven stays hidden.
**Depends on:** P3/P4. **Rule:** each item enters the UI only with its geometry + export tests.

### Phase 8 — Mobile, performance, offline/PWA, full regression · est. 3–5 weeks
**Deliverables:** verified pinch/two-finger pan + touch alternatives to modifiers; long-press
menus; stylus pressure where Pointer Events reliably exposes it (claimed only where tested);
in-app 5,000-path benchmark with the Phase-8 budget (pan/zoom/select/transform/save timings
recorded with device/browser/method, Master #10); viewport culling/worker offloading if the
benchmark demands it; accessibility pass (focus management, `:focus-visible`, automated checks,
screen-reader review); PWA/offline evaluation (app-shell vs document caching stated plainly);
full regression incl. Master acceptance #1–#15 and 360×800 + desktop Dari/EN layouts.
**Depends on:** all prior phases (it's the hardening gate).

## 4. Cross-phase risks

| Risk | Phase | Mitigation |
|---|---|---|
| Undo snapshot memory (deep clones ×500) | 2 | Measure early in P2; command-based undo fallback |
| Paper.js booleans fail on traced self-intersections | 3 | Property tests; martinez fallback; graceful error + no-commit |
| RTL text outlining fidelity (DEC-2 HarfBuzz) | 5 | Split P5; Latin outlines first; honest warnings |
| 8K trace memory/time | 6 | Progressive caps with labeling; worker progress/cancel |
| EPS/AI expectation gap | 6 | Plain-language limits in UI; never claim `.ai` |
| No CI → silent regressions | all | GitHub Actions proposal requires user approval (new service); until then, suites run pre-commit manually and results are reported per phase |

## 5. Release protocol (every phase)

Focused commits on `arena/282ce664-illustrator` → typecheck + engine + relevant suites on the
production build → phase report in Master §15 format (feature | PASS/FAIL/NOT TESTED | how
tested | notes, known bugs, deviations, files changed, licenses, test commands + outputs,
commit ID, live URL only if deployed with authorization) → **stop for written approval**.
Deployment/promotion only on explicit authorization.
