/** The global frame: navigation, command palette and activity centre. Everything shown comes from stored data. */
import { Activity, BarChart3, Bell, BookOpen, Cloud, CornerDownLeft, FileSearch, FileText, HardDrive, LayoutDashboard, Moon, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings as Cog, Siren, Sun } from "lucide-react";
import { ReactNode, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import type { Analytics, Doc, Policy, Summary } from "./api";
import { sortIncidents } from "./incidents";
import { Drawer } from "./kit";
import { setTheme } from "./theme";
import { Badge, capital, day, useLoad, Problem } from "./ui";

const NAV = [
  { path: "/", label: "Overview", short: "Overview", icon: LayoutDashboard, group: "Operate" },
  { path: "/incidents", label: "Incidents", short: "Incidents", icon: Siren, group: "Operate" },
  { path: "/logs", label: "Log explorer", short: "Logs", icon: FileSearch, group: "Operate" },
  { path: "/runbooks", label: "Runbooks", short: "Runbooks", icon: BookOpen, group: "Knowledge" },
  { path: "/analytics", label: "Analytics", short: "Analytics", icon: BarChart3, group: "Knowledge" },
  { path: "/settings", label: "Settings", short: "Settings", icon: Cog, group: "System" },
];

export const isOpen = (r: Summary) => r.workflow === "open" || r.workflow === "investigating";

interface Command { label: string; kind: string; hint?: string; icon: ReactNode; run: () => void }

function Palette({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const incidents = useLoad<Summary[]>("/investigations");
  const docs = useLoad<Doc[]>("/documents");
  useEffect(() => { dialog.current?.showModal?.(); }, []);
  useEffect(() => { document.getElementById(`cmd-${index}`)?.scrollIntoView?.({ block: "nearest" }); }, [index]);
  const go = (path: string) => () => navigate(path);
  const commands: Command[] = [
    ...NAV.map((n) => ({ label: n.label, kind: "Pages", icon: <n.icon size={15} />, run: go(n.path) })),
    { label: "New investigation", kind: "Actions", icon: <Plus size={15} />, run: go("/incidents?new=1") },
    { label: "Use dark theme", kind: "Actions", icon: <Moon size={15} />, run: () => setTheme("dark") },
    { label: "Use light theme", kind: "Actions", icon: <Sun size={15} />, run: () => setTheme("light") },
    ...(incidents.data ?? []).map((r) => ({ label: r.title, kind: "Incidents", hint: r.dataset, icon: <Siren size={15} />, run: go(`/incidents/${r.id}`) })),
    ...(docs.data ?? []).map((d) => ({ label: d.title, kind: "Runbooks", hint: `${d.collection} / ${d.path}`, icon: <FileText size={15} />, run: go(`/runbooks/${d.id}`) })),
  ];
  const shown = commands.filter((c) => `${c.label} ${c.kind} ${c.hint ?? ""}`.toLowerCase().includes(query.toLowerCase())).slice(0, 14);
  const run = (i: number) => { shown[i]?.run(); onClose(); };
  return (
    <dialog ref={dialog} className="palette" aria-label="Command palette" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <div className="palette-input">
        <Search size={17} aria-hidden />
        <input autoFocus role="combobox" aria-expanded aria-controls="commands" aria-activedescendant={`cmd-${index}`} aria-label="Search commands, incidents and runbooks"
          placeholder="Search commands, incidents and runbooks" value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, shown.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
            if (e.key === "Enter") { e.preventDefault(); run(index); }
            if (e.key === "Escape") onClose();
          }} />
      </div>
      <ul id="commands" role="listbox">
        {shown.map((c, i) => (
          <li key={`${c.kind}-${i}`} role="presentation">
            {c.kind !== shown[i - 1]?.kind && <div className="palette-group" aria-hidden>{c.kind}</div>}
            <div id={`cmd-${i}`} role="option" aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => run(i)}>
              <i aria-hidden>{c.icon}</i>
              <span><span>{c.label}</span>{c.hint && <small>{c.hint}</small>}</span>
              <CornerDownLeft size={14} aria-hidden />
            </div>
          </li>
        ))}
        {!shown.length && <li className="muted palette-none">No matches</li>}
      </ul>
      <div className="palette-keys" aria-hidden><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
    </dialog>
  );
}

