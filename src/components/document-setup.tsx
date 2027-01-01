"use client";

import { useMemo, useState } from "react";
import { unitFactor, type DocBackground, type Units } from "../lib/doc";
import { IconX } from "./icons";

export interface DocumentSetupConfig {
  title: string;
  widthPx: number;
  heightPx: number;
  units: Units;
  background: DocBackground;
}

interface SavedPreset { name: string; width: number; height: number }

const PRESETS: { id: string; label: string; width: number; height: number }[] = [
  { id: "512", label: "512 × 512", width: 512, height: 512 },
  { id: "1024", label: "1024 × 1024", width: 1024, height: 1024 },
  { id: "2000", label: "2000 × 2000", width: 2000, height: 2000 },
  { id: "3000", label: "3000 × 3000", width: 3000, height: 3000 },
  { id: "4000", label: "4000 × 4000", width: 4000, height: 4000 },
  { id: "landscape", label: "1920 × 1080", width: 1920, height: 1080 },
  { id: "portrait", label: "1080 × 1920", width: 1080, height: 1920 },
];
const round = (value: number) => Math.round(value * 1000) / 1000;
const display = (px: number, unit: Units) => round(px / unitFactor(unit));

function readSavedPresets(): SavedPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem("vs-document-presets");
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is SavedPreset =>
      !!p && typeof p === "object" && typeof (p as SavedPreset).name === "string"
      && typeof (p as SavedPreset).width === "number" && Number.isFinite((p as SavedPreset).width) && (p as SavedPreset).width > 0
      && typeof (p as SavedPreset).height === "number" && Number.isFinite((p as SavedPreset).height) && (p as SavedPreset).height > 0);
  } catch { return []; }
}

