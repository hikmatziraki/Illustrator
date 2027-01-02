import { useState, type ComponentType, type ReactNode } from "react";
import type { Dict } from "../lib/i18n";
import type { Lang } from "../lib/i18n";
import type { DrawStyle, Units } from "../lib/doc";
import type { AlignMode } from "../lib/doc";
import type { Tool } from "./chrome";
import {
  LogoMark, IconSelect, IconDirect, IconHand, IconZoom, IconPen, IconPencil,
  IconRect, IconEllipse, IconPolygon, IconStar, IconLine, IconEraser, IconKnife,
  IconLasso, IconArtboard, IconCompare, IconOutline, IconFit, IconUndo, IconRedo,
  IconX, IconUpload, IconPanels, IconChevronDown, IconImage,
} from "./icons";

export type WorkspacePanel = "trace" | "layers" | "properties" | "color" | "gradient" | "stroke" | "appearance" | "typography" | "align" | "transform" | "artboards" | "history" | "export";

export interface DocumentTabItem {
  id: string;
  name: string;
  status?: "idle" | "tracing" | "done" | "error";
  saved?: boolean;
}

/** Persistent document tabs are the primary multi-document navigation on all sizes. */
export function DocumentTabs({ items, activeId, onSelect, onClose, onNew, label }: {
  items: DocumentTabItem[]; activeId?: string; onSelect: (id: string) => void;
  onClose: (id: string) => void; onNew: () => void; label: string;
}) {
  if (!items.length) return null;
  return (
    <div className="vs-document-tabs vs-scroll" role="tablist" aria-label={label}>
      {items.map((item) => (
        <div key={item.id} className="vs-document-tab" data-active={item.id === activeId}>
          <button role="tab" aria-selected={item.id === activeId} className="vs-document-tab-name"
            onClick={() => onSelect(item.id)} title={item.name}>
            <span className="vs-document-tab-dot" data-status={item.status ?? "done"} />
            <span className="truncate">{item.name}</span>
            {item.saved === false && <span className="vs-document-unsaved" title="Local changes not yet saved">•</span>}
          </button>
          <button className="vs-document-tab-close" onClick={() => onClose(item.id)} aria-label={`Close ${item.name}`}>
            <IconX size={13} />
          </button>
        </div>
      ))}
      <button className="vs-document-new" onClick={onNew} aria-label="New document" title="New document">+</button>
    </div>
  );
}

function CompactNumber({ label, value, onCommit, min, max, step = 1, suffix }: {
  label: string; value: number; onCommit: (value: number) => void;
  min?: number; max?: number; step?: number; suffix?: string;
}) {
  const commit = (raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    onCommit(step < 1 ? Math.round(clamped * 100) / 100 : Math.round(clamped));
  };
  return (
    <label className="vs-context-field" title={label}>
      <span>{label}{suffix ? ` ${suffix}` : ""}</span>
      <input key={`${label}-${value}`} type="number" defaultValue={value} min={min} max={max} step={step}
        aria-label={label} onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { commit(e.currentTarget.value); e.currentTarget.blur(); } }} />
    </label>
  );
}

function ContextColor({ label, value, onChange }: { label: string; value: string | null; onChange: (value: string | null) => void }) {
  const none = value === null || value === "none";
  return (
    <label className="vs-context-color" title={label}>
      <span>{label}</span>
      <span className="vs-context-color-row">
        <input type="color" value={none ? "#000000" : value!} aria-label={label}
          onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <button type="button" className={none ? "is-none" : ""} onClick={() => onChange(null)}>None</button>
      </span>
    </label>
  );
}

