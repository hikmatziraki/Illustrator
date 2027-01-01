# Vector Studio — Illustrator-parity plan (Phase 0)

Baseline: commit `19a73ff` (Step 3), live at https://vector-studio-beta.vercel.app.

**Phase 1 delivered** (see README “Workspace (Phase 1)”): stable-ID Doc model,
full menus (Type/Effect hidden until P4), panels incl. Properties/Align/
Artboards/History, rulers/guides/grid/smart guides, multiple artboards +
tabs, units/presets, IndexedDB autosave + crash recovery, undo cap 500.
Verified: 78/78 Step-3 suite + 45/45 Phase-1 suite on the production build.
Tracing, transparent SVG/EPS/PNG export, parts editing, EN + Dari (RTL) UI exist.
Supabase stays **off/deferred** — not touched by this plan.

Rules honored throughout: no fake/dead controls (unfinished stays hidden),
PASS only when a test actually ran, browser impossibilities stated plainly,
original code/icons/name, licenses checked before use, GPL/AGPL only with
explicit user approval.

## Status legend

| Mark | Meaning |
|---|---|
| **HAVE** | Works today, covered by the 78-check production browser suite |
| **PARTIAL** | Exists but limited; upgrade named in Notes |
| **PLAN-Pn** | Planned for Phase n (1–6) |
| **NP** | Not possible in a browser (reason given) |
| **DEC** | Blocked on a user decision (license) before planning |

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
Fallback candidates if Paper.js struggles on a case (Phase 3 research):
martinez-polygon-clipping 0.9.1 (MIT ✅) for robust polygon booleans.
Type outlines: opentype.js 2.0.2 (MIT ✅). PDF export: svg2pdf.js 2.10.0 +
jspdf 4.2.1 (MIT ✅) or pdf-lib 1.17.1 (MIT ✅ but unmaintained since 2022 —
prefer svg2pdf.js).

## 2. One document model (drives canvas, layers, undo, export)

Today the "document" is `QueueItem.result` (traced color layers) + `pathMeta`
(per-path group ids) + snapshot undo — workable for tracing, but indices shift
when paths are deleted/split (we already hit bugs from this). Phase 1 replaces
it with a single immutable tree with **stable node ids**:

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
  EPS flattens blends/transparency onto paper with a warning (Phase 5).
- **Tracing** becomes a producer: "Expand" replaces the placed `ImageNode`
  with a traced `Group` subtree (today's queue becomes a Place bin feeding
  the Doc — migration in Phase 1, queue UI kept).
- **Geometry ops** (Pathfinder, offset, outline stroke) run in a worker with
  Paper.js and return new `d` strings; the commit is a normal Doc snapshot
  (undoable). Migration: `ColorLayer[]`+`pathMeta` → `Layer[]`/`Group[]`/
  `PathNode[]` + new `id`s, done once in Phase 1 behind the existing UI.

---

## 3. Menus

