import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Dict } from "../lib/i18n";
import type { Lang } from "../lib/i18n";
import {
  LogoMark, IconSelect, IconHand, IconZoom, IconCompare, IconOutline,
  IconOpen, IconSun, IconMoon, IconDownload, IconUndo, IconRedo, IconEraser, IconImage, IconKnife, IconLasso,
  IconFit, IconArchive, IconX, IconUpload, IconTrash,
} from "./icons";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SavedProject } from "../lib/supabase";

/* ------------------------------------------------ Top bar ------------------------------------------------ */
interface TopBarProps {
  t: Dict;
  lang: Lang;
  setLang: (l: Lang) => void;
  theme: "dark" | "light";
  toggleTheme: () => void;
  onOpen: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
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
    <div className="relative" ref={ref}>
      <button
        className="vs-touch px-1.5 sm:px-3 h-9 rounded-md hover:bg-[var(--panel-2)] text-[13px] sm:text-sm"
        onClick={() => setOpen((v) => !v)}
      >
        {label}
      </button>
      {open && (
        <div className="absolute top-full mt-1 min-w-56 rounded-lg border vs-line vs-panel shadow-2xl z-50 p-1 text-sm"
          onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

const itemCls = "flex w-full items-center gap-2 rounded-md px-3 py-2 text-start hover:bg-[var(--panel-2)] disabled:opacity-40 disabled:pointer-events-none min-h-[44px] md:min-h-0";

export function TopBar(p: TopBarProps) {
  const { t } = p;
  return (
    <header className="vs-panel border-b vs-line h-12 flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-3 relative z-30 flex-none overflow-hidden">
      <div className="flex items-center gap-2 me-1 sm:me-3">
        <LogoMark />
        <div className="leading-tight hidden min-[400px]:block">
          <div className="font-semibold text-[15px]">{t.appName}</div>
          <div className="text-[10px] vs-dim hidden lg:block">{t.tagline}</div>
        </div>
      </div>

      <Menu label={t.file}>
        <button className={itemCls} onClick={p.onOpen}><IconOpen size={16} />{t.open}<span className="ms-auto vs-dim text-xs">Ctrl+O</span></button>
        <div className="border-t vs-line my-1" />
        <button className={itemCls} onClick={p.onExportSvg} disabled={!p.canExport}><IconDownload size={16} />{t.downloadSvg}<span className="ms-auto vs-dim text-xs">Ctrl+E</span></button>
        <button className={itemCls} onClick={p.onExportEps} disabled={!p.canExport}><IconDownload size={16} />{t.downloadEps}</button>
        <button className={itemCls} onClick={p.onExportPng} disabled={!p.canExport}><IconImage size={16} />{t.downloadPng}</button>
        <button className={itemCls} onClick={p.onZip} disabled={!p.canExport}><IconArchive size={16} />{t.downloadZip}</button>
      </Menu>

      <Menu label={t.view}>
        <button className={itemCls} onClick={p.onZoomIn}><IconZoom size={16} />{t.zoomIn}<span className="ms-auto vs-dim text-xs">Ctrl++</span></button>
        <button className={itemCls} onClick={p.onZoomOut}><IconZoom size={16} />{t.zoomOut}<span className="ms-auto vs-dim text-xs">Ctrl+−</span></button>
        <button className={itemCls} onClick={p.onZoom100}>{t.actual}<span className="ms-auto vs-dim text-xs">Ctrl+0</span></button>
        <button className={itemCls} onClick={p.onFit}><IconFit size={16} />{t.fit}</button>
        <button className={itemCls} onClick={p.toggleOutline} aria-pressed={p.outline}><IconOutline size={16} />{t.outline}</button>
      </Menu>

      <div className="ms-auto flex items-center gap-1 sm:gap-2">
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
export type Tool = "select" | "hand" | "zoom" | "eraser" | "knife" | "lasso";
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
  return (
    <nav aria-label="Tools"
      className="absolute z-20 flex gap-1 p-1.5 rounded-xl border vs-line vs-panel shadow-xl
        bottom-3 left-1/2 -translate-x-1/2 flex-row
        md:bottom-auto md:left-auto md:top-1/2 md:-translate-y-1/2 md:flex-col
        md:start-3 md:translate-x-0">
      <button className={`${btn} vs-tool`} data-active={p.tool === "select"} onClick={() => p.setTool("select")} title={`${p.t.select} (V)`} aria-pressed={p.tool === "select"}><IconSelect /></button>
      <button className={`${btn} vs-tool`} data-active={p.tool === "hand"} onClick={() => p.setTool("hand")} title={`${p.t.hand} (H)`} aria-pressed={p.tool === "hand"}><IconHand /></button>
      <button className={`${btn} vs-tool`} data-active={p.tool === "zoom"} onClick={() => p.setTool("zoom")} title={`${p.t.zoomTool} (Z)`} aria-pressed={p.tool === "zoom"}><IconZoom /></button>
      <button className={`${btn} vs-tool`} data-active={p.compare} onClick={p.toggleCompare} title={`${p.t.beforeAfter} (B)`} aria-pressed={p.compare}><IconCompare /></button>
      <button className={`${btn} vs-tool`} data-active={p.tool === "eraser"} onClick={() => p.setTool("eraser")} title={`${p.t.magicEraser} (E)`} aria-pressed={p.tool === "eraser"}><IconEraser /></button>
      <button className={`${btn} vs-tool`} data-active={p.tool === "knife"} onClick={() => p.setTool("knife")} title={`${p.t.knife} (K)`} aria-pressed={p.tool === "knife"}><IconKnife /></button>
      <button className={`${btn} vs-tool`} data-active={p.tool === "lasso"} onClick={() => p.setTool("lasso")} title={`${p.t.lasso} (L)`} aria-pressed={p.tool === "lasso"}><IconLasso /></button>
      <button className={`${btn} vs-tool`} data-active={p.outline} onClick={p.toggleOutline} title={p.t.outline} aria-pressed={p.outline}><IconOutline /></button>
      <button className={`${btn} vs-tool`} onClick={p.onFit} title={p.t.fit}><IconFit /></button>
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
