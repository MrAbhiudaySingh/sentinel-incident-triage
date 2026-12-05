import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { Facets, LogPage, Summary } from "../api";
import { Histogram } from "../charts";
import { Badge, clock, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad } from "../ui";

const LIMIT = 100;

export function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const parts = text.split(new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}</>;
}

function Explorer({ run }: { run: string }) {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? "";
  const [text, setText] = useState(get("q"));
  const [expanded, setExpanded] = useState<string[]>([]);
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
  }, [text]);

  const query = new URLSearchParams(params);
  query.set("limit", String(LIMIT));
  const page = useLoad<LogPage>(`/investigations/${encodeURIComponent(run)}/logs?${query}`);
  const facets = useLoad<Facets>(`/investigations/${encodeURIComponent(run)}/facets`);

  useEffect(() => {
    if (target && page.data) {
      setExpanded([target]);
      document.getElementById(`rec-${target}`)?.scrollIntoView({ block: "center" });
    }
  }, [target, page.data]);

  const f = facets.data;
  const select = (key: string, label: string, counts: Record<string, number> = {}) => (
    <select aria-label={label} value={get(key)} onChange={(e) => update({ [key]: e.target.value })}>
      <option value="">All {label.toLowerCase()}</option>
      {Object.entries(counts).map(([name, n]) => <option key={name} value={name}>{name} ({n})</option>)}
    </select>
  );

  return (
    <>
      <Panel title="Volume over time" note="Select a bar to start from that minute">
        {f ? <Histogram data={f.histogram} onPick={(m) => update({ start: `${m}:00` })} /> : <Skeleton rows={2} />}
      </Panel>
      <Panel>
        <div className="filters">
          <input type="search" aria-label="Search log text" placeholder="Search log text" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
          {select("level", "Levels", f?.levels)}
          {select("service", "Services", f?.services)}
          {select("category", "Categories", f?.categories)}
          <label className="inline">From<input type="time" step={1} value={get("start").slice(11, 19)}
            onChange={(e) => update({ start: e.target.value && f?.histogram[0] ? `${f.histogram[0].minute.slice(0, 10)}T${e.target.value}` : "" })} /></label>
          <label className="inline">To<input type="time" step={1} value={get("end").slice(11, 19)}
            onChange={(e) => update({ end: e.target.value && f?.histogram.length ? `${f.histogram.at(-1)!.minute.slice(0, 10)}T${e.target.value}Z` : "" })} /></label>
          <select aria-label="Error group" value={get("group")} onChange={(e) => update({ group: e.target.value })}>
            <option value="">All groups</option>
            {f?.groups.map((g) => <option key={g.group_id} value={g.group_id}>{g.n}× {g.service}: {g.message.slice(0, 60)}</option>)}
          </select>
          {[...params.keys()].length > 0 && <button className="btn" onClick={() => { setText(""); setParams({}); }}>Clear filters</button>}
        </div>
        {page.error ? <Problem message={page.error} retry={page.reload} /> : !page.data ? <Skeleton rows={10} /> :
          !page.data.records.length ? <Empty title="No records match">Change the search or clear the filters.</Empty> : (
            <>
              <div className="table-scroll">
                <table className="logs">
                  <thead><tr><th><span className="sr-only">Expand</span></th><th>Time (UTC)</th><th>Level</th><th>Service</th><th>Message</th></tr></thead>
                  <tbody>
                    {page.data.records.map((r) => {
                      const isOpen = expanded.includes(r.record_id);
                      return (
                        <Fragment key={r.record_id}>
                          <tr id={`rec-${r.record_id}`} className={`${r.category} ${r.record_id === target ? "target" : ""}`}>
                            <td><button aria-expanded={isOpen} aria-label={`Show original record ${r.record_id}`}
                              onClick={() => setExpanded(isOpen ? expanded.filter((e) => e !== r.record_id) : [...expanded, r.record_id])}>
                              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                            <td className="mono">{clock(r.ts)}</td>
                            <td><Badge value={r.level} /></td>
                            <td>{r.service}</td>
                            <td className="mono message"><Highlight text={r.message} term={get("q")} />{r.stack && <span className="muted"> (+ stack trace)</span>}</td>
                          </tr>
                          {isOpen && <tr className="original"><td /><td colSpan={4}>
                            <p className="muted">{r.file}, line {r.line_start}{r.line_end > r.line_start && `–${r.line_end}`}. Classed as {r.category}.
                              {" "}<button className="link-btn" onClick={() => update({ group: r.group_id })}>Show this group</button></p>
                            <pre><Highlight text={r.raw} term={get("q")} /></pre>
                          </td></tr>}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="pager">
                <span className="muted">{number(page.data.offset + 1)}–{number(page.data.offset + page.data.records.length)} of {number(page.data.total)}</span>
                <button className="btn" disabled={page.data.offset === 0} onClick={() => update({ offset: String(Math.max(page.data!.offset - LIMIT, 0)), record: "" })}>Previous</button>
                <button className="btn" disabled={page.data.offset + LIMIT >= page.data.total} onClick={() => update({ offset: String(page.data!.offset + LIMIT), record: "" })}>Next</button>
              </div>
            </>
          )}
      </Panel>
    </>
  );
}

export default function LogExplorer() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad<Summary[]>("/investigations");
  const run = id ?? data?.[0]?.id;
  return (
    <>
      <PageHeader title="Log explorer" sub={run && <Link to={`/incidents/${run}`}>Back to the investigation</Link>}>
        {!!data?.length && (
          <label className="inline">Dataset
            <select value={run} onChange={(e) => navigate(`/logs/${e.target.value}`)}>
              {data.map((r) => <option key={r.id} value={r.id}>{r.dataset}: {r.title}</option>)}
            </select>
          </label>
        )}
      </PageHeader>
      {error ? <Problem message={error} retry={reload} /> : !data ? <Skeleton /> :
        run ? <Explorer key={run} run={run} /> :
        <Panel><Empty title="No logs yet"><Link to="/incidents?new=1">Start an investigation</Link> to explore its logs.</Empty></Panel>}
    </>
  );
}
