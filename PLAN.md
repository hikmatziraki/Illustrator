# Vector Studio — proposed implementation plan

**Status:** Local-first hardening is in progress; no phase exit or release is claimed  
**Date:** 2027-01-01 (UTC)  
**Current session branch:** `arena/c145c009-illustrator`  
**Application source:** the working tree in this checkout

> **Historical planning note:** The Phase 0 proposal and approval gates below are retained for context. The original README-only/source-synchronization assumption has been resolved: the application source is now present in the working tree. The explicitly requested Typography increment is implemented in this working tree with local bundled fonts, editable vector outlines, document metadata, history, persistence, and export coverage. Current hardening and Typography work do not constitute Phase 1/Phase 2/Phase 3 exit approval, deployment, or a release claim.

## 1. Source and delivery assumptions

These assumptions must be confirmed before implementation:

1. **Source availability (resolved).** The original checkout contained only `README.md`; the application has since been materialized in the assigned working tree. The remote-ref inspection notes below are historical and are not a current source-availability blocker.
2. The application will remain a Next.js/React/TypeScript browser application, preserving the existing build/deployment configuration unless a separately approved migration says otherwise.
3. Engineering estimates assume one full-time engineer plus part-time QA/design for Phase 1, and additional engineering capacity for the larger Phase 2 scope. If only one engineer is available, use the upper elapsed ranges or extend them; do not compress testing to fit the estimate.
4. The target browser matrix will be confirmed before Phase 1: current Chrome, Edge, Firefox, and Safari desktop versions, plus mobile Chrome/Safari or an explicitly approved device lab. No browser support is claimed today.
5. Local-first processing remains the default. No artwork upload, cloud AI, Supabase connection, or external service is approved by this plan.
6. Test-only dependencies that are currently missing (for example Puppeteer/Chromium) may be declared or installed only after written approval. No dependency change is included in Phase 0.
7. The Adobe Stock-oriented preset needs a written product definition: intended file formats, color/alpha policy, pixel dimensions, object/layer structure, metadata, and acceptance/preflight checks. Adobe endorsement or marketplace acceptance must not be promised.
8. Time ranges are elapsed engineering estimates, not deadlines or commitments. Scope, browser/device, source-migration, or dependency changes require re-estimation and written approval.

## 2. Phase and time summary

| Phase | Purpose | Elapsed engineering range | Approximate engineering effort* | Required input / dependency |
|---|---|---:|---:|---|
| Phase 1 — Foundation, safety, and verification | Versioned authoritative model, correct geometry, command history, recovery, safe import foundations, worker lifecycle, accessibility baseline, and test/CI infrastructure | **5–7 weeks** | **5–8 person-weeks**, plus part-time QA | Approved source synchronization; requirements for schema/migration; test environment approval |
| Phase 2 — Core editor, interoperability, mobile/offline, and performance | Complete core editing/artboards/groups, model-driven exports, safe interoperability, stock preset, mobile/accessibility verification, and measured optimization | **12–18 weeks** | **16–28 person-weeks**, potentially with two engineers for parallel workstreams | Phase 1 exit approval; design/geometry decisions; device/browser lab; stock preset definition |
| Phase 3 — Advanced features and optional cloud/sync (optional) | Text, patterns/symbols, advanced effects/raster objects, and separately approved cloud/cross-device capabilities | **8–12 weeks** | **10–18 person-weeks** | Explicit scope approval; privacy/security review; cloud approval if applicable |
| Release hardening — core or approved advanced scope | Full regression, production build/deployment smoke tests, documentation, rollback, and release evidence | **4–6 weeks** | **4–6 person-weeks** | Approved release scope; deployment configuration and target environment |

\* Effort is an estimate, not a promise; QA, design, accessibility review, and device testing may require additional capacity. Phases 1, 2, release hardening, and optional Phase 3 are sequential unless a written plan explicitly approves overlap.

## 3. Phase 1 — Foundation, safety, and verification

### Objectives

Establish the durable foundation before adding more editor features. The goal is a versioned authoritative document model and safe, testable editing/persistence boundaries—not a claim that the current code already has them.

### Deliverables

1. **Versioned document/schema layer**
   - Define schema version, stable node IDs, parent/child relationships, explicit transforms, visibility/lock/appearance fields, artboard ownership/clipping policy, and migration rules.
   - Preserve a compatibility adapter for the existing `Doc`/`docToView` representation during migration.
   - Define and test per-path visibility, artboard export sizing/ownership, group-isolation commit-back, and clipboard/style preservation; the current source has gaps in each area.
   - Add strict validation and explicit errors for corrupt or unsupported documents; no silent data loss.

