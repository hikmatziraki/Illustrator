# Vector Studio — architecture analysis and recommendation

**Status:** Historical Phase 0 architecture analysis; local-first hardening is in progress  
**Date:** 2027-01-01 (UTC)  
**Application source:** the current working tree (the fetched ref below is a historical snapshot)  
**Current session branch:** `arena/c145c009-illustrator`

> The assessment below describes the original fetched source. Current hardening retains the custom `Doc`/worker architecture and adds strict import/path validation, atomic persistence error handling, request-scoped worker cancellation, and stale-result protection. No external canvas replacement or performance benchmark is claimed.
>
> **Current Typography architecture addendum (2027-01-01):** `TextStyle` is serialized on stable `DocPath` objects in schema-v2 documents. `src/lib/typography.ts` loads only bundled local Inter/Roboto Mono TTFs and uses font metrics to generate ordinary SVG path data; `src/components/typography-panel.tsx` edits that metadata and commits through the same per-document history path as other artwork. Translation and positive uniform scaling update the stored metrics together. Unsupported affine transforms, direct anchor edits, and path splitting detach stale live-text metadata rather than allowing a later regeneration to reset the outline. Native JSON and IndexedDB retain both metadata and geometry; SVG/EPS/PNG/ZIP writers emit outlines. This is an incremental custom-model implementation, not a claim of a complete scene graph, Adobe text parity, or a performance benchmark.

## 1. Decision context and evidence limits

Vector Studio needs a local-first raster-to-vector workflow that can become a professional vector editor without losing its existing tracing, export, localization, mobile, or deployment foundations. The candidate architectures must therefore support more than drawing paths: they need a durable document model, deterministic editing/history, geometry correctness, safe import/export, worker-based tracing, accessible interaction, and measurable large-document behavior.

This document compares:

1. `@svgedit/svgcanvas` as an editor/canvas foundation;
2. a custom authoritative scene-graph/editor engine compatible with this repository;
3. Paper.js as a geometry/rendering alternative or hybrid geometry dependency;
4. Fabric.js as a canvas object-model alternative; and
5. a hybrid custom document engine with a dedicated geometry library, retained as a fallback rather than an implemented decision.

**No candidate was installed, imported into the app, integrated, or benchmarked.** All compatibility, behavior, security, accessibility, and performance assessments below are source/API review or planning judgments unless explicitly marked otherwise. The application itself was not executed. Historical README test claims are not evidence.

### Product constraints that must remain architectural invariants

- Local-first processing and no silent artwork upload.
- VTracer tracing through the existing WASM binary in a dedicated worker.
- Transparent PNG and SVG export, plus the existing EPS/ZIP workflows.
- A single authoritative document model, with rendering and export derived from it.
- English and Dari, including correct direction/layout behavior.
- Existing workflows/tools and the Next.js/build/deployment configuration must be preserved or explicitly migrated with approval.
- The Adobe Stock-oriented preset is a product requirement, but no named stock preset/preflight implementation was found; its exact acceptance criteria must be defined before Phase 2.

## 2. Current architecture assessment

### 2.1 What is strong

The fetched source contains a useful foundation rather than a blank slate:

- `src/lib/doc.ts` defines a `Doc` with artboards, color layers, paths, stable path IDs, group IDs/names, workspace settings, and immutable-style operations.
- `src/worker/trace.worker.ts` and `src/lib/vtracer/*` provide a local VTracer/WASM boundary; `public/vtracer_wasm_bg.wasm` and the Next WASM content-type configuration are present.
- `src/lib/svg.ts` and `src/lib/eps.ts` contain actual SVG/EPS generation code, and `app/page.tsx` contains PNG and JSZip export paths.
- `src/lib/idb.ts` provides local IndexedDB persistence; `i18n.ts` provides English/Dari dictionaries; `icons.tsx` contains original inline icons.
- `Artboard.tsx` already contains a substantial pointer/gesture, zoom/pan, selection, drawing, guide, and anchor-editing implementation.

These are source facts, not verified runtime capabilities.

### 2.2 Why the current model is not yet sufficient

The current `Doc` is closer to a traced-color-layer document than a complete authoritative professional scene graph:

