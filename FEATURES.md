# Vector Studio — Illustrator-parity plan (Phase 0)

Baseline: commit `987a712` (Master Phase 1 delivered), live production still
Step 3 (`19a73ff`) pending promotion of the Phase 1 preview.
Companion docs: `AUDIT.md` (evidence), `ARCHITECTURE.md` (engine decision +
benchmark), `PLAN.md` (phase roadmap under the Master Prompt numbering).
Phase numbers below follow the Master Prompt (Phase 1 = document foundation,
delivered; Phase 2 = core drawing/editing, next). Statuses were remapped from
the original Phase-0 marks to current HEAD evidence on 2027-01-01.
Tracing, transparent SVG/EPS/PNG export, parts editing, EN + Dari (RTL) UI exist.
Supabase stays **off/deferred** — not touched by this plan.

Rules honored throughout: no fake/dead controls (unfinished stays hidden),
PASS only when a test actually ran, browser impossibilities stated plainly,
original code/icons/name, licenses checked before use, GPL/AGPL only with
explicit user approval.

## Status legend

| Mark | Meaning |
|---|---|
| **Existing — verified** | Works today and covered by an executed test (78-check suite, 45-check Phase-1 suite, engine suite, or EPS comparator) |
| **Existing — unverified** | Implemented and reachable, but no executed test asserts it yet |
| **Phase N** | Planned for Master Prompt Phase N (see `PLAN.md`) |
| **Partial — explanation** | Exists but limited; limitation + feasible alternative in Notes |
| **Not possible in this browser context — explanation** | Hard browser/platform limit, reason given |
| **Out of scope — reason** | Deliberately not planned (proprietary dependency, license gate, or product choice) |

---

## 1. Engine comparison and recommendation

| | **A. @svgedit/svgcanvas** | **B. Custom engine + Paper.js kernel (recommended)** | C. Fabric.js |
|---|---|---|---|
| License | MIT ✅ (verified) | MIT ✅ (verified) | MIT ✅ (verified) |
| Version / maintenance | 7.5.0, published Dec 2026 — maintained | paper 0.17.1, Dec 2026 — maintained | 7.4.0, Dec 2026 |
| Package size | 6.2 MB unpacked, monolithic editor | paper 9.4 MB unpacked package; ship only geometry dist files | large, canvas runtime |
| What it gives us | Full editor: selection, node tool, shapes, history, zoom/pan, extensions | We keep our proven canvas/selection/undo/export; Paper.js supplies boolean ops, intersections, simplify, path splitting | Object model + transform controls on Canvas2D |
| Fit with current app | **Poor**: it owns the SVG DOM and object model. Our tracing pipeline, viewBox-zoom, traced-layer model, group/lock/selection system (Steps 1–3, 78 tests) would have to be rebuilt on its APIs — highest regression risk | **Direct**: current architecture already is a custom SVG-DOM editor; Paper.js is used headless (geometry only, no DOM) for Pathfinder/Shape Builder in a worker | Canvas rendering fights the "sharp at 6400% zoom" requirement; compound traced paths lose fidelity as canvas objects; no boolean ops |
| Boolean/path ops | Historically provided via its Paper.js extension — we'd still depend on Paper.js | Paper.js native: unite, subtract, intersect, exclude, divide, trim… | None |
| React integration | Imperative, fights React re-renders | Already React; Paper called as pure functions | Imperative canvas |
| Mobile/touch | Desktop-first heritage; pinch would need work | Our pinch code exists (Phase 6 verifies/fixes) | Touch okay |
| Verdict | Viable fallback; not recommended — pays full rewrite cost for parts we already have | **Recommended** | Not recommended as core |

**Recommendation: Option B.** Continue the custom engine; add **Paper.js (MIT)**
as a geometry kernel (booleans, intersections, simplify, stroke outline helpers)
running in a Web Worker, converting to/from our normalized path `d` strings.
Fallback candidates if Paper.js struggles on a case (Phase 3 research; formalized in `ARCHITECTURE.md`):
martinez-polygon-clipping 0.9.1 (MIT ✅) for robust polygon booleans.
Type outlines: opentype.js 2.0.2 (MIT ✅, Phase 5). PDF export: svg2pdf.js 2.10.0 +
jspdf 4.2.1 (MIT ✅) or pdf-lib 1.17.1 (MIT ✅ but unmaintained since 2022 —
prefer svg2pdf.js, Phase 6).