| Menu / item | Status | Notes |
|---|---|---|
| **File** › Open… `Ctrl+O` | HAVE | image open; SVG/PDF/EPS open in P5 |
| File › Open Recent | PLAN-P1 | from IndexedDB doc list |
| File › New | PLAN-P1 | button/menu only — `Ctrl+N` is browser-reserved (new window, cannot intercept) |
| File › Place… | PARTIAL → P5 | today: queue upload = place; formalize as ImageNode |
| File › Save `Ctrl+S` / Save As | PLAN-P1 | autosave to IndexedDB + download `.vstudio.json` (our own format); no server |
| File › Revert | PLAN-P1 | reload last autosave |
| File › Export (SVG/EPS/PNG/ZIP) `Ctrl+E` | HAVE | per-artwork; per-artboard/selection in P5 |
| File › Export As… (PDF, parts) | PLAN-P5 | |
| File › Print `Ctrl+P` | PLAN-P1 | print stylesheet of active artboard (interceptable in browser) |
| File › Document Setup / Artboard presets | PLAN-P1 | size presets + units |
| File › Package (collect fonts/links) | PARTIAL P5 | can bundle fonts/images into ZIP; no linked-file COPIES semantics server-side — **NP** for true prepress packaging |
| File › Scripts | **NP** | ExtendScript is Adobe-proprietary; own action macro type later if wanted |
| **Edit** › Undo/Redo `Ctrl+Z` / `Ctrl+Shift+Z` | HAVE | cap 60 → 500 via Doc snapshots (P1) |
| Edit › Cut/Copy/Paste (paths) `Ctrl+X/C/V` | PARTIAL → P1 | image paste works; object clipboard in P1/P2 |
| Edit › Paste in Place `Ctrl+Shift+V` | PLAN-P2 | |
| Edit › Duplicate / Transform Again `Ctrl+D` | PLAN-P2 | `Ctrl+D` is interceptable (bookmark prevented) |
| Edit › Delete `Del` | HAVE | |
| Edit › Select All `Ctrl+A` / Deselect `Ctrl+Shift+A` | PLAN-P2 | (input-field guard already exists) |
| Edit › Preferences (workspace defaults) | PLAN-P1 | our own settings panel, stored locally |
| **Object** › Group `Ctrl+G` / Ungroup `Ctrl+Shift+G` | HAVE | |
| Object › Lock `Ctrl+2` / Unlock All | PARTIAL → P2 | panel lock HAVE; shortcut + unlock-all P2 |
| Object › Hide `Ctrl+3` / Show All | PLAN-P2 | layer eye HAVE; object hide P2 |
| Object › Arrange (Front/Back/Fwd/Back) | PARTIAL → P1 | layer reorder HAVE; object arrange P1 + `Ctrl+[ ]` |
| Object › Align / Distribute | PLAN-P1 | panel + menu |
| Object › Transform (Move/Scale/Rotate/Reflect/Shear) | PLAN-P2 | numeric dialog + tools |
| Object › Compound Path `Ctrl+8`, Make/`Ctrl+7` Clipping Mask, Release | PLAN-P3 | |
| Object › Join `Ctrl+J`, Average, Path › Outline Stroke / Offset / Simplify | PLAN-P3 | Paper.js kernel |
| Object › Expand (appearance→paths) | PLAN-P4 | partial: effects flatten |
| Object › Blend (make/replace/release/expand) | PLAN-P3 | path interpolation possible |
| Object › Envelope Distort | PLAN-P4 (partial) | mesh warp is heavy; basic envelope maybe; **Puppet Warp = NP** (not feasible at quality) |
| **Type** › Character / Paragraph panels | PLAN-P4 | |
| Type › Font (upload + family list) | PLAN-P4 | FontFace API |
| Type › Create Outlines `Ctrl+Shift+O` | PLAN-P4 | opentype.js (Latin ✅); Arabic shaping needs HarfBuzz — see DEC-2 |
| Type › Area Type Options, Type on Path | PLAN-P4 | SVG `<text>`/`<textPath>` (browser shapes RTL) |
| Type › Glyphs panel, OpenType | PLAN-P4 partial | glyph picker yes; full OT feature UI partial |
| Type › Find/Replace Font, Smart Punctuation, Hyphenation settings | **NP/defer** | no browser equivalent needed; skip |
| **Select** › All / Deselect / Inverse | PLAN-P2 | |
| Select › Same (Fill / Stroke / Opacity / Blending) | PLAN-P2 | |
| Select › Object (All on Artboards / Layers), Save Selection | PLAN-P2 | stored in Doc |
| **Effect** › Drop Shadow, Gaussian Blur, basic distort/stylize presets | PLAN-P4 | via SVG filters; most Illustrator effect recipes (3D, texture…) **NP** as native parity — emulations only |
| **View** › Zoom In/Out/Actual/Fit | HAVE | `Ctrl +/−/0`, also menu |
| View › Outline `Ctrl+Y` | PARTIAL → P1 | overlay toggle HAVE; wire `Ctrl+Y`, true outline mode P1 |
| View › Pixel Preview | PLAN-P1 | rasterized AA preview toggle (canvas render of artboard) |
| View › Rulers `Ctrl+R`, Guides (show/hide/lock), Smart Guides `Ctrl+U`, Snap ▸ Grid/Point/Pixel, Grid ▸ Show/Back | PLAN-P1 | all doable in SVG-DOM canvas; `Ctrl+R` interceptable |
| View › Trim View, Hide Artboards | PLAN-P1 | crop canvas to artboard / hide others |
| **Window** › panel toggles, workspace switchers | PLAN-P1 | dockable panels §5; saved layouts (Essentials filter/Home) |
| **Help** › Keyboard Shortcuts, About, "In-browser limits" | PLAN-P1 | honest limits page (this file distilled) |
| Help › Adobe Stock / tutorials links | **NP** | would need Adobe APIs/accounts; skip, no fake links |

