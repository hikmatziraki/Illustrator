import { useState } from "react";
import type { Dict } from "../lib/i18n";
import type { ColorLayer, TraceSettings } from "../lib/types";
import { PRESET_LABELS, PRESET_ORDER } from "../lib/presets";
import { IconEye, IconEyeOff, IconDownload, IconArchive, IconX, IconUpload, IconImage, IconSparkles, IconLock, IconUnlock, IconChevronUp, IconChevronDown, IconSplit, IconTrash } from "./icons";
import { ARTBOARD_PRESETS, presetSizePx, formatLen, unitFactor, activeArtboard, type Doc, type Units, type AlignMode, type DrawStyle, type PathStylePatch } from "../lib/doc";

/** Number field that commits on blur/Enter (so typing isn't fought by re-renders). */
function NumField({ label, value, min, max, step = 1, onCommit }: {
  label: string; value: number; min?: number; max?: number; step?: number; onCommit: (v: number) => void;
}) {
  const [txt, setTxt] = useState<string | null>(null);
  const commit = () => {
    if (txt === null) return;
    const v = Number(txt);
    if (Number.isFinite(v)) {
      let vv = v;
      if (min !== undefined) vv = Math.max(min, vv);
      if (max !== undefined) vv = Math.min(max, vv);
      onCommit(step < 1 ? Math.round(vv * 100) / 100 : Math.round(vv));
    }
    setTxt(null);
  };
  return (
    <label className="block">
      <span className="text-xs vs-dim">{label}</span>
      <input type="number" className="w-full h-10 rounded-lg border vs-line vs-panel2 px-2.5 text-sm bg-transparent outline-none focus:border-[var(--accent)] tabular-nums"
        value={txt ?? value} step={step} aria-label={label}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }} />
    </label>
  );
}

/** Color swatch with an explicit "None" state. value null = None. */
function ColorField({ label, value, noneLabel, onChange }: {
  label: string; value: string | null; noneLabel: string; onChange: (v: string | null) => void;
}) {
  const none = value === null || value === "none";
  return (
    <div>
      <div className="text-xs vs-dim mb-1">{label}</div>
      <div className="flex items-center gap-2">
        <label className="relative w-10 h-10 rounded-lg border vs-line flex-none cursor-pointer overflow-hidden vs-checker"
          style={{ background: none ? undefined : value! }} title={label}>
          <input type="color" value={none ? "#000000" : value!} aria-label={label}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full" />
        </label>
        <button type="button" className={`vs-touch min-h-9 px-3 rounded-lg border text-sm ${none ? "vs-accent font-medium" : "vs-line vs-panel2"}`}
          aria-pressed={none} onClick={() => onChange(null)}>{noneLabel}</button>
        <span className="text-xs vs-dim tabular-nums">{none ? noneLabel : value}</span>
      </div>
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, onChange, disabled, fmt }: {
  label: string; value: number; min: number; max: number; step?: number;
  onChange: (v: number) => void; disabled?: boolean; fmt?: (v: number) => string;
}) {
  return (
    <div className={disabled ? "opacity-45" : ""}>
      <div className="flex justify-between text-xs mb-0.5">
        <span className="vs-dim">{label}</span>
        <span className="font-medium tabular-nums">{fmt ? fmt(value) : value}</span>
      </div>
      <input type="range" className="vs-range" min={min} max={max} step={step} value={value}
        disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <span className="text-sm">{label}</span>
      <button data-on={on} role="switch" aria-checked={on}
        style={{ minWidth: 44, minHeight: 32, background: "transparent", display: "grid", placeItems: "center", border: 0, cursor: "pointer" }}
        onClick={() => onChange(!on)}>
        <span className="vs-toggle" data-on={on} style={{ display: "block" }} />
      </button>
    </div>
  );
}

