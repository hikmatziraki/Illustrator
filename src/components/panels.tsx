import type { Dict } from "../lib/i18n";
import type { ColorLayer, TraceSettings } from "../lib/types";
import { PRESET_LABELS, PRESET_ORDER } from "../lib/presets";
import { IconEye, IconEyeOff, IconDownload, IconArchive, IconX, IconUpload, IconImage, IconSparkles, IconLock, IconUnlock, IconChevronUp, IconChevronDown, IconSplit } from "./icons";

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

export function TracePanel({ t, lang, settings, patch, hasImage, onAiRemove, aiBusy, onSeparateAll }: {
  t: Dict; lang: "en" | "fa"; settings: TraceSettings;
  patch: (p: Partial<TraceSettings>) => void; hasImage: boolean;
  onAiRemove: () => void; aiBusy: boolean; onSeparateAll: () => void;
}) {
  const bw = settings.preset === "silhouette";
  return (
    <div className="p-4 space-y-4">
      <div>
        <div className="text-xs vs-dim mb-2">{t.preset}</div>
        <div className="grid grid-cols-2 gap-2">
          {PRESET_ORDER.map((id) => (
            <button key={id}
              className={`vs-touch min-h-11 rounded-lg border px-2 py-2 text-[13px] leading-snug text-start ${settings.preset === id ? "vs-accent-soft border-[var(--accent)]" : "vs-panel2 vs-line"}`}
              onClick={() => patch({ preset: id })}
              aria-pressed={settings.preset === id}>
              {PRESET_LABELS[id][lang]}
            </button>
          ))}
        </div>
      </div>

      <Slider label={t.colors} value={settings.colors} min={2} max={32}
        disabled={bw || !hasImage} onChange={(v) => patch({ colors: v })} />
      <Slider label={t.threshold} value={settings.threshold} min={0} max={255}
        disabled={!bw || !hasImage} onChange={(v) => patch({ threshold: v })} />
      <Slider label={t.pathDetail} value={settings.detail} min={0} max={100}
        disabled={!hasImage} onChange={(v) => patch({ detail: v })}
        fmt={(v) => `${v}%`} />
      <Slider label={t.cornerSmoothness} value={settings.smoothness} min={0} max={100}
        disabled={!hasImage} onChange={(v) => patch({ smoothness: v })}
        fmt={(v) => `${v}%`} />
      <Slider label={t.speckle} value={settings.speckle} min={0} max={50}
        disabled={!hasImage} onChange={(v) => patch({ speckle: v })}
        fmt={(v) => (v === 0 ? "0" : `${v} px²`)} />

      <Toggle label={t.removeBg} on={settings.removeBackground}
        onChange={(v) => patch({ removeBackground: v })} />

      <Toggle label={t.keepWhite} on={settings.keepWhite}
        onChange={(v) => patch({ keepWhite: v })} />
      <p className="text-[11px] vs-dim leading-snug -mt-1">{t.keepWhiteHint}</p>

      <div>
        <button className="vs-touch w-full min-h-11 rounded-lg border vs-line vs-panel2 text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none"
          disabled={!hasImage} onClick={onSeparateAll}>
          <IconSplit size={17} />{t.separateObjects}
        </button>
      </div>

      <div>
        <button className="vs-touch w-full min-h-11 rounded-lg border vs-line vs-panel2 text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none"
          disabled={!hasImage || aiBusy} onClick={onAiRemove}>
          <IconSparkles size={17} />{aiBusy ? t.aiBusy : t.aiRemoveBg}
        </button>
        <p className="text-[11px] vs-dim pt-1.5 leading-snug">{t.aiNote}</p>
      </div>

      <div>
        <div className="text-xs vs-dim mb-2">{t.artboard}</div>
        <div className="grid grid-cols-3 gap-1 vs-panel2 border vs-line rounded-lg p-1">
          {(["native", "4k", "8k"] as const).map((s) => (
            <button key={s}
              className={`vs-touch min-h-10 rounded-md text-sm ${settings.artboard === s ? "vs-accent" : "hover:bg-[var(--panel)]"}`}
              onClick={() => patch({ artboard: s })} aria-pressed={settings.artboard === s}>
              {s === "native" ? t.native : s === "4k" ? "4K · 4096" : "8K · 8192"}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs vs-dim">{t.retraceHint}</p>
    </div>
  );
}

export function LayersPanel({ t, layers, onToggle, onRename, onToggleLock, onReorder, onRecolor }: {
  t: Dict; layers?: ColorLayer[];
  onToggle: (idx: number) => void;
  onRename: (idx: number, name: string) => void;
  onToggleLock: (idx: number) => void;
  onReorder: (idx: number, dir: 1 | -1) => void;
  onRecolor: (idx: number, hex: string) => void;
}) {
  if (!layers || layers.length === 0)
    return <div className="p-4 text-sm vs-dim">{t.noResult}</div>;
  const iconBtn = "vs-touch w-9 h-9 grid place-items-center rounded-md hover:bg-[var(--panel)] flex-none disabled:opacity-30 disabled:pointer-events-none";
  return (
    <div className="p-3">
      <ul className="space-y-1">
        {layers.map((l, i) => (
          <li key={i} className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-[var(--panel-2)] min-h-[44px] ${l.locked ? "opacity-60" : ""}`}>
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

export function ExportPanel({ t, canExport, onSvg, onEps, onPng, onZip, busy, transparent, onToggleTransparent, onZipParts, partsLabel }: {
  t: Dict; canExport: boolean; onSvg: () => void; onEps: () => void; onPng: () => void; onZip: () => void;
  busy: boolean; transparent: boolean; onToggleTransparent: (v: boolean) => void;
  onZipParts: () => void; partsLabel: string;
}) {
  const btn = "vs-touch w-full min-h-11 rounded-lg font-medium text-sm flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none";
  return (
    <div className="p-4 space-y-2.5">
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
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.objectUrl} alt="" className="w-full h-full object-cover" />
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