function ActivityCentre({ analytics, incidents, onClose }: { analytics?: Analytics; incidents: Summary[]; onClose: () => void }) {
  const urgent = sortIncidents(incidents.filter((r) => isOpen(r) && (r.severity === "critical" || r.severity === "high")), "severity", "descending");
  const events = analytics?.recent_activity ?? [];
  return (
    <Drawer title="Activity" onClose={onClose}>
      <h3>Open, high priority</h3>
      {urgent.length ? (
        <ul className="rows">
          {urgent.slice(0, 5).map((r) => (
            <li key={r.id}><Link to={`/incidents/${r.id}`} onClick={onClose}><Badge value={r.severity} /><span>{r.title}<small>{day(r.created_at)}</small></span></Link></li>
          ))}
        </ul>
      ) : <p className="muted">Nothing critical or high is open.</p>}
      <h3>Recent events</h3>
      {events.length ? (
        <ol className="timeline">
          {events.slice(0, 12).map((e, i) => <li key={i}><time>{day(e.at)}</time><span>{e.detail}</span><small>{capital(e.kind)}</small></li>)}
        </ol>
      ) : <p className="muted">Nothing recorded yet.</p>}
    </Drawer>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sentinel.nav") === "1");
  const [palette, setPalette] = useState(false);
  const [activity, setActivity] = useState(false);
  const [seen, setSeen] = useState(() => localStorage.getItem("sentinel.seen") ?? "");
  const location = useLocation();
  const analytics = useLoad<Analytics>("/analytics");
  const incidents = useLoad<Summary[]>("/investigations");
  const policy = useLoad<Policy>("/settings");
  useEffect(() => { analytics.reload(); incidents.reload(); policy.reload(); }, [location.pathname]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  useEffect(() => { if (!location.hash) window.scrollTo(0, 0); }, [location.pathname]);

  const rows = Array.isArray(incidents.data) ? incidents.data : [];
  const openCount = rows.filter(isOpen).length;
  const events = analytics.data?.recent_activity ?? [];
  const unread = events.filter((e) => e.at > seen).length;
  const known = typeof policy.data?.local_only === "boolean";
  const cloud = known && !policy.data!.local_only && policy.data!.allow_cloud;
  const demo = analytics.data?.public_demo;
  const here = NAV.find((n) => (n.path === "/" ? location.pathname === "/" : location.pathname.startsWith(n.path)));
  const showActivity = () => {
    setActivity(true);
    if (events[0]) { setSeen(events[0].at); localStorage.setItem("sentinel.seen", events[0].at); }
  };
  const dark = () => document.documentElement.dataset.theme === "dark";

  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <div className={`shell ${collapsed ? "collapsed" : ""}`}>
        <aside className="sidebar">
          <Link to="/" className="brand" aria-label="SENTINEL overview"><span className="logo"><Activity size={17} aria-hidden /></span><span>SENTINEL</span></Link>
          <nav aria-label="Primary">
            {NAV.map((n, i) => (
              <div key={n.path} className="nav-item">
                {n.group !== NAV[i - 1]?.group && <p className="nav-group">{n.group}</p>}
                <NavLink to={n.path} end={n.path === "/"} data-tip={n.label}
                         aria-label={n.path === "/incidents" && openCount ? `${n.label}, ${openCount} open` : n.label}>
                  <i><n.icon size={16} aria-hidden /></i><span className="wide">{n.label}</span><span className="narrow">{n.short}</span>
                  {n.path === "/incidents" && openCount > 0 && <b className="count" title={`${openCount} open`}>{openCount}</b>}
                </NavLink>
              </div>
            ))}
          </nav>
          {known && (
            <Link to="/settings" className={`mode ${cloud ? "cloud" : ""}`} data-tip={cloud ? "Cloud permitted" : demo ? "Public demo" : "Local processing"}>
              <i>{cloud ? <Cloud size={16} aria-hidden /> : <HardDrive size={16} aria-hidden />}</i>
              <span><strong>{cloud ? "Cloud permitted" : demo ? "Public demo" : "Local processing"}</strong>
                <small>{cloud ? "Redacted evidence may be sent" : demo ? "Uploads are held temporarily" : "Data stays on this machine"}</small></span>
            </Link>
          )}
          <button className="collapse" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  onClick={() => { setCollapsed(!collapsed); localStorage.setItem("sentinel.nav", collapsed ? "0" : "1"); }}>
            <i>{collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}</i><span>Collapse</span>
          </button>
        </aside>
        <div className="content">
          <div className="topbar">
            <p className="here"><span className="logo"><Activity size={15} aria-hidden /></span>{here?.label ?? "SENTINEL"}</p>
            <button className="search" aria-label="Search or jump to" onClick={() => setPalette(true)}><Search size={15} aria-hidden /><span>Search or jump to</span><kbd>Ctrl K</kbd></button>
            <button className="btn icon bell" aria-label={unread ? `Activity, ${unread} new` : "Activity"} title="Activity" onClick={showActivity}>
              <Bell size={16} aria-hidden />{unread > 0 && <b className="count">{unread > 9 ? "9+" : unread}</b>}
            </button>
            <button className="btn icon theme" aria-label="Switch light or dark theme" title="Switch theme" onClick={() => setTheme(dark() ? "light" : "dark")}>
              <Sun size={16} className="when-dark" /><Moon size={16} className="when-light" />
            </button>
          </div>
          <main id="main" tabIndex={-1}>
            {analytics.data?.workspace_reset && <Problem message="Demo storage is temporary, and your earlier results are not on the server that answered. Reload, or run the investigation again." />}
            {children}
          </main>
        </div>
      </div>
      {palette && <Palette onClose={() => setPalette(false)} />}
      {activity && <ActivityCentre analytics={analytics.data} incidents={rows} onClose={() => setActivity(false)} />}
    </>
  );
}
