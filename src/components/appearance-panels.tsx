import { useMemo, useState } from "react";
import {
  pathsBBox, type Doc, type DocGradient, type GradientDraft, type PathStylePatch,
} from "../lib/doc";
import { findPath } from "../lib/doc";
import { hexToRgb, hslToHex, parseHexColor, rgbToHsl } from "../lib/color";

export type AppearancePanelMode = "color" | "gradient" | "stroke" | "appearance" | "transform";

interface CommonProps {
  doc: Doc | null;
  selectedIds: Set<string>;
  onApplyStyle: (patch: PathStylePatch) => void;
  onTransform: (patch: { x?: number; y?: number; w?: number; h?: number; rotateDeg?: number }) => void;
  onCreateGradient: (draft: GradientDraft) => string | null;
  onUpdateGradient: (id: string, patch: Partial<GradientDraft>) => void;
  onApplyGradient: (id: string) => void;
}

function Empty({ mode }: { mode: AppearancePanelMode }) {
  const names: Record<AppearancePanelMode, string> = {
    color: "Color", gradient: "Gradient", stroke: "Stroke", appearance: "Appearance", transform: "Transform",
  };
  return <div className="p-4 text-sm vs-dim"><strong className="block mb-1 text-[var(--text)]">{names[mode]}</strong>Select one or more paths on the artboard to edit. You can also use Select All from the Select menu.</div>;
}

function NumberField({ label, value, onCommit, min = -100000, max = 100000, step = 1 }: {
  label: string; value: number; onCommit: (value: number) => void; min?: number; max?: number; step?: number;
}) {
  const [error, setError] = useState(false);
  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (!raw.trim() || !Number.isFinite(parsed)) { setError(true); return; }
    onCommit(Math.min(max, Math.max(min, parsed)));
    setError(false);
  };
  return <label className="vs-edit-field"><span>{label}</span><input key={String(value)} type="number" aria-label={label} defaultValue={Number.isFinite(value) ? value : 0} min={min} max={max} step={step}
    aria-invalid={error} onChange={() => setError(false)} onBlur={(event) => commit(event.currentTarget.value)}
    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>;
}

function SolidColor({ label, value, onChange }: {
  label: string; value: string | null; onChange: (value: string | null) => void;
}) {
  const none = value === null || value === "none";
  const gradient = value?.startsWith("url(") ? value : null;
  const hex = hexToRgb(value ?? "") ? value!.toUpperCase() : "#000000";
  const [error, setError] = useState(false);
  const commit = (raw: string) => {
    const input = raw.trim().toLowerCase();
    if (input === (value ?? "none").toLowerCase()) { setError(false); return; }
    if (input === "none") { onChange(null); setError(false); return; }
    const parsed = parseHexColor(raw);
    if (!parsed) { setError(true); return; }
    onChange(parsed); setError(false);
  };
  return <div className="vs-paint-field">
    <div className="vs-edit-field-label">{label}</div>
    <div className="vs-paint-row">
      <input type="color" aria-label={`${label} picker`} value={hex} disabled={!!gradient}
        onChange={(event) => onChange(event.target.value.toUpperCase())} />
      <input key={value ?? "none"} type="text" aria-label={`${label} value`} defaultValue={value ?? "none"} spellCheck={false} aria-invalid={error}
        onChange={() => setError(false)} onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
      <button type="button" aria-pressed={none} onClick={() => onChange(null)}>None</button>
    </div>
    {error && <div className="vs-field-error" role="alert">Enter a three or six digit hex color, rgb(r, g, b), or none.</div>}
  </div>;
}

const SWATCHES = ["#000000", "#FFFFFF", "#E5484D", "#F5A524", "#F7DC6F", "#30A46C", "#0091FF", "#8E4EC6"];

