import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { Dict } from "../lib/i18n";
import type { Lang } from "../lib/i18n";
import {
  LogoMark, IconSelect, IconHand, IconZoom, IconCompare, IconOutline,
  IconOpen, IconSun, IconMoon, IconDownload, IconUndo, IconRedo, IconEraser, IconImage, IconKnife, IconLasso,
  IconFit, IconArchive, IconX, IconUpload, IconTrash, IconArtboard,
  IconDirect, IconPen, IconPencil, IconRect, IconEllipse, IconPolygon, IconStar, IconLine,
} from "./icons";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SavedProject } from "../lib/supabase";
import type { AlignMode } from "../lib/doc";

export type PanelTab = "trace" | "layers" | "export" | "properties" | "align" | "artboards" | "history";

/* ------------------------------------------------ Top bar ------------------------------------------------ */
export interface WsFlags {
  rulers: boolean; gridShow: boolean; snapGrid: boolean; snapPoint: boolean;
  smartGuides: boolean; guidesLocked: boolean; hasGuides: boolean;
}
export type WsFlagKey = "rulers" | "gridShow" | "snapGrid" | "snapPoint" | "smartGuides" | "guidesLocked";

interface TopBarProps {
  t: Dict;
  lang: Lang;
  setLang: (l: Lang) => void;
  theme: "dark" | "light";
  toggleTheme: () => void;
  onOpen: () => void;
  onNew: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onRevert: () => void;
  onPrint: () => void;
  onDocumentSetup: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onCut: () => void;
  onCopy: () => void;
  onPasteInPlace: () => void;
  onPasteOffset: () => void;
  onDuplicate: () => void;
  onSelectAll: () => void;
  onDeselect: () => void;
  onSelectInverse: () => void;
  onSelectSameFill: () => void;
  onSelectSameStroke: () => void;
  onSelectSameOpacity: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onLockSelection: () => void;
  onUnlockAll: () => void;
  onHideSelection: () => void;
  onShowAll: () => void;
  onArrangeFront: () => void;
  onArrangeForward: () => void;
  onArrangeBackward: () => void;
  onArrangeBack: () => void;
  onAlign: (m: AlignMode) => void;
  onDistribute: (a: "x" | "y") => void;
  hasSelection: boolean;
  hasDoc: boolean;
  onExportSvg: () => void;
  onExportEps: () => void;
  onExportPng: () => void;
  onZip: () => void;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoom100: () => void;
  outline: boolean;
  toggleOutline: () => void;
  ws: WsFlags;
  onToggleWs: (k: WsFlagKey) => void;
  onClearGuides: () => void;
  dockHidden: boolean;
  onOpenPanel: (tab: PanelTab) => void;
  onToggleDock: () => void;
  onShowShortcuts: () => void;
  onShowAbout: () => void;
  canExport: boolean;
}