2. **Geometry and non-destructive editing core**
   - Correct cubic bounds, compound/subpath handling, transforms, and deterministic serialization.
   - Support all subpaths in anchor editing and define original-geometry preservation for non-destructive operations.
   - Establish a geometry interface so a future external geometry adapter can be evaluated without leaking into the document model.

3. **Per-document command/history model**
   - Replace global snapshot-only editing with command transactions or patches, per-document undo/redo, labels, and pointer-move coalescing.
   - Define memory budgets and tests for large documents. No performance result is assumed.

4. **Persistence and recovery**
   - Versioned native project save/open, legacy JSON migration, backup/export, and safe replacement.
   - Visible IndexedDB quota/corruption/recovery UX and tests for interrupted saves and multiple documents.

5. **Worker and input safety**
   - Add trace cancellation, progress, request versioning, stale-result protection, and explicit error recovery around the existing VTracer/WASM worker.
   - Define image pixel/memory budgets and malformed-input handling without changing the local-first tracing architecture.

6. **Safe SVG import foundation**
   - Replace or isolate the regex-based internal parser for any future user import with a real XML parser and sanitization policy.
   - Reject scripts, event handlers, unsafe external references, and active content before rendering. VTracer-generated SVG remains a separate trusted adapter.

7. **Accessibility and verification baseline**
   - Keyboard operation, focus trap/restoration, semantic status/live regions, accessible canvas alternatives, and initial contrast/reduced-motion audit.
   - Declare/document the missing test runner/browser dependencies after approval; add reproducible typecheck/lint/build and engine/browser test commands.
   - Write the reproducible 100/1,000/5,000-path benchmark protocol. The 5,000-path benchmark remains `NOT TESTED` until actually run with full environment/method/results.

### Dependencies

- Approved source synchronization into the current working branch.
- Product decision on schema version and legacy document compatibility.
- Test dependency/environment approval.
- Security review for any user SVG import.
- No Supabase or deployment work in this phase.

### Test strategy and exit criteria

- Unit tests for schema validation, migration, stable IDs, geometry bounds/transforms, compound paths, command inverse/patches, and per-document history.
- Worker tests for VTracer output, cancellation, stale requests, failures, and resource cleanup.
- Persistence tests for legacy saves, corrupt JSON, quota/eviction, interrupted save, and recovery.
- Security tests with malicious SVG fixtures and external-resource attempts.
- `npm run typecheck`, `npm run lint`, `npm run build`, and the approved engine/browser suites must have actual results; every required result must be `PASS` before exit.
- **Phase 1 exit requires written approval.** The benchmark protocol may be approved, but no 5,000-path performance claim is allowed without a separate executed benchmark.

## 4. Phase 2 — Core editor, interoperability, mobile/offline, and performance

Phase 2 is intentionally divided into two approval sub-gates so its larger scope does not hide unfinished work.

### 4A. Core editing and model-driven output

**Deliverables**

- Complete selection, numeric transforms, anchor/handle editing, drawing tools, alignment/distribution, layer/group operations, and multi-artboard ownership/clipping.
- Nested groups/layers and robust compound-path behavior where included in the approved scope.
- Boolean/offset/path operations only if a robust geometry implementation and tests are approved; otherwise explicitly defer them.
- Model-driven SVG, EPS, transparent PNG, and ZIP exports with explicit unsupported-feature/compatibility reports, including consistent single/multiple-artboard and per-part behavior.
- Correct Hide Selection/path visibility, complete group-isolation commit-back, and style-preserving clipboard behavior.
- Gradients/masks/color-management support only within the approved Phase 2 scope; no silent lossy EPS output.
- PDF export and PDF/EPS import only after a feasible browser implementation and compatibility policy are approved.

**Dependencies and risks**

- Phase 1 exit; geometry conformance; export target definitions; real PostScript renderer; browser canvas limits.
- Risks: compound-path correctness, transform drift, export fidelity, large canvas memory, and scope expansion.

### 4B. Stock preset, mobile/offline, accessibility, and performance

**Deliverables**

- A documented Adobe Stock-oriented preset/preflight profile based on the product's written requirements; no Adobe endorsement claim.
- Responsive mobile bottom-sheet/toolbar behavior, touch selection/pan/pinch, dedicated two-finger pan, touch targets, and stylus pressure/tilt/palm-rejection support or an approved fallback.
- English/Dari and RTL verification across editing, dialogs, exports, and mobile layouts.
- Offline/PWA behavior if included in the approved scope; otherwise record it as deferred rather than claiming it.
- Optional Supabase cloud save/auth only after separate written privacy/security approval and RLS/migration tests. No service interaction is implied.
- Reproducible 100/1,000/5,000-path benchmarks with full environment/method/raw results; optimize only from measured bottlenecks.
- Full desktop/mobile keyboard, screen-reader, focus, contrast, and reduced-motion validation.