export function TracePanel({ t, lang, settings, patch, hasImage, tracing, onCancel, onAiRemove, aiBusy, onSeparateAll,
  onTrace, progress, result, doc, onPlacementMode, onPlacementChange, onPlacementReset, onEditCanvas, onRestoreBackground, backgroundRemoved }: {
  t: Dict; lang: "en" | "fa"; settings: TraceSettings;
  patch: (p: Partial<TraceSettings>) => void; hasImage: boolean;
  tracing: boolean; onCancel: () => void;
  onAiRemove: () => void; aiBusy: boolean; onSeparateAll: () => void;
  onTrace?: () => void;
  progress?: { phase: string; value: number; elapsedMs?: number };
  result?: import("../lib/types").TraceResult;
  doc?: import("../lib/doc").Doc | null;
  onPlacementMode?: (mode: "fit" | "fill" | "original") => void;
  onPlacementChange?: (patch: Partial<import("../lib/doc").SourceImagePlacement>) => void;
  onPlacementReset?: () => void;
  onEditCanvas?: () => void;
  onRestoreBackground?: () => void;
  backgroundRemoved?: boolean;
}) {
  const bw = settings.preset === "silhouette";
  const source = doc?.sourceImage;
  const selectCls = "w-full h-10 rounded-lg border vs-line vs-panel2 px-2 bg-transparent text-sm outline-none focus:border-[var(--accent)]";
  const phaseLabel = ({ preprocess: "Image preparation", analyze: "Color analysis", trace: "Vector tracing", optimize: "Path optimization", parse: "SVG parsing" } as Record<string, string>)[progress?.phase ?? ""] ?? "Processing";
  const crop = source?.crop ?? (source ? { x: 0, y: 0, width: source.sourceWidth, height: source.sourceHeight } : null);
  const scaleImage = (percent: number) => {
    if (!source || !crop || !onPlacementChange) return;
    const width = crop.width * percent / 100, height = crop.height * percent / 100;
    onPlacementChange({
      width, height,
      x: source.x + (source.width - width) / 2,
      y: source.y + (source.height - height) / 2,
    });
  };
  const centerImage = (axis: "x" | "y") => {
    if (!source || !doc || !onPlacementChange) return;
    const artboard = activeArtboard(doc);
    if (axis === "x") onPlacementChange({ x: artboard.x + (artboard.w - source.width) / 2 });
    else onPlacementChange({ y: artboard.y + (artboard.h - source.height) / 2 });
  };
  return (
    <div className="p-4 space-y-4">
      {tracing && <div className="rounded-lg border vs-line vs-panel2 p-3" role="status" aria-live="polite" data-trace-progress>
        <div className="flex justify-between gap-2 text-xs"><span>{phaseLabel}</span><span className="tabular-nums">{Math.round((progress?.value ?? 0) * 100)}%</span></div>
        <div className="h-1.5 rounded-full bg-[var(--line)] mt-2 overflow-hidden"><div className="h-full vs-accent transition-all" style={{ width: `${Math.round((progress?.value ?? 0) * 100)}%` }} /></div>
        <div className="flex items-center justify-between mt-2 text-[11px] vs-dim"><span>{progress?.elapsedMs ?? 0} ms elapsed</span>
          <button className="vs-touch min-h-8 px-2 rounded-md border vs-line text-xs" onClick={onCancel}>{t.cancel}</button></div>
      </div>}
      {onTrace && <button className="vs-touch w-full min-h-11 rounded-lg vs-accent text-sm font-medium disabled:opacity-40 disabled:pointer-events-none"
        disabled={!hasImage || tracing} onClick={onTrace}>{tracing ? "Trace again" : "Trace image"}</button>}

      <section>
        <div className="text-xs vs-dim mb-2">{t.preset}</div>
        <div className="grid grid-cols-2 gap-2">
          {PRESET_ORDER.map((id) => <button key={id}
            className={`vs-touch min-h-11 rounded-lg border px-2 py-2 text-[13px] leading-snug text-start ${settings.preset === id ? "vs-accent-soft border-[var(--accent)]" : "vs-panel2 vs-line"}`}
            onClick={() => patch({ preset: id })} aria-pressed={settings.preset === id}>
            {PRESET_LABELS[id][lang]}
          </button>)}
        </div>
        <p className="text-[11px] vs-dim mt-2 leading-snug">Fast is only a lower-resolution preview; it never replaces the original image. Advanced settings stay collapsible.</p>
      </section>

      <section className="border-t vs-line pt-3 space-y-3">
        <h3 className="text-sm font-semibold">Image background</h3>
        <div className="grid grid-cols-3 gap-1">
          {(["preserve", "remove", "custom"] as const).map((mode) => <button key={mode}
            className={`vs-touch min-h-10 rounded-lg border px-1 text-[11px] leading-tight ${settings.backgroundMode === mode ? "vs-accent-soft border-[var(--accent)]" : "vs-panel2 vs-line"}`}
            aria-pressed={settings.backgroundMode === mode} onClick={() => patch({ backgroundMode: mode })}>
            {mode === "preserve" ? "Preserve original" : mode === "remove" ? "Transparent" : "Custom"}
          </button>)}
        </div>
        <Toggle label={t.removeBg} on={settings.backgroundMode === "remove"} onChange={(v) => patch({ removeBackground: v })} />
        <p className="text-[11px] vs-dim leading-snug">Preserve Original Background is the default. Transparent mode removes only border-connected background pixels.</p>
        {settings.backgroundMode !== "preserve" && <>
          {(settings.backgroundMode === "remove" || settings.customBackground === "color") && <div className="flex items-end gap-2">
            <label className="flex-1"><span className="text-xs vs-dim block mb-1">{settings.backgroundMode === "remove" ? "Color to remove" : "Replacement color"}</span>
              <input type="color" className="w-full h-10 rounded-lg border vs-line vs-panel2 p-1 bg-transparent" aria-label="Background color"
                value={settings.backgroundColor || "#FFFFFF"} onChange={(e) => patch({ backgroundColor: e.target.value.toUpperCase() })} /></label>
            {settings.backgroundMode === "remove" && <button type="button" className="vs-touch min-h-10 px-2 rounded-lg border vs-line vs-panel2 text-xs" aria-label="Auto detect background color"
              onClick={() => patch({ backgroundColor: "" })}>Auto</button>}
          </div>}
          {settings.backgroundMode === "custom" && settings.customBackground !== "color" && <p className="text-[11px] vs-dim">Border colors are detected automatically.</p>}
          <Slider label="Color tolerance" value={settings.backgroundTolerance} min={0} max={100}
            onChange={(v) => patch({ backgroundTolerance: v })} fmt={(v) => `${v}%`} />
          <Toggle label="Edge refinement" on={settings.edgeRefine} onChange={(v) => patch({ edgeRefine: v })} />
        </>}
        {settings.backgroundMode === "custom" && <label className="block"><span className="text-xs vs-dim block mb-1">Custom background</span>
          <select className={selectCls} aria-label="Custom background" value={settings.customBackground}
            onChange={(e) => patch({ customBackground: e.target.value as typeof settings.customBackground })}>
            <option value="original">Original image background</option><option value="white">White</option><option value="black">Black</option>
            <option value="color">Selected color</option><option value="transparent">Transparent</option>
          </select></label>}
        <Toggle label={t.keepWhite} on={settings.keepWhite} onChange={(v) => patch({ keepWhite: v })} />
        <p className="text-[11px] vs-dim leading-snug -mt-1">{t.keepWhiteHint}</p>
        {onRestoreBackground && (settings.backgroundMode !== "preserve" || backgroundRemoved) && <button
          className="vs-touch w-full min-h-10 rounded-lg border vs-line vs-panel2 text-sm" onClick={onRestoreBackground}>Undo background removal</button>}
      </section>

      {source && crop && onPlacementMode && onPlacementChange && <section className="border-t vs-line pt-3 space-y-3" data-image-controls>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Image transform</h3>
          {onEditCanvas && <button type="button" className="vs-touch min-h-9 px-2 rounded-lg border vs-line vs-panel2 text-xs" onClick={onEditCanvas}>Edit on canvas</button>}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(["fit", "fill", "original"] as const).map((mode) => <button key={mode}
            className={`vs-touch min-h-10 rounded-lg border px-1 text-[11px] ${source.mode === mode ? "vs-accent-soft border-[var(--accent)]" : "vs-panel2 vs-line"}`}
            aria-pressed={source.mode === mode} onClick={() => onPlacementMode(mode)}>
            {mode === "fit" ? "Fit inside" : mode === "fill" ? "Fill artboard" : "Original size"}
          </button>)}
        </div>
        <label className="vs-checkbox"><input type="checkbox" aria-label="Lock image aspect ratio" checked={source.proportional !== false}
          onChange={(e) => onPlacementChange({ proportional: e.target.checked })} /> Lock aspect ratio</label>
        <div>
          <div className="text-xs vs-dim mb-1">Scale to original size</div>
          <div className="grid grid-cols-5 gap-1">
            {[25, 50, 100, 150, 200].map((percent) => <button key={percent} type="button"
              className="vs-touch min-h-10 rounded-lg border vs-line vs-panel2 text-xs" aria-label={`Scale image to ${percent}%`}
              onClick={() => scaleImage(percent)}>{percent}%</button>)}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <NumField label="Image X" value={source.x} step={0.1} onCommit={(x) => onPlacementChange({ x })} />
          <NumField label="Image Y" value={source.y} step={0.1} onCommit={(y) => onPlacementChange({ y })} />
          <NumField label="Image width" value={source.width} min={0.1} step={0.1} onCommit={(width) => onPlacementChange({ width })} />
          <NumField label="Image height" value={source.height} min={0.1} step={0.1} onCommit={(height) => onPlacementChange({ height })} />
          <NumField label="Image rotation (degrees)" value={source.rotation ?? 0} step={1} onCommit={(rotation) => onPlacementChange({ rotation })} />
          <div className="text-xs vs-dim self-end pb-2 tabular-nums">Current: {Math.round(source.width)} × {Math.round(source.height)} px</div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="vs-touch min-h-10 rounded-lg border vs-line vs-panel2 text-xs" onClick={() => centerImage("x")}>Center horizontally</button>
          <button type="button" className="vs-touch min-h-10 rounded-lg border vs-line vs-panel2 text-xs" onClick={() => centerImage("y")}>Center vertically</button>
        </div>
        {onPlacementReset && <button type="button" className="vs-touch w-full min-h-10 rounded-lg border vs-line vs-panel2 text-xs" onClick={onPlacementReset}>Reset image transform</button>}
        <details className="border-t vs-line pt-2">
          <summary className="cursor-pointer text-xs font-semibold min-h-9">Crop source image</summary>
          <div className="grid grid-cols-2 gap-2 pt-2">
            <NumField label="Crop X" value={crop.x} min={0} max={source.sourceWidth - crop.width} onCommit={(x) => onPlacementChange({ crop: { ...crop, x } })} />
            <NumField label="Crop Y" value={crop.y} min={0} max={source.sourceHeight - crop.height} onCommit={(y) => onPlacementChange({ crop: { ...crop, y } })} />
            <NumField label="Crop width" value={crop.width} min={1} max={source.sourceWidth - crop.x} onCommit={(width) => onPlacementChange({ crop: { ...crop, width } })} />
            <NumField label="Crop height" value={crop.height} min={1} max={source.sourceHeight - crop.y} onCommit={(height) => onPlacementChange({ crop: { ...crop, height } })} />
          </div>
          <p className="text-[11px] vs-dim mt-2 leading-snug">Crop uses native source pixels. Applying it re-traces only the selected region and keeps the original image data.</p>
          <button type="button" className="vs-touch w-full min-h-10 mt-2 rounded-lg border vs-line vs-panel2 text-xs"
            onClick={() => onPlacementChange({ crop: { x: 0, y: 0, width: source.sourceWidth, height: source.sourceHeight } })}>Reset crop</button>
        </details>
        <p className="text-[11px] vs-dim">Fit and Fill preserve aspect ratio. Artboard resizing never changes this image placement.</p>
      </section>}

      <section className="border-t vs-line pt-3 space-y-3">
        <Slider label={t.colors} value={settings.colors} min={2} max={64} disabled={bw || !hasImage} onChange={(v) => patch({ colors: v })} />
        <Slider label={t.threshold} value={settings.threshold} min={0} max={255} disabled={!bw || !hasImage} onChange={(v) => patch({ threshold: v })} />
        <Slider label={t.pathDetail} value={settings.detail} min={0} max={100} disabled={!hasImage} onChange={(v) => patch({ detail: v })} fmt={(v) => `${v}%`} />
        <Slider label={t.cornerSmoothness} value={settings.smoothness} min={0} max={100} disabled={!hasImage} onChange={(v) => patch({ smoothness: v })} fmt={(v) => `${v}%`} />
        <Slider label={t.speckle} value={settings.speckle} min={0} max={256} disabled={!hasImage} onChange={(v) => patch({ speckle: v })} fmt={(v) => `${v} px²`} />
      </section>

      <details className="border-t vs-line pt-3">
        <summary className="cursor-pointer text-sm font-semibold min-h-10">Advanced settings</summary>
        <div className="space-y-3 pt-3">
          <label className="block"><span className="text-xs vs-dim block mb-1">Processing resolution</span>
            <select className={selectCls} aria-label="Processing resolution" value={settings.processingMaxDimension}
              onChange={(e) => patch({ processingMaxDimension: Number(e.target.value) })}>
              <option value={0}>Native resolution</option><option value={512}>512 px long edge</option><option value={1024}>1024 px long edge</option>
              <option value={1600}>1600 px long edge</option><option value={2400}>2400 px long edge</option><option value={4096}>4096 px long edge</option>
            </select></label>
          <Slider label="Color precision" value={settings.colorPrecision} min={1} max={8} onChange={(v) => patch({ colorPrecision: v })} />
          <Slider label="Path precision" value={settings.pathPrecision} min={0} max={3} onChange={(v) => patch({ pathPrecision: v })} />
          <Slider label="Noise reduction" value={settings.noiseReduction} min={0} max={100} onChange={(v) => patch({ noiseReduction: v })} fmt={(v) => `${v}%`} />
          <Slider label="Brightness" value={settings.brightness} min={-100} max={100} onChange={(v) => patch({ brightness: v })} />
          <Slider label="Contrast" value={settings.contrast} min={-100} max={100} onChange={(v) => patch({ contrast: v })} />
          <Slider label="Saturation" value={settings.saturation} min={0} max={200} onChange={(v) => patch({ saturation: v })} fmt={(v) => `${v}%`} />
          <Toggle label="Optimize duplicate and empty paths" on={settings.optimize} onChange={(v) => patch({ optimize: v })} />
        </div>
      </details>

      <div className="border-t vs-line pt-3 space-y-2">
        <button className="vs-touch w-full min-h-11 rounded-lg border vs-line vs-panel2 text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none"
          disabled={!hasImage} onClick={onSeparateAll}><IconSplit size={17} />{t.separateObjects}</button>
        <button className="vs-touch w-full min-h-11 rounded-lg border vs-line vs-panel2 text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none"
          disabled={!hasImage || aiBusy} onClick={onAiRemove}><IconSparkles size={17} />{aiBusy ? t.aiBusy : t.aiRemoveBg}</button>
        <p className="text-[11px] vs-dim leading-snug">{t.aiNote}</p>
      </div>

      <div>
        <div className="text-xs vs-dim mb-2">Export long edge</div>
        <div className="grid grid-cols-3 gap-1 vs-panel2 border vs-line rounded-lg p-1">
          {(["native", "4k", "8k"] as const).map((s) => <button key={s}
            className={`vs-touch min-h-10 rounded-md text-sm ${settings.artboard === s ? "vs-accent" : "hover:bg-[var(--panel)]"}`}
            onClick={() => patch({ artboard: s })} aria-pressed={settings.artboard === s}>
            {s === "native" ? t.native : s === "4k" ? "4K · 4096" : "8K · 8192"}
          </button>)}
        </div>
      </div>
      {result && <div className="border-t vs-line pt-3 text-[11px] vs-dim leading-relaxed" data-trace-metrics>
        <strong className="text-xs vs-text" style={{ color: "var(--text)" }}>Result inspection</strong><br />
        {result.pathCount} paths · {result.colorCount ?? result.layers.length} colors · {result.svgBytes ?? 0} bytes<br />
        {result.ms} ms total{result.stageMs ? ` · prep ${result.stageMs.preprocess} / trace ${result.stageMs.trace} / optimize ${result.stageMs.optimize} ms` : ""}<br />
        {result.processingWidth && result.processingHeight ? `Processed at ${result.processingWidth} × ${result.processingHeight}` : "Native processing resolution"}
      </div>}
      <p className="text-xs vs-dim">{t.retraceHint}</p>
    </div>
  );
}