| Current characteristic | Architectural consequence |
|---|---|
| Paths store coordinates directly in SVG `d`; no per-path transform matrix | Scale/rotate/skew operations can destroy original geometry and make non-destructive editing/history difficult. |
| Layers are primarily VTracer color buckets | Color-based reordering is useful, but it is not a general nested layer/sublayer model. |
| Groups are a flat ID-to-name record referenced by paths | Nested groups, group transforms, inherited appearance, and group-level history cannot be represented cleanly. |
| Artboards are records, not owners of object collections/clipping | Multi-artboard content visibility, placement, and export need an explicit ownership model. `buildFor` applies artboard dimensions/origin only when there are multiple artboards; per-part ZIP has separate sizing behavior. |
| Per-path visibility is recorded but not consumed by the inspected render/export path | `hiddenKeys` is produced by `docToView` but unused elsewhere; source indicates Hide Selection may not hide individual paths. This requires browser reproduction and an adapter fix. |
| Group isolation and clipboard are partial adapters | Isolation commit-back merges original IDs/selected fields, and clipboard stores geometry/layer color/group rather than all styles. These need explicit non-destructive semantics. |
| `docToView` derives legacy views alongside `Doc` | The same edit can drift between the authoritative document, queue result, path metadata, and canvas view unless one source is enforced. |
| `serializeDoc`/`parseDoc` are basic JSON/shallow validation | There is no verified schema version, migration, safe corrupt-file recovery, or compatibility policy. |
| Full `Doc` snapshots are used for undo/redo, capped at 500 | History is simple but memory-heavy on large documents and global rather than independent per document. |
| SVG DOM is the preview representation | It is useful for interaction and accessibility, but large-document rendering/hit testing needs measurement and possibly an additional derived renderer. |
| `pathBBox` uses anchors rather than cubic extrema | Selection, alignment, guides, and background operations can be geometrically wrong for curves. |
| Anchor editing is limited to the first subpath of multi-subpath paths | Compound paths require a real subpath-aware editing model. |

**Conclusion:** replacing the UI with an external canvas is not the first priority. The missing foundation is the authoritative, versioned document/command/geometry core. A candidate editor can be evaluated later only if it preserves that core and the local tracing pipeline.

## 3. Candidate metadata and dependency-health snapshot

Metadata below was retrieved from npm registry and GitHub API responses on the audit date. It is a snapshot, not a guarantee of future maintenance or compatibility. Issue counts from GitHub's repository endpoint include pull requests unless separately filtered; they are risk signals, not quality scores.

| Candidate | npm release inspected | License metadata | Declared runtime/package information | Repository/release/maintenance evidence | Compatibility and health caveats |
|---|---|---|---|---|---|
| `@svgedit/svgcanvas` | `7.5.0`, published 2026-12-07 | MIT in npm package and SVG-Edit repository | `type: module`; `main: dist/svgcanvas.js`; root `svgcanvas.d.ts`; engines `^22.18.0 || >=24.11.0` | SVG-Edit `v7.5.0` release; repository not archived and recently pushed. GitHub reported 53 open issues/PRs; issue #1122 is an open maintainer-succession request. | Current Node `v22.22.3` satisfies the declared Node range, but Next/React/browser bundling and SSR behavior are **NOT TESTED**. The API exposes DOM elements as well as SVG/JSON, so an authoritative-model adapter is required if used. Do not assume full SVG-Edit app assets/extensions are covered by the package license. |
| `paper` | stable npm `0.17.1`, published 2026-12-25; repository `main` package is `1.0.0-rc.10` | npm says MIT; GitHub license API says `NOASSERTION`, while `LICENSE.txt` contains the MIT license and copyright notice | Stable `main: dist/paper-full.js`, browser mappings for Node-only modules, types in `dist/paper.d.ts`; repository RC uses ESM and has `acorn` dependency | Active repository with recent pushes and `v0.17.1` release; five open issues/PRs reported at inspection. RC issue #2934 concerns running boolean/offset operations in workers. | Stable and RC are different compatibility targets. Paper is geometry/canvas-oriented, not a ready-made replacement for this app's React/SVG document/UI. Boolean/offset availability must be checked against the exact chosen release. No integration or performance test was run. |
| `fabric` | stable npm `7.4.0`, published 2026-05-18; repository `main` package is `7.5.0-beta.2` | MIT | Stable npm metadata: `module: ./dist/index.mjs`, types `./dist/index.d.ts`, Node `>=20.0.0`; repository beta has workspace dependencies | Active repository with recent pushes; GitHub reported 267 open issues/PRs and 46 non-PR issues in the first page. Recent open issues include SVG import/parser and bounding-box reports. | Canvas object model is not automatically a serializable authoritative SVG scene graph. Import/export and transform semantics need an adapter and regression suite. Stable versus beta must not be conflated. No integration or benchmark was run. |
| Custom authoritative engine | Existing repository code, no new package required for the core | Vector Studio project is MIT; third-party code remains under its own licenses | Next/React/TypeScript browser application; existing worker/WASM boundary | Can evolve incrementally with repository-owned tests and migrations. | Largest implementation and testing burden; geometry, performance, accessibility, and migration must be built and verified rather than inherited. |
| Custom engine + Paper geometry adapter | Potential future hybrid; no dependency added | Would require Paper MIT notice and review of the exact release | Would retain custom `Doc`/commands/UI and use Paper only behind a geometry interface | Could provide tested path/boolean/offset functionality if the chosen release supports it. | Adds a second geometry/coordinate/rendering model and release-channel risk. It is a fallback, not the recommended starting point. |