export interface ContextBarProps {
  t: Dict;
  tool: Tool;
  hasDoc: boolean;
  hasSelection: boolean;
  selectionCount: number;
  title?: string;
  units?: Units;
  artboardLabel?: string;
  zoomPct: number;
  drawStyle: DrawStyle;
  shapeParams: { polygonSides: number; starPoints: number; starInner: number };
  selStyle?: { fill: string | null; stroke: string | null; strokeWidth: number; opacity: number } | null;
  selTransform?: { x: number; y: number; w: number; h: number } | null;
  onDrawStyle: (style: DrawStyle) => void;
  onShapeParams: (params: { polygonSides: number; starPoints: number; starInner: number }) => void;
  onApplyStyle: (patch: { fill?: string | null; stroke?: string | null; strokeWidth?: number; opacity?: number }) => void;
  onTransformSel: (patch: { x?: number; y?: number; w?: number; h?: number; rotateDeg?: number }) => void;
  onSetTitle: (title: string) => void;
  onSetUnits: (units: Units) => void;
  onOpenProperties: () => void;
  onOpenTrace: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onActual: () => void;
  onAlign: (mode: AlignMode) => void;
}

/** The options strip is contextual, not a second settings page. */
export function ContextBar(p: ContextBarProps) {
  const drawing = ["pen", "pencil", "rect", "ellipse", "polygon", "star", "line"].includes(p.tool);
  const shape = ["rect", "ellipse", "polygon", "star", "line"].includes(p.tool);
  return (
    <div className="vs-context-bar" aria-label="Contextual options">
      <div className="vs-context-context">
        <span className="vs-context-kicker">{p.hasSelection ? `${p.selectionCount} selected` : p.tool === "pen" ? "Pen path" : shape ? "Shape" : p.t.document}</span>
        {p.hasSelection ? <span className="vs-context-title">Object properties</span> : <span className="vs-context-title truncate">{p.title || "Untitled document"}</span>}
      </div>
      {p.hasSelection && p.selTransform ? (
        <div className="vs-context-fields">
          <CompactNumber label="X" value={p.selTransform.x} onCommit={(x) => p.onTransformSel({ x })} />
          <CompactNumber label="Y" value={p.selTransform.y} onCommit={(y) => p.onTransformSel({ y })} />
          <CompactNumber label="W" value={p.selTransform.w} min={1} onCommit={(w) => p.onTransformSel({ w })} />
          <CompactNumber label="H" value={p.selTransform.h} min={1} onCommit={(h) => p.onTransformSel({ h })} />
          <CompactNumber label="Rotation" value={0} suffix="°" onCommit={(rotateDeg) => p.onTransformSel({ rotateDeg })} />
        </div>
      ) : drawing ? (
        <div className="vs-context-fields">
          {shape && <CompactNumber label="Sides" value={p.shapeParams.polygonSides} min={3} max={64}
            onCommit={(polygonSides) => p.onShapeParams({ ...p.shapeParams, polygonSides })} />}
          {p.tool === "star" && <CompactNumber label="Points" value={p.shapeParams.starPoints} min={3} max={32}
            onCommit={(starPoints) => p.onShapeParams({ ...p.shapeParams, starPoints })} />}
          {p.tool === "star" && <CompactNumber label="Inner" value={p.shapeParams.starInner} min={5} max={95} suffix="%"
            onCommit={(starInner) => p.onShapeParams({ ...p.shapeParams, starInner })} />}
        </div>
      ) : (
        <div className="vs-context-fields">
          <label className="vs-context-field vs-context-title-field"><span>Document</span>
            <input value={p.title ?? ""} aria-label="Document title" onChange={(e) => p.onSetTitle(e.target.value)} />
          </label>
          <label className="vs-context-field"><span>Units</span>
            <select value={p.units ?? "px"} aria-label="Units" onChange={(e) => p.onSetUnits(e.target.value as Units)}>
              {(["px", "in", "mm", "cm", "pt"] as Units[]).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
            </select>
          </label>
          {p.artboardLabel && <span className="vs-context-artboard">{p.artboardLabel}</span>}
        </div>
      )}
      {(p.hasSelection && p.selStyle) && (
        <div className="vs-context-appearance">
          <ContextColor label="Fill" value={p.selStyle.fill} onChange={(fill) => p.onApplyStyle({ fill })} />
          <ContextColor label="Stroke" value={p.selStyle.stroke} onChange={(stroke) => p.onApplyStyle({ stroke })} />
          <CompactNumber label="Stroke" value={p.selStyle.strokeWidth} min={0} step={0.5}
            onCommit={(strokeWidth) => p.onApplyStyle({ strokeWidth })} />
          <CompactNumber label="Opacity" value={Math.round(p.selStyle.opacity * 100)} min={0} max={100}
            onCommit={(opacity) => p.onApplyStyle({ opacity: opacity / 100 })} suffix="%" />
        </div>
      )}
      {drawing && !p.hasSelection && (
        <div className="vs-context-appearance">
          <ContextColor label="Fill" value={p.drawStyle.fill} onChange={(fill) => p.onDrawStyle({ ...p.drawStyle, fill })} />
          <ContextColor label="Stroke" value={p.drawStyle.stroke} onChange={(stroke) => p.onDrawStyle({ ...p.drawStyle, stroke })} />
          <CompactNumber label="Width" value={p.drawStyle.strokeWidth} min={0} step={0.5}
            onCommit={(strokeWidth) => p.onDrawStyle({ ...p.drawStyle, strokeWidth })} />
        </div>
      )}
      <div className="vs-context-actions">
        {p.hasSelection && <>
          <button onClick={() => p.onAlign("left")} title="Align left">Align</button>
          <button onClick={() => p.onOpenProperties()}>Properties</button>
        </>}
        <button onClick={p.onOpenTrace}>Trace</button>
        <span className="vs-context-zoom">
          <button onClick={p.onZoomOut} aria-label="Zoom out">−</button>
          <button onClick={p.onFit} title={p.t.fit}>{Math.round(p.zoomPct)}%</button>
          <button onClick={p.onZoomIn} aria-label="Zoom in">+</button>
          <button onClick={p.onActual} title={p.t.actual}>1:1</button>
        </span>
      </div>
    </div>
  );
}

type ToolIcon = ComponentType<{ size?: number }>;
const primaryTools: { id: Tool; title: string; Icon: ToolIcon }[] = [
  { id: "select", title: "Select (V)", Icon: IconSelect },
  { id: "direct", title: "Direct Selection (A)", Icon: IconDirect },
  { id: "pen", title: "Pen (P)", Icon: IconPen },
  { id: "rect", title: "Rectangle (M)", Icon: IconRect },
  { id: "hand", title: "Hand (H)", Icon: IconHand },
  { id: "zoom", title: "Zoom (Z)", Icon: IconZoom },
  { id: "image", title: "Image transform (I)", Icon: IconImage },
];
const additionalTools: { id: Tool; title: string; Icon: ToolIcon }[] = [
  { id: "pencil", title: "Pencil (N)", Icon: IconPencil }, { id: "eraser", title: "Magic eraser (Shift+E)", Icon: IconEraser },
  { id: "knife", title: "Knife (K)", Icon: IconKnife }, { id: "lasso", title: "Lasso (Q)", Icon: IconLasso },
  { id: "ellipse", title: "Ellipse (L)", Icon: IconEllipse }, { id: "polygon", title: "Polygon", Icon: IconPolygon },
  { id: "star", title: "Star", Icon: IconStar }, { id: "line", title: "Line (\\)", Icon: IconLine },
  { id: "artboard", title: "Artboard (Shift+O)", Icon: IconArtboard },
  { id: "image", title: "Image transform (I)", Icon: IconImage },
];
const toolGroups: { id: string; label: string; tools: { id: Tool; title: string; Icon: ToolIcon }[] }[] = [
  { id: "draw", label: "Draw and path tools", tools: [
    { id: "pencil", title: "Pencil (N)", Icon: IconPencil }, { id: "eraser", title: "Magic eraser (Shift+E)", Icon: IconEraser },
    { id: "knife", title: "Knife (K)", Icon: IconKnife }, { id: "lasso", title: "Lasso (Q)", Icon: IconLasso },
  ] },
  { id: "shapes", label: "Shape tools", tools: [
    { id: "ellipse", title: "Ellipse (L)", Icon: IconEllipse }, { id: "polygon", title: "Polygon", Icon: IconPolygon },
    { id: "star", title: "Star", Icon: IconStar }, { id: "line", title: "Line (\\)", Icon: IconLine },
  ] },
  { id: "document", label: "Document tools", tools: [{ id: "artboard", title: "Artboard (Shift+O)", Icon: IconArtboard }] },
];

/** Grouped original-icon tool rail; the same component becomes the mobile dock. */
export function ToolRail({ t, tool, setTool, compare, toggleCompare, outline, toggleOutline, onFit }: {
  t: Dict; tool: Tool; setTool: (tool: Tool) => void; compare: boolean; toggleCompare: () => void;
  outline: boolean; toggleOutline: () => void; onFit: () => void;
}) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const button = (id: Tool, title: string, Icon: ToolIcon) => (
    <button key={id} className="vs-tool vs-tool-button" data-tool={id} data-active={tool === id}
      onClick={() => setTool(id)} title={title} aria-label={title} aria-pressed={tool === id}><Icon size={20} /></button>
  );
  return (
    <nav className="vs-tool-rail" aria-label="Tools">
      <div className="vs-tool-primary">
        {primaryTools.map(({ id, title, Icon }) => button(id, title, Icon))}
      </div>
      <div className="vs-tool-groups">
        {toolGroups.map((group) => <div className="vs-tool-group" key={group.id}>
          <button className="vs-tool-group-trigger" aria-label={group.label} aria-expanded={openGroup === group.id}
            onClick={() => setOpenGroup((current) => current === group.id ? null : group.id)} title={group.label}>
            <IconChevronDown size={15} /><span className="vs-tool-group-label">{group.label}</span>
          </button>
          <div className="vs-tool-flyout" data-open={openGroup === group.id} role="group" aria-label={group.label}>
            {group.tools.map(({ id, title, Icon }) => button(id, title, Icon))}
          </div>
        </div>)}
        <button className="vs-tool-button vs-tool-action" data-active={compare} onClick={toggleCompare}
          title={`${t.beforeAfter} (B)`} aria-label={`${t.beforeAfter} (B)`} aria-pressed={compare}><IconCompare size={20} /></button>
        <button className="vs-tool-button vs-tool-action" data-active={outline} onClick={toggleOutline}
          title={t.outline} aria-label={t.outline} aria-pressed={outline}><IconOutline size={20} /></button>
        <button className="vs-tool-button vs-tool-action" onClick={onFit} title={t.fit} aria-label={t.fit}><IconFit size={20} /></button>
      </div>
      <button className="vs-tool-button vs-mobile-more" data-active={openGroup === "mobile"}
        onClick={() => setOpenGroup((current) => current === "mobile" ? null : "mobile")}
        title="More tools" aria-label="More tools" aria-expanded={openGroup === "mobile"}><IconPanels size={20} /></button>
      {openGroup === "mobile" && <div className="vs-tool-flyout vs-mobile-flyout" data-open="true" role="group" aria-label="More tools">
        {additionalTools.map(({ id, title, Icon }) => button(id, title, Icon))}
        <button className="vs-tool-button" data-active={compare} onClick={toggleCompare} title={`${t.beforeAfter} (B)`} aria-label={`${t.beforeAfter} (B)`}><IconCompare size={20} /></button>
        <button className="vs-tool-button" data-active={outline} onClick={toggleOutline} title={t.outline} aria-label={t.outline}><IconOutline size={20} /></button>
        <button className="vs-tool-button" onClick={onFit} title={t.fit} aria-label={t.fit}><IconFit size={20} /></button>
      </div>}
      <div className="vs-tool-colors" title="Drawing colors">
        <span style={{ background: tool === "pen" || tool === "pencil" ? "var(--accent)" : "var(--text-dim)" }} />
      </div>
    </nav>
  );
}