**Dependencies and risks**

- Approved device/browser matrix and stock requirements.
- Real or emulated touch/stylus devices; assistive-technology testing.
- Offline/cache design if approved; cloud/privacy approval if cloud is included.
- Risks: browser differences, touch gesture conflicts, mobile memory, WASM/model loading, accessibility regressions, unmeasured 5,000-path performance, and unclear stock acceptance criteria.

### Phase 2 exit criteria

- All in-scope core workflows have actual `PASS` browser/engine results; failures are fixed or explicitly approved as deferred.
- Transparent PNG alpha and SVG round trips are verified; EPS is checked with a real renderer and target compatibility claims are limited to evidence.
- Mobile and accessibility requirements have documented results on the approved matrix; critical issues are resolved.
- Stock preset preflight tests pass against the written product definition, without claiming marketplace acceptance.
- Benchmark environment/method/raw results are attached; performance thresholds are either met or explicitly approved with a remediation plan.
- **Written Phase 2 exit approval is required before release hardening or optional Phase 3.**

## 5. Phase 3 — Advanced features and optional cloud/sync (optional)

This phase is not required for a core raster-to-vector release unless written approval adds it to the scope.

### Potential deliverables

- Text objects/typography with an explicit browser font/licensing/embedding policy. **Current increment:** bundled Inter/Roboto Mono outline editing is implemented; broader advanced-text scope remains subject to approval.
- Patterns, repeats, brushes, symbols, blend modes/effects, and embedded raster document objects.
- Cross-device sync and conflict resolution if cloud persistence is separately approved.
- General object-oriented local AI removal only after a privacy/model/security review; remote/cloud AI remains out of scope under the local-first constraint.

### Dependencies and exit criteria

- Written feature list, design, licensing/privacy review, and engineering estimate.
- Feature-specific round-trip, accessibility, mobile, migration, security, and performance tests.
- No advanced feature may silently rasterize, discard appearance, upload artwork, or break existing exports.
- **Separate written approval is required for this phase and for any Supabase/cloud interaction.**

## 6. Release hardening and deployment

### Deliverables

- Complete regression evidence for the approved release scope, including engine, browser, export, migration, security, accessibility, mobile, and performance suites.
- Production `npm run build` and `npm run start` smoke tests in the approved environment.
- Deployment configuration review and an approved preview/production smoke test; no deployment was performed in Phase 0.
- Final documentation for setup, supported formats, limitations, local persistence, English/Dari, mobile behavior, licenses, and rollback.
- Release checklist with actual results and a rollback plan.

### Release criteria

A release requires all of the following:

- Required tests are `PASS`; there are no open critical/high-severity data-loss, security, or export-corruption defects.
- Source/build/dependency versions are pinned and reproducible; typecheck/lint/build results are attached.
- SVG, transparent PNG, EPS, and ZIP behavior matches the documented scope; unsupported features produce explicit warnings.
- Legacy project migration/recovery tests pass without silent data loss.
- Approved desktop/mobile/browser and accessibility checks pass or have written, accepted exceptions.
- The 5,000-path benchmark, if required for release, has full environment/method/results and meets the approved budget.
- Deployment and any cloud service have separate written approval; rollback is tested or documented.
- **Written release approval is required.**

## 7. Test strategy and evidence requirements

| Test layer | Scope | Required evidence before claiming completion |
|---|---|---|
| Geometry/model unit tests | Bounds, curves, subpaths, transforms, groups, artboards, serialization, commands, history | Deterministic fixtures, expected values/tolerances, actual `PASS`/`FAIL` results |
| Migration/persistence tests | Legacy JSON, schema versions, corrupt data, IndexedDB quota/eviction/recovery | Fixture files, migration report, recovery result, no-silent-loss assertion |
| Worker/WASM tests | VTracer tracing, cancellation, progress, stale requests, malformed input, resource cleanup | Worker logs, request IDs, error/cancellation results, memory observations |
| Browser end-to-end tests | Intake, trace, draw/edit/select, save/recover, export, shortcuts, English/Dari | Served app URL, browser/version, viewport, console log, screenshots where useful, actual results |
| Export validation | SVG round trip, transparent PNG alpha, EPS real-renderer check, ZIP contents | Output files, parser/renderer versions, dimensions/alpha checks, compatibility report |
| Security tests | Malicious SVG, external references, malformed images, storage failures | Fixture corpus, blocked/active-content result, error handling evidence |
| Accessibility/mobile tests | Keyboard, focus, screen reader, contrast, reduced motion, RTL, touch/stylus, orientation | Device/browser matrix, assistive technology, test script/results, exceptions |
| Performance tests | 100/1,000/5,000 paths and large images | Full environment, deterministic fixture, raw timings/memory, repetitions, thresholds |
| Deployment tests | Production build/start, preview/prod smoke, rollback | Approved environment, build log, smoke results, rollback evidence |