export function LayersPanel({ t, layers, onToggle, onRename, onToggleLock, onReorder, onRecolor, selectedLayerId, onSelectLayer }: {
  t: Dict; layers?: ColorLayer[];
  onToggle: (idx: number) => void;
  onRename: (idx: number, name: string) => void;
  onToggleLock: (idx: number) => void;
  onReorder: (idx: number, dir: 1 | -1) => void;
  onRecolor: (idx: number, hex: string) => void;
  selectedLayerId?: string;
  onSelectLayer?: (id: string) => void;
}) {
  if (!layers || layers.length === 0)
    return <div className="p-4 text-sm vs-dim">{t.noResult}</div>;
  const iconBtn = "vs-touch w-9 h-9 grid place-items-center rounded-md hover:bg-[var(--panel)] flex-none disabled:opacity-30 disabled:pointer-events-none";
  return (
    <div className="p-3">
      <ul className="space-y-1">
        {layers.map((l, i) => (
          <li key={l.id ?? i} data-layer-id={l.id} onClick={() => l.id && onSelectLayer?.(l.id)}
            className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-[var(--panel-2)] min-h-[44px] ${l.locked ? "opacity-60" : ""} ${selectedLayerId === l.id ? "vs-layer-selected" : ""}`}>
            <label className="relative w-7 h-7 rounded-md border vs-line flex-none cursor-pointer overflow-hidden" style={{ background: l.color }} title={l.color}>
              <input type="color" value={l.color} aria-label={t.applyColor}
                onChange={(e) => onRecolor(i, e.target.value.toUpperCase())}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full" />
            </label>
            <input type="text" value={l.name ?? ""} placeholder={l.color}
              aria-label={t.layerName}
              onChange={(e) => onRename(i, e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm px-1 py-1 rounded-md border border-transparent focus:border-[var(--accent)] outline-none" />
            <span className="text-[11px] vs-dim flex-none">{l.paths.length}</span>
            <button className={iconBtn} onClick={() => onToggle(i)} aria-pressed={l.visible}
              aria-label={l.visible ? "hide" : "show"}>
              {l.visible ? <IconEye size={17} /> : <span className="vs-dim"><IconEyeOff size={17} /></span>}
            </button>
            <button className={iconBtn} onClick={() => onToggleLock(i)} aria-pressed={!!l.locked}
              aria-label={l.locked ? t.unlock : t.lock}>
              {l.locked ? <IconLock size={16} /> : <span className="vs-dim"><IconUnlock size={16} /></span>}
            </button>
            <button className={iconBtn} disabled={i === 0} onClick={() => onReorder(i, -1)} aria-label="move up"><IconChevronUp size={16} /></button>
            <button className={iconBtn} disabled={i === layers.length - 1} onClick={() => onReorder(i, 1)} aria-label="move down"><IconChevronDown size={16} /></button>
          </li>
        ))}
      </ul>
      <p className="text-xs vs-dim px-2 pt-2">{t.layersHint}</p>
    </div>
  );
}

export interface ExportPanelOptions {
  custom: boolean;
  width: number;
  height: number;
  dpi: number;
  bounds: "artboard" | "content";
  lockAspect: boolean;
}

export function ExportPanel({ t, canExport, onSvg, onEps, onPng, onZip, busy, transparent, onToggleTransparent, onZipParts, partsLabel, epsWarning,
  options, onOptionsChange, artboardWidth, artboardHeight }: {
  t: Dict; canExport: boolean; onSvg: () => void; onEps: () => void; onPng: () => void; onZip: () => void;
  busy: boolean; transparent: boolean; onToggleTransparent: (v: boolean) => void;
  onZipParts: () => void; partsLabel: string; epsWarning?: string;
  options: ExportPanelOptions;
  onOptionsChange: (options: ExportPanelOptions) => void;
  artboardWidth: number;
  artboardHeight: number;
}) {
  const lockAspect = options.lockAspect !== false;
  const setLockAspect = (locked: boolean) => {
    if (!locked || !options.custom || options.bounds === "content") {
      // Content-bounds exports derive their ratio from the content in buildFor;
      // this panel only receives artboard dimensions for the other mode.
      onOptionsChange({ ...options, lockAspect: locked }); return;
    }
    // Match buildFor's width-first normalization immediately for artboard
    // exports, so the fields and every exported format agree on re-locking.
    if (options.width > 0) {
      onOptionsChange({
        ...options, lockAspect: true,
        height: Math.max(1, Math.round(options.width * artboardHeight / Math.max(1, artboardWidth))),
      });
    } else if (options.height > 0) {
      onOptionsChange({
        ...options, lockAspect: true,
        width: Math.max(1, Math.round(options.height * artboardWidth / Math.max(1, artboardHeight))),
      });
    } else onOptionsChange({ ...options, lockAspect: true });
  };
  const btn = "vs-touch w-full min-h-11 rounded-lg font-medium text-sm flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none";
  const setCustom = (custom: boolean) => onOptionsChange({
    ...options, custom,
    ...(custom ? { width: artboardWidth, height: artboardHeight } : {}),
  });
  const setWidth = (width: number) => onOptionsChange({
    ...options, custom: true, width,
    height: lockAspect ? Math.max(1, Math.round(width * artboardHeight / Math.max(1, artboardWidth))) : options.height || artboardHeight,
  });
  const setHeight = (height: number) => onOptionsChange({
    ...options, custom: true, height,
    width: lockAspect ? Math.max(1, Math.round(height * artboardWidth / Math.max(1, artboardHeight))) : options.width || artboardWidth,
  });
  return (
    <div className="p-4 space-y-2.5">
      <section className="border vs-line rounded-lg p-3 space-y-3" aria-label="Export options">
        <label className="vs-checkbox"><input type="checkbox" aria-label="Custom output dimensions" checked={options.custom}
          onChange={(e) => setCustom(e.target.checked)} /> Custom output dimensions</label>
        {options.custom && <>
          <div className="grid grid-cols-2 gap-2">
            <NumField label="Output width (px)" value={options.width || artboardWidth} min={1} onCommit={setWidth} />
            <NumField label="Output height (px)" value={options.height || artboardHeight} min={1} onCommit={setHeight} />
          </div>
          <label className="vs-checkbox"><input type="checkbox" aria-label="Lock export aspect ratio" checked={lockAspect}
            onChange={(e) => setLockAspect(e.target.checked)} /> Lock aspect ratio</label>
        </>}
        <label className="block"><span className="text-xs vs-dim block mb-1">Export bounds</span>
          <select className="w-full h-10 rounded-lg border vs-line vs-panel2 px-2 bg-transparent text-sm" aria-label="Export bounds"
            value={options.bounds} onChange={(e) => onOptionsChange({ ...options, bounds: e.target.value as ExportPanelOptions["bounds"] })}>
            <option value="artboard">Active artboard</option><option value="content">Vector content bounds</option>
          </select></label>
        <NumField label="PNG resolution (DPI)" value={options.dpi} min={1} max={2400} onCommit={(dpi) => onOptionsChange({ ...options, dpi })} />
        <p className="text-[11px] vs-dim leading-snug">DPI sets PNG pixels for Native export when custom dimensions are off. 4K/8K use the selected long edge; SVG and EPS remain vector files.</p>
      </section>
      <Toggle label={t.transparentBg} on={transparent} onChange={onToggleTransparent} />
      <button className={`${btn} vs-accent`} disabled={!canExport || busy} onClick={onSvg}>
        <IconDownload size={17} />{t.downloadSvg}
      </button>
      <button className={`${btn} border vs-line vs-panel2`} disabled={!canExport || busy} onClick={onEps}>
        <IconDownload size={17} />{t.downloadEps}
      </button>
      <button className={`${btn} border vs-line vs-panel2`} disabled={!canExport || busy} onClick={onPng}>
        <IconImage size={17} />{t.downloadPng}
      </button>
      <button className={`${btn} border vs-line vs-panel2`} disabled={!canExport || busy} onClick={onZip}>
        <IconArchive size={17} />{t.downloadZip}
      </button>
      <button className={`${btn} border vs-line vs-panel2`} disabled={!canExport || busy} onClick={onZipParts}>
        <IconSplit size={17} />{partsLabel}
      </button>
      <p className="text-xs vs-dim pt-1">{t.epsNote}</p>
      {epsWarning && <p className="vs-field-error" role="note" data-eps-warning>{epsWarning}</p>}
      {!canExport && <p className="text-xs vs-dim">{t.noResult}</p>}
    </div>
  );
}

export interface QueueEntry {
  id: string; name: string; objectUrl: string;
  status: "idle" | "tracing" | "done" | "error"; thumbActive: boolean;
}
export function QueueBar({ t, items, activeId, onSelect, onRemove, onAdd }: {
  t: Dict; items: QueueEntry[]; activeId?: string;
  onSelect: (id: string) => void; onRemove: (id: string) => void; onAdd: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="vs-panel border-t vs-line flex items-center gap-2 px-2 py-1.5 flex-none">
      <span className="text-xs vs-dim px-1 flex-none hidden min-[520px]:inline">{t.queue} ({items.length})</span>
      <div className="flex gap-2 overflow-x-auto vs-scroll flex-1 py-0.5">
        {items.map((it) => (
          <div key={it.id}
            className={`relative flex-none rounded-lg overflow-hidden border-2 ${it.thumbActive ? "border-[var(--accent)]" : "border-transparent"}`}>
            <button className="block w-14 h-11 sm:w-16 sm:h-12 vs-checker" onClick={() => onSelect(it.id)} aria-label={it.name}>
              {it.objectUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={it.objectUrl} alt="" className="w-full h-full object-cover" />
              ) : <span className="grid h-full place-items-center text-[10px] font-bold vs-dim">VS</span>}
            </button>
            {it.status === "tracing" && <span className="absolute inset-0 bg-black/35 vs-busy" />}
            {it.status === "error" && <span className="absolute inset-0 bg-black/45 grid place-items-center text-xs text-white">!</span>}
            <button className="absolute top-0.5 end-0.5 w-5 h-5 grid place-items-center rounded-full bg-black/60 text-white"
              onClick={() => onRemove(it.id)} aria-label={t.delete}><IconX size={11} /></button>
          </div>
        ))}
      </div>
      <button className="vs-touch w-11 h-11 grid place-items-center rounded-lg border vs-line vs-panel2 flex-none"
        onClick={onAdd} aria-label={t.openShort}><IconUpload size={18} /></button>
    </div>
  );
}

/* ------------------------------------------------ Phase 1 panels ------------------------------------------------ */

const numInputCls = "w-full h-10 rounded-lg border vs-line vs-panel2 px-2 bg-transparent outline-none focus:border-[var(--accent)] text-sm tabular-nums";

export interface ShapeParams { polygonSides: number; starPoints: number; starInner: number }
export interface SelTransform { x: number; y: number; w: number; h: number }

export function PropertiesPanel({ t, doc, selectionCount, selectionDims, onSetTitle, onSetUnits, onUpdateArtboard, onToggleWs,
  drawStyle, onDrawStyle, shapeParams, onShapeParams, selStyle, onApplyStyle, selTransform, onTransformSel }: {
  t: Dict; doc: Doc | null; selectionCount: number; selectionDims?: string;
  onSetTitle: (v: string) => void;
  onSetUnits: (u: Units) => void;
  onUpdateArtboard: (patch: { name?: string; x?: number; y?: number; w?: number; h?: number }) => void;
  onToggleWs: (k: "rulers" | "gridShow" | "snapGrid" | "snapPoint" | "smartGuides" | "guidesLocked") => void;
  drawStyle?: DrawStyle;
  onDrawStyle?: (s: DrawStyle) => void;
  shapeParams?: ShapeParams;
  onShapeParams?: (s: ShapeParams) => void;
  selStyle?: { fill: string | null; stroke: string | null; strokeWidth: number; opacity: number } | null;
  onApplyStyle?: (patch: PathStylePatch) => void;
  selTransform?: SelTransform | null;
  onTransformSel?: (patch: { x?: number; y?: number; w?: number; h?: number; rotateDeg?: number }) => void;
}) {
  if (!doc) return <div className="p-4 text-sm vs-dim">{t.noResult}</div>;
  const ab = activeArtboard(doc);
  const f = unitFactor(doc.units);
  const toDisp = (px: number) => Math.round((px / f) * 10) / 10;
  const fromDisp = (v: number) => Math.round(v * f);
  const ws = doc.workspace;
  return (
    <div className="p-4 space-y-4">
      <div>
        <div className="text-xs vs-dim mb-1.5">{t.document}</div>
        <input className={numInputCls} value={doc.title} aria-label={t.title}
          onChange={(e) => onSetTitle(e.target.value)} />
        <div className="flex items-center justify-between mt-3">
          <span className="text-sm">{t.units}</span>
          <select className="h-10 rounded-lg border vs-line vs-panel2 px-2 bg-transparent text-sm" value={doc.units}
            aria-label={t.units} onChange={(e) => onSetUnits(e.target.value as Units)}>
            {(["px", "in", "mm", "cm", "pt"] as Units[]).map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
      </div>

      <div>
        <div className="text-xs vs-dim mb-1.5">{t.artboardsPanel} · {ab.name}</div>
        <input className={`${numInputCls} mb-2`} value={ab.name} aria-label={t.artboardName}
          onChange={(e) => onUpdateArtboard({ name: e.target.value })} />
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-xs vs-dim">X ({doc.units})</span>
            <input type="number" className={numInputCls} value={toDisp(ab.x)} aria-label="X"
              onChange={(e) => onUpdateArtboard({ x: fromDisp(Number(e.target.value) || 0) })} />
          </label>
          <label className="block">
            <span className="text-xs vs-dim">Y ({doc.units})</span>
            <input type="number" className={numInputCls} value={toDisp(ab.y)} aria-label="Y"
              onChange={(e) => onUpdateArtboard({ y: fromDisp(Number(e.target.value) || 0) })} />
          </label>
          <label className="block">
            <span className="text-xs vs-dim">{t.size} W ({doc.units})</span>
            <input type="number" className={numInputCls} value={toDisp(ab.w)} aria-label="W"
              onChange={(e) => onUpdateArtboard({ w: fromDisp(Number(e.target.value) || 0) })} />
          </label>
          <label className="block">
            <span className="text-xs vs-dim">{t.size} H ({doc.units})</span>
            <input type="number" className={numInputCls} value={toDisp(ab.h)} aria-label="H"
              onChange={(e) => onUpdateArtboard({ h: fromDisp(Number(e.target.value) || 0) })} />
          </label>
        </div>
      </div>

      <div>
        <div className="text-xs vs-dim mb-1">{t.selectMenu}</div>
        <p className="text-sm">{selectionCount} {t.selectedN}{selectionDims ? ` · ${selectionDims}` : ""}</p>
      </div>

      <div>
        <div className="text-xs vs-dim mb-1">{t.workspace}</div>
        <Toggle label={t.rulers} on={ws.rulers} onChange={() => onToggleWs("rulers")} />
        <Toggle label={t.showGrid} on={ws.gridShow} onChange={() => onToggleWs("gridShow")} />
        <Toggle label={t.snapToGrid} on={ws.snapGrid} onChange={() => onToggleWs("snapGrid")} />
        <Toggle label={t.snapToPoint} on={ws.snapPoint} onChange={() => onToggleWs("snapPoint")} />
        <Toggle label={t.smartGuides} on={ws.smartGuides} onChange={() => onToggleWs("smartGuides")} />
        <Toggle label={t.lockGuides} on={ws.guidesLocked} onChange={() => onToggleWs("guidesLocked")} />
      </div>

      {drawStyle && onDrawStyle && (
        <div>
          <div className="text-xs vs-dim mb-2">{t.drawDefaults}</div>
          <div className="space-y-3">
            <ColorField label={t.fillLabel} value={drawStyle.fill} noneLabel={t.fillNone}
              onChange={(v) => onDrawStyle({ ...drawStyle, fill: v })} />
            <ColorField label={t.strokeLabel} value={drawStyle.stroke} noneLabel={t.fillNone}
              onChange={(v) => onDrawStyle({ ...drawStyle, stroke: v })} />
            <Slider label={t.strokeWidthLabel} value={drawStyle.strokeWidth} min={0.5} max={40} step={0.5}
              onChange={(v) => onDrawStyle({ ...drawStyle, strokeWidth: v })} fmt={(v) => `${v}`} />
            <Slider label={t.opacityLabel} value={drawStyle.opacity} min={0.05} max={1} step={0.05}
              onChange={(v) => onDrawStyle({ ...drawStyle, opacity: Math.round(v * 100) / 100 })} fmt={(v) => `${Math.round(v * 100)}%`} />
          </div>
          <p className="text-[11px] vs-dim mt-2 leading-relaxed">{t.penHint}</p>
          <p className="text-[11px] vs-dim mt-1 leading-relaxed">{t.shapeHint}</p>
          <p className="text-[11px] vs-dim mt-1 leading-relaxed">{t.directHint}</p>
        </div>
      )}

      {shapeParams && onShapeParams && (
        <div>
          <div className="grid grid-cols-3 gap-2">
            <NumField label={t.polygonSides} value={shapeParams.polygonSides} min={3} max={64}
              onCommit={(v) => onShapeParams({ ...shapeParams, polygonSides: v })} />
            <NumField label={t.starPoints} value={shapeParams.starPoints} min={3} max={32}
              onCommit={(v) => onShapeParams({ ...shapeParams, starPoints: v })} />
            <NumField label={`${t.starInner} %`} value={shapeParams.starInner} min={5} max={95}
              onCommit={(v) => onShapeParams({ ...shapeParams, starInner: v })} />
          </div>
        </div>
      )}

      {selStyle && onApplyStyle && selectionCount > 0 && (
        <div>
          <div className="text-xs vs-dim mb-2">{t.appearance} · {selectionCount} {t.selectedN}</div>
          <div className="space-y-3">
            <ColorField label={t.fillLabel} value={selStyle.fill} noneLabel={t.fillNone}
              onChange={(v) => onApplyStyle({ fill: v })} />
            <ColorField label={t.strokeLabel} value={selStyle.stroke} noneLabel={t.fillNone}
              onChange={(v) => onApplyStyle({ stroke: v })} />
            <Slider label={t.strokeWidthLabel} value={selStyle.strokeWidth} min={0.5} max={40} step={0.5}
              onChange={(v) => onApplyStyle({ strokeWidth: v })} fmt={(v) => `${v}`} />
            <Slider label={t.opacityLabel} value={selStyle.opacity} min={0.05} max={1} step={0.05}
              onChange={(v) => onApplyStyle({ opacity: Math.round(v * 100) / 100 })} fmt={(v) => `${Math.round(v * 100)}%`} />
          </div>
        </div>
      )}

      {selTransform && onTransformSel && selectionCount > 0 && (
        <div>
          <div className="text-xs vs-dim mb-2">{t.transformPanel} · {selectionCount} {t.selectedN}</div>
          <div className="grid grid-cols-2 gap-2">
            <NumField label={`X (${doc.units})`} value={toDisp(selTransform.x)}
              onCommit={(v) => onTransformSel({ x: fromDisp(v) })} />
            <NumField label={`Y (${doc.units})`} value={toDisp(selTransform.y)}
              onCommit={(v) => onTransformSel({ y: fromDisp(v) })} />
            <NumField label={`W (${doc.units})`} value={toDisp(selTransform.w)} min={1}
              onCommit={(v) => onTransformSel({ w: fromDisp(v) })} />
            <NumField label={`H (${doc.units})`} value={toDisp(selTransform.h)} min={1}
              onCommit={(v) => onTransformSel({ h: fromDisp(v) })} />
          </div>
          <div className="mt-2">
            <NumField label={`${t.rotateDeg} (${t.apply})`} value={0} step={1}
              onCommit={(v) => onTransformSel({ rotateDeg: v })} />
          </div>
        </div>
      )}
    </div>
  );
}

function AlignGlyph({ kind }: { kind: AlignMode | "distH" | "distV" }) {
  const r = (x: number, y: number, w: number, h: number, key: string) => (
    <rect key={key} x={x} y={y} width={w} height={h} rx="1" fill="currentColor" opacity={key === "b" ? 0.45 : 0.9} />
  );
  const shapes: Record<string, React.ReactNode> = {
    left: <>{r(3, 4, 6, 16, "a")}{r(3, 7, 12, 10, "b")}{r(3, 10, 18, 5, "c")}</>,
    centerH: <>{r(3, 4, 6, 16, "a")}{r(6, 7, 12, 10, "b")}{r(3, 10, 18, 5, "c")}</>,
    right: <>{r(15, 4, 6, 16, "a")}{r(9, 7, 12, 10, "b")}{r(3, 10, 18, 5, "c")}</>,
    top: <>{r(4, 3, 16, 6, "a")}{r(7, 3, 10, 12, "b")}{r(10, 3, 5, 18, "c")}</>,
    centerV: <>{r(4, 3, 16, 6, "a")}{r(7, 6, 10, 12, "b")}{r(10, 3, 5, 18, "c")}</>,
    bottom: <>{r(4, 15, 16, 6, "a")}{r(7, 9, 10, 12, "b")}{r(10, 3, 5, 18, "c")}</>,
    distH: <>{r(2, 6, 5, 12, "a")}{r(9.5, 6, 5, 12, "b")}{r(17, 6, 5, 12, "c")}</>,
    distV: <>{r(6, 2, 12, 5, "a")}{r(6, 9.5, 12, 5, "b")}{r(6, 17, 12, 5, "c")}</>,
  };
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      {shapes[kind]}
    </svg>
  );
}

export function AlignPanel({ t, hasSelection, onAlign, onDistribute }: {
  t: Dict; hasSelection: boolean;
  onAlign: (m: AlignMode) => void;
  onDistribute: (a: "x" | "y") => void;
}) {
  const btn = "vs-touch min-h-11 rounded-lg border vs-line vs-panel2 grid place-items-center gap-0.5 py-1.5 disabled:opacity-40 disabled:pointer-events-none text-[11px]";
  const cell = (kind: AlignMode | "distH" | "distV", label: string, fn: () => void) => (
    <button key={kind} className={btn} disabled={!hasSelection} onClick={fn} title={label} aria-label={label}>
      <AlignGlyph kind={kind} />
    </button>
  );
  return (
    <div className="p-4 space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {cell("left", t.alignLeft, () => onAlign("left"))}
        {cell("centerH", t.alignCenterH, () => onAlign("centerH"))}
        {cell("right", t.alignRight, () => onAlign("right"))}
        {cell("top", t.alignTop, () => onAlign("top"))}
        {cell("centerV", t.alignCenterV, () => onAlign("centerV"))}
        {cell("bottom", t.alignBottom, () => onAlign("bottom"))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {cell("distH", t.distributeH, () => onDistribute("x"))}
        {cell("distV", t.distributeV, () => onDistribute("y"))}
      </div>
      <p className="text-xs vs-dim">{t.layersHint}</p>
    </div>
  );
}

export function ArtboardsPanel({ t, doc, onSetActive, onAddBlank, onAddPreset, onDuplicate, onDelete, onRename, onBackground, onResizeActive }: {
  t: Dict; doc: Doc | null;
  onSetActive: (id: string) => void;
  onAddBlank: () => void;
  onAddPreset: (presetId: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onBackground?: (patch: import("../lib/doc").DocBackground) => void;
  onResizeActive?: (patch: { w: number; h: number }) => void;
}) {
  if (!doc) return <div className="p-4 text-sm vs-dim">{t.noResult}</div>;
  const presetLabel = (id: string) =>
    id === "a4" ? t.presetA4 : id === "letter" ? t.presetLetter : id === "hd" ? t.presetHd :
    id === "square" ? t.presetSquare : id === "story" ? t.presetStory : t.presetWeb;
  const iconBtn = "vs-touch w-9 h-9 grid place-items-center rounded-md hover:bg-[var(--panel)] flex-none disabled:opacity-30 disabled:pointer-events-none text-sm font-medium";
  return (
    <div className="p-3 space-y-3">
      <ul className="space-y-1">
        {doc.artboards.map((a) => (
          <li key={a.id} className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 min-h-[44px] ${a.id === doc.activeArtboardId ? "vs-accent-soft border border-[var(--accent)]" : "hover:bg-[var(--panel-2)] border border-transparent"}`}>
            <button className="flex-1 min-w-0 text-start" onClick={() => onSetActive(a.id)} aria-pressed={a.id === doc.activeArtboardId}>
              <span className="block truncate text-sm font-medium">{a.name}</span>
              <span className="block text-[11px] vs-dim tabular-nums">
                {formatLen(a.w, doc.units)} × {formatLen(a.h, doc.units)} · {formatLen(a.x, doc.units)}, {formatLen(a.y, doc.units)}
              </span>
            </button>
            <button className={iconBtn} onClick={() => onDuplicate(a.id)} aria-label={t.duplicateArtboard} title={t.duplicateArtboard}>⧉</button>
            <button className={iconBtn} disabled={doc.artboards.length <= 1} onClick={() => onDelete(a.id)}
              aria-label={t.deleteArtboard} title={t.deleteArtboard} style={{ color: "var(--danger)" }}>
              <IconTrash size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <select id="vs-ab-preset" className="h-11 flex-1 min-w-0 rounded-lg border vs-line vs-panel2 px-2 bg-transparent text-sm" aria-label={t.preset}>
          {ARTBOARD_PRESETS.map((p) => <option key={p.id} value={p.id}>{presetLabel(p.id)}</option>)}
        </select>
        <button className="vs-touch h-11 px-3 rounded-lg vs-accent text-sm font-medium flex-none"
          onClick={() => { const el = document.getElementById("vs-ab-preset") as HTMLSelectElement | null; if (el) onAddPreset(el.value); }}>
          {t.addArtboard}
        </button>
      </div>
      {onResizeActive && <div className="flex gap-2">
        <select id="vs-ab-active-preset" className="h-11 flex-1 min-w-0 rounded-lg border vs-line vs-panel2 px-2 bg-transparent text-sm" aria-label="Active artboard preset">
          {ARTBOARD_PRESETS.map((p) => <option key={p.id} value={p.id}>{presetLabel(p.id)}</option>)}
        </select>
        <button className="vs-touch h-11 px-3 rounded-lg border vs-line vs-panel2 text-sm font-medium flex-none"
          onClick={() => {
            const el = document.getElementById("vs-ab-active-preset") as HTMLSelectElement | null;
            const preset = ARTBOARD_PRESETS.find((candidate) => candidate.id === el?.value);
            if (preset) { const [w, h] = presetSizePx(preset); onResizeActive({ w, h }); }
          }}>Resize active</button>
      </div>}
      <button className="vs-touch w-full min-h-11 rounded-lg border vs-line vs-panel2 text-sm font-medium"
        onClick={onAddBlank}>
        + {t.addArtboard} (800 × 600)
      </button>
      {onBackground && (() => {
        const selected = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
        const background = selected.background ?? { mode: "white" as const };
        return <section className="border-t vs-line pt-3 space-y-3">
          <h3 className="text-sm font-semibold">Selected artboard background</h3>
          <p className="text-[11px] vs-dim">Sheet appearance only. Imported image backgrounds remain separate.</p>
          <label className="block"><span className="text-xs vs-dim block mb-1">Mode</span>
            <select className="w-full h-10 rounded-lg border vs-line vs-panel2 px-2 bg-transparent text-sm" aria-label="Selected artboard background mode"
              value={background.mode} onChange={(e) => onBackground({ ...background, mode: e.target.value as import("../lib/doc").DocBackground["mode"] })}>
              <option value="white">White</option><option value="color">Custom color</option><option value="transparent">Transparent checkerboard</option>
            </select></label>
          {background.mode === "color" && <label className="flex items-center gap-3"><span className="text-xs vs-dim">Color</span>
            <input type="color" className="w-14 h-10 rounded-lg border vs-line vs-panel2 p-1 bg-transparent" aria-label="Selected artboard background color"
              value={background.color ?? "#FFFFFF"} onChange={(e) => onBackground({ ...background, color: e.target.value.toUpperCase(), mode: "color" })} /></label>}
          <label className="vs-checkbox"><input type="checkbox" aria-label="Include artboard background in export" checked={background.includeLayer ?? false}
            onChange={(e) => onBackground({ ...background, includeLayer: e.target.checked })} /> Include as an exportable background layer</label>
        </section>;
      })()}
    </div>
  );
}

export function HistoryPanel({ t, entries, onJump, onUndo, onRedo, canUndo, canRedo }: {
  t: Dict; entries: { label: string; time: number }[];
  onJump: (idx: number) => void;
  onUndo: () => void; onRedo: () => void;
  canUndo: boolean; canRedo: boolean;
}) {
  return (
    <div className="p-3">
      <div className="flex gap-2 mb-2">
        <button className="vs-touch flex-1 min-h-10 rounded-lg border vs-line vs-panel2 text-sm disabled:opacity-40 disabled:pointer-events-none"
          disabled={!canUndo} onClick={onUndo}>{t.undo}</button>
        <button className="vs-touch flex-1 min-h-10 rounded-lg border vs-line vs-panel2 text-sm disabled:opacity-40 disabled:pointer-events-none"
          disabled={!canRedo} onClick={onRedo}>{t.redo}</button>
      </div>
      {entries.length === 0 ? (
        <p className="text-sm vs-dim px-1 py-2">{t.historyEmpty2}</p>
      ) : (
        <ul className="space-y-0.5">
          {entries.map((e, i) => (
            <li key={`${e.time}-${i}`}>
              <button className="vs-touch w-full min-h-10 flex items-center gap-2 rounded-lg px-2.5 text-start text-sm hover:bg-[var(--panel-2)]"
                onClick={() => onJump(i)} title={e.label}>
                <span className="flex-1 truncate">{e.label}</span>
                <span className="text-[11px] vs-dim tabular-nums flex-none">{new Date(e.time).toLocaleTimeString([], { hour12: false })}</span>
              </button>
            </li>
          ))}
          <li className="flex items-center gap-2 rounded-lg px-2.5 min-h-10 text-sm vs-accent-soft border border-[var(--accent)]" aria-current="true">
            <span className="flex-1 truncate font-medium">{t.currentState}</span>
          </li>
        </ul>
      )}
    </div>
  );
}