export function PanelRail({ panels, active, onSelect, label }: {
  panels: { id: WorkspacePanel; label: string; short: string }[]; active: WorkspacePanel; onSelect: (id: WorkspacePanel) => void; label: string;
}) {
  return <nav className="vs-panel-rail vs-scroll" aria-label={label}>
    {panels.map((panel) => <button key={panel.id} data-panel={panel.id} data-active={active === panel.id}
      className="vs-panel-rail-button" aria-pressed={active === panel.id} title={panel.label} onClick={() => onSelect(panel.id)}>
      <span>{panel.short}</span>
    </button>)}
  </nav>;
}

export function MobileHeader({ title, saveStatus, canUndo, canRedo, onUndo, onRedo, onMenu, onOpenPanel, t }: {
  title: string; saveStatus: string; canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void;
  onMenu: () => void; onOpenPanel: () => void; t: Dict;
}) {
  return <header className="vs-mobile-header">
    <button className="vs-mobile-brand" onClick={onMenu} aria-label="Open Vector Studio menu"><LogoMark size={23} /><span>Vector Studio</span></button>
    <div className="vs-mobile-document"><span className="truncate">{title || "Untitled"}</span><span>{saveStatus}</span></div>
    <div className="vs-mobile-header-actions">
      <button disabled={!canUndo} onClick={onUndo} aria-label={t.undo} title={t.undo}><IconUndo size={19} /></button>
      <button disabled={!canRedo} onClick={onRedo} aria-label={t.redo} title={t.redo}><IconRedo size={19} /></button>
      <button onClick={onOpenPanel} aria-label="Open properties" title="Properties"><IconPanels size={19} /></button>
      <button onClick={onMenu} aria-label="Menu" title="Menu"><span className="vs-menu-lines">☰</span></button>
    </div>
  </header>;
}