## 4. Tools (Illustrator parity)

HAVE today: Selection, Hand, Zoom, Lasso (as `L`), Knife (`K`), Magic Eraser
(click-delete). Shortcut deviations to fix in Phase 2: ours `E`=eraser,
`B`=hold-to-compare, `L`=lasso vs Illustrator `E`=Free Transform, `B`=Brush,
`L`=Ellipse, `Q`=Lasso. Changing keys is user-visible — noted in §11.

| Tool | Status | Phase / notes |
|---|---|---|
| Selection `V`, Direct Selection `A`, Group Selection | HAVE / PLAN-P2 / PLAN-P2 | anchor editing is the big one |
| Magic Wand `Y`, Select Same | PLAN-P2 | tolerance-based fill/stroke pick |
| Lasso `Q` (move ours `L`→`Q`) | PARTIAL → P2 | have freeform select; upgrade to full tool |
| Pen `P` + Add/Convert/Delete anchor (`+`/`−`/`Shift+C`) | PLAN-P2 | anchor drag handles via Doc path editing ops |
| Curvature tool | PLAN-P2 (after Pen) | click-point-to-point curves |
| Pencil `N`, Smooth, Path Eraser | PLAN-P2 | freehand → smoothed paths (simplify kernel) |
| Paintbrush `B`, Blob Brush `Shift+B` | PLAN-P2/P3 | calligraphic/scatter presets basic; pressure via PointerEvent (Chrome) |
| Eraser `Shift+E` | PARTIAL → P2 | current = click-delete path; upgrade to stroke-erases-segments |
| Scissors `C`, Knife | PARTIAL/HAVE → P2 | knife HAVE (slices); scissors = split at point |
| Shape Builder `Shift+M`, Live Paint `K` | PLAN-P3 | needs robust intersections (Paper.js) — Live Paint marked **risky/partial** |
| Line `\\`, Rectangle `M`, Rounded Rect, Ellipse `L`, Polygon, Star, Arc, Spiral, Grid tools | PLAN-P2 | parametric shapes as PathNodes (editable params in Properties) |
| Rotate `R`, Reflect `O`, Scale `S`, Shear, Free Transform `E` | PLAN-P2 | handles + numeric dialog |
| Width tool `Shift+W` | PLAN-P3 | variable-width strokes (convert to outlines on expand) |
| Gradient `G`, Eyedropper `I` | PLAN-P4 / PLAN-P2 | eyedropper easy; gradient editor P4 |
| Symbol Sprayer set, Perspective Grid, Flare | PLAN-P4 partial / **NP** / defer | symbols as `<use>` possible; perspective grid out of scope |
| Touch Type, Column Graph | PLAN-P4 / **NP** (scope) | graph tools are business-charting; not planned |
| Artboard `Shift+O` | PLAN-P1 | |
| Slice `Shift+K`-export slices | PLAN-P5 | ties to asset export |
| Hand `H`, Zoom `Z` | HAVE | |

## 5. Panels