export function DocumentSetupDialog({ open, onClose, onCreate }: {
  open: boolean;
  onClose: () => void;
  onCreate: (config: DocumentSetupConfig) => void;
}) {
  const [title, setTitle] = useState("Untitled");
  const [units, setUnits] = useState<Units>("px");
  const [widthPx, setWidthPx] = useState(2000);
  const [heightPx, setHeightPx] = useState(2000);
  const [lock, setLock] = useState(true);
  const [preset, setPreset] = useState("2000");
  const [backgroundMode, setBackgroundMode] = useState<DocBackground["mode"]>("white");
  const [backgroundColor, setBackgroundColor] = useState("#FFFFFF");
  const [includeLayer, setIncludeLayer] = useState(false);
  const [saved, setSaved] = useState<SavedPreset[]>(readSavedPresets);
  const [presetName, setPresetName] = useState("");

  const valid = widthPx > 0 && heightPx > 0 && Number.isFinite(widthPx) && Number.isFinite(heightPx)
    && widthPx <= 100000 && heightPx <= 100000;
  const presetOptions = useMemo(() => [...PRESETS, ...saved.map((p, i) => ({ id: `saved-${i}`, label: p.name, width: p.width, height: p.height }))], [saved]);

  if (!open) return null;
  const choosePreset = (id: string) => {
    setPreset(id);
    const found = presetOptions.find((p) => p.id === id);
    if (found) { setWidthPx(found.width); setHeightPx(found.height); }
  };
  const changeWidth = (value: number) => {
    const next = value * unitFactor(units);
    if (!Number.isFinite(next)) return;
    const ratio = widthPx > 0 ? heightPx / widthPx : 1;
    setWidthPx(next);
    if (lock && widthPx > 0) setHeightPx(next * ratio);
    setPreset("custom");
  };
  const changeHeight = (value: number) => {
    const next = value * unitFactor(units);
    if (!Number.isFinite(next)) return;
    const ratio = heightPx > 0 ? widthPx / heightPx : 1;
    setHeightPx(next);
    if (lock && heightPx > 0) setWidthPx(next * ratio);
    setPreset("custom");
  };
  const swap = () => { setWidthPx(heightPx); setHeightPx(widthPx); setPreset("custom"); };
  const orientation = (value: "landscape" | "portrait" | "square") => {
    if (value === "square") setHeightPx(widthPx);
    else if (value === "landscape" && heightPx > widthPx) swap();
    else if (value === "portrait" && widthPx > heightPx) swap();
    setPreset("custom");
  };
  const savePreset = () => {
    const name = presetName.trim();
    if (!name || !valid) return;
    const next = [...saved, { name, width: round(widthPx), height: round(heightPx) }];
    setSaved(next); setPresetName("");
    try { localStorage.setItem("vs-document-presets", JSON.stringify(next)); } catch { /* storage is optional */ }
  };
  const create = () => {
    if (!valid) return;
    onCreate({
      title: title.trim() || "Untitled", widthPx: round(widthPx), heightPx: round(heightPx), units,
      background: {
        mode: backgroundMode,
        ...(backgroundMode === "color" ? { color: backgroundColor.toUpperCase() } : {}),
        includeLayer,
      },
    });
  };

  const input = "w-full h-11 rounded-lg border vs-line vs-panel2 px-3 bg-transparent text-sm outline-none focus:border-[var(--accent)] tabular-nums";
  return <div className="fixed inset-0 z-[75] grid place-items-center bg-black/60 p-4" onMouseDown={onClose}>
    <section className="vs-panel border vs-line rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col" role="dialog" aria-label="New Document"
      onMouseDown={(e) => e.stopPropagation()}>
      <header className="flex items-center justify-between px-5 h-14 border-b vs-line flex-none">
        <div><h2 className="font-semibold text-base">New Document</h2><p className="text-xs vs-dim mt-0.5">Set the artboard before importing an image</p></div>
        <button className="vs-touch w-10 h-10 grid place-items-center rounded-md hover:bg-[var(--panel-2)]" onClick={onClose} aria-label="Close new document"><IconX size={19} /></button>
      </header>
      <div className="overflow-y-auto vs-scroll p-5 space-y-5">
        <label className="block"><span className="text-xs vs-dim block mb-1.5">Document name</span>
          <input className={input} value={title} aria-label="Document name" onChange={(e) => setTitle(e.target.value)} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label><span className="text-xs vs-dim block mb-1.5">Artboard preset</span>
            <select className={input} value={preset} aria-label="Artboard preset" onChange={(e) => choosePreset(e.target.value)}>
              {presetOptions.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              <option value="custom">Custom</option>
            </select></label>
          <label><span className="text-xs vs-dim block mb-1.5">Units</span>
            <select className={input} value={units} aria-label="Units" onChange={(e) => setUnits(e.target.value as Units)}>
              <option value="px">Pixels (px)</option><option value="mm">Millimeters (mm)</option>
              <option value="cm">Centimeters (cm)</option><option value="in">Inches (in)</option>
            </select></label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label><span className="text-xs vs-dim block mb-1.5">Document width ({units})</span>
            <input type="number" min="0.001" step="any" className={input} value={display(widthPx, units)} aria-label="Document width"
              onChange={(e) => changeWidth(Number(e.target.value))} /></label>
          <label><span className="text-xs vs-dim block mb-1.5">Document height ({units})</span>
            <input type="number" min="0.001" step="any" className={input} value={display(heightPx, units)} aria-label="Document height"
              onChange={(e) => changeHeight(Number(e.target.value))} /></label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="vs-touch min-h-10 px-3 rounded-lg border vs-line vs-panel2 text-sm" aria-pressed={lock}
            onClick={() => setLock((v) => !v)}>{lock ? "🔒" : "🔓"} Lock aspect ratio</button>
          <button type="button" className="vs-touch min-h-10 px-3 rounded-lg border vs-line vs-panel2 text-sm" onClick={swap}>⇄ Swap width and height</button>
          <span className="text-xs vs-dim mx-1">Orientation</span>
          {(["landscape", "portrait", "square"] as const).map((value) => <button key={value} type="button"
            className="vs-touch min-h-10 px-3 rounded-lg border vs-line vs-panel2 text-sm capitalize" onClick={() => orientation(value)}>{value}</button>)}
        </div>
        {!valid && <p className="vs-field-error" role="alert">Enter positive dimensions up to 100,000 px.</p>}
        <div className="border-t vs-line pt-4">
          <h3 className="text-sm font-semibold">Artboard background</h3>
          <p className="text-xs vs-dim mt-1 mb-3">This is the document sheet, not the imported image background.</p>
          <div className="grid grid-cols-2 gap-3">
            <label><span className="text-xs vs-dim block mb-1.5">Background mode</span>
              <select className={input} value={backgroundMode} aria-label="Artboard background" onChange={(e) => setBackgroundMode(e.target.value as DocBackground["mode"])}>
                <option value="white">White</option><option value="transparent">Transparent checkerboard</option><option value="color">Custom color</option>
              </select></label>
            <label><span className="text-xs vs-dim block mb-1.5">Background color</span>
              <input type="color" className="w-full h-11 rounded-lg border vs-line vs-panel2 p-1 bg-transparent" value={backgroundColor}
                aria-label="Background color" disabled={backgroundMode !== "color"} onChange={(e) => setBackgroundColor(e.target.value.toUpperCase())} /></label>
          </div>
          <label className="vs-checkbox mt-3"><input type="checkbox" checked={includeLayer} aria-label="Include background layer"
            onChange={(e) => setIncludeLayer(e.target.checked)} /> Include background as an exportable artwork layer</label>
        </div>
        <div className="border-t vs-line pt-4">
          <h3 className="text-sm font-semibold mb-2">Save a custom preset</h3>
          <div className="flex gap-2">
            <input className={input} value={presetName} aria-label="Preset name" placeholder="e.g. Social square" onChange={(e) => setPresetName(e.target.value)} />
            <button type="button" className="vs-touch min-h-11 px-4 rounded-lg border vs-line vs-panel2 text-sm flex-none" disabled={!valid || !presetName.trim()} onClick={savePreset}>Save preset</button>
          </div>
        </div>
      </div>
      <footer className="flex justify-end gap-2 px-5 py-4 border-t vs-line flex-none">
        <button type="button" className="vs-touch min-h-11 px-4 rounded-lg border vs-line vs-panel2 text-sm" onClick={onClose}>Cancel</button>
        <button type="button" className="vs-touch min-h-11 px-5 rounded-lg vs-accent text-sm font-medium disabled:opacity-40" disabled={!valid} onClick={create}>Create document</button>
      </footer>
    </section>
  </div>;
}