### External evidence links

- npm package metadata: [SVG canvas](https://registry.npmjs.org/@svgedit/svgcanvas), [Paper](https://registry.npmjs.org/paper), [Fabric](https://registry.npmjs.org/fabric), [VTracer](https://registry.npmjs.org/@visioncortex/vtracer).
- Repositories: [SVG-Edit](https://github.com/SVG-Edit/svgedit), [Paper.js](https://github.com/paperjs/paper.js), [Fabric.js](https://github.com/fabricjs/fabric.js).
- SVG-Edit maintainer-succession issue [#1122](https://github.com/SVG-Edit/svgedit/issues/1122); open geometry/import reports [#1107](https://github.com/SVG-Edit/svgedit/issues/1107) and [#1108](https://github.com/SVG-Edit/svgedit/issues/1108). These were inspected as reports, **not reproduced** in version 7.5.0.
- Paper RC worker issue [#2934](https://github.com/paperjs/paper.js/issues/2934). This does not establish that every required operation is available in stable `0.17.1`.

## 4. Detailed candidate review

### 4.1 `@svgedit/svgcanvas` / SVG-Edit

#### What it offers

The inspected `packages/svgcanvas/svgcanvas.d.ts` exposes a substantial editor API: an `SvgCanvas` constructor taking an `HTMLElement`, SVG DOM/JSON import and export, selection and layer operations, path-node editing, transforms, grouping, attributes, raster export, history commands, and an `UndoManager`. This makes it a useful reference for editor interaction and command-boundary design.

#### Why it is not a drop-in authoritative replacement

- Its public API is centered on `Element`, `SVGSVGElement`, SVG strings, and editor context. A custom `Doc` can be an adapter source, but the candidate does not by itself prove a versioned, renderer-independent document model.
- The existing app has color-layer-derived queue results and custom geometry/export code. Replacing those with SVG-Edit would require mapping artboards, groups, stable IDs, trace provenance, export behavior, and non-destructive transforms.
- `importSvgString`/`importSvgAsShapes` must not be treated as a security boundary. User SVG import still needs XML parsing, sanitization, external-resource policy, and compatibility reporting.
- The package declares a Node engine range and a bundled `dist` entry. A Next 16/React 19 client integration would need a real browser bundle/SSR test; no such test was performed.
- SVG-Edit issue #1122 says the current maintainer intends to stop maintaining the project and is seeking maintainers. Recent repository activity and the `v7.5.0` release do not eliminate that succession risk.
- Open reports #1107 and #1108 concern path-node/display mismatch and imported-SVG editing/recoloring in version 7.4.2. They were not reproduced in 7.5.0, but they make compatibility regression tests essential if the candidate is considered.

#### Cross-cutting fit

| Dimension | Assessment for SVG-Edit |
|---|---|
| Geometry/transforms | Path-node and transform APIs are promising; exact curve bounds, compound paths, Boolean operations, and non-destructive transforms require verification. |
| Rendering/hit testing/selection | DOM/SVG-based editor with selection and node handles; large-document performance and touch behavior are unmeasured. |
| Serialization/import/export | JSON snapshots and SVG import/export APIs exist; safe general import, schema migration, and EPS/PNG parity are not established. |
| Non-destructive behavior/undo | History commands and `UndoManager` are relevant strengths, but integration with the custom authoritative model and memory behavior must be tested. |
| Performance | No candidate benchmark; DOM size, selection scans, and history memory may matter at 5,000 paths. |
| Accessibility/extensibility | Editor extensions/events exist, but accessible canvas/keyboard/mobile behavior requires a separate audit; no accessibility test was run. |
| Testing/migration | Candidate has its own tests, but no compatibility/migration test against Vector Studio documents was performed. |

**Decision:** retain as a reference and possible later adapter evaluation, not as the Phase 1 foundation. The maintainer-succession warning and DOM-centric integration cost prevent a low-risk recommendation.

### 4.2 Paper.js

#### What it offers

Paper.js is a vector graphics scripting engine with path, compound path, group/layer, matrix/transform, hit-testing, and Canvas rendering concepts. It is a credible geometry/rendering library and could be isolated behind an adapter without replacing the document model.

The stable npm package is `0.17.1`; the repository's current `main` package identifies `1.0.0-rc.10`. The RC contains more modern tooling and issue activity around boolean/offset operations in workers. Those are different release channels and must be evaluated separately.

#### Why it is not a drop-in authoritative replacement

- Paper's object model is primarily a vector scripting/canvas model. It does not automatically supply Vector Studio's React UI, color-layer tracing semantics, artboard ownership, local IndexedDB recovery, English/Dari UI, EPS writer, or transparent SVG/PNG export policy.
- Using Paper for rendering while retaining the current SVG renderer would create two geometry/rendering paths. They must share one coordinate system and produce identical selection/export results.
- SVG import/export and hit testing need explicit tests, especially for untrusted SVG, cubic bounds, compound paths, transforms, and non-destructive behavior.
- Paper's GitHub license API reports `NOASSERTION`, but `LICENSE.txt` contains MIT. This is a metadata/notice-review issue, not a reason to claim the project is unlicensed.
- No Paper integration, browser compatibility, geometry conformance, accessibility, migration, or performance test was performed.

#### Cross-cutting fit

| Dimension | Assessment for Paper.js |
|---|---|
| Geometry/transforms | Strong candidate for tested path/matrix operations; exact stable-versus-RC feature support and tolerances must be established. |
| Rendering/hit testing/selection | Canvas-oriented and potentially useful for large documents; existing SVG preview/accessibility would need a deliberate adapter or replacement. |
| Serialization/import/export | Project/item serialization and SVG facilities require verification; custom EPS/PNG and safe import policies remain necessary. |
| Non-destructive behavior/undo | Could support geometry operations, but authoritative IDs, original geometry, commands, and snapshots still belong in the custom model. |
| Performance | No benchmark; Canvas may help rendering but Boolean/offset/hit-test costs are workload-dependent. |
| Accessibility/extensibility | Canvas rendering does not provide accessible object semantics by itself; custom DOM overlays/controls are required. |
| Testing/migration | Active tests and recent development are positive signals; no Vector Studio migration/conformance test exists. |

**Decision:** evaluate only as an optional geometry adapter if the custom geometry suite exposes a need that cannot be met safely. Do not replace the whole editor with Paper in Phase 1.

### 4.3 Fabric.js

#### What it offers

Fabric is an active Canvas object model with SVG-to-canvas parsing and Canvas-to-SVG facilities. It could provide object transforms, interaction, and rendering for a different editor architecture.

The stable npm release is `7.4.0`; the repository `main` package is `7.5.0-beta.2`. The stable npm package declares Node `>=20.0.0` and MIT metadata. The repository has a large open issue/PR backlog and recent reports involving SVG import, path parsing, and bounding boxes.

#### Why it is not the recommended fit

- Fabric's Canvas object model is not the same as the existing SVG DOM/derived `Doc` architecture. A custom adapter would be needed for authoritative IDs, artboards, color layers, SVG/EPS output, and stable serialization.
- SVG import/export must be treated as a compatibility boundary, not a guarantee. Recent open parser/bounding-box issues are relevant risks, not reproduced defects in this app.
- Replacing the current renderer would require rebuilding or adapting selection overlays, anchor editing, guides, accessible DOM controls, and mobile gesture behavior.
- No Fabric integration, browser compatibility, accessibility, migration, or performance test was performed.

#### Cross-cutting fit

| Dimension | Assessment for Fabric.js |
|---|---|
| Geometry/transforms | Object transforms are a strength, but path topology, Boolean operations, and non-destructive geometry require explicit support. |
| Rendering/hit testing/selection | Canvas-centric and potentially useful for interaction; existing SVG rendering and accessible overlays would need replacement/adapters. |
| Serialization/import/export | SVG parser/serializer exists as a facility, but safe import, schema migration, EPS/PNG fidelity, and model mapping are untested. |
| Non-destructive behavior/undo | Custom command/history and original-geometry policy would still be required. |
| Performance | No benchmark; Canvas performance cannot be assumed to solve a 5,000-path SVG workload. |
| Accessibility/extensibility | Custom accessible controls and canvas alternatives remain necessary; extension APIs do not remove that obligation. |
| Testing/migration | Active development is positive, but the issue backlog and stable/beta difference require a targeted compatibility review. |

**Decision:** not recommended as the primary foundation for this repository. Reconsider only if a future product decision explicitly moves to a Canvas-first editor and accepts the associated migration cost.

### 4.4 Custom authoritative scene-graph/editor engine

#### Recommended shape

Use a repository-owned, versioned document model as the only source of truth. Keep React responsible for UI state and the existing worker responsible for raster tracing. Derive SVG, Canvas, hit-testing, history, and export views from that model.

A practical initial object model should include:

```text
Document (schemaVersion, id, name, units, artboards, root nodes, sequence)
  Artboard (id, rect, name, background, ownership/clipping policy)
  Node (stable id, type, parent, transform, visibility, locked, appearance)
    PathNode (original geometry, subpaths, fill/stroke, provenance)
    GroupNode (children, inherited transform/appearance)
    future TextNode / RasterNode / gradient/mask nodes only when specified
Command (stable id, label, inverse/patch, affected IDs, transaction boundary)
History (per-document undo/redo stacks, coalescing rules, memory budget)
Renderer adapter (model -> SVG DOM and optionally Canvas)
Geometry adapter (parse/serialize, bounds, transforms, hit tests, future Booleans)
Export adapter (SVG, EPS subset, PNG rasterization, ZIP)
Persistence adapter (versioned JSON, IndexedDB, migration/recovery)
Trace adapter (RGBA -> worker -> VTracer SVG -> model nodes)
```

This is a design proposal, not code implemented in Phase 0.

#### Advantages

- Directly compatible with the existing `Doc`, stable path IDs, local tracing, exports, and Next/React structure.
- Allows incremental migration rather than a risky UI/engine replacement.
- Makes transforms, nested groups, artboard ownership, schema migration, command history, and non-destructive behavior explicit.
- Keeps local-first processing and the VTracer/WASM/worker path intact.
- Lets the project choose SVG or Canvas rendering based on measured requirements instead of assuming a library's renderer is sufficient.
- Supports repository-owned geometry, migration, accessibility, and regression tests.

#### Costs and risks

- Substantial engineering effort and a larger test obligation than adopting a library.
- Geometry robustness (cubic bounds, compound paths, slicing, future Booleans) must be built carefully.
- Large-document performance and memory are unproven; full snapshots and SVG DOM may need optimization.
- Accessibility and mobile behavior cannot be inherited from a canvas library; they require explicit design.
- A custom importer must not become an unsafe regex-based general SVG parser.

#### Cross-cutting fit

| Dimension | Assessment for custom engine |
|---|---|
| Geometry/transforms | Full control over cubic bounds, subpaths, matrices, original geometry, and future Boolean support; highest ownership burden. |
| Rendering/hit testing/selection | Can retain current SVG DOM initially, add spatial indexing/culling/Canvas later, and preserve accessible overlays. |
| Serialization/import/export | Versioned schema and model-driven adapters are possible; safe import and export fidelity still need implementation/tests. |
| Non-destructive behavior/undo | Can store original geometry plus commands/patches, with per-document history and transaction boundaries. |
| Performance | Can measure and optimize deliberately; no current performance guarantee. |
| Accessibility/extensibility | Can design keyboard/focus/screen-reader semantics, mobile gestures, and a typed tool/command API. |
| Testing/migration | Can add deterministic unit/browser/migration/export/performance suites and preserve legacy save fixtures. |

**Decision:** recommended foundation, implemented incrementally with approval gates. It is not a claim that the current custom code already satisfies the target.

### 4.5 Hybrid: custom document engine plus dedicated geometry library

A hybrid could retain the custom `Doc`, React UI, worker, and export adapters while using Paper.js (or another explicitly approved geometry library) only for selected operations such as cubic bounds, path transforms, Boolean operations, or offsetting.

This avoids rewriting the document/UI but introduces:

- a second geometry representation and coordinate/matrix conversion layer;
- stable-versus-RC dependency selection and license/notice review;
- parity tests between custom and library geometry;
- potential worker/browser bundling and performance differences; and
- migration risk if library objects leak into the authoritative model.

**Decision:** keep as a contingency. Start with a small geometry interface and tests; only add an external geometry dependency after a measured, approved need. No such dependency was added.

## 5. Cross-cutting architecture comparison

The following summarizes the required review dimensions. “Available” refers to an inspected API or source facility, not a verified app result.

| Dimension | SVG-Edit | Paper.js | Fabric.js | Custom authoritative engine |
|---|---|---|---|---|
| Best fit | DOM/SVG editor interactions and path-node commands | Geometry scripting and Canvas vector operations | Canvas object interaction/rendering | Repository-owned durable document and editor semantics |
| Authoritative model | DOM/SVG-centric; adapter required | Item/project model; adapter required for app semantics | Canvas object model; adapter required | Directly designed around versioned `Doc`/nodes; still to be implemented |
| Geometry | Path nodes/transforms; full conformance untested | Strong candidate; exact stable/RC features untested | Object transforms; topology/Boolean scope untested | Must implement/test; can expose geometry interface |
| Transforms/non-destructive | APIs exist; original geometry/migration untested | Matrix/path APIs; original geometry policy external | Object transforms; original geometry policy external | Can preserve original geometry and explicit transforms |
| Rendering | SVG DOM | Canvas | Canvas | Current SVG DOM plus optional measured Canvas adapter |
| Hit testing/selection | Built-in editor selection; scale untested | Built-in candidate; integration untested | Built-in candidate; integration untested | Can use spatial index and true bounds; currently partial |
| Serialization/migration | JSON/SVG APIs; schema/versioning untested | Item/project APIs; app schema external | Object serialization; app schema external | Versioned JSON/migrations can be owned and tested |
| Import security/export | Import APIs require sanitization; EPS/PNG parity external | Import/export require policy; EPS/PNG external | Import/export require policy; EPS/PNG external | Model-driven adapters; safe parser and fidelity tests required |
| Undo/history | `UndoManager`/history commands are relevant | External history required | External history required | Per-document commands/patches and memory budget possible |
| Performance | No benchmark | No benchmark | No benchmark | No benchmark; explicit optimization path |
| Accessibility | Requires audit; DOM controls alone insufficient | Canvas semantics require custom alternatives | Canvas semantics require custom alternatives | Can design keyboard/focus/screen-reader/mobile semantics |
| Extensibility | Extensions/events | Geometry/project APIs | Object/canvas APIs | Typed tools/commands/renderers/exporters; plugin security policy needed |
| Testing | Candidate tests exist; app compatibility not run | Candidate tests exist; app compatibility not run | Candidate tests exist; app compatibility not run | Must add deterministic model/geometry/browser/export/migration suites |
| Maintenance/license | MIT; active release but succession warning | MIT license file despite NOASSERTION API; stable/RC split | MIT; active but large issue backlog and stable/beta split | MIT project; full control of notices and maintenance |

## 6. Recommended target architecture

### 6.1 Recommendation

**Adopt an incremental custom authoritative scene-graph/editor engine compatible with this repository, while retaining VTracer/WASM/worker tracing. Do not adopt SVG-Edit, Paper.js, or Fabric.js as the primary editor replacement in Phase 1.**

This is the best fit because the repository already has the important local processing and document/export foundations, while the main deficit is the authoritative model and correctness/validation layer. SVG-Edit is useful as a reference but has integration and maintenance-succession risk; Paper and Fabric are better evaluated as specialized geometry/canvas options than as whole-app replacements.

### 6.2 Proposed boundaries

```text
React UI / accessibility / mobile controls
  -> Editor command dispatcher (one authoritative mutation path)
       -> versioned Document / scene graph / per-document history
       -> Geometry service (bounds, transforms, hit testing, future topology)
       -> Renderer adapters (SVG DOM now; Canvas only after measurement)
       -> Export adapters (SVG, EPS subset, PNG, ZIP)
       -> Persistence adapters (versioned JSON, IndexedDB, migration/recovery)

Raster File -> decode/preprocess -> trace.worker.ts
              -> VTracer WASM -> SVG result -> model importer for trusted VTracer output
              -> Document nodes / queue result
```

The trace result may be imported into the model through a narrowly scoped, tested adapter for VTracer-generated SVG. It must not be confused with a safe general user-SVG importer.

### 6.3 Phase 1 model and history requirements

- Add a schema version and explicit migration from the current `Doc` JSON shape; retain legacy fixtures and reject corrupt data visibly.
- Give every node a stable ID and explicit parent/transform/visibility/lock/appearance fields; preserve original path geometry where edits are non-destructive.
- Define artboard ownership/clipping and nested group semantics before advanced features depend on them.
- Replace global full-snapshot-only history with per-document command transactions or patches after measuring the current behavior. Coalesce pointer moves and define undo labels.
- Keep React UI state separate from document state. Ensure `docToView` is a temporary adapter, not a second authoritative copy.
- Correct curve bounds and support all subpaths in anchor editing; add geometric regression fixtures.

### 6.4 Rendering, hit testing, and performance strategy

- Retain SVG DOM for the first compatible renderer because it already supports the current overlays and inspectable output.
- Add a spatial index and accurate bounding boxes before optimizing interaction; measure before adding Canvas/WebGL/OffscreenCanvas.
- If Canvas becomes necessary, derive it from the same model and keep an accessible DOM representation/control layer. Do not let the two renderers diverge.
- Define budgets for path count, anchor count, memory, pan/zoom/select/edit latency, trace cancellation, autosave, and export. No numeric budget is claimed as measured yet.

### 6.5 Import/export and worker strategy

- Retain local VTracer/WASM tracing and add cancellation, progress, request versioning, and error recovery.
- Use a real XML parser and sanitization for any future user SVG import; reject active content and unsafe external references before rendering.
- Keep SVG/EPS/PNG/ZIP exporters model-driven and explicit about unsupported features. EPS remains a limited PostScript subset until real-renderer tests prove otherwise.
- Define the Adobe Stock-oriented preset as a documented output/preflight profile, with no claim of Adobe endorsement or marketplace acceptance.

### 6.6 Accessibility, mobile, and extensibility

- Build keyboard operation, focus management, semantic status/live regions, contrast/reduced-motion checks, and canvas alternatives into the command/UI layer.
- Preserve English/Dari and RTL behavior; test Arabic-script and mixed-direction content.
- Treat touch/stylus as first-class input: dedicated pan/pinch behavior, touch targets, pressure/tilt/palm rejection where supported, and safe fallbacks.
- Expose typed tools/commands/renderer/export interfaces for extensions. Do not allow untrusted plugins or SVG to execute arbitrary active content.

### 6.7 Testing and migration strategy

1. Geometry conformance: cubic bounds, transforms, compound paths, subpath editing, slicing, simplification, and deterministic serialization.
2. Model tests: stable IDs, nested groups, artboards, non-destructive edits, command inverse/patches, and per-document history.
3. Migration tests: current legacy JSON, future schema versions, corrupt files, missing fields, and no-silent-data-loss checks.
4. Worker tests: VTracer output, cancellation, stale requests, errors, progress, and memory limits.
5. Browser/export tests: SVG round trips, transparent PNG alpha, EPS with a real renderer, ZIP contents, and compatibility reports.
6. Accessibility/mobile tests: keyboard, screen reader, focus, contrast, RTL, touch, stylus, orientation, and small screens.
7. Performance tests: reproducible path-count benchmarks and memory measurements, including the required 5,000-path case.

## 7. Required 5,000-path benchmark

### Status: `NOT TESTED`

No reproducible 5,000-path benchmark was run. There are no valid full environment, method, or result measurements to report. In particular, no timing, memory, browser, or performance-pass claim is made.

The current Phase 0 environment only establishes that Node `v22.22.3` and npm `10.9.8` are available; it has no installed application dependencies, Chromium, Puppeteer, or Pillow. That is not a benchmark environment for the application.

A future benchmark must include all of the following before it can be called reproducible:

| Required field | Required content |
|---|---|
| Environment | OS, CPU, memory, browser name/version, browser flags, Next production build, Node/npm versions, dependency lockfile hash, viewport, device pixel ratio, and whether mobile emulation or a real device was used. |
| Fixture | Deterministically generated 5,000 paths with documented command type, anchor/curve counts, subpaths, groups/layers, bounds, transforms, and seed; include the generated fixture or a reproducible generator. |
| Method | Warm/cold start, number of repetitions, pan/zoom/select/move/anchor-edit/undo/redo/autosave/export operations, trace input if included, and exact measurement points. |
| Metrics | Operation duration distribution, frame/interaction latency where measured, JS heap/memory, worker time, output size, and error count; include raw results rather than only averages. |
| Results | Actual values and pass/fail thresholds for every metric, with failures and outliers disclosed. |
| Comparison | Same fixture and environment for each candidate architecture; no cross-browser or cross-build comparisons without normalization. |

Until those fields and actual results exist, every candidate's performance remains **NOT TESTED**.

## 8. Migration and dependency plan

### Migration from the current implementation

1. Freeze a copy of the current legacy document format and representative save files as test fixtures (without changing the repository in Phase 0).
2. Introduce the versioned model behind adapters; keep `docToView` only as a temporary compatibility layer.
3. Migrate old documents explicitly, preserving IDs where possible and reporting any lossy conversion.
4. Move editing commands and history onto the model; retain existing tools as adapters where practical.
5. Validate SVG/PNG/EPS/ZIP output and local recovery before retiring old code.
6. Add performance/mobile/accessibility gates before replacing the renderer or adding external geometry dependencies.

### Dependency health and licensing

- The current lockfile has 170 package entries; direct and transitive license metadata includes MIT, Apache-2.0, MPL, ISC, BSD, dual-license, and optional LGPL metadata. A complete legal/dependency audit has not been performed.
- SVG-Edit, Paper, and Fabric are MIT in the inspected package/license evidence, but exact bundled notices and transitive dependencies must be reviewed if any is adopted.
- SVG-Edit's maintainer-succession issue is a maintenance risk even though the repository is active at inspection.
- Paper's stable/RC split and Fabric's stable/beta split require an explicit release pin and compatibility suite.
- VTracer remains `MIT OR Apache-2.0` metadata; MediaPipe is Apache-2.0 metadata; JSZip is `MIT OR GPL-3.0-or-later`. Any new GPL/AGPL dependency or external service requires written approval and a fresh review.
- No dependency installation, upgrade, removal, integration, `npm audit`, or deployment change was performed.

## 9. Final recommendation and approval gate

The recommended sequence is:

1. Establish the versioned authoritative model, safe persistence/migration, correct geometry, and per-document command history.
2. Preserve and test local VTracer/WASM/worker tracing and the existing SVG/PNG/EPS/ZIP adapters.
3. Add safe import, compatibility reporting, mobile/accessibility, and offline behavior in measured phases.
4. Optimize rendering/hit testing only from reproducible benchmarks; evaluate Paper.js solely as a possible geometry adapter if needed.
5. Define and validate the Adobe Stock-oriented preset and any Adobe interoperability claims separately.

This recommendation does not implement anything. Phase 1 must wait for written approval.