| Panel | Status | Notes |
|---|---|---|
| Image Trace | **HAVE** | presets/sliders/AI/flood-fill; "Expand" becomes Doc-native in P1 |
| Layers | **HAVE→P1** | recolor/rename/reorder/lock/eye; add layer CRUD, tree indent, isolation mode (P2) |
| Export | **HAVE** | transparent toggle, SVG/EPS/PNG/ZIP, parts ZIP; PDF + EPS-flatten warnings P5 |
| Properties (contextual) | PLAN-P1 | selection-aware: transform/fill/stroke summary |
| Color (HEX/RGB/HSB sliders + picker) | PLAN-P4 | |
| Swatches | PLAN-P4 | document swatches + own libraries; Adobe/IPTC built-in libraries **NP** (proprietary data) |
| Stroke (weight/dash/caps/joins/arrowheads/profiles) | PLAN-P4 | profiles P3/P4 |
| Gradient | PLAN-P4 | linear/radial + stops; gradient **mesh NP** (not planned) |
| Transparency (opacity + blend modes) | PLAN-P4 | screen blend modes via SVG/CSS; EPS flatten warns (P5) |
| Appearance (live stack list) | PLAN-P4 | effects as filter nodes |
| Align + Transform (numeric) | PLAN-P1/P2 | align panel P1; transform numeric P2 |
| Pathfinder | PLAN-P3 | Paper.js booleans |
| Character / Paragraph | PLAN-P4 | |
| Artboards | PLAN-P1 | list, add/delete/reorder, presets |
| History | PLAN-P1 | list + click-to-jump (Doc snapshots) |
| Brushes, Symbols, Graphic Styles, Glyphs | PLAN-P4 partial | basic presets; full libraries NP |
| Links | PLAN-P5 partial | placed-image list (no server relinking) |
| Asset Export | PLAN-P5 | by artboard/selection/slices |
| Libraries (CC), Actions (ExtendScript) | **NP** | Adobe cloud/proprietary scripting |

## 6. Workspace

| Feature | Status | Notes |
|---|---|---|
| Rulers (px/in/mm/cm/pt) | PLAN-P1 | units switch converts display + Doc coords |
| Guides (drag-off rulers, lock/hide, smart guides) | PLAN-P1 | |
| Grid + snap-to-grid/point/pixel | PLAN-P1 | |
| Smart guides (paths/anchors/spacing measurements) | PLAN-P1 | basic first: edges/centers; spacing guides P1 stretch |
| Outline view `Ctrl+Y` | PARTIAL → P1 | overlay HAVE |
| Tabs / multiple open documents | PLAN-P1 | Doc list in IndexedDB; tabs switch Docs (queue becomes per-Doc placed images) |
| Multiple artboards | PLAN-P1 | in Doc model §2 |
| Units + size presets (A4, 1080p…) | PLAN-P1 | |
| Autosave + crash recovery | PLAN-P1 | debounce → IndexedDB; on load offer restore |
| Deep undo/redo | PARTIAL → P1 | 60 snapshots → 500 Doc snapshots + History panel |
| Dockable/floating panels, saved workspaces | PLAN-P1 | CSS grid regions + persisted layout; true tear-off windows **NP** (browser windows limited) |
| Status bar (zoom, coords, counts) | HAVE | extend with units/cursor xy in P1 |
| Control bar (contextual top bar) | PLAN-P1 | per-tool options strip |

## 7. Objects & paths (Phase 3 detail)

Group/Ungroup HAVE; isolation mode PLAN-P2 (double-click exists for groups —
formalize as isolation with breadcrumb). Arrange/align/distribute/Transform
Again PLAN-P1/P2. Pathfinder set via Paper.js kernel (worker). Compound path,
clipping mask, Join/Average/Offset/Outline Stroke/Simplify/Blend PLAN-P3 —
**offset path** needs polygon expansion: Paper.js lacks it; candidates=
clipper2-js (license to verify at P3) or martinez + manual expansion.
Image Trace presets/Expand: HAVE (Doc-native P1).

## 8. Appearance & type (Phase 4 detail)