## 2. One document model (drives canvas, layers, undo, export)

Originally the "document" was `QueueItem.result` (traced color layers) + `pathMeta`
(per-path group ids) + snapshot undo — workable for tracing, but indices shifted
when paths were deleted/split (we hit bugs from this). **Phase 1 delivered** the
replacement: a single immutable tree with **stable node ids** (target shape):

```ts
interface Doc {
  id: string; title: string; units: 'px'|'in'|'mm'|'cm'|'pt';
  artboards: Artboard[];            // {id, name, x, y, w, h}
  activeArtboardId: string;
  root: Node[];                     // document order = z-order
}
type Node = Layer | Group | PathNode | TextNode | ImageNode | SymbolUse;
interface Layer   { kind:'layer'; id; name; color; locked; visible; children: Node[] }
interface Group   { kind:'group'; id; name?; locked?; visible?; children: Node[] }
interface PathNode{ kind:'path'; id; d: string;          // absolute, normalized
                    fill?: Fill; stroke?: Stroke; opacity: number; blend: BlendMode;
                    name?; locked?; visible? }
type Fill = { type:'solid'; color } | { type:'linear'|'radial'; stops; transform }
          | { type:'pattern'; ref } | { type:'none' }
interface Stroke { color?: Fill; width; dash?: number[]; cap; join; miterLimit }
interface TextNode{ kind:'text'; id; text; font; size; leading; tracking; align;
                    para?: { area: Rect | pathRef } }   // point / area / path text
interface ImageNode{ kind:'image'; id; src (objectURL/blob ref); transform }
```

- **Canvas** renders `Doc` → SVG (viewBox zoom as today). **Layers panel**
  renders the same tree. **Undo** = immutable snapshots of `Doc` (structural
  sharing keeps unchanged subtrees referenced, so deep history is cheap;
  cap raised 60 → 500 in Phase 1). **Selection** = `Set<nodeId>` — no index
  remapping bugs when the knife splits a path.
- **Export** walks the tree: whole artboard, selection-only, or per-artboard;
  EPS flattens blends/transparency onto paper with a warning (Phase 4/6).
- **Tracing** is a producer: traced paths land directly in the Doc as layer
  paths (queue UI kept as the place bin; formal ImageNode in Phase 6).
- **Geometry ops** (Pathfinder, offset, outline stroke) run in a worker with
  Paper.js and return new `d` strings; the commit is a normal Doc snapshot
  (undoable). Migration: `ColorLayer[]`+`pathMeta` → `Layer[]`/`Group[]`/
  `PathNode[]` + new `id`s, done once in Phase 1 behind the existing UI.

---

## 3. Menus