export function MobileMenu({ t, lang, setLang, theme, toggleTheme, onNew, onOpen, onSave, onExport, onClose }: {
  t: Dict; lang: Lang; setLang: (lang: Lang) => void; theme: "dark" | "light"; toggleTheme: () => void;
  onNew: () => void; onOpen: () => void; onSave: () => void; onExport: () => void; onClose: () => void;
}) {
  const action = (label: string, fn: () => void) => <button key={label} onClick={() => { fn(); onClose(); }}>{label}</button>;
  return <div className="vs-mobile-menu" role="dialog" aria-label="Vector Studio menu">
    <div className="vs-mobile-menu-head"><strong>Vector Studio</strong><button onClick={onClose} aria-label={t.close}><IconX size={18} /></button></div>
    <div className="vs-mobile-menu-grid">
      {action(t.newDoc, onNew)}{action(t.open, onOpen)}{action(t.saveDoc, onSave)}{action(t.export, onExport)}
    </div>
    <label className="vs-mobile-menu-setting"><span>{t.language}</span><select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
      <option value="en">English</option><option value="fa">دری (فارسی)</option>
    </select></label>
    <button className="vs-mobile-menu-setting" onClick={toggleTheme}><span>{t.theme}</span><span>{theme === "dark" ? "Dark" : "Light"}</span></button>
  </div>;
}

export function MobilePanelSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <section className="vs-mobile-sheet" role="dialog" aria-label={title}>
    <div className="vs-mobile-sheet-handle" />
    <div className="vs-mobile-sheet-head"><strong>{title}</strong><button onClick={onClose} aria-label={tCloseLabel(title)}><IconX size={18} /></button></div>
    <div className="vs-mobile-sheet-content vs-scroll">{children}</div>
  </section>;
}
const tCloseLabel = (title: string) => `Close ${title}`;

export { IconUpload };