function Menu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="relative flex-none" ref={ref}>
      <button
        className="vs-touch px-1.5 sm:px-2.5 h-9 rounded-md hover:bg-[var(--panel-2)] text-[13px] sm:text-sm whitespace-nowrap"
        onClick={() => setOpen((v) => !v)}
      >
        {label}
      </button>
      {open && (
        <div className="absolute top-full mt-1 min-w-56 max-w-[92vw] rounded-lg border vs-line vs-panel shadow-2xl z-50 p-1 text-sm"
          onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

const itemCls = "flex w-full items-center gap-2 rounded-md px-3 py-2 text-start hover:bg-[var(--panel-2)] disabled:opacity-40 disabled:pointer-events-none min-h-[44px] md:min-h-0";
const sep = <div className="border-t vs-line my-1" />;

function MI({ children, shortcut, onClick, disabled, checked }: {
  children: ReactNode; shortcut?: string; onClick?: () => void; disabled?: boolean; checked?: boolean;
}) {
  return (
    <button className={itemCls} disabled={disabled} onClick={onClick} aria-checked={checked}>
      <span className="w-4 flex-none text-center" aria-hidden>{checked ? "✓" : ""}</span>
      <span className="flex-1 whitespace-nowrap">{children}</span>
      {shortcut && <span className="vs-dim text-xs ms-2">{shortcut}</span>}
    </button>
  );
}

export function TopBar(p: TopBarProps) {
  const { t } = p;
  const sel = p.hasSelection;
  return (
    <header className="vs-panel border-b vs-line h-12 flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-3 relative z-30 flex-none overflow-x-auto vs-scroll">
      <div className="flex items-center gap-2 me-1 sm:me-2 flex-none">
        <LogoMark />
        <div className="leading-tight hidden min-[400px]:block">
          <div className="font-semibold text-[15px]">{t.appName}</div>
          <div className="text-[10px] vs-dim hidden lg:block">{t.tagline}</div>
        </div>
      </div>

      <Menu label={t.file}>
        <MI onClick={p.onNew}>{t.newDoc}</MI>
        <MI onClick={p.onOpen} shortcut="Ctrl+O">{t.open}</MI>
        <MI onClick={p.onSave} shortcut="Ctrl+S" disabled={!p.hasDoc}>{t.saveDoc}</MI>
        <MI onClick={p.onSaveAs} disabled={!p.hasDoc}>{t.saveAsDoc}</MI>
        <MI onClick={p.onRevert} disabled={!p.hasDoc}>{t.revertDoc}</MI>
        {sep}
        <MI onClick={p.onExportSvg} shortcut="Ctrl+E" disabled={!p.canExport}>{t.downloadSvg}</MI>
        <MI onClick={p.onExportEps} disabled={!p.canExport}>{t.downloadEps}</MI>
        <MI onClick={p.onExportPng} disabled={!p.canExport}>{t.downloadPng}</MI>
        <MI onClick={p.onZip} disabled={!p.canExport}>{t.downloadZip}</MI>
        {sep}
        <MI onClick={p.onPrint} shortcut="Ctrl+P" disabled={!p.canExport}>{t.printDoc}</MI>
        <MI onClick={p.onDocumentSetup} disabled={!p.hasDoc}>{t.documentSetup}</MI>
      </Menu>

      <Menu label={t.edit}>
        <MI onClick={p.onUndo} shortcut="Ctrl+Z" disabled={!p.canUndo}>{t.undo}</MI>
        <MI onClick={p.onRedo} shortcut="Ctrl+Shift+Z" disabled={!p.canRedo}>{t.redo}</MI>
        {sep}
        <MI onClick={p.onCut} shortcut="Ctrl+X" disabled={!sel}>{t.cut}</MI>
        <MI onClick={p.onCopy} shortcut="Ctrl+C" disabled={!sel}>{t.copy}</MI>
        <MI onClick={p.onPasteInPlace} shortcut="Ctrl+Shift+V">{t.pasteInPlace}</MI>
        <MI onClick={p.onPasteOffset} shortcut="Ctrl+V">{t.paste}</MI>
        <MI onClick={p.onDuplicate} shortcut="Ctrl+D" disabled={!sel}>{t.duplicate}</MI>
        {sep}
        <MI onClick={p.onDeselect} shortcut="Ctrl+Shift+A" disabled={!sel}>{t.deselect}</MI>
      </Menu>

      <Menu label={t.object}>
        <MI onClick={p.onGroup} shortcut="Ctrl+G" disabled={!sel}>{t.group}</MI>
        <MI onClick={p.onUngroup} shortcut="Ctrl+Shift+G" disabled={!sel}>{t.ungroup}</MI>
        {sep}
        <MI onClick={p.onLockSelection} shortcut="Ctrl+2" disabled={!sel}>{t.lockSelection}</MI>
        <MI onClick={p.onUnlockAll}>{t.unlockAll}</MI>
        <MI onClick={p.onHideSelection} shortcut="Ctrl+3" disabled={!sel}>{t.hideSelection}</MI>
        <MI onClick={p.onShowAll}>{t.showAll}</MI>
        {sep}
        <MI onClick={p.onArrangeFront} shortcut="Ctrl+Alt+]" disabled={!sel}>{t.arrangeFront}</MI>
        <MI onClick={p.onArrangeForward} shortcut="Ctrl+]" disabled={!sel}>{t.arrangeForward}</MI>
        <MI onClick={p.onArrangeBackward} shortcut="Ctrl+[" disabled={!sel}>{t.arrangeBackward}</MI>
        <MI onClick={p.onArrangeBack} shortcut="Ctrl+Alt+[" disabled={!sel}>{t.arrangeBack}</MI>
        {sep}
        <MI onClick={() => p.onAlign("left")} disabled={!sel}>{t.alignLeft}</MI>
        <MI onClick={() => p.onAlign("centerH")} disabled={!sel}>{t.alignCenterH}</MI>
        <MI onClick={() => p.onAlign("right")} disabled={!sel}>{t.alignRight}</MI>
        <MI onClick={() => p.onAlign("top")} disabled={!sel}>{t.alignTop}</MI>
        <MI onClick={() => p.onAlign("centerV")} disabled={!sel}>{t.alignCenterV}</MI>
        <MI onClick={() => p.onAlign("bottom")} disabled={!sel}>{t.alignBottom}</MI>
        <MI onClick={() => p.onDistribute("x")} disabled={!sel}>{t.distributeH}</MI>
        <MI onClick={() => p.onDistribute("y")} disabled={!sel}>{t.distributeV}</MI>
      </Menu>

      <Menu label={t.selectMenu}>
        <MI onClick={p.onSelectAll} shortcut="Ctrl+A" disabled={!p.hasDoc}>{t.selectAll}</MI>
        <MI onClick={p.onDeselect} shortcut="Ctrl+Shift+A" disabled={!sel}>{t.deselect}</MI>
        <MI onClick={p.onSelectInverse} disabled={!p.hasDoc}>{t.selectInverse}</MI>
        <MI onClick={p.onSelectSameFill} disabled={!sel}>{t.selectSameFill}</MI>
        <MI onClick={p.onSelectSameStroke} disabled={!sel}>{t.selectSameStroke}</MI>
        <MI onClick={p.onSelectSameOpacity} disabled={!sel}>{t.selectSameOpacity}</MI>
      </Menu>

      <Menu label={t.view}>
        <MI onClick={p.onZoomIn} shortcut="Ctrl++"><IconZoom size={16} />{t.zoomIn}</MI>
        <MI onClick={p.onZoomOut} shortcut="Ctrl+−"><IconZoom size={16} />{t.zoomOut}</MI>
        <MI onClick={p.onZoom100} shortcut="Ctrl+0">{t.actual}</MI>
        <MI onClick={p.onFit}><IconFit size={16} />{t.fit}</MI>
        <MI onClick={p.toggleOutline} shortcut="Ctrl+Y" checked={p.outline}><IconOutline size={16} />{t.outline}</MI>
        {sep}
        <MI onClick={() => p.onToggleWs("rulers")} shortcut="Ctrl+R" checked={p.ws.rulers}>{t.rulers}</MI>
        <MI onClick={() => p.onToggleWs("gridShow")} checked={p.ws.gridShow}>{t.showGrid}</MI>
        <MI onClick={() => p.onToggleWs("snapGrid")} checked={p.ws.snapGrid}>{t.snapToGrid}</MI>
        <MI onClick={() => p.onToggleWs("snapPoint")} checked={p.ws.snapPoint}>{t.snapToPoint}</MI>
        <MI onClick={() => p.onToggleWs("smartGuides")} shortcut="Ctrl+U" checked={p.ws.smartGuides}>{t.smartGuides}</MI>
        {sep}
        <MI onClick={() => p.onToggleWs("guidesLocked")} checked={p.ws.guidesLocked} disabled={!p.ws.hasGuides}>{t.lockGuides}</MI>
        <MI onClick={p.onClearGuides} disabled={!p.ws.hasGuides}>{t.clearGuides}</MI>
      </Menu>

      <Menu label={t.windowMenu}>
        <MI onClick={() => p.onOpenPanel("trace")}>{t.imageTrace}</MI>
        <MI onClick={() => p.onOpenPanel("layers")}>{t.colorLayers}</MI>
        <MI onClick={() => p.onOpenPanel("properties")}>{t.properties}</MI>
        <MI onClick={() => p.onOpenPanel("align")}>{t.alignPanel}</MI>
        <MI onClick={() => p.onOpenPanel("artboards")}>{t.artboardsPanel}</MI>
        <MI onClick={() => p.onOpenPanel("history")}>{t.historyPanel}</MI>
        <MI onClick={() => p.onOpenPanel("export")}>{t.export}</MI>
        {sep}
        <MI onClick={p.onToggleDock} checked={!p.dockHidden}>{p.dockHidden ? t.showPanels : t.hidePanels}</MI>
      </Menu>

      <Menu label={t.help}>
        <MI onClick={p.onShowShortcuts}>{t.keyboardShortcuts}</MI>
        <MI onClick={p.onShowAbout}>{t.about}</MI>
      </Menu>

      <div className="ms-auto flex items-center gap-1 sm:gap-2 flex-none">
        <select
          aria-label={t.language}
          value={p.lang}
          onChange={(e) => p.setLang(e.target.value as Lang)}
          className="vs-touch h-9 rounded-md vs-panel2 border vs-line px-1.5 sm:px-2 text-[13px] sm:text-sm bg-transparent w-[76px] sm:w-auto max-w-[104px] sm:max-w-none"
        >
          <option value="en">English</option>
          <option value="fa">دری (فارسی)</option>
        </select>
        <button className="vs-touch h-9 w-9 grid place-items-center rounded-md hover:bg-[var(--panel-2)]"
          onClick={p.toggleTheme} aria-label={t.theme} title={t.theme}>
          {p.theme === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />}
        </button>
        <button className="vs-touch h-9 w-9 grid place-items-center rounded-md hover:bg-[var(--panel-2)] disabled:opacity-35 disabled:pointer-events-none"
          onClick={p.onUndo} disabled={!p.canUndo} aria-label={t.undo} title={`${t.undo} (Ctrl+Z)`}><IconUndo size={18} /></button>
        <button className="vs-touch h-9 w-9 grid place-items-center rounded-md hover:bg-[var(--panel-2)] disabled:opacity-35 disabled:pointer-events-none"
          onClick={p.onRedo} disabled={!p.canRedo} aria-label={t.redo} title={`${t.redo} (Ctrl+Shift+Z)`}><IconRedo size={18} /></button>
      </div>
    </header>
  );
}

/* ------------------------------------------------ Toolbar ------------------------------------------------ */
export type Tool = "select" | "direct" | "hand" | "zoom" | "pen" | "pencil" | "rect" | "ellipse"
  | "polygon" | "star" | "line" | "eraser" | "knife" | "lasso" | "artboard";
interface ToolbarProps {
  t: Dict;
  tool: Tool;
  setTool: (t: Tool) => void;
  compare: boolean;
  toggleCompare: () => void;
  outline: boolean;
  toggleOutline: () => void;
  onFit: () => void;
}

export function Toolbar(p: ToolbarProps) {
  const btn = "vs-touch w-11 h-11 grid place-items-center rounded-lg hover:bg-[var(--panel-2)] relative";
  const tb = (tool: Tool, title: string, Icon: ComponentType<{ size?: number }>) => (
    <button key={tool} className={`${btn} vs-tool flex-none`} data-active={p.tool === tool} onClick={() => p.setTool(tool)} title={title} aria-pressed={p.tool === tool}><Icon /></button>
  );
  return (
    <nav aria-label="Tools"
      className="absolute z-20 flex gap-1 p-1.5 rounded-xl border vs-line vs-panel shadow-xl
        bottom-3 left-1/2 -translate-x-1/2 flex-row max-w-[98vw] overflow-x-auto vs-scroll
        md:bottom-auto md:left-auto md:top-1/2 md:-translate-y-1/2 md:grid md:grid-cols-2 md:max-w-none
        md:max-h-[96vh] md:overflow-x-visible md:overflow-y-auto
        md:start-3 md:translate-x-0">
      {tb("select", `${p.t.select} (V)`, IconSelect)}
      {tb("direct", p.t.directTool, IconDirect)}
      {tb("hand", `${p.t.hand} (H)`, IconHand)}
      {tb("zoom", `${p.t.zoomTool} (Z)`, IconZoom)}
      {tb("pen", p.t.penTool, IconPen)}
      {tb("pencil", p.t.pencilTool, IconPencil)}
      {tb("rect", p.t.rectTool, IconRect)}
      {tb("ellipse", p.t.ellipseTool, IconEllipse)}
      {tb("polygon", p.t.polygonTool, IconPolygon)}
      {tb("star", p.t.starTool, IconStar)}
      {tb("line", p.t.lineTool, IconLine)}
      <button className={`${btn} vs-tool flex-none`} data-active={p.compare} onClick={p.toggleCompare} title={`${p.t.beforeAfter} (B)`} aria-pressed={p.compare}><IconCompare /></button>
      {tb("eraser", `${p.t.magicEraser} (Shift+E)`, IconEraser)}
      {tb("knife", `${p.t.knife} (K)`, IconKnife)}
      {tb("lasso", `${p.t.lasso} (Q)`, IconLasso)}
      {tb("artboard", `${p.t.artboardTool} (Shift+O)`, IconArtboard)}
      <button className={`${btn} vs-tool flex-none`} data-active={p.outline} onClick={p.toggleOutline} title={p.t.outline} aria-pressed={p.outline}><IconOutline /></button>
      <button className={`${btn} vs-tool flex-none`} onClick={p.onFit} title={p.t.fit}><IconFit /></button>
    </nav>
  );
}

/* ------------------------------------------------ Status bar ------------------------------------------------ */
export function StatusBar({ t, busy, dims, paths, anchors, layers, ms, zoomPct, onResetZoom, shortcuts }: {
  t: Dict; busy: boolean; dims?: string; paths?: number; anchors?: number; layers?: number; ms?: number;
  zoomPct: number; onResetZoom: () => void; shortcuts: string;
}) {
  return (
    <footer className="vs-panel border-t vs-line h-8 flex items-center gap-3 px-3 text-xs vs-dim flex-none overflow-hidden whitespace-nowrap">
      <span className={`inline-block w-2 h-2 rounded-full flex-none ${busy ? "vs-busy" : ""}`}
        style={{ background: busy ? "#e8a13a" : "var(--ok)" }} />
      <span className="font-medium" style={{ color: "var(--text)" }}>{busy ? t.statusTracing : t.statusReady}</span>
      {dims && <span className="hidden sm:inline">{dims}</span>}
      {paths !== undefined && <span>{paths} {t.paths}</span>}
      {anchors !== undefined && <span className="hidden sm:inline">{anchors} {t.anchors}</span>}
      {layers !== undefined && <span className="hidden md:inline">{layers} ◆</span>}
      {ms !== undefined && ms > 0 && <span className="hidden md:inline">{ms} ms</span>}
      <span className="ms-auto hidden lg:inline truncate">{shortcuts}</span>
      <button className="ms-auto lg:ms-0 font-semibold px-2 py-0.5 rounded hover:bg-[var(--panel-2)]" style={{ color: "var(--text)" }}
        onClick={onResetZoom} title={t.fit}>
        {Math.round(zoomPct)}%
      </button>
    </footer>
  );
}

/* ------------------------------------------------ Modals ------------------------------------------------ */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-4" onMouseDown={onClose}>
      <div className="vs-panel border vs-line rounded-2xl shadow-2xl w-full max-w-md max-h-[85dvh] flex flex-col"
        onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="flex items-center justify-between px-4 h-12 border-b vs-line flex-none">
          <h2 className="font-semibold text-[15px]">{title}</h2>
          <button className="vs-touch w-9 h-9 grid place-items-center rounded-md hover:bg-[var(--panel-2)]" onClick={onClose} aria-label="Close"><IconX size={18} /></button>
        </div>
        <div className="overflow-y-auto vs-scroll p-4">{children}</div>
      </div>
    </div>
  );
}