function ColorControls({ selected, onApplyStyle }: { selected: NonNullable<ReturnType<typeof useSelection>>; onApplyStyle: CommonProps["onApplyStyle"] }) {
  const current = selected.path.fill ?? selected.layer.color;
  const rgb = hexToRgb(current) ?? { r: 0, g: 0, b: 0 };
  const hsl = rgbToHsl(rgb);
  const updateHsl = (patch: Partial<typeof hsl>) => {
    onApplyStyle({ fill: hslToHex({ ...hsl, ...patch }) });
  };
  return <div className="vs-panel-section">
    <h3>Solid color</h3>
    <SolidColor label="Fill" value={current} onChange={(fill) => onApplyStyle({ fill })} />
    <div className="vs-swatches" aria-label="Color swatches">{SWATCHES.map((color) => <button key={color} type="button" aria-label={`Use ${color}`} aria-pressed={current === color}
      style={{ background: color }} onClick={() => onApplyStyle({ fill: color })} />)}</div>
    <div className="vs-hsl-grid">
      <label><span>Hue</span><input aria-label="Hue" type="range" min="0" max="359" value={hsl.h} onChange={(e) => updateHsl({ h: Number(e.target.value) })} /></label>
      <NumberField label="Hue" value={hsl.h} min={0} max={359} onCommit={(h) => updateHsl({ h })} />
      <label><span>Saturation</span><input aria-label="Saturation" type="range" min="0" max="100" value={hsl.s} onChange={(e) => updateHsl({ s: Number(e.target.value) })} /></label>
      <NumberField label="Saturation %" value={hsl.s} min={0} max={100} onCommit={(s) => updateHsl({ s })} />
      <label><span>Lightness</span><input aria-label="Lightness" type="range" min="0" max="100" value={hsl.l} onChange={(e) => updateHsl({ l: Number(e.target.value) })} /></label>
      <NumberField label="Lightness %" value={hsl.l} min={0} max={100} onCommit={(l) => updateHsl({ l })} />
    </div>
  </div>;
}

function useSelection(doc: Doc | null, selectedIds: Set<string>) {
  return useMemo(() => {
    if (!doc || !selectedIds.size) return null;
    for (const id of selectedIds) {
      const found = findPath(doc, id);
      if (found && found.path.visible !== false && !found.layer.locked && !found.path.locked) return found;
    }
    return null;
  }, [doc, selectedIds]);
}

