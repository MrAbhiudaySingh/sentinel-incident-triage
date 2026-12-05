/** The global frame: navigation, command palette and activity centre. Everything shown comes from stored data. */
import { Activity, Bell, Cloud, CornerDownLeft, FileText, HardDrive, Menu as Burger, Moon, Plus, Search, Siren, Sun } from "lucide-react";
import { ReactNode, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import type { Analytics, Doc, Policy, Summary } from "./api";
import { SEVERITIES, sortIncidents } from "./incidents";
import { Drawer } from "./kit";
import { AnalyticsMark, IncidentMark, LogMark, OverviewMark, RunbookMark, SettingsMark } from "./navicons";
import { setTheme } from "./theme";
import { Badge, capital, day, useLoad } from "./ui";

const NAV = [
  { path: "/", label: "Overview", icon: OverviewMark, group: "Operate" },
  { path: "/incidents", label: "Incidents", icon: IncidentMark, group: "Operate" },
  { path: "/logs", label: "Log explorer", icon: LogMark, group: "Operate" },
  { path: "/runbooks", label: "Runbooks", icon: RunbookMark, group: "Knowledge" },
  { path: "/analytics", label: "Analytics", icon: AnalyticsMark, group: "Knowledge" },
  { path: "/settings", label: "Settings", icon: SettingsMark, group: "System" },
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
    ...NAV.map((n) => ({ label: n.label, kind: "Pages", icon: <n.icon />, run: go(n.path) })),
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

function ThemeButton() {
  const dark = () => document.documentElement.dataset.theme === "dark";
  return (
    <button className="btn icon theme" aria-label="Switch light or dark theme" title="Switch theme" onClick={() => setTheme(dark() ? "light" : "dark")}>
      <Sun size={16} className="when-dark" /><Moon size={16} className="when-light" />
    </button>
  );
}

const Brand = () => <Link to="/" className="brand" aria-label="SENTINEL overview"><span className="logo"><Activity size={17} aria-hidden /></span><span>SENTINEL</span></Link>;

/** The sidebar's contents, also used inside the phone's navigation drawer. */
function Navigation({ rows, policy }: { rows: Summary[]; policy?: Policy }) {
  const open = rows.filter(isOpen);
  const pressing = sortIncidents(open.filter((r) => r.severity === "critical"), "severity", "descending").slice(0, 3);
  const known = typeof policy?.local_only === "boolean";
  const cloud = known && !policy!.local_only && policy!.allow_cloud;
  return (
    <>
      <nav aria-label="Primary">
        {NAV.map((n, i) => (
          <div key={n.path}>
            {n.group !== NAV[i - 1]?.group && <p className="nav-group">{n.group}</p>}
            <NavLink to={n.path} end={n.path === "/"} aria-label={n.path === "/incidents" && open.length ? `${n.label}, ${open.length} open` : n.label}>
              <n.icon /><span>{n.label}</span>
              {n.path === "/incidents" && open.length > 0 && <b>{open.length}</b>}
            </NavLink>
            {n.path === "/incidents" && open.length > 0 && (
              <div className="nav-severity" aria-hidden>
                {SEVERITIES.map((s) => <i key={s} className={`sev-${s}`} style={{ flexGrow: open.filter((r) => r.severity === s).length }} />)}
              </div>
            )}
          </div>
        ))}
      </nav>
      {pressing.length > 0 && (
        <div className="pressing">
          <p className="nav-group">Open critical</p>
          <ul>{pressing.map((r) => <li key={r.id}><Link to={`/incidents/${r.id}`}>{r.title}<small>{day(r.created_at)}</small></Link></li>)}</ul>
        </div>
      )}
      {known && (
        <Link to="/settings" className={`mode ${cloud ? "cloud" : ""}`}>
          {cloud ? <Cloud size={18} aria-hidden /> : <HardDrive size={18} aria-hidden />}
          <span><strong>{cloud ? "Cloud permitted" : "Local processing"}</strong>
            <small>{cloud ? "Redacted evidence may be sent" : "Data stays on this machine"}</small></span>
        </Link>
      )}
    </>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [palette, setPalette] = useState(false);
  const [activity, setActivity] = useState(false);
  const [menu, setMenu] = useState(false);
  const [seen, setSeen] = useState(() => localStorage.getItem("sentinel.seen") ?? "");
  const location = useLocation();
  const analytics = useLoad<Analytics>("/analytics");
  const incidents = useLoad<Summary[]>("/investigations");
  const policy = useLoad<Policy>("/settings");
  useEffect(() => { setMenu(false); analytics.reload(); incidents.reload(); policy.reload(); }, [location.pathname]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  useEffect(() => { if (!location.hash) window.scrollTo(0, 0); }, [location.pathname]);

  const rows = Array.isArray(incidents.data) ? incidents.data : [];
  const events = analytics.data?.recent_activity ?? [];
  const unread = events.filter((e) => e.at > seen).length;
  const showActivity = () => {
    setActivity(true);
    if (events[0]) { setSeen(events[0].at); localStorage.setItem("sentinel.seen", events[0].at); }
  };
  const tools = (
    <div className="tools">
      <button className="search" aria-label="Search or jump to" onClick={() => { setMenu(false); setPalette(true); }}><Search size={15} aria-hidden /><span>Jump to</span><kbd>Ctrl K</kbd></button>
      <button className="btn icon bell" aria-label={unread ? `Activity, ${unread} new` : "Activity"} title="Activity" onClick={showActivity}>
        <Bell size={16} aria-hidden />{unread > 0 && <b className="count">{unread > 9 ? "9+" : unread}</b>}
      </button>
      <ThemeButton />
    </div>
  );

  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <div className="shell">
        <div className="rail-column">
          <aside className="sidebar">
            <Brand />
            {tools}
            <Navigation rows={rows} policy={policy.data} />
          </aside>
        </div>
        <div className="content">
          <div className="mobile-bar">
            <button className="btn icon" aria-label="Open navigation" aria-haspopup="dialog" onClick={() => setMenu(true)}><Burger size={18} aria-hidden /></button>
            <Brand />
            {tools}
          </div>
          <main id="main" tabIndex={-1}>{children}</main>
        </div>
      </div>
      {menu && <Drawer title="Navigation" className="nav-drawer" onClose={() => setMenu(false)}><Navigation rows={rows} policy={policy.data} /></Drawer>}
      {palette && <Palette onClose={() => setPalette(false)} />}
      {activity && <ActivityCentre analytics={analytics.data} incidents={rows} onClose={() => setActivity(false)} />}
    </>
  );
}