| Menu / item | Status | Notes |
|---|---|---|
| **File** › Open… `Ctrl+O` | Existing — verified | image open; SVG/PDF/EPS open in Phase 6 |
| File › Open Recent | Phase 6 | from IndexedDB doc list (with `.vstudio` open) |
| File › New | Existing — unverified | implemented Phase 1 (menu/button, no suite assertion yet) — `Ctrl+N` is browser-reserved (new window, cannot intercept) |
| File › Place… | Partial — upload/queue/paste place works (verified); formal structured ImageNode arrives Phase 6 |
| File › Save `Ctrl+S` / Save As | Existing — verified (autosave + Ctrl+S, B45) / unverified (Save As download) | IndexedDB autosave; `.vstudio.json` download exists, re-open in Phase 6; no server |
| File › Revert | Existing — unverified | implemented Phase 1 (reload last autosave) |
| File › Export (SVG/EPS/PNG/ZIP) `Ctrl+E` | Existing — verified | per-document + parts ZIP verified; active-artboard sizing implemented (unverified), selection export Phase 6 |
| File › Export As… (PDF, parts) | Phase 6 | |
| File › Print `Ctrl+P` | Existing — unverified | implemented Phase 1 via generated print SVG; headless Chromium cannot verify print output |
| File › Document Setup / Artboard presets | Existing — unverified | Properties panel (Phase 1): units + artboard size/position editing |
| File › Package (collect fonts/links) | Partial — ZIP bundle possible in Phase 6; true prepress packaging not possible in this browser context (no server file semantics) |
| File › Scripts | Not possible in this browser context — ExtendScript is Adobe-proprietary; a future macro recorder would be our own format |
| **Edit** › Undo/Redo `Ctrl+Z` / `Ctrl+Shift+Z` | Existing — verified | Doc snapshots, cap 500 (Phase 1); round-trips tested, depth stress unverified |
| Edit › Cut/Copy/Paste (paths) `Ctrl+X/C/V` | Existing — unverified (object clipboard Phase 1) / verified (image paste) |
| Edit › Paste in Place `Ctrl+Shift+V` | Existing — unverified | implemented Phase 1 |
| Edit › Duplicate / Transform Again `Ctrl+D` | Existing — unverified | implemented Phase 1; `Ctrl+D` is interceptable (bookmark prevented) |
| Edit › Delete `Del` | Existing — verified | |
| Edit › Select All `Ctrl+A` / Deselect `Ctrl+Shift+A` | Existing — unverified | implemented Phase 1 (input-field guard exists) |
| Edit › Preferences (workspace defaults) | Partial — trace settings/theme/language persist locally; no preferences UI yet (Phase 2) |
| **Object** › Group `Ctrl+G` / Ungroup `Ctrl+Shift+G` | Existing — verified | |
| Object › Lock `Ctrl+2` / Unlock All | Existing — unverified | object lock + shortcut + unlock-all implemented Phase 1 |
| Object › Hide `Ctrl+3` / Show All | Existing — unverified | implemented Phase 1 |
| Object › Arrange (Front/Back/Fwd/Back) | Existing — unverified | object arrange implemented Phase 1 (`Ctrl+[`/`]`); layer reorder verified |
| Object › Align / Distribute | Existing — unverified | implemented Phase 1 (panel + menu presence verified B45; geometry not asserted) |
| Object › Transform (Move/Scale/Rotate/Reflect/Shear) | Phase 2 | numeric dialog + tools |
| Object › Compound Path `Ctrl+8`, Make/`Ctrl+7` Clipping Mask, Release | Phase 3 | |
| Object › Join `Ctrl+J`, Average, Path › Outline Stroke / Offset / Simplify | Phase 3 | Paper.js kernel |
| Object › Expand (appearance→paths) | Phase 4 | effects flatten once appearance stack exists |
| Object › Blend (make/replace/release/expand) | Phase 7 | path interpolation possible |
| Object › Envelope Distort | Partial — basic envelope Phase 7; Puppet Warp not possible in this browser context at usable quality |
| **Type** › Character / Paragraph panels | Phase 5 | |
| Type › Font (upload + family list) | Phase 5 | FontFace API |
| Type › Create Outlines `Ctrl+Shift+O` | Phase 5 | opentype.js (Latin ✅); Arabic shaping needs HarfBuzz — DEC-2 license gate |
| Type › Area Type Options, Type on Path | Phase 5 | SVG `<text>`/`<textPath>` (browser shapes RTL) |
| Type › Glyphs panel, OpenType | Phase 5 | glyph picker yes; full OT feature UI partial |
| Type › Find/Replace Font, Smart Punctuation, Hyphenation settings | Out of scope — no browser equivalent needed; not planned |
| **Select** › All / Deselect / Inverse | Existing — unverified | implemented Phase 1 |
| Select › Same (Fill / Stroke / Opacity / Blending) | Phase 2 | needs object-level appearance (Phase 4) — menu may land split |
| Select › Object (All on Artboards / Layers), Save Selection | Phase 2 | stored in Doc |
| **Effect** › Drop Shadow, Gaussian Blur, basic distort/stylize presets | Phase 4 | via SVG filters; most Illustrator effect recipes (3D, texture…) not possible in this browser context as native parity — emulations only |
| **View** › Zoom In/Out/Actual/Fit | Existing — verified | `Ctrl +/−/0`, also menu |
| View › Outline `Ctrl+Y` | Existing — verified | anchor-overlay outline mode; `Ctrl+Y` tested (B45) |
| View › Pixel Preview | Phase 2 | rasterized AA preview toggle (canvas render of artboard) |
| View › Rulers `Ctrl+R`, Guides (show/hide/lock), Smart Guides `Ctrl+U`, Snap ▸ Grid/Point/Pixel, Grid ▸ Show/Back | Partial — rulers/guides/grid verified (B45); smart-guide & pixel snap during drags implemented but unverified; `Ctrl+R` interceptable |
| View › Trim View, Hide Artboards | Phase 2 | crop canvas to artboard / hide others |
| **Window** › panel toggles, workspace switchers | Partial — panel toggles + dock show/hide verified (B45); saved workspace layouts Phase 2; tear-off OS windows not possible in this browser context |
| **Help** › Keyboard Shortcuts, About, "In-browser limits" | Existing — unverified | dialogs implemented Phase 1 |
| Help › Adobe Stock / tutorials links | Not possible in this browser context — would need Adobe APIs/accounts; no fake links |