Fill/stroke/dash/caps/joins/arrowheads (SVG markers), variable width,
linear/radial gradients, patterns (SVG `<pattern>`), symbols (`<use>`),
Recolor Artwork (palette remap dialog on traced art — very doable, high value),
HEX/RGB/HSB picker, swatches, opacity/blend modes, drop shadow/blur
(SVG filters), point/area/path text with font upload (FontFace API), Character
& Paragraph panels, Create Outlines `Ctrl+Shift+O`.
**Dari/Persian RTL**: browser SVG `<text>` shapes Arabic correctly for display;
outline conversion needs proper Arabic shaping (joining forms) — opentype.js
alone is insufficient → HarfBuzz WASM (**DEC-2**: verify license — HarfBuzz is
MIT-style "Old MIT" — before adopting). Latin outlines via opentype.js are safe.

## 9. Files (Phase 5 detail)

| | Open | Export |
|---|---|---|
| SVG | PLAN-P5 (parse to Doc; our parser exists) | **HAVE** (+ named layers/groups ✅) |
| EPS | **DEC-1**: no Ghostscript (AGPL). Default plan: our own PS-subset parser (covers simple Level-2 path files like ours) + honest loss report; full EPS import needs your AGPL decision | **HAVE** (RGB, Level 2) + transparency warning/flatten PLAN-P5 |
| PDF | PLAN-P5 via pdf.js (Apache-2.0 ✅): render + partial path extraction, lossy — stated in UI | PLAN-P5 via svg2pdf.js/pdf-lib (MIT ✅) |
| PDF-compatible AI | Opens as its PDF layer only; Illustrator-private data/effects **NP** | Standard PDF only — **never claim native .ai** |
| PNG/JPG/WEBP | **HAVE** (place) | PNG transparent **HAVE**; by artboard/selection PLAN-P5 |
| Adobe Stock preset | — | PLAN-P5 spec: RGB, **15–65 MP**, ≤45 MB, named layers, no raster, closed filled paths. ⚠️ Today trace space caps at 1600 px long side — Stock needs up to ~8000 px traces: worker memory/time work required; feasible but heavy (flagged risk) |

## 10. Mobile & performance (Phase 6 detail)

Pinch/two-finger pan code exists but was **never verified** (NOT TESTED) —
Phase 6 verifies/fixes with touch emulation. Long-press context menu PLAN-P6.
Bottom toolbar HAVE; 360 px layout HAVE (tested). Stylus pressure: Pointer
Events `pressure` (Chrome/Edge ✅, Safari partial) — PLAN-P6 best-effort.
5000+ paths: SVG-DOM editing WILL degrade; mitigations planned (viewport
culling, simplified outline render, worker geometry, batching) — honest
target: smooth pan/zoom at 5k paths, full-anchor editing may lag (stated in UI
limits). Sharp 5%–6400% zoom: HAVE by viewBox design.

## 11. Shortcut conflicts (browser-reserved → alternatives)

| Illustrator | Browser reality | Plan |
|---|---|---|
| `Ctrl+N` New | **Reserved** (new window) — cannot intercept | Menu/button only |
| `Ctrl+W/T`, `Ctrl+Shift+T` | Reserved | Not used |
| `Ctrl+R` Rulers | Interceptable (`preventDefault`) in Chrome/Firefox | Use, test P1 |
| `Ctrl+D` Duplicate | Interceptable | Use |
| `Ctrl+S` Save, `Ctrl+P` Print | Interceptable | Use |
| `Ctrl+Y` Outline, `Ctrl+U` Smart Guides, `Ctrl+;` Guides, `Ctrl+8/7` compound/mask, `Ctrl+J` Join | Interceptable | Use |
| Our current `E` Eraser, `B` Compare-hold, `L` Lasso, `K` Knife | Differ from Illustrator (`E` Free Transform, `B` Brush, `Q` Lasso, `Shift+E` Eraser, `Shift+M` Shape Builder) | Phase 2 remaps to Illustrator defaults; compare-hold moves to `B`→ alt key (TBD with approval) |

## 12. License ledger (verified on npm registry, 2027-01-01)

