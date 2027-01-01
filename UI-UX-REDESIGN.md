# Vector Studio — Professional Workspace Redesign Specification

**Status:** Stage A product/design specification with implemented workspace, appearance, and Typography increments; no phase exit or release claim  
**Date:** 2027-01-01 (UTC)  
**Branch:** `arena/c145c009-illustrator`  
**Product constraint:** local-first, browser-native, no Supabase or production deployment

> **Current implementation note (2027-01-01):** The redesigned shell, document tabs, grouped tools, docked/mobile panels, appearance controls, and validated gradient/EPS warnings are integrated. The Typography panel rail (short label “Type”, not a top-level Type menu) opens a real local-font outline editor on desktop and mobile; panel switching preserves selection, panel-body scrolling resets between tabs, and mobile controls retain usable touch targets. Typography uses the existing `Doc` and history/persistence paths rather than a separate canvas model. The specification below remains the design contract; current executed evidence and limitations are recorded in `FEATURES.md` section 9.

## 1. Product decision

Vector Studio will be presented as a focused vector design workspace, not as a raster-to-SVG landing page. The canvas remains the primary workspace. Tracing is one editing workflow inside the application, alongside drawing, selection, object organization, precise appearance controls, document management, and export.

The existing `Doc` model, per-document history, IndexedDB persistence, VTracer/WASM worker, SVG import validation, and export code remain the foundation. The UI will be refactored around that model rather than replacing working subsystems.

### Reference workflow findings

- Photopea's documented workspace uses a persistent top menu, a contextual options row, a left tool strip, document tabs above the central work area, and a right sidebar whose panels can be collapsed or opened from Window. Related tools are grouped behind tool buttons. [1](https://www.photopea.com/learn/workspace)
- Illustrator's Essentials workspace places tools on the left, artwork in the center, and Properties/Layers/Library panels on the right. Properties is contextual: Transform and Appearance change with the selected object, while document/artboard controls appear when nothing is selected. [2](https://helpx.adobe.com/in_hi/illustrator/how-to/basics-essentials-workspace-illustrator.html)
- The redesign borrows these *interaction patterns*, not branding, logos, icons, or exact interface artwork. Vector Studio retains an independent geometric mark and original icon set.

### Current-state audit

The current source has a real document model and substantial editing functionality, but its presentation is a single canvas with a floating tool bar and a tabbed right panel. The current mobile view hides most desktop navigation and exposes only a compact tool strip. This is the principal product gap.

Before screenshots were captured:

- Desktop: `test-output/workspace-desktop-before.png` at 1440 × 900.
- Mobile: `test-output/workspace-mobile-before.png` at 390 × 844.
- The browser smoke run reported no page errors.

The current lint and fixture issues remain engineering blockers, not reasons to claim a green release: full lint previously reported errors, and the broad browser suite's portrait test requires a real fixture. Those will be resolved and rerun with the workspace work.

## 2. Design system

### Visual direction

A calm, high-contrast professional dark workspace with an equivalent light theme. The interface uses compact type, thin borders, restrained shadows, and small corner radii. Canvas chrome is quiet; selection and active tools carry the strongest accent color. No decorative gradients, large marketing cards, or faux product branding.

### Tokens

| Token | Desktop dark | Light | Use |
|---|---|---|---|
| `--vs-app` | `#101216` | `#e9edf2` | application background |
| `--vs-chrome` | `#181b21` | `#ffffff` | menus and panels |
| `--vs-raised` | `#20242b` | `#f5f7fa` | fields and hover surfaces |
| `--vs-border` | `#343a45` | `#d5dce5` | separators and input borders |
| `--vs-text` | `#edf0f4` | `#172033` | primary text |
| `--vs-muted` | `#9aa5b4` | `#5c6878` | secondary text |
| `--vs-accent` | `#6c8cff` | `#315fd1` | active tool/selection |
| `--vs-canvas` | `#272b32` | `#dce2ea` | pasteboard |
| `--vs-danger` | `#ff7b72` | `#b42318` | destructive actions |

Spacing is based on a 4 px grid. Desktop chrome is 40–48 px high; panel width is 320 px by default and can be resized between 240 and 480 px. Desktop tool targets are 36 px; mobile primary targets are at least 48 px. Focus uses a visible 2 px accent outline. Reduced-motion preferences disable nonessential transitions.

## 3. Desktop workspace

### Region A — application header (48 px)

- Original Vector Studio mark and name at the inline-start.
- Menus: **File, Edit, Object, Path, Layer, Type, Select, View, Window, Help**.
- Only commands implemented in the current increment are exposed. Incomplete commands are not presented as finished features; the specification and limitations document identify them separately.
- Right side: save state, undo, redo, workspace selector, theme selector, and a compact settings command.
- Menus support pointer, keyboard focus, Escape, and outside-click dismissal. Menu items expose shortcuts where they exist.

