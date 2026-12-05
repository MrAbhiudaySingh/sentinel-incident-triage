import { ChevronDown, ChevronUp, Copy, SlidersHorizontal, X } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { Facets, LogPage, LogRow, Summary } from "../api";
import { Histogram } from "../charts";
import { CodeBlock, Segmented } from "../kit";
import { Badge, capital, clock, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad, useToast } from "../ui";
import { Illustration } from "../art";

const LIMIT = 100;

export function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const parts = text.split(new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}</>;
}

const ORDER = ["critical", "error", "warning", "info", "debug"];

function Inspector({ record: r, term, onClose, onFilter, onStep }: {
  record: LogRow; term: string; onClose: () => void; onFilter: (changes: Record<string, string>) => void; onStep: (by: number) => void;
}) {
  const toast = useToast();
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <aside className="panel inspector" aria-label="Record detail">
      <div className="panel-head">
        <h2>Record detail</h2>
        <div className="actions">
          <button className="btn icon" aria-label="Previous record" title="Previous record" onClick={() => onStep(-1)}><ChevronUp size={15} /></button>
          <button className="btn icon" aria-label="Next record" title="Next record" onClick={() => onStep(1)}><ChevronDown size={15} /></button>
          <button className="btn icon" aria-label="Close record detail" onClick={onClose}><X size={15} /></button>
        </div>
      </div>
      <dl className="fields">
        <dt>Record</dt><dd className="mono">{r.record_id}</dd>
        <dt>Source</dt><dd>{r.file}, line {r.line_start}{r.line_end > r.line_start && `–${r.line_end}`}</dd>
        <dt>Time</dt><dd className="mono">{r.ts ?? "No timestamp"}</dd>
        <dt>Level</dt><dd><Badge value={r.level} /></dd>
        <dt>Service</dt><dd>{r.service}</dd>
        <dt>Class</dt><dd>{r.category}</dd>
      </dl>
      <CodeBlock title="Original text" text={r.raw} start={r.line_start} copy={false} render={(line) => <Highlight text={line} term={term} />} />
      {r.stack && !r.raw.includes(r.stack) && <CodeBlock title="Stack trace" text={r.stack} />}
      <div className="actions">
        <button className="btn" onClick={() => onFilter({ group: r.group_id })}>Show this group</button>
        <button className="btn" onClick={() => onFilter({ service: r.service })}>Only {r.service}</button>
        <button className="btn" onClick={() => navigator.clipboard.writeText(r.raw).then(() => toast("Record copied", "ok"), () => toast("Copy was blocked by the browser.", "error"))}>
          <Copy size={14} aria-hidden />Copy
        </button>
      </div>
    </aside>
  );
}

