"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { activeArtboard, findPath, type Doc } from "../lib/doc";
import { defaultTextStyle, type TextAlignment, type TextFontFamily, type TextStyle } from "../lib/types";
import {
  getTextFontSnapshot, outlineText, subscribeToTextFont, TEXT_FONT_CATALOG, validateTextStyle,
} from "../lib/typography";

function useTextFont(family: TextFontFamily, weight: 400 | 700) {
  const subscribe = useCallback((listener: () => void) => subscribeToTextFont(family, weight, listener), [family, weight]);
  const getSnapshot = useCallback(() => getTextFontSnapshot(family, weight), [family, weight]);
  const getServerSnapshot = useCallback(() => getTextFontSnapshot(family, weight), [family, weight]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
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
  return <label className="vs-edit-field"><span>{label}</span><input key={`${label}-${value}`} type="number" aria-label={label}
    defaultValue={value} min={min} max={max} step={step} aria-invalid={error}
    onChange={() => setError(false)} onBlur={(event) => commit(event.currentTarget.value)}
    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
    {error && <span className="vs-field-error" role="alert">Enter a finite number.</span>}</label>;
}

export function TypographyPanel({ doc, selectedIds, onCreate, onUpdate }: {
  doc: Doc | null;
  selectedIds: Set<string>;
  onCreate: (style: TextStyle) => Promise<void>;
  onUpdate: (id: string, style: TextStyle) => Promise<void>;
}) {
  const selectedText = useMemo(() => {
    if (!doc || !selectedIds.size) return null;
    for (const id of selectedIds) {
      const found = findPath(doc, id);
      if (found?.path.text && !found.layer.locked && !found.path.locked) return found;
    }
    return null;
  }, [doc, selectedIds]);
  const artboard = doc ? activeArtboard(doc) : null;
  const [draft, setDraft] = useState<TextStyle>(() => selectedText?.path.text ?? defaultTextStyle((artboard?.x ?? 0) + 40, (artboard?.y ?? 0) + 80));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fontSnapshot = useTextFont(draft.fontFamily, draft.fontWeight);
  const outline = useMemo(() => {
    if (!fontSnapshot.font) return null;
    try { return outlineText(draft, fontSnapshot.font); } catch { return null; }
  }, [draft, fontSnapshot.font]);

  if (!doc || !artboard) return <div className="p-4 text-sm vs-dim"><strong className="block mb-1">Typography</strong>Create or open a document before adding text.</div>;

  const update = <K extends keyof TextStyle>(key: K, value: TextStyle[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const apply = async () => {
    const validation = validateTextStyle(draft);
    if (validation) { setError(validation); return; }
    if (!fontSnapshot.font) { setError(fontSnapshot.error ?? "The font is still loading."); return; }
    if (!outline?.d) { setError("Text needs at least one visible glyph."); return; }
    setBusy(true); setError(null);
    try {
      if (selectedText) await onUpdate(selectedText.path.id, draft);
      else await onCreate(draft);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  };

  return <div className="p-4 space-y-4" data-typography-panel>
    <section className="vs-panel-section">
      <h3>{selectedText ? "Edit text" : "Add vector text"}</h3>
      <p className="vs-help">Text is converted to editable vector outlines using the bundled font metrics. SVG and raster exports contain paths, not a font dependency. Translation and uniform scaling stay editable; rotation, non-uniform transforms, splitting, or direct anchor edits make a plain outline.</p>
      <label className="vs-edit-field"><span>Text content</span><textarea aria-label="Text content" rows={3} value={draft.content}
        onChange={(event) => update("content", event.target.value)} /></label>
      <div className="vs-number-grid">
        <label className="vs-edit-field"><span>Font family</span><select aria-label="Font family" value={draft.fontFamily}
          onChange={(event) => setDraft((current) => ({ ...current, fontFamily: event.target.value as TextFontFamily }))}>
          {TEXT_FONT_CATALOG.map((font) => <option key={font.family} value={font.family}>{font.label}</option>)}
        </select></label>
        <label className="vs-edit-field"><span>Weight</span><select aria-label="Font weight" value={draft.fontWeight}
          onChange={(event) => update("fontWeight", Number(event.target.value) as 400 | 700)}>
          <option value={400}>Regular</option><option value={700}>Bold</option>
        </select></label>
      </div>
      <div className="vs-number-grid">
        <NumberField label="Font size" value={draft.fontSize} min={1} max={2000} step={1} onCommit={(fontSize) => update("fontSize", fontSize)} />
        <NumberField label="Tracking" value={draft.tracking} min={-2000} max={2000} step={0.5} onCommit={(tracking) => update("tracking", tracking)} />
        <NumberField label="Leading ×" value={draft.leading} min={0.5} max={4} step={0.1} onCommit={(leading) => update("leading", leading)} />
        <label className="vs-edit-field"><span>Alignment</span><select aria-label="Text alignment" value={draft.align}
          onChange={(event) => update("align", event.target.value as TextAlignment)}>
          <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
        </select></label>
        <NumberField label="X" value={draft.x} step={1} onCommit={(x) => update("x", x)} />
        <NumberField label="Y (baseline)" value={draft.y} step={1} onCommit={(y) => update("y", y)} />
      </div>
      <div className="vs-inline-controls">
        <button type="button" className="vs-primary" aria-label={selectedText ? "Apply typography" : "Add text to artboard"}
          disabled={busy || !fontSnapshot.font || !outline?.d} onClick={() => void apply()}>
          {busy ? "Generating…" : selectedText ? "Apply typography" : "Add text to artboard"}
        </button>
      </div>
      {!fontSnapshot.font && !fontSnapshot.error && <p className="vs-help" role="status">Loading local font outlines…</p>}
      {fontSnapshot.error && <p className="vs-field-error" role="alert">{fontSnapshot.error}</p>}
      {outline && <p className="vs-help" data-typography-metrics>{outline.lineCount} line{outline.lineCount === 1 ? "" : "s"} · {Math.round(outline.width * 100) / 100} × {Math.round(outline.height * 100) / 100} document units</p>}
      {error && <p className="vs-field-error" role="alert">{error}</p>}
      <p className="vs-help">Open licenses: <a href="/fonts/Inter-LICENSE.txt" target="_blank" rel="noreferrer">Inter</a> · <a href="/fonts/Roboto-Mono-LICENSE.txt" target="_blank" rel="noreferrer">Roboto Mono</a></p>
    </section>
  </div>;
}