### Region B — contextual options bar (44 px)

A separate row directly below the header. It is always visible on desktop and changes by context:

- **No selection / selection tool:** document title, units, artboard size, zoom, fill/stroke defaults, and selection summary.
- **Object selection:** X, Y, width, height, rotation, scale, lock proportions, fill, stroke, stroke width, opacity, and alignment commands.
- **Direct selection / pen:** path mode, fill/stroke defaults, stroke width, join/cap, close/finish/cancel commands that map to real pen behavior.
- **Shape tool:** polygon sides, star points/inner radius, rectangle radius when implemented, and drawing defaults.
- **Text tool:** only shown after the text model is implemented; it will expose real text properties rather than a decorative type panel.
- **Tracing context:** trace preset and a command that opens the full Trace panel.

Numeric fields commit on blur or Enter, reject non-finite values, and preserve the document's unit conversion. Style fields update the actual selected paths and participate in undo.

### Region C — document tabs (40 px, always present when a document exists)

- One tab per open document, including the active document.
- Tab displays a truncated name, unsaved/local-save state, and a close command.
- A new-document command opens a real dialog with name, dimensions, units, orientation, artboard count, background, and presets.
- Tab switching preserves each document's selection, history, isolation state, and transient editing state as far as the existing model permits.
- The old thumbnail queue remains available as a secondary document switcher on wide screens; it is not the only document UI.

### Region D — main work area

**Left tool rail (52 px):** organized, expandable groups rather than an undifferentiated icon list.

1. Selection: Select, Direct Select, Lasso, appearance-based selection where real.
2. Draw: Pen, Pencil, Eraser, Knife, and path-editing commands already implemented.
3. Shapes: Rectangle, Ellipse, Polygon, Star, Line.
4. Navigate: Hand, Zoom, Fit, Actual size.
5. Artboard and comparison commands.

A group button opens a small original-icon flyout. The active tool has a persistent pressed state. Tooltips include the shortcut. Tools that are not implemented are omitted from the finished rail and listed in the roadmap, not shown as disabled fake controls.

**Canvas:** the central pasteboard, artboards, rulers, guides, grid, and existing pointer/anchor interactions. The canvas keeps its current coordinate and worker behavior. Additional transform and path operations must derive from `Doc`, not from canvas-only state.

**Right panel dock:** a resizable, collapsible column with a vertical panel rail and a tabbed panel group.

- Panel rail: Properties, Layers, Color, Stroke, Appearance, Typography, Align, Transform, Artboards, History, Trace, Export.
- A panel can be collapsed to its rail; Window can reopen it.
- Switching panels never clears selection.
- The dock can be hidden for a larger canvas; a visible restore command remains available.
- Workspace presets control panel visibility and active panel, and are persisted locally.

### Panel behavior

| Panel | First implemented scope | Real mutation path |
|---|---|---|
| Properties | Document/artboard settings and selection summary | Existing document mutation helpers |
| Layers | Hierarchical objects/groups, visibility, lock, rename, reorder, selection, create/delete/duplicate | Existing Doc layer/group operations plus new transaction helpers |
| Color | Hex, RGB, HSL, picker, no-fill, recent/saved swatches, fill/stroke target | Validated color conversion and `updatePathStyles` |
| Stroke | Color, width, opacity, cap, join, dash array/offset where supported | Validated path appearance fields and SVG serialization |
| Appearance | Explicit single-fill/single-stroke scope, clearly labeled; no claim of multiple appearance stacks until supported | Existing per-path style model |
| Align | Six align operations and two distribute operations, selection/artboard target | Existing align/distribute functions |
| Transform | X/Y/W/H, rotation, scale, reflect, proportion lock, origin | Affine path transforms and undo transactions |
| Gradient | Linear/radial stops, colors, opacity, direction, presets, SVG paint servers | Versioned gradient model plus safe SVG output; only exposed when complete |
| Typography | Text creation/editing and real type properties | Versioned text objects; never silently rasterize ordinary editing |
| Artboards | Select, add, duplicate, delete, rename, numeric geometry | Existing artboard functions |
| History | Per-document entries and jump/undo/redo | Existing DocumentHistory |
| Trace | Existing presets, progress, cancellation, separate/AI commands | Existing worker lifecycle |
| Export | SVG, EPS, PNG, ZIP and selection/artboard scope where implemented | Existing export functions; explicit limitations |

A panel that does not yet have a real model will not be presented as a completed professional feature. It may appear only in an explicitly labeled “planned/unsupported” documentation area, never as a button that appears to work.