function GradientEditor({ doc, selectedIds, onApplyGradient, onCreateGradient, onUpdateGradient }: Pick<CommonProps, "doc" | "selectedIds" | "onApplyGradient" | "onCreateGradient" | "onUpdateGradient">) {
  const gradients = doc?.gradients ?? [];
  const selected = useSelection(doc, selectedIds);
  const firstFill = selected?.path.fill ?? selected?.layer.color ?? "";
  const activeId = firstFill.match(/^url\(#([A-Za-z0-9_-]+)\)$/)?.[1];
  const [draftId, setDraftId] = useState(activeId ?? "");
  const selectedGradientId = gradients.some((item) => item.id === draftId) ? draftId : activeId ?? gradients[0]?.id ?? "";
  const gradient = gradients.find((item) => item.id === selectedGradientId) ?? gradients[0];
  const [newType, setNewType] = useState<"linear" | "radial">("linear");
  const create = () => {
    const id = onCreateGradient(newType === "linear" ? {
      type: "linear", x1: 0, y1: 0, x2: 1, y2: 0, gradientUnits: "objectBoundingBox",
      stops: [{ offset: 0, color: "#0091FF", opacity: 1 }, { offset: 1, color: "#8E4EC6", opacity: 1 }],
    } : {
      type: "radial", cx: 0.5, cy: 0.5, r: 0.5, gradientUnits: "objectBoundingBox",
      stops: [{ offset: 0, color: "#FFFFFF", opacity: 1 }, { offset: 1, color: "#000000", opacity: 1 }],
    });
    if (id) setDraftId(id);
  };
  if (!doc) return <Empty mode="gradient" />;
  return <div className="p-4 space-y-4">
    <section className="vs-panel-section">
      <h3>Create paint server</h3>
      <div className="vs-inline-controls">
        <select aria-label="New gradient type" value={newType} onChange={(e) => setNewType(e.target.value as "linear" | "radial")}><option value="linear">Linear</option><option value="radial">Radial</option></select>
        <button type="button" className="vs-primary" disabled={!selectedIds.size} onClick={create}>Create & apply</button>
      </div>
      <p className="vs-help">Creates a validated two-stop gradient and applies it to the current selection. Existing documents remain unchanged until you create one.</p>
    </section>
    {gradients.length > 0 && <section className="vs-panel-section">
      <h3>Apply gradient</h3>
      <div className="vs-inline-controls">
        <select aria-label="Gradient to apply" value={gradient?.id ?? ""} onChange={(e) => setDraftId(e.target.value)}>
          {gradients.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}
        </select>
        <button type="button" disabled={!selectedIds.size || !gradient} onClick={() => { if (gradient) { setDraftId(gradient.id); onApplyGradient(gradient.id); } }}>Apply to selection</button>
      </div>
    </section>}
    {gradient && <GradientStops gradient={gradient} onUpdate={onUpdateGradient} />}
  </div>;
}

function GradientStops({ gradient, onUpdate }: { gradient: DocGradient; onUpdate: CommonProps["onUpdateGradient"] }) {
  const update = (patch: Partial<GradientDraft>) => onUpdate(gradient.id, patch);
  const geometry = gradient.type === "linear" ? <div className="vs-number-grid">
    <NumberField label="Gradient X1" value={gradient.x1 ?? 0} step={0.01} onCommit={(x1) => update({ x1 })} />
    <NumberField label="Gradient Y1" value={gradient.y1 ?? 0} step={0.01} onCommit={(y1) => update({ y1 })} />
    <NumberField label="Gradient X2" value={gradient.x2 ?? 1} step={0.01} onCommit={(x2) => update({ x2 })} />
    <NumberField label="Gradient Y2" value={gradient.y2 ?? 0} step={0.01} onCommit={(y2) => update({ y2 })} />
  </div> : <div className="vs-number-grid">
    <NumberField label="Gradient center X" value={gradient.cx ?? 0.5} step={0.01} onCommit={(cx) => update({ cx })} />
    <NumberField label="Gradient center Y" value={gradient.cy ?? 0.5} step={0.01} onCommit={(cy) => update({ cy })} />
    <NumberField label="Gradient radius" value={gradient.r ?? 0.5} min={0.001} max={10} step={0.01} onCommit={(r) => update({ r })} />
  </div>;
  return <section className="vs-panel-section">
    <h3>{gradient.name || gradient.id} · {gradient.type === "linear" ? "Linear" : "Radial"}</h3>
    <label className="vs-edit-field"><span>Units</span><select aria-label="Gradient units" value={gradient.gradientUnits ?? "objectBoundingBox"}
      onChange={(e) => update({ gradientUnits: e.target.value as "objectBoundingBox" | "userSpaceOnUse" })}><option value="objectBoundingBox">Object bounding box</option><option value="userSpaceOnUse">User space</option></select></label>
    {geometry}
    <div className="vs-stop-list">{gradient.stops.map((stop, index) => <div className="vs-gradient-stop" key={index}>
      <input type="color" aria-label={`Stop ${index + 1} color`} value={parseHexColor(stop.color) ?? "#000000"} onChange={(e) => {
        const stops = gradient.stops.map((item, i) => i === index ? { ...item, color: e.target.value.toUpperCase() } : item);
        update({ stops });
      }} />
      <NumberField label={`Stop ${index + 1} offset`} value={stop.offset} min={0} max={1} step={0.01} onCommit={(offset) => update({ stops: gradient.stops.map((item, i) => i === index ? { ...item, offset } : item) })} />
      <NumberField label={`Stop ${index + 1} opacity %`} value={Math.round((stop.opacity ?? 1) * 100)} min={0} max={100} onCommit={(opacity) => update({ stops: gradient.stops.map((item, i) => i === index ? { ...item, opacity: opacity / 100 } : item) })} />
      <button type="button" aria-label={`Remove stop ${index + 1}`} disabled={gradient.stops.length <= 2} onClick={() => update({ stops: gradient.stops.filter((_, i) => i !== index) })}>Remove</button>
    </div>)}</div>
    <button type="button" onClick={() => {
      const last = gradient.stops[gradient.stops.length - 1];
      update({ stops: [...gradient.stops, { offset: Math.min(1, last.offset + 0.1), color: last.color, opacity: last.opacity ?? 1 }] });
    }}>Add stop</button>
  </section>;
}

export function AppearancePanel(props: CommonProps & { mode: AppearancePanelMode }) {
  const { doc, selectedIds, mode } = props;
  const selected = useSelection(doc, selectedIds);
  if (!doc) return <Empty mode={mode} />;
  if (mode === "gradient") return <GradientEditor {...props} />;
  if (mode === "transform") {
    const bb = pathsBBox(doc, selectedIds);
    if (!bb) return <Empty mode={mode} />;
    const factor = doc.units === "in" ? 96 : doc.units === "mm" ? 96 / 25.4 : doc.units === "cm" ? 96 / 2.54 : doc.units === "pt" ? 96 / 72 : 1;
    const toDisplay = (px: number) => Math.round(px / factor * 100) / 100;
    const fromDisplay = (value: number) => value * factor;
    return <TransformControls doc={doc} bb={bb} toDisplay={toDisplay} fromDisplay={fromDisplay} onTransform={props.onTransform} />;
  }
  if (!selected) return <Empty mode={mode} />;
  const path = selected.path;
  if (mode === "color") return <div className="p-4"><ColorControls selected={selected} onApplyStyle={props.onApplyStyle} /></div>;
  if (mode === "stroke") return <div className="p-4 space-y-4">
    <SolidColor label="Stroke" value={path.stroke ?? null} onChange={(stroke) => props.onApplyStyle({ stroke })} />
    <NumberField label="Stroke width" value={path.strokeWidth ?? 1} min={0} max={1000} step={0.5} onCommit={(strokeWidth) => props.onApplyStyle({ strokeWidth })} />
    <div className="vs-number-grid">
      <label className="vs-edit-field"><span>Line cap</span><select aria-label="Stroke line cap" value={path.strokeLinecap ?? "butt"} onChange={(e) => props.onApplyStyle({ strokeLinecap: e.target.value as PathStylePatch["strokeLinecap"] })}><option value="butt">Butt</option><option value="round">Round</option><option value="square">Square</option></select></label>
      <label className="vs-edit-field"><span>Line join</span><select aria-label="Stroke line join" value={path.strokeLinejoin ?? "miter"} onChange={(e) => props.onApplyStyle({ strokeLinejoin: e.target.value as PathStylePatch["strokeLinejoin"] })}><option value="miter">Miter</option><option value="round">Round</option><option value="bevel">Bevel</option></select></label>
    </div>
    <DashControls path={path} onApplyStyle={props.onApplyStyle} />
    <NumberField label="Dash offset" value={path.strokeDashoffset ?? 0} step={0.5} onCommit={(strokeDashoffset) => props.onApplyStyle({ strokeDashoffset })} />
    <NumberField label="Miter limit" value={path.strokeMiterlimit ?? 4} min={1} max={100} step={0.5} onCommit={(strokeMiterlimit) => props.onApplyStyle({ strokeMiterlimit })} />
  </div>;
  return <div className="p-4 space-y-4">
    <NumberField label="Opacity %" value={Math.round((path.opacity ?? 1) * 100)} min={0} max={100} onCommit={(opacity) => props.onApplyStyle({ opacity: opacity / 100 })} />
    <input className="vs-full-range" aria-label="Opacity slider" type="range" min="0" max="100" value={Math.round((path.opacity ?? 1) * 100)} onChange={(e) => props.onApplyStyle({ opacity: Number(e.target.value) / 100 })} />
    <label className="vs-edit-field"><span>Fill rule</span><select aria-label="Fill rule" value={path.fillRule ?? "nonzero"} onChange={(e) => props.onApplyStyle({ fillRule: e.target.value as "nonzero" | "evenodd" })}><option value="nonzero">Nonzero</option><option value="evenodd">Even odd</option></select></label>
    <label className="vs-edit-field"><span>Blend mode</span><select aria-label="Blend mode" value={path.blendMode ?? "normal"} onChange={(e) => props.onApplyStyle({ blendMode: e.target.value })}>
      {["normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"].map((mode) => <option key={mode} value={mode}>{mode}</option>)}
    </select></label>
    <p className="vs-help">Appearance edits apply to every selected path and are included in history and SVG export.</p>
  </div>;
}

function DashControls({ path, onApplyStyle }: { path: NonNullable<ReturnType<typeof useSelection>>["path"]; onApplyStyle: CommonProps["onApplyStyle"] }) {
  const [error, setError] = useState(false);
  const commit = (raw: string) => {
    const value = raw.trim();
    if (!value || value === "none") { onApplyStyle({ strokeDasharray: null }); setError(false); return; }
    const tokens = value.split(/[\s,]+/).filter(Boolean);
    if (!tokens.length || tokens.some((token) => !/^\d*\.?\d+$/.test(token))) { setError(true); return; }
    onApplyStyle({ strokeDasharray: tokens.join(" ") }); setError(false);
  };
  return <label className="vs-edit-field"><span>Dash pattern (space-separated)</span><input key={path.strokeDasharray ?? "none"} aria-label="Dash pattern" defaultValue={path.strokeDasharray ?? ""} placeholder="none, 8 4, 12 4 2 4" aria-invalid={error}
    onChange={() => setError(false)} onBlur={(event) => commit(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />{error && <span className="vs-field-error">Use non-negative numbers only.</span>}</label>;
}

function TransformControls({ doc, bb, toDisplay, fromDisplay, onTransform }: {
  doc: Doc; bb: { minX: number; minY: number; maxX: number; maxY: number };
  toDisplay: (px: number) => number; fromDisplay: (value: number) => number;
  onTransform: CommonProps["onTransform"];
}) {
  const [linked, setLinked] = useState(true);
  const [angle, setAngle] = useState(0);
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  return <div className="p-4 space-y-4">
    <div className="vs-number-grid">
      <NumberField label={`X (${doc.units})`} value={toDisplay(bb.minX)} onCommit={(x) => onTransform({ x: fromDisplay(x) })} />
      <NumberField label={`Y (${doc.units})`} value={toDisplay(bb.minY)} onCommit={(y) => onTransform({ y: fromDisplay(y) })} />
      <NumberField label={`W (${doc.units})`} value={toDisplay(w)} min={0.01} step={0.1} onCommit={(width) => {
        const nextW = fromDisplay(width);
        onTransform(linked && w > 0 ? { w: nextW, h: nextW * h / w } : { w: nextW });
      }} />
      <NumberField label={`H (${doc.units})`} value={toDisplay(h)} min={0.01} step={0.1} onCommit={(height) => {
        const nextH = fromDisplay(height);
        onTransform(linked && h > 0 ? { w: nextH * w / h, h: nextH } : { h: nextH });
      }} />
    </div>
    <label className="vs-checkbox"><input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} /> Constrain proportions</label>
    <NumberField label="Rotate by degrees" value={angle} step={1} onCommit={(rotateDeg) => { onTransform({ rotateDeg }); setAngle(0); }} />
    <p className="vs-help">Position and size refer to the selection bounds. Rotation is relative and uses the selection center.</p>
  </div>;
}
