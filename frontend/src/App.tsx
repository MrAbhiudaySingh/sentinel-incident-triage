import { Activity, BarChart3, BookOpen, FileSearch, LayoutDashboard, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings as Cog, Siren, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import type { Doc, Summary } from "./api";
import Analytics from "./pages/Analytics";
import Incidents from "./pages/Incidents";
import Investigation from "./pages/Investigation";
import LogExplorer from "./pages/LogExplorer";
import Overview from "./pages/Overview";
import Runbooks from "./pages/Runbooks";
import Settings from "./pages/Settings";
import { setTheme } from "./theme";
import { Empty, Panel, ToastContext, useLoad } from "./ui";
import { Illustration } from "./art";

const NAV = [
  ["/", "Overview", LayoutDashboard], ["/incidents", "Incidents", Siren], ["/logs", "Log explorer", FileSearch],
  ["/runbooks", "Runbooks", BookOpen], ["/analytics", "Analytics", BarChart3], ["/settings", "Settings", Cog],
] as const;

function Palette({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const incidents = useLoad<Summary[]>("/investigations");
  const docs = useLoad<Doc[]>("/documents");
  useEffect(() => { dialog.current?.showModal?.(); }, []);
  const go = (path: string) => () => navigate(path);
  const commands: [string, string, () => void][] = [
    ...NAV.map(([path, label]) => [label, "Page", go(path)] as [string, string, () => void]),
    ["New investigation", "Action", go("/incidents?new=1")],
    ["Use dark theme", "Action", () => setTheme("dark")],
    ["Use light theme", "Action", () => setTheme("light")],
    ...(incidents.data ?? []).map((r) => [`${r.title} (${r.dataset})`, "Incident", go(`/incidents/${r.id}`)] as [string, string, () => void]),
    ...(docs.data ?? []).map((d) => [`${d.title} (${d.collection} / ${d.path})`,"Runbook", go(`/runbooks/${d.id}`)] as [string, string, () => void]),
  ];
  const shown = commands.filter(([label, kind]) => `${label} ${kind}`.toLowerCase().includes(query.toLowerCase())).slice(0, 12);
  const run = (i: number) => { shown[i]?.[2](); onClose(); };
  return (
    <dialog ref={dialog} className="palette" aria-label="Command palette" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <input autoFocus role="combobox" aria-expanded aria-controls="commands" aria-activedescendant={`cmd-${index}`} aria-label="Search commands, incidents and runbooks"
        placeholder="Search commands, incidents and runbooks" value={query}
        onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, shown.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
          if (e.key === "Enter") { e.preventDefault(); run(index); }
          if (e.key === "Escape") onClose();
        }} />
      <ul id="commands" role="listbox">
        {shown.map(([label, kind], i) => (
          <li key={`${kind}-${label}-${i}`} id={`cmd-${i}`} role="option" aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => run(i)}>
            <span>{label}</span><span className="muted">{kind}</span>
          </li>
        ))}
        {!shown.length && <li className="muted">No matches</li>}
      </ul>
    </dialog>
  );
}

export default function App() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sentinel.nav") === "1");
  const [palette, setPalette] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; text: string; tone: string }[]>([]);
  const location = useLocation();
  const toast = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 8000 : 3500);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  useEffect(() => { if (!location.hash) window.scrollTo(0, 0); }, [location.pathname]);
  const dark = () => document.documentElement.dataset.theme === "dark";

  return (
    <ToastContext.Provider value={toast}>
      <a href="#main" className="skip">Skip to content</a>
      <div className={`shell ${collapsed ? "collapsed" : ""}`}>
        <aside className="sidebar">
          <Link to="/" className="brand" aria-label="SENTINEL overview"><span className="logo"><Activity size={17} aria-hidden /></span><span>SENTINEL</span></Link>
          <nav aria-label="Primary">
            {NAV.map(([path, label, Icon]) => (
              <NavLink key={path} to={path} end={path === "/"} title={label}><Icon size={17} aria-hidden /><span>{label}</span></NavLink>
            ))}
          </nav>
          <button className="collapse" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  onClick={() => { setCollapsed(!collapsed); localStorage.setItem("sentinel.nav", collapsed ? "0" : "1"); }}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}<span>Collapse</span>
          </button>
        </aside>
        <div className="content">
          <div className="topbar">
            <button className="search" onClick={() => setPalette(true)}><Search size={15} aria-hidden /><span>Search or jump to</span><kbd>Ctrl K</kbd></button>
            <button className="btn icon" aria-label="Switch light or dark theme" onClick={() => setTheme(dark() ? "light" : "dark")}>
              <Sun size={16} className="when-dark" /><Moon size={16} className="when-light" />
            </button>
          </div>
          <main id="main" tabIndex={-1}>
            <div className="page" key={location.pathname.split("/")[1]}>
            <Routes>
              <Route path="/" element={<Overview />} />
              <Route path="/incidents" element={<Incidents />} />
              <Route path="/incidents/:id" element={<Investigation />} />
              <Route path="/logs/:id?" element={<LogExplorer />} />
              <Route path="/runbooks/:id?" element={<Runbooks />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Panel><Empty title="Page not found" art={<Illustration scene="broken" />}><Link to="/">Go to the overview</Link></Empty></Panel>} />
            </Routes>
            </div>
          </main>
        </div>
      </div>
      {palette && <Palette onClose={() => setPalette(false)} />}
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.tone}>{t.text}</div>)}</div>
    </ToastContext.Provider>
  );
}