## 4. Mobile interaction system

Mobile is a separate layout, not a scaled-down desktop window.

### Mobile header and document strip

- Compact original mark, active document name, local save indicator, undo/redo, and a menu button.
- A horizontally scrollable document tab strip remains available without pushing the canvas off-screen.
- No long desktop menu row or language selector consumes the mobile canvas.

### Mobile canvas

- Full-width central canvas with safe-area padding.
- A compact bottom tool dock with primary tools: Select, Direct, Pen, Shapes, Hand, and More.
- More opens a bottom sheet containing the remaining *implemented* tools in large labeled buttons.
- Shape and path tools open a contextual tool-options sheet above the dock.
- A floating Properties button appears when an object is selected; it opens a draggable/expandable bottom sheet.
- Canvas gestures: one-finger select/move, two-finger pan, pinch zoom, double-tap zoom, and direct anchor/handle dragging. Browser touch actions are prevented only inside the canvas; panel scrolling remains native.
- The canvas retains a minimum useful height and the dock does not cover the active artboard's essential controls.

### Mobile panels

- Bottom sheets with a visible handle, title, close button, scrollable content, and a backdrop.
- Sheet tabs: Properties, Layers, Color, Stroke, Typography, Align, Artboards, History, Trace, Export.
- Essential selection controls are reachable without tiny desktop-only icons.
- Virtual keyboard opening must not collapse the document or lose the current tool; inputs use `enterkeyhint` and native scrolling.
- Orientation changes re-measure the canvas and preserve zoom center where possible.

## 5. Interaction and accessibility rules

- Every visible command has a handler, a disabled reason when contextually unavailable, and an observable document/canvas result.
- All mutations that change artwork use the existing per-document history transaction path; view-only preferences are explicitly separate.
- Selection survives panel switching and workspace changes.
- Keyboard: V/A/P/N/M/L/H/Z, Space temporary hand, Ctrl/Cmd+Z and Shift+Z, clipboard/group/delete shortcuts, and existing editing shortcuts. New shortcuts must not conflict.
- Menus and sheets use semantic buttons, labels, focus visible styles, and Escape dismissal. Dialogs restore focus on close.
- Status uses a live region for tracing, save, recovery, and errors.
- English and Dari share the same layout contracts; numeric inputs remain LTR and the canvas direction does not flip artwork.
- Touch targets are at least 44–48 px on mobile. Hover is never the only way to discover a control.
- Checkerboard is preview-only and never enters exported artwork unless a real background export option explicitly requests it.

## 6. Implementation stages and verification gates

### Stage A — specification (this document)

Record current audit, references, layouts, tokens, interaction rules, and honest feature boundaries.

### Stage B — professional shell

Build the header, contextual options bar, persistent document tabs, grouped tool rail, dock/panel rail, workspace presets, and dedicated mobile shell. Reuse existing panels and handlers. Verify desktop 1440×900, tablet 834×1112, mobile 390×844, menu/panel operation, and no horizontal page overflow.

### Stage C — core editing and organization

Connect precise transforms, color/stroke controls, hierarchical layers/groups, artboards, and document workflows to the Doc model. Run engine and Chromium regression suites.

### Stage D — appearance and advanced paths

Add validated gradient paint servers and real text objects only with serialization/import/export tests. Add geometry operations through a mathematically reliable adapter, with compound-path tests; do not substitute visual approximations.

### Stage E — reliability and mobile

Complete document dialogs, recovery indicators, export scope/preflight, touch gestures, offline/PWA where feasible, accessibility, localization, and browser/viewport testing.

### Stage F — measured hardening

Run large-document/path benchmarks, security regression tests, real export checks, cross-browser checks where available, and document limitations/results.

## 7. Acceptance evidence

Each increment must include:

1. Typecheck and relevant engine tests.
2. Real Chromium screenshots at desktop and mobile dimensions.
3. Functional browser checks for every newly exposed control.
4. Existing Phase 1, Phase 2, hardening, and broad regression suites.
5. A written note for failures or unavailable browser/device coverage.

No visual milestone is accepted solely because it builds or renders. Final completion additionally requires real editing, reliable persistence/recovery, working exports, measured performance, security regressions, and honest known-limitations documentation. Production deployment and cloud services remain unauthorized.

## Sources

1. Photopea workspace guide: [Photopea — Workspace](https://www.photopea.com/learn/workspace)
2. Adobe Illustrator Essentials workspace guide: [Illustrator — Properties and Essentials workspace](https://helpx.adobe.com/in_hi/illustrator/how-to/basics-essentials-workspace-illustrator.html)