## 4. Tools (Illustrator parity)

HAVE today (Phase 2 delivered): Selection, Direct Selection, Hand, Zoom,
Lasso, Knife, Magic Eraser, Pen, Pencil, Rectangle, Ellipse, Polygon, Star,
Line. Shortcut remap done in Phase 2 to Illustrator defaults: `A`=Direct,
`P`=Pen, `N`=Pencil, `M`=Rectangle, `L`=Ellipse, `Q`=Lasso, `Shift+E`=Eraser,
`Shift+O`=Artboard, `\`=Line. Still ours by design: `B`=hold-to-compare
(Illustrator `B`=Brush — no brush tool until Phase 7), `K`=Knife.

| Tool | Status | Phase / notes |
|---|---|---|
| Selection `V`, Direct Selection `A`, Group Selection | Existing — verified / Implemented Phase 2 (verified B-Phase2) / Implemented Phase 2 as group isolation (double-click) | direct: anchor+handle drag, Alt-click/double-click toggles smooth/corner, click segment adds anchor; multi-subpath edit limited to first subpath (documented) |
| Magic Wand `Y`, Select Same | Magic Wand Phase 3 / Select Same Implemented Phase 2 (Fill/Stroke/Opacity via Select menu; effective values, no tolerance) | wand needs tolerance pick UI |
| Lasso `Q` | Implemented — verified (remapped `L`→`Q` in Phase 2) |
| Pen `P` + Add/Convert/Delete anchor | Pen Implemented Phase 2 (click/click-drag curves, Alt-click corner, close on first anchor, Enter finish, Esc cancel; verified) / add-anchor via segment click (Direct) / Delete-anchor + keyboard `+`/`−`/`Shift+C`: engine-tested, no UI yet → Phase 3 | convert-anchor via Alt-click (Direct) exists |
| Curvature tool | Not implemented — Phase 3 candidate | click-point-to-point curves |
| Pencil `N`, Smooth, Path Eraser | Pencil Implemented Phase 2 (freehand → Catmull-Rom smoothed; verified) / Smooth + Path Eraser: not implemented |
| Paintbrush `B`, Blob Brush `Shift+B` | Phase 7 (brush systems; basic brush deferred, not in Phase 2) | calligraphic/scatter presets; pressure via PointerEvent (Chrome) |
| Eraser `Shift+E` | Partial — click-delete/punch path (verified; remapped to `Shift+E` Phase 2); stroke-erases-segments not implemented |
| Scissors `C`, Knife | Partial — knife Existing — verified (slices); scissors (split at point) Phase 3 |
| Shape Builder `Shift+M`, Live Paint `K` | Phase 3 / Phase 7 | needs robust intersections (Paper.js) — Live Paint risky, spike-gated in Phase 7 |
| Line `\\`, Rectangle `M`, Rounded Rect, Ellipse `L`, Polygon, Star, Arc, Spiral, Grid tools | Line/Rectangle/Ellipse/Polygon/Star Implemented Phase 2 (verified; Shift constrains, Alt from-center; sides/points/inner in Properties) / Rounded-rect radius param, Arc, Spiral, Grid: not implemented | shapes are plain editable paths (no live parametric params after creation) |
| Rotate `R`, Reflect `O`, Scale `S`, Shear, Free Transform `E` | Partial Phase 2 — numeric Transform panel (X/Y/W/H + rotate-about-center, verified); Rotate/Reflect/Scale tools & on-canvas handles: Phase 3 |
| Width tool `Shift+W` | Phase 4 | variable-width strokes (convert to outlines on expand) |
| Gradient `G`, Eyedropper `I` | Phase 4 / Phase 3 (not in Phase 2 scope) | gradient editor Phase 4 |
| Symbol Sprayer set, Perspective Grid, Flare | Phase 7 / Out of scope (perspective grid) / Out of scope (flare) | symbols as `<use>` possible |
| Touch Type, Column Graph | Phase 5 / Out of scope (business-charting tools not planned) |
| Artboard `Shift+O` | Existing — verified | panel flow verified (B45); drag-create implemented, unverified |
| Slice `Shift+K`-export slices | Phase 6 | ties to asset export |
| Hand `H`, Zoom `Z` | Existing — verified | |

## 5. Panels

| Panel | Status | Notes |
|---|---|---|
| Image Trace | Existing — verified | presets/sliders/AI/flood-fill; traced paths land directly in the Doc |
| Layers | Existing — verified | recolor/rename/reorder/lock/eye; group isolation delivered Phase 2; layer CRUD + tree Phase 3 |
| Export | Existing — verified | transparent toggle, SVG/EPS/PNG/ZIP, parts ZIP; PDF Phase 6, EPS-flatten warnings Phase 4/6 |
| Properties (contextual) | Existing — verified | doc/artboard/workspace/selection (Phase 1) + Draw defaults, shape params, Appearance (per-path fill/stroke/width/opacity), Transform X/Y/W/H/rotate (Phase 2, verified) |
| Color (HEX/RGB/HSB sliders + picker) | Phase 4 | |
| Swatches | Phase 4 | document swatches + own libraries; Adobe/IPTC built-in libraries not possible in this browser context (proprietary data) |
| Stroke (weight/dash/caps/joins/arrowheads/profiles) | Phase 4 | width profiles Phase 4 (kernel support Phase 3) |
| Gradient | Phase 4 | linear/radial + stops; gradient mesh not possible in this browser context as editable mesh (not planned) |
| Transparency (opacity + blend modes) | Phase 4 | screen blend modes via SVG/CSS; EPS flatten warns (Phase 4/6) |
| Appearance (live stack list) | Phase 4 | effects as filter nodes |
| Align + Transform (numeric) | Align Existing (Phase 1) / numeric Transform Implemented Phase 2 (verified) |
| Pathfinder | Phase 3 | Paper.js booleans |
| Character / Paragraph | Phase 5 | |
| Artboards | Existing — verified | list/add/delete/presets (B45); reorder in Phase 2 |
| History | Existing — unverified | panel + undo/redo verified; click-to-jump not asserted |
| Brushes, Symbols, Graphic Styles, Glyphs | Phase 7 (Brushes/Symbols/Styles) / Phase 5 (Glyphs) | basic presets only when spike-proven; full libraries not possible (proprietary) |
| Links | Phase 6 | placed-image list (no server relinking) |
| Asset Export | Phase 6 | by artboard/selection/slices |
| Libraries (CC), Actions (ExtendScript) | Not possible in this browser context — Adobe cloud/proprietary scripting |

## 6. Workspace

| Feature | Status | Notes |
|---|---|---|
| Rulers (px/in/mm/cm/pt) | Existing — verified | units switch converts display (Doc coords stay px) |
| Guides (drag-off rulers, lock/hide, smart guides) | Existing — verified | create/move/delete tested (B45); lock toggle present |
| Grid + snap-to-grid/point/pixel | Partial — grid pattern + toggles verified; snap during drags implemented, unverified |
| Smart guides (paths/anchors/spacing measurements) | Partial — edges/centers implemented Phase 1, drag snapping unverified; spacing guides Phase 2 stretch |
| Outline view `Ctrl+Y` | Existing — verified | |
| Tabs / multiple open documents | Existing — verified | IndexedDB Doc list; tabs switch Docs (B45) |
| Multiple artboards | Existing — verified | in Doc model |
| Units + size presets (A4, 1080p…) | Existing — unverified | presets flow verified via B45 label; unit switching not asserted |
| Autosave + crash recovery | Existing — verified | debounce → IndexedDB; restore on load (B45 reload proof) |
| Deep undo/redo | Existing — verified | 500 Doc snapshots + History panel; depth stress unverified (see `AUDIT.md` suspected memory risk) |
| Dockable/floating panels, saved workspaces | Partial — panel tabs + dock hide/show verified; saved layouts Phase 2; tear-off OS windows not possible in this browser context |
| Status bar (zoom, coords, counts) | Existing — verified | units/cursor-xy readout Phase 2 |
| Control bar (contextual top bar) | Phase 2 | per-tool options strip |

## 7. Objects & paths (Phase 3 detail)

Group/Ungroup Existing — verified; isolation mode Phase 2 (double-click group
entry exists — formalize as isolation with breadcrumb). Arrange/align/
distribute/Transform Again delivered Phase 1 (Existing — unverified geometry).
Pathfinder set via Paper.js kernel (worker) Phase 3. Compound path,
clipping mask, Join/Average/Offset/Outline Stroke/Simplify Phase 3; Blend
Phase 7 — **offset path** needs polygon expansion: Paper.js lacks it;
candidates = clipper2-js (license to verify at install) or martinez + manual
expansion. Image Trace presets/Expand: Existing — verified (Doc-native).

## 8. Appearance & type (Phase 4 detail)

Phase 4 (appearance): fill/stroke/dash/caps/joins/arrowheads (SVG markers),
variable width, linear/radial gradients, patterns (SVG `<pattern>`), symbols
(`<use>`, spike-gated Phase 7), Recolor Artwork (palette remap dialog on
traced art — very doable, high value), HEX/RGB/HSB picker, swatches,
opacity/blend modes, drop shadow/blur (SVG filters).
Phase 5 (type): point/area/path text with font upload (FontFace API), Character
& Paragraph panels, Create Outlines `Ctrl+Shift+O`.
**Dari/Persian RTL**: browser SVG `<text>` shapes Arabic correctly for display;
outline conversion needs proper Arabic shaping (joining forms) — opentype.js
alone is insufficient → HarfBuzz WASM (**DEC-2**: verify license — HarfBuzz is
MIT-style "Old MIT" — before adopting). Latin outlines via opentype.js are safe.

## 9. Files (Phase 5 detail)

| | Open | Export |
|---|---|---|
| SVG | Phase 6 (parse to Doc with sanitation + loss report) | Existing — verified (+ named layers/groups ✅) |
| EPS | Out of scope pending **DEC-1** (Ghostscript is AGPL; bundling = AGPL project). Default Phase 6 plan: own PS-subset parser + honest loss report | Existing — verified (RGB, Level 2) + transparency warning/flatten Phase 4/6 |
| PDF | Phase 6 via pdf.js (Apache-2.0 ✅): render + partial path extraction, lossy — stated in UI | Phase 6 via svg2pdf.js/pdf-lib (MIT ✅) |
| PDF-compatible AI | Partial (Phase 6) — opens as its PDF layer only; Illustrator-private data/effects not possible in this browser context | Not possible in this browser context — standard PDF only; **never claim native .ai** |
| PNG/JPG/WEBP | Existing — verified (place) | PNG transparent Existing — verified; by artboard/selection Phase 6 (active-artboard sizing implemented, unverified) |
| Adobe Stock preset | — | Phase 6 spec: RGB, **15–65 MP**, ≤45 MB, named layers, no raster, closed filled paths. ⚠️ Partial today: trace space caps at 1600 px long side — Stock needs up to ~8000 px traces: worker memory/time work required; feasible but heavy (flagged risk) |

## 10. Mobile & performance (Phase 6 detail)

Pinch/two-finger pan code exists but was **never verified** (NOT TESTED) —
Phase 8 verifies/fixes with touch emulation. Long-press context menu Phase 8.
Bottom toolbar Existing — verified; 360 px layout Existing — verified (tested).
Stylus pressure: Pointer Events `pressure` (Chrome/Edge ✅, Safari partial) —
Phase 8 best-effort, claimed only where tested.
5000+ paths: raw-DOM benchmark (see `ARCHITECTURE.md` §4) shows pan/zoom cheap;
in-app React cost is NOT TESTED until SVG import lands — Phase 8 benchmarks in-app
and applies mitigations (viewport culling, simplified outline render, worker
geometry, batching) if needed. Honest target: smooth pan/zoom at 5k paths,
full-anchor editing may lag (stated in UI limits). Sharp 5%–6400% zoom:
Existing — verified by viewBox design.

## 11. Shortcut conflicts (browser-reserved → alternatives)

| Illustrator | Browser reality | Plan |
|---|---|---|
| `Ctrl+N` New | **Reserved** (new window) — cannot intercept | Menu/button only |
| `Ctrl+W/T`, `Ctrl+Shift+T` | Reserved | Not used |
| `Ctrl+R` Rulers | Interceptable (`preventDefault`) in Chrome/Firefox | In use since Phase 1 (tested) |
| `Ctrl+D` Duplicate | Interceptable | Use |
| `Ctrl+S` Save, `Ctrl+P` Print | Interceptable | Use |
| `Ctrl+Y` Outline, `Ctrl+U` Smart Guides, `Ctrl+;` Guides, `Ctrl+8/7` compound/mask, `Ctrl+J` Join | Interceptable | Use |
| Former `E` Eraser, `L` Lasso (pre-Phase-2) | Differed from Illustrator | **Remapped in Phase 2**: Eraser `Shift+E`, Lasso `Q`, Ellipse `L`, Rectangle `M`, Direct `A`, Pen `P`, Pencil `N`, Line `\`. Kept by design: `B` compare-hold (no Brush until Phase 7), `K` Knife (ours; Illustrator `K` = Live Paint Bucket, Phase 7 spike) |

## 12. License ledger (verified on npm registry, 2027-01-01)

| Package | Version | License | Use |
|---|---|---|---|
| paper | 0.17.1 | MIT ✅ | geometry kernel (Phase 3) |
| @svgedit/svgcanvas | 7.5.0 | MIT ✅ | evaluated, **not adopted** (§1) |
| opentype.js | 2.0.2 | MIT ✅ | text outlines (Phase 5) |
| svg2pdf.js / jspdf | 2.10.0 / 4.2.1 | MIT ✅ | PDF export (Phase 6) |
| pdf-lib | 1.17.1 | MIT ✅ | alternate PDF export (stale upstream) |
| martinez-polygon-clipping | 0.9.1 | MIT ✅ | possible boolean fallback (Phase 3) |
| pdf.js (`pdfjs-dist`) | — | Apache-2.0 ✅ | PDF open (Phase 6), verify version then |
| VTracer (vendored), MediaPipe selfie | 1.1.0 / 0.1.1675… | MIT-or-Apache / Apache-2.0 ✅ | already shipped |
| jszip | 3.10.2 | MIT **OR** GPL-3.0-or-later | already shipped **under the MIT option only** (see `AUDIT.md` §9) |

License decisions needed from you (unchanged gates):
- **DEC-1 Ghostscript (AGPL/GPL)** for full EPS import/true EPS rendering.
  Bundling it would make Vector Studio AGPL. Default plan avoids it (subset
  parser + our renderer). **Say the word only if you accept AGPL terms.**
- **DEC-2 HarfBuzz WASM** for Arabic text outlines (Phase 5) — license looks
  MIT-style but must be re-verified before use; Latin outlines don't need it.

## 13. Not possible in a browser (plain list)

Native `.ai` read/write (proprietary format; PDF layer only) · true CMYK
prepress/separations · Adobe CC Libraries & Adobe Fonts sync · ExtendScript
actions/scripts · Puppet Warp & 3D effects at Illustrator quality · perfect
PDF→editable-paths conversion (lossy by nature) · tear-off OS-level floating
panels · `Ctrl+N/W/T` shortcuts · guaranteed Adobe Stock acceptance
(we output to spec; Stock review is Adobe's).

## 14. Phase plan (Master Prompt numbering — see `PLAN.md` for estimates/risks)

- **Phase 1 Document foundation** — delivered at `987a712` (Doc model, menus,
  panels, rulers/guides/grid, artboards/tabs, autosave+recovery, undo 500).
- **Phase 2 Core drawing/editing** — delivered (this commit): direct selection/
  anchors, Pen, Pencil, Rectangle/Ellipse/Polygon/Star/Line, per-path
  fill/stroke/width/opacity (Doc model + SVG/EPS export), numeric Transform
  panel, group isolation, Select Same (fill/stroke/opacity), Simplify/
  Straighten actions, shortcut remap. Verified: engine 33/33, browser
  main 78/78 + Phase 1 45/45 + Phase 2 36/36, EPS render-compare pass.
  Deferred within scope: Magic Wand, Curvature, Smooth/Path Eraser tools,
  transform tool handles (Rotate/Scale/Reflect), rounded-rect radius,
  multi-subpath anchor editing (first subpath only).
- **Phase 3 Geometry/construction**: Paper.js worker kernel — Pathfinder set,
  compound/clipping, Join/Average/Offset/Outline Stroke/Simplify, Shape Builder, Blend→P7.
- **Phase 4 Appearance**: fill/stroke/gradient/pattern systems, color/swatches/
  transparency/appearance panels, shadow/blur, Recolor Artwork, EPS flatten warning.
- **Phase 5 Typography**: point/area/path text, font upload, Character/Paragraph,
  Create Outlines (Latin via opentype.js; Arabic gated on DEC-2).
- **Phase 6 Trace hardening, interchange, stock preflight**: `.vstudio` open,
  SVG import+sanitation, PDF open/export, EPS-subset import, raise trace cap,
  Adobe Stock preset + preflight. Never native `.ai`.
- **Phase 7 Advanced workflows** (spike-gated): brushes, symbols, patterns,
  repeats, blends, envelope basics, Live Paint–like behavior.
- **Phase 8 Mobile/perf/offline/a11y**: verified gestures, stylus best-effort,
  in-app 5k-path benchmark, PWA evaluation, full acceptance regression.

Every phase: unit tests for geometry, browser tests per control, export →
re-import visual compare, production-build run desktop + mobile, zero console
errors, commit → (deploy on authorization) → Master §15 report with
PASS/FAIL/NOT TESTED + known bugs, then **wait for your approval**.

### Appendix — known current-state issues (honest list, 2027-01-01)
- Pinch zoom: implemented, **NOT TESTED** (no touch simulation harness yet) — Phase 8.
- EPS vs Adobe Illustrator 10 itself: untested (conservative Level-2 subset; validated via Ghostscript-WASM in Steps 1–2 + own renderer since).
- Trace space caps at 1600 px long side (Stock preset, Phase 6, must raise this).
- Ctrl+O file-chooser: one observed headless flake in suite (passes isolated + with retry); kept visible in test info.
- Undo: Doc snapshots cap 500 (Phase 1). Suspected memory risk on very large docs (deep clones) — see `AUDIT.md` §4; Phase 2 added per-op commits during anchor drags (one per drag, not per move) but did not re-measure deep-clone cost — Phase 8 benchmark will.
- Implemented-but-unverified surface: blank-doc flow, Save As download, Print, per-artboard export dims, smart-guide drag snapping, History click-to-jump.