export function AuthModal({ t, supabase, onClose, onMessage }: {
  t: Dict; supabase: SupabaseClient | null; onClose: () => void; onMessage: (m: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!supabase) { setErr("Supabase is not configured yet — add the env vars from .env.example."); return; }
    setBusy(true); setErr("");
    const { error } = mode === "in"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) setErr(error.message);
    else { onMessage(mode === "up" ? "Account created — check your inbox to confirm, then sign in." : "Signed in ✓"); onClose(); }
  }

  const inputCls = "w-full h-11 rounded-lg border vs-line vs-panel2 px-3 bg-transparent outline-none focus:border-[var(--accent)]";
  return (
    <Modal title={t.signIn} onClose={onClose}>
      <p className="text-sm vs-dim mb-4">{t.saveNote} {t.guestNote}</p>
      <label className="block text-xs vs-dim mb-1">{t.email}</label>
      <input className={inputCls} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <label className="block text-xs vs-dim mt-3 mb-1">{t.password}</label>
      <input className={inputCls} type="password" autoComplete={mode === "in" ? "current-password" : "new-password"}
        value={password} onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()} />
      {err && <p className="text-sm mt-3" style={{ color: "var(--danger)" }}>{err}</p>}
      <button className="vs-touch vs-accent w-full h-11 rounded-lg font-medium mt-4 disabled:opacity-50" disabled={busy} onClick={submit}>
        {mode === "in" ? t.login : t.createAccount}
      </button>
      <button className="w-full h-11 text-sm vs-dim underline underline-offset-4 mt-1"
        onClick={() => setMode(mode === "in" ? "up" : "in")}>
        {mode === "in" ? t.createAccount : t.login}
      </button>
      {!supabase && <p className="text-xs vs-dim mt-2">NEXT_PUBLIC_SUPABASE_URL / ANON_KEY are not set in this deployment (see .env.example).</p>}
    </Modal>
  );
}