| Package | Version | License | Use |
|---|---|---|---|
| paper | 0.17.1 | MIT ✅ | geometry kernel (Phase 3) |
| @svgedit/svgcanvas | 7.5.0 | MIT ✅ | evaluated, **not adopted** (§1) |
| opentype.js | 2.0.2 | MIT ✅ | text outlines (P4) |
| svg2pdf.js / jspdf | 2.10.0 / 4.2.1 | MIT ✅ | PDF export (P5) |
| pdf-lib | 1.17.1 | MIT ✅ | alternate PDF export (stale upstream) |
| martinez-polygon-clipping | 0.9.1 | MIT ✅ | possible boolean fallback (P3) |
| pdf.js (`pdfjs-dist`) | — | Apache-2.0 ✅ | PDF open (P5), verify version then |
| VTracer (vendored), MediaPipe selfie | 1.1.0 / 0.1.1675… | MIT-or-Apache / Apache-2.0 ✅ | already shipped |

Decisions needed from you:
- **DEC-1 Ghostscript (AGPL/GPL)** for full EPS import/true EPS rendering.
  Bundling it would make Vector Studio AGPL. Default plan avoids it (subset
  parser + our renderer). **Say the word only if you accept AGPL terms.**
- **DEC-2 HarfBuzz WASM** for Arabic text outlines (Phase 4) — license looks
  MIT-style but must be re-verified before use; Latin outlines don't need it.

## 13. Not possible in a browser (plain list)

Native `.ai` read/write (proprietary format; PDF layer only) · true CMYK
prepress/separations · Adobe CC Libraries & Adobe Fonts sync · ExtendScript
actions/scripts · Puppet Warp & 3D effects at Illustrator quality · perfect
PDF→editable-paths conversion (lossy by nature) · tear-off OS-level floating
panels · `Ctrl+N/W/T` shortcuts · guaranteed Adobe Stock acceptance
(we output to spec; Stock review is Adobe's).

## 14. Phase plan (your phases, mapped)

- **P1 Workspace**: menus (File/Edit/View/Window/Help…), dockable panels
  (Properties/Layers++/Align/Artboards/History/Image Trace/Export), rulers/
  guides/grid/smart guides/snapping/outline `Ctrl+Y`, Doc model §2, tabs +
  multiple artboards, units/presets, autosave + crash recovery, deep undo.
- **P2 Select & draw**: full tool set §4 (Pen first), transforms, arrange,
  select-same, isolation mode.
- **P3 Objects & paths**: Pathfinder via Paper.js worker kernel, compound/
  clipping/join/average/offset/outline stroke/simplify/blend, Shape Builder.
- **P4 Appearance & type**: fill/stroke/gradient/pattern/symbol systems,
  color/swatches/transparency/appearance panels, text (point/area/path),
  font upload, Create Outlines, Recolor Artwork.
- **P5 Files**: open SVG/PDF/(EPS subset), PDF export, EPS transparency
  warning + flatten, per-artboard/selection export, Adobe Stock preset export.
- **P6 Mobile & perf**: verified pinch/two-finger gestures, long-press,
  stylus pressure, 5k-path performance pass, worker offloading.

Every phase: unit tests for geometry, browser tests per control, export →
re-import visual compare, Ghostscript render of EPS (test-only WASM, never
bundled), production-build run desktop + mobile, zero console errors,
commit → deploy → feature table with PASS/FAIL/NOT TESTED + known bugs,
then **wait for your approval** before the next phase.

### Appendix — known current-state issues (honest list)
- Pinch zoom: implemented, **NOT TESTED** (no touch simulation harness yet).
- EPS vs Adobe Illustrator 10 itself: untested (conservative Level-2 subset; validated via Ghostscript-WASM + own renderer).
- Trace space caps at 1600 px long side (Stock preset P5 must raise this).
- Ctrl+O file-chooser: one observed headless flake in suite (passes isolated + with retry); kept visible in test info.
- Undo history cap 60 / snapshot-based (P1 Doc model + 500).