function Explorer({ run }: { run: string }) {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? "";
  const [text, setText] = useState(get("q"));
  const [selected, setSelected] = useState("");
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"records" | "groups">("records");
  const target = get("record");
  const update = (changes: Record<string, string>) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    // a new filter starts from the first page and drops the jump target
    if (!("offset" in changes)) { next.delete("offset"); next.delete("record"); }
    return next;
  }, { replace: true });

  useEffect(() => {
    if (text === get("q")) return;
    const timer = setTimeout(() => update({ q: text }), 250);
    return () => clearTimeout(timer);
    // params too: a filter chosen while typing must not be undone by a timer holding the old ones
  }, [text, params]);

  const query = new URLSearchParams(params);
  query.set("limit", String(LIMIT));
  const page = useLoad<LogPage>(`/investigations/${encodeURIComponent(run)}/logs?${query}`);
  const facets = useLoad<Facets>(`/investigations/${encodeURIComponent(run)}/facets`);

  useEffect(() => {
    if (target && page.data) {
      setSelected(target);
      document.getElementById(`rec-${target}`)?.scrollIntoView({ block: "center" });
    }
  }, [target, page.data]);

  const f = facets.data;
  const record = page.data?.records.find((r) => r.record_id === selected);
  const filtering = [...params.keys()].filter((k) => !["q", "offset", "record", "level"].includes(k)).length > 0;
  const levels = ORDER.filter((l) => f?.levels[l]);
  const step = (by: number) => {
    const list = page.data?.records ?? [], next = list[list.findIndex((r) => r.record_id === selected) + by];
    if (next) { setSelected(next.record_id); document.getElementById(`rec-${next.record_id}`)?.scrollIntoView({ block: "nearest" }); }
  };
  const select = (key: string, label: string, counts: Record<string, number> = {}) => (
    <select aria-label={label} value={get(key)} onChange={(e) => update({ [key]: e.target.value })}>
      <option value="">All {label.toLowerCase()}</option>
      {Object.entries(counts).map(([name, n]) => <option key={name} value={name}>{name} ({n})</option>)}
    </select>
  );

  return (
    <>
      <Panel title="Volume over time" note="Select a column to start there">
        {facets.error ? <Problem message={facets.error} retry={facets.reload} /> : f ? <Histogram data={f.histogram} onPick={(m) => update({ start: `${m}:00` })} /> : <Skeleton rows={2} />}
      </Panel>
      <div className="log-bar">
        <div className="scroll-x">
          <Segmented label="Level" value={get("level") || "all"} onChange={(v) => { setView("records"); update({ level: v === "all" ? "" : v }); }}
            options={["all", ...levels].map((l) => [l, <>{capital(l)}{l !== "all" && <span className={`count ${l}`}>{f!.levels[l]}</span>}</>])} />
        </div>
        <Segmented label="View" value={view} onChange={setView} options={[["records", "Records"], ["groups", "Groups"]]} />
      </div>
      {view === "groups" ? (
        <Panel title="Repeated messages" note={f && `${f.groups.length} groups`}>
          {!f ? <Skeleton rows={8} /> : (
            <ul className="rows groups">
              {f.groups.map((g) => (
                <li key={g.group_id}>
                  <div>
                    <b className="display">{g.n}×</b>
                    <Badge value={g.level} />
                    <span><button className="link-btn mono" onClick={() => { setView("records"); update({ group: g.group_id, level: "" }); }}>{g.message}</button>
                      <small>{g.service}{g.first_seen && `, first at ${clock(g.first_seen)}`}</small></span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : (
      <div className={`log-layout ${record ? "inspecting" : ""}`}>
        <Panel>
          <div className="filters">
            <input type="search" aria-label="Search log text" placeholder="Search log text" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
            <button className="btn filter-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
              <SlidersHorizontal size={15} aria-hidden />Filters{filtering && " (on)"}
            </button>
            <div className={`filter-set ${open ? "open" : ""}`}>
              {select("service", "Services", f?.services)}
              {select("category", "Categories", f?.categories)}
              <select aria-label="Error group" value={get("group")} onChange={(e) => update({ group: e.target.value })}>
                <option value="">All groups</option>
                {f?.groups.map((g) => <option key={g.group_id} value={g.group_id}>{g.n}× {g.service}: {g.message.slice(0, 60)}</option>)}
              </select>
              <label className="inline">From<input type="time" step={1} value={get("start").slice(11, 19)}
                onChange={(e) => update({ start: e.target.value && f?.histogram[0] ? `${f.histogram[0].minute.slice(0, 10)}T${e.target.value}` : "" })} /></label>
              <label className="inline">To<input type="time" step={1} value={get("end").slice(11, 19)}
                onChange={(e) => update({ end: e.target.value && f?.histogram.length ? `${f.histogram.at(-1)!.minute.slice(0, 10)}T${e.target.value}Z` : "" })} /></label>
            </div>
            {[...params.keys()].length > 0 && <button className="btn" onClick={() => { setText(""); setParams({}); }}>Clear filters</button>}
          </div>
          {page.error ? <Problem message={page.error} retry={page.reload} /> : !page.data ? <Skeleton rows={10} /> :
            !page.data.records.length ? <Empty title="No records match" /> : (
              <>
                <table className="logs">
                  <thead><tr><th>Time (UTC)</th><th>Level</th><th>Service</th><th>Message</th></tr></thead>
                  <tbody>
                    {page.data.records.map((r) => (
                      <tr key={r.record_id} id={`rec-${r.record_id}`} onClick={() => setSelected(r.record_id)}
                          className={`${r.category} ${r.level} ${r.record_id === selected || r.record_id === target ? "target" : ""}`}>
                        <td className="mono nowrap">{clock(r.ts)}</td>
                        <td><Badge value={r.level} /></td>
                        <td className="nowrap"><span className="tags"><span>{r.service}</span></span></td>
                        <td className="mono message">
                          <button aria-pressed={r.record_id === selected} aria-label={`Inspect record ${r.record_id}: ${r.message}`}>
                            <Highlight text={r.message} term={get("q")} />{r.stack && <span className="muted"> (+ stack trace)</span>}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="pager">
                  <span className="muted">{number(page.data.offset + 1)}–{number(page.data.offset + page.data.records.length)} of {number(page.data.total)}</span>
                  <button className="btn" disabled={page.data.offset === 0} onClick={() => update({ offset: String(Math.max(page.data!.offset - LIMIT, 0)), record: "" })}>Previous</button>
                  <button className="btn" disabled={page.data.offset + LIMIT >= page.data.total} onClick={() => update({ offset: String(page.data!.offset + LIMIT), record: "" })}>Next</button>
                </div>
              </>
            )}
        </Panel>
        {record && <Inspector record={record} term={get("q")} onClose={() => setSelected("")} onFilter={update} onStep={step} />}
      </div>
      )}
    </>
  );
}

export default function LogExplorer() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad<Summary[]>("/investigations");
  const run = id ?? data?.[0]?.id;
  const missing = !!id && !!data && !data.some((r) => r.id === id);
  return (
    <>
      <PageHeader title="Log explorer" sub={run && !missing && <Link to={`/incidents/${run}`}>Back to the investigation</Link>}>
        {!!data?.length && (
          <label className="inline">Dataset
            <select value={missing ? "" : run} onChange={(e) => navigate(`/logs/${e.target.value}`)}>
              {missing && <option value="">Choose a dataset</option>}
              {data.map((r) => <option key={r.id} value={r.id}>{r.dataset}: {r.title}</option>)}
            </select>
          </label>
        )}
      </PageHeader>
      {error ? <Problem message={error} retry={reload} /> : !data ? <Skeleton /> :
        missing ? <Panel><Empty title="That investigation no longer exists" art={<Illustration scene="broken" decorative />} /></Panel> :
        run ? <Explorer key={run} run={run} /> :
        <Panel><Empty title="No logs yet" art={<Illustration scene="quiet" decorative />}><Link to="/incidents?new=1">Start an investigation</Link></Empty></Panel>}
    </>
  );
}