export function HistoryModal({ t, projects, loading, onClose, onLoad, onDelete }: {
  t: Dict; projects: SavedProject[]; loading: boolean; onClose: () => void;
  onLoad: (p: SavedProject) => void; onDelete: (p: SavedProject) => void;
}) {
  return (
    <Modal title={t.myProjects} onClose={onClose}>
      {loading ? <p className="vs-dim text-sm">…</p> :
        projects.length === 0 ? <p className="vs-dim text-sm">{t.historyEmpty}</p> : (
          <ul className="space-y-2">
            {projects.map((p) => (
              <li key={p.id} className="flex items-center gap-2 vs-panel2 border vs-line rounded-lg px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className="text-xs vs-dim">{new Date(p.created_at).toLocaleString()}</div>
                </div>
                <button className="vs-touch h-9 px-3 rounded-md vs-accent text-sm" onClick={() => onLoad(p)}>{t.load}</button>
                <button className="vs-touch h-9 w-9 grid place-items-center rounded-md hover:bg-[var(--panel-2)]"
                  onClick={() => { if (confirm(t.confirmDelete)) onDelete(p); }} aria-label={t.delete}
                  style={{ color: "var(--danger)" }}><IconTrash size={16} /></button>
              </li>
            ))}
          </ul>
        )}
    </Modal>
  );
}

export { IconUpload };
