# Vector Studio

Convert raster images (PNG · JPG · WEBP, up to 20 MB) into clean, true vector
files — **SVG** and **EPS compatible with Illustrator 10** — entirely in the
browser. Guest mode is the default (accounts/saving via Supabase are
deferred): tracing runs in a Web Worker and nothing leaves the tab.

- **Engine:** [VTracer](https://github.com/visioncortex/vtracer) compiled to
  WebAssembly (`@visioncortex/vtracer` 1.1.0, MIT OR Apache-2.0), running in a
  dedicated Web Worker so the UI never freezes.
- **Sharp at any zoom:** the preview is real SVG; zoom/pan/pinch change only
  the `viewBox` — 5 % to 6400 % with no bitmap scaling, no CSS transforms.
- **Presets:** Black & White / Silhouette, Logo / flat art, Illustration, Photo.
- **Controls:** color count, threshold, path detail, corner smoothness,
  speckle removal, background removal; preview re-traces automatically.
- **Preprocessing:** small images are upscaled, oversized ones capped, photo
  noise reduced edge-safely, and background removal flood-fills the corner
  color to transparency.
- **Output:** smooth Bézier curves, grouped by color, closed paths, seamless
  stacking (no hairline gaps), no embedded rasters, no strokes/fonts.
- **EPS:** PostScript Level 2 (`%!PS-Adobe-3.0 EPSF-3.0`), flat RGB fills via
  `setrgbcolor`, correct `%%BoundingBox`, no transparency/gradients/strokes.
- **Transparent exports:** SVG/EPS/PNG without the background (checkerboard
  preview). Enclosed white gaps (e.g. between arm and torso) export as real
  holes in compound paths; a *Keep white shapes* option preserves them for
  black-and-white art.
- **Edit the parts:** click / box / lasso / shift-click selection, drag to
  move, recolor, group & ungroup (double-click to enter a group, `Esc` to
  exit), separate compound paths into objects, a knife tool that slices
  shapes along your stroke, `Delete`, and a magic eraser that leaves true
  transparency (never reveals the shape underneath). The layers panel can
  recolor, rename, reorder, lock and show/hide each color layer.
- **Per-part export:** ZIP with one SVG + EPS per selected path (or every
  path in the artwork).
- **AI background removal:** self-hosted MediaPipe selfie segmentation
  (Apache-2.0; WASM + models in `public/selfie/`) — runs fully offline in
  the browser, no CDN. Best on portraits/people; the edge flood-fill above
  covers other photos.
- **Artboard:** native size, 4K (4096 px long side) or 8K (8192), batch ZIP.
- **UI:** Illustrator-like dark studio (light-theme option), top menus, tool
  strip, Image Trace / Color Layers / Export panels, status bar with zoom,
  path and anchor counts. Outline view shows paths + anchor points.
  Shortcuts: `Ctrl+O`, `Ctrl+E`, `Ctrl +/-/0`, `Space`+drag, `V/H/Z/B/F`.
- **Languages:** English and Dari (فارسی) with full RTL layout.
- **Mobile:** works from 360 px — toolbar moves to the bottom, panels become
  a bottom sheet, pinch-to-zoom, 44 px touch targets, no horizontal scroll.

## Quick start

```bash
npm install
npm run dev        # http://localhost:3000
```

Guest mode needs **no configuration at all** — convert and download works
immediately. Supabase (sign-in + saved projects/history) is optional; see
below.

## Architecture

| Piece | Where |
|---|---|
| Tracing worker (VTracer WASM + preprocessing) | `src/worker/trace.worker.ts` |
| Vendored WASM (browser build) | `public/vtracer_wasm_bg.wasm`, `src/lib/vtracer/vtracer_wasm.mjs` |
| SVG parse/group/count, path normalization | `src/lib/svg.ts` |
| EPS (PS Level 2) writer | `src/lib/eps.ts` |
| Presets & slider → VTracer option mapping | `src/lib/presets.ts` |
| Studio UI | `app/page.tsx`, `src/components/{chrome,panels,Artboard}.tsx` |
| AI background removal (MediaPipe, self-hosted) | `public/selfie/`, `runAiRemove` in `app/page.tsx` |
| Supabase client (anon key only) | `src/lib/supabase.ts` |
| DB + storage RLS migration | `supabase/migrations/20270101000000_projects.sql` |

### Why the WASM is vendored

The official npm package ships a wasm-pack **Node.js** target whose loader
reads the `.wasm` file with `fs.readFileSync(__dirname + …)`, which cannot run
in a browser worker. `scripts/fetch-vtracer.mjs` downloads the same upstream
tarball and patches *only* that loader tail to accept bytes fetched from
`/vtracer_wasm_bg.wasm`; the tracing code is untouched upstream code.
Re-vendor any time with:

```bash
npm run vendor:vtracer        # optional: pass a version, e.g. `node scripts/fetch-vtracer.mjs 1.1.0`
```

## Supabase setup (optional, for accounts/saving)

1. Create a project at [supabase.com](https://supabase.com).
2. Apply the migration: link the CLI (`supabase link --project-ref <ref>`),
   run `supabase db push`, **or** paste
   `supabase/migrations/20270101000000_projects.sql` into the SQL editor.
   This creates the `projects` table with Row Level Security (each user sees
   only their own rows) and the private `project-files` bucket whose storage
   policies scope every object to a `<user_id>/…` folder.
3. Copy `.env.example` to `.env.local` and set
   `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   (Project Settings → API). **Never** expose the `service_role` key in the
   client or this repo — it is not used anywhere here.
4. In Authentication settings, enable Email sign-in and add your site URL to
   the redirect allow-list.

Files are uploaded **only** when the user clicks Save: the original image,
`artwork.svg` and `artwork.eps` go to `project-files/<user_id>/<project_id>/`,
and one row is inserted into `projects`.

## Deploy (Vercel)

Push to GitHub, import the repo in Vercel (framework: Next.js), and add the
two `NEXT_PUBLIC_SUPABASE_*` env vars if you configured Supabase. Without
them the deployment simply runs in guest mode.

## Workspace (Phase 1)

Beyond tracing/parts editing, the editor now has a full Illustrator-style
workspace built on a stable-ID document model (`src/lib/doc.ts`):

- Menus: File, Edit, Object, Select, View, Window, Help (Type/Effect arrive
  in Phase 4 — no dead controls). Keyboard parity: Ctrl+S/P/R/Y/U/A/X/C/V/D,
  Ctrl+2/3 lock/hide, Ctrl+[/] arrange, Shift+O Artboard tool.
- Dockable panels: Image Trace, Layers, Properties, Align, Artboards,
  History (deep undo/redo, cap 500), Export. Window menu shows/hides panels.
- Multiple artboards (presets A4/Letter/HD/Square/Story/Web or drag with the
  Artboard tool), document tabs, rulers with drag-to-create guides,
  grid + snap-to-grid, smart guides + snap-to-point, units (px/in/mm/cm/pt).
- Autosave to IndexedDB with crash recovery (docs + trace settings);
  `.vstudio.json` save-as; print via the browser print dialog.
  Supabase stays off/deferred — local-first only.

## Tests

```bash
npm run test:engine            # VTracer WASM + SVG/EPS exporters, gap holes, knife/translate geometry
python3 scripts/render-eps.py  # EPS-vs-SVG geometry compare (pure-Python PS-subset renderer)
node scripts/browser-test.mjs  # full headless-Chromium suite (requires a running server + puppeteer env)
node scripts/browser-test-phase1.mjs  # Phase 1 workspace checks (menus, rulers, guides, artboards, tabs, recovery)
node scripts/browser-test-phase2.mjs  # Phase 2 drawing/editing checks (Pen/shapes/Direct/isolation/Select Same/nudge)
npx tsx scripts/test-phase2-engine.mts  # Phase 2 geometry + Doc style/isolation ops + SVG/EPS style export (33 checks)
```

Verified during development (2027-01-01), full details in git history:

- ✅ Engine test: silhouette (with hole), flat logo, illustration, photo —
  paths traced, no raster embedded, EPS header/BoundingBox correct, no
  transparency/stroke/font operators, transparent background yields no
  background shape.
- ✅ EPS rendered with **real Ghostscript 10.8.1** (WASM build, test-only):
  all four EPS files render matching the SVG (mean abs. diff ≤ 0.43).
- ✅ Production build (`next build`) passes TypeScript + bundling, worker
  and WASM assets included.
- ✅ **Phase 2: 37/37 drawing/editing checks** (`browser-test-phase2.mjs`) +
  **33/33 engine checks** (`test-phase2-engine.mts`): Pen (click/drag/close/Enter),
  Pencil, Rectangle/Ellipse/Polygon/Star/Line with draw-default fill/stroke,
  Direct anchor drag + Alt-toggle, Select Same Fill, group isolation
  (move persists after exit), Transform panel X, Simplify, arrow-key nudge,
  blank-doc first draw, shortcut remap (A/P/N/M/L/Q/Shift+E). Per-path
  fill/stroke/width/opacity now export to SVG (all) and EPS (opacity dropped —
  EPS Level 2 has no transparency).
- ✅ **Phase 1: 45/45 workspace checks** (`browser-test-phase1.mjs`): menus,
  rulers toggle + drag-to-create guides + double-click delete, grid,
  Ctrl+Y outline, artboard presets, document tabs, IndexedDB crash
  recovery after reload, deep undo/redo, Ctrl+S save.
- ✅ **78/78 browser checks on the production build** (`next start`):
  tracing, presets/sliders, undo/redo, queue, drag & drop, paste, Dari RTL,
  transparent exports, **enclosed-gap see-through in PNG/SVG/EPS**,
  keep-white option, eraser transparency (control→erased proof), real AI
  portrait segmentation (PNG corners alpha 0, face opaque; self-hosted, no
  CDN calls), selection/box/lasso/move/recolor/group/ungroup/delete,
  separate-objects, knife, layers rename/lock/reorder/recolor, per-part
  ZIP exports, mobile 360 px layout.
- ⚠️ Not tested: Adobe Illustrator 10 itself (not available here — the EPS
  uses only a conservative Level-2 operator subset), the Supabase migration
  against a live project (needs the project connected from the Arena
  conversation), and cross-user file isolation on a live backend (RLS SQL
  is written and reviewed, but was not applied to a running Supabase).

## Dependencies & licenses

Checked 2027-01-01 against the npm registry:

| Package | Version | License |
|---|---|---|
| next | 16.5.3 | MIT |
| react / react-dom | 19.3.1 | MIT |
| @supabase/supabase-js | 2.121.0 | MIT |
| jszip | 3.10.2 | MIT OR GPL-3.0-or-later (used under MIT) |
| @visioncortex/vtracer (vendored WASM) | 1.1.0 | MIT OR Apache-2.0 |
| tailwindcss / @tailwindcss/postcss | 4.3.5 | MIT |
| @mediapipe/selfie_segmentation | 0.1.1675465747 | Apache-2.0 |
| @mediapipe/tasks-vision | (removed — CDN-only assets) | Apache-2.0 |
| typescript (dev) | 5.9.x | Apache-2.0 |
| tsx (dev, tests/scripts) | 4.23.18 | MIT |

Vector Studio's own code is MIT (see `LICENSE`). Ghostscript was used only
as an external test renderer and is **not** bundled or linked into the app.

## Original branding

All icons and the logo mark are original drawings made for this project —
no Adobe assets, logos or iconography are reproduced.