The existing scripts `scripts/test-engine.mts`, `scripts/test-phase2-engine.mts`, `scripts/browser-test*.mjs`, and `scripts/render-eps.py` are starting points only. Their current Phase 0 results are all `NOT TESTED`; historical README claims do not count. The EPS Python script is a subset renderer, not a substitute for Ghostscript or another real PostScript renderer.

## 8. Risks and mitigations

| Risk type | Risk | Mitigation / approval required |
|---|---|---|
| Technical | Current flat/color-based model cannot safely support advanced editing or artboards | Versioned scene graph and migration first; no advanced feature before model exit gate |
| Technical | Anchor-only bounds and first-subpath editing produce incorrect geometry | Correct geometry core and conformance fixtures before transforms/exports |
| Technical | Snapshot history and SVG DOM may not scale to 5,000 paths | Measure first; command/patch history, spatial index, and optional Canvas only after evidence |
| Technical | Worker cancellation/progress and large-image memory are incomplete | Add lifecycle protocol and pixel budgets in Phase 1; test stale requests/cleanup |
| Security | Future SVG import could execute active content or load external resources | Real XML parser, sanitization, isolation, and malicious fixture tests before import |
| Product | Adobe Stock-oriented preset is not defined in source | Written requirements and preflight tests; no endorsement/acceptance claim |
| Product | English/Dari and mobile workflows may have layout/gesture gaps | Dedicated localization/RTL and device testing; no blanket mobile claim |
| Compatibility | SVG/EPS/PNG behavior differs across browsers and Adobe/PostScript tools | Explicit target matrix, real-renderer tests, compatibility reports, limited claims |
| Dependency | SVG-Edit maintainer-succession risk; Paper stable/RC and Fabric stable/beta differences | Avoid primary replacement in Phase 1; pin and test any later adapter; review notices |
| License/dependency | Dual-license and optional LGPL/transitive metadata require review | Complete license/dependency audit; written approval before GPL/AGPL additions or changes |
| Privacy | Dormant Supabase code could conflict with local-first expectations | Keep cloud flow unmounted until separately approved; test RLS/privacy and artwork handling |
| Delivery | Full source is not in the current session checkout | Approved source synchronization is a Phase 1 blocker; no unauthorized checkout/merge |
| Delivery | Estimates may be optimistic if only one engineer is available | Use upper ranges/extend schedule; do not skip tests or release gates |

## 9. Deferred or excluded functionality

The following are not promised by the core plan:

- Native Adobe Illustrator `.ai` authoring: **Not possible in this browser context — the proprietary native Adobe document/editor is unavailable; use only validated standards-based interoperability instead.**
- Marketplace upload/submission automation: **Out of scope — no marketplace account/API workflow was approved.**
- Remote/cloud AI processing: **Out of scope — local-first processing and artwork privacy are product constraints.**
- File System Access API/OPFS as an essential dependency: **Out of scope for the initial design — ordinary downloads and IndexedDB are the current persistence model.**
- Text, patterns/repeats/brushes/symbols, advanced blend/effects, embedded raster objects, and cross-device sync: optional Phase 3, requiring separate approval.
- TIFF/BMP/GIF intake and additional JPEG/WebP/TIFF/BMP exports: triage/defer unless explicitly prioritized; do not imply support.
- PDF export/import and general Boolean/offset operations: only within an approved Phase 2 scope with robust implementations and tests.
- Offline/PWA and Supabase cloud save: only within an approved scope; neither is currently verified or mounted as a complete workflow.

## 10. Approval requirements

Written approval is required for:

1. Starting Phase 1 and the source-synchronization approach.
2. Phase 1 exit, Phase 2 sub-gates, Phase 2 exit, optional Phase 3, release hardening, and final release.
3. Any dependency installation/addition/upgrade/removal, especially GPL/AGPL options or external geometry/editor libraries.
4. Any Supabase project/service interaction, cloud upload, authentication flow, or cross-device sync.
5. Any deployment, production configuration change, or external service connection.
6. Any Adobe compatibility, Adobe Stock, or marketplace acceptance claim beyond the tested evidence.
7. Any substitution for native Adobe `.ai` authoring, performance threshold change, or scope deferral that affects the agreed product.

**Current state:** the four Phase 0 documents are being produced; no implementation has been approved or started. Stop after the Phase 0 summary and wait for written approval before Phase 1.
