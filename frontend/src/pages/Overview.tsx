import { ArrowRight, FileSearch, Plus, X } from "lucide-react";
import { KeyboardEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Analytics, Investigation, Summary } from "../api";
import { Illustration } from "../art";
import { SEVERITIES, sortIncidents } from "../incidents";
import { CodeBlock } from "../kit";
import { isOpen } from "../shell";
import { Badge, capital, day, number, PageHeader, Panel, Problem, Skeleton, useLoad, VerificationBadge } from "../ui";
import { Samples } from "./Incidents";
import { logLink } from "./Investigation";

interface Filter { severity?: string; service?: string }

/** Severity of the open work, drawn to scale. Each band narrows the queue below it. */
function Spectrum({ active, filter, onFilter }: { active: Summary[]; filter: Filter; onFilter: (f: Filter) => void }) {
  return (
    <div className="spectrum" role="group" aria-label="Open incidents by severity">
      {SEVERITIES.map((s) => {
        const n = active.filter((r) => r.severity === s).length;
        return (
          <button key={s} className={`band-${s}`} style={{ flexGrow: n }} disabled={!n} aria-pressed={filter.severity === s}
                  onClick={() => onFilter({ ...filter, severity: filter.severity === s ? undefined : s })}>
            <i className={`sev-${s}`} aria-hidden /><b>{n}</b><span>{capital(s)}</span>
          </button>
        );
      })}
    </div>
  );
}

function Queue({ rows, selected, onSelect }: { rows: Summary[]; selected?: string; onSelect: (id: string) => void }) {
  const navigate = useNavigate();
  const pick = (id: string) => {
    // below this width there is no preview beside the queue, so a tap opens the case
    if (window.matchMedia?.("(max-width: 1099px)").matches) navigate(`/incidents/${id}`);
    else onSelect(id);
  };
  const walk = (e: KeyboardEvent<HTMLOListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".pick")];
    const next = all[all.indexOf(e.target as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
    onSelect(next.dataset.id!);
  };
  return (
    <ol className="queue" onKeyDown={walk}>
      {rows.map((r) => (
        <li key={r.id} className={r.id === selected ? "on" : ""}>
          <button className="pick" data-id={r.id} aria-current={r.id === selected || undefined} onClick={() => pick(r.id)}>
            <i className={`mark-sev sev-${r.severity}`} aria-hidden />
            <span className="what"><strong>{r.title}</strong><small><span className="sr-only">{capital(r.severity)} severity. </span>{r.services.join(", ") || "No services named"}</small></span>
            <span className="sure">
              {r.root_category ? <><b>{Math.round(r.confidence * 100)}%</b><small>confidence</small></> : <><b className="none">?</b><small>no cause</small></>}
            </span>
          </button>
          <Link className="go" to={`/incidents/${r.id}`} aria-label={`Open ${r.title}`} title="Open investigation"><ArrowRight size={16} aria-hidden /></Link>
        </li>
      ))}
    </ol>
  );
}

/** The selected case in brief: diagnosis, the lines that support it, and the first thing to do. */
function Dossier({ summary }: { summary: Summary }) {
  const { data, error, reload } = useLoad<Investigation>(`/investigations/${encodeURIComponent(summary.id)}`);
  const report = data?.report;
  const cause = report?.probable_root_cause;
  const lines = report?.supporting_evidence.filter((e) => e.kind === "log").slice(0, 2) ?? [];
  const step = report?.remediation_checklist[0];
  const checks = report?.verification_results.checks ?? [];
  return (
    <section className="dossier" aria-label="Selected incident">
      <header>
        <div className="meta"><Badge value={summary.severity} /><VerificationBadge value={summary.verification} /><span className="muted">{day(summary.created_at)}</span></div>
        <h2><Link to={`/incidents/${summary.id}`}>{summary.title}</Link></h2>
      </header>
      {error && <Problem message={error} retry={reload} />}
      {!error && !report && <Skeleton rows={6} />}
      {report && (
        <>
          <p>{cause?.explanation ?? report.summary}</p>
          {cause && cause.causal_chain.length > 1 && <ol className="chain" aria-label="Propagation">{cause.causal_chain.map((c) => <li key={c}>{c}</li>)}</ol>}
          {lines.length > 0 && (
            <div className="stack tight">
              <h3>Evidence</h3>
              {lines.map((e) => <CodeBlock key={e.evidence_id} title={e.record_id!} to={logLink(summary.id, e.record_id!)} text={e.excerpt} copyLabel="Copy evidence" />)}
            </div>
          )}
          {step && (
            <div>
              <h3>First step, run by hand</h3>
              <p>{step.description}</p>
              <p className="muted">{step.citation.source_path}, lines {step.citation.line_start}–{step.citation.line_end}</p>
            </div>
          )}
        </>
      )}
      <footer>
        <Link className="btn primary" to={`/incidents/${summary.id}`}>Open investigation<ArrowRight size={15} aria-hidden /></Link>
        <Link className="btn" to={`/logs/${summary.id}`}><FileSearch size={15} aria-hidden />Logs</Link>
        {report && <span className="muted">{checks.filter((c) => c.passed).length} of {checks.length} checks passed</span>}
      </footer>
    </section>
  );
}

const COLUMNS = 24, ROWS = 10;

/** Not live monitoring: which services each open investigation names, in queue order. */
function Exposure({ queue, selected, filter, onSelect, onFilter }: {
  queue: Summary[]; selected?: string; filter: Filter; onSelect: (id: string) => void; onFilter: (f: Filter) => void;
}) {
  const columns = queue.slice(0, COLUMNS);
  const counts = new Map<string, number>();
  for (const r of queue) for (const s of r.services) counts.set(s, (counts.get(s) ?? 0) + 1);
  const services = [...counts].sort((a, b) => b[1] - a[1]);
  if (!services.length) return <p className="muted">No open investigation names a service.</p>;
  return (
    <>
      <div className="scroll-x">
        <table className="exposure">
          <thead><tr><th scope="col">Service</th><th scope="col" colSpan={columns.length}>Open incidents, queue order</th><th scope="col">Total</th></tr></thead>
          <tbody>
            {services.slice(0, ROWS).map(([name, total]) => (
              <tr key={name}>
                <th scope="row"><button aria-pressed={filter.service === name} onClick={() => onFilter({ ...filter, service: filter.service === name ? undefined : name })}>{name}</button></th>
                {columns.map((r) => (
                  <td key={r.id} className={r.id === selected ? "on" : ""}>
                    {r.services.includes(name)
                      ? <button className={`cell sev-${r.severity}`} title={r.title} aria-label={`${name} in ${r.title}, ${r.severity}`} onClick={() => onSelect(r.id)} />
                      : <span className="cell" />}
                  </td>
                ))}
                <td className="total">{total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(services.length > ROWS || queue.length > COLUMNS) && (
        <p className="muted">Showing {Math.min(ROWS, services.length)} of {services.length} services and {columns.length} of {queue.length} incidents.</p>
      )}
    </>
  );
}

/** Repeats of the same event are one line with a count. */
function Ledger({ items }: { items: Analytics["recent_activity"] }) {
  const merged: (Analytics["recent_activity"][number] & { times: number })[] = [];
  for (const item of items) {
    const last = merged.at(-1);
    if (last && last.kind === item.kind && last.detail === item.detail) last.times++;
    else merged.push({ ...item, times: 1 });
  }
  return (
    <ol className="ledger">
      {merged.slice(0, 7).map((m, i) => (
        <li key={i}><time>{day(m.at)}</time><span>{m.detail}<small>{capital(m.kind)}{m.times > 1 && `, ${m.times} times`}</small></span></li>
      ))}
    </ol>
  );
}

export default function Overview() {
  const analytics = useLoad<Analytics>("/analytics");
  const incidents = useLoad<Summary[]>("/investigations");
  const [filter, setFilter] = useState<Filter>({});
  const [chosen, setChosen] = useState<string>();
  const failed = analytics.error ?? incidents.error;
  if (failed) return <Problem message={failed} retry={() => { analytics.reload(); incidents.reload(); }} />;
  const a = analytics.data, rows = incidents.data;
  if (!a || !rows) return <Skeleton rows={8} />;
  const active = rows.filter(isOpen);
  const queue = sortIncidents(active, "severity", "descending");
  const shown = queue.filter((r) => (!filter.severity || r.severity === filter.severity) && (!filter.service || r.services.includes(filter.service)));
  const selected = shown.find((r) => r.id === chosen) ?? shown[0];
  const unverified = rows.filter((r) => r.verification !== "verified").length;
  const undetermined = active.filter((r) => !r.root_category).length;
  const noise = a.records.total_records ? Math.round((a.records.noise_records / a.records.total_records) * 100) : 0;
  const urgent = active.filter((r) => r.severity === "critical" || r.severity === "high").length;
  const filtered = [filter.severity && capital(filter.severity), filter.service].filter(Boolean).join(", ");

  return (
    <div className="overview">
      <PageHeader title="Overview" sub={rows.length ? `${active.length} open, ${urgent} of them critical or high` : undefined}>
        <Link to="/incidents?new=1" className="btn primary"><Plus size={16} aria-hidden />New investigation</Link>
      </PageHeader>
      {!rows.length ? (
        <Panel title="Start with a sample incident" note="Synthetic data">
          <figure className="first-run"><Illustration scene="topology" /></figure>
          <Samples />
        </Panel>
      ) : (
        <>
          <Spectrum active={active} filter={filter} onFilter={setFilter} />
          <dl className="vitals" aria-label="Totals">
            <div><dt>Investigations</dt><dd>{number(a.investigations)}</dd></div>
            <div><dt>Cause undetermined</dt><dd>{undetermined}</dd></div>
            <div><dt>Not fully verified</dt><dd>{unverified}</dd></div>
            <div><dt>Records processed</dt><dd>{number(a.records.total_records)}<small>{noise}% noise</small></dd></div>
            <div><dt>Median analysis</dt><dd>{number(a.median_duration_ms)}<small>ms</small></dd></div>
          </dl>

          <div className="triage">
            <section className="triage-queue" aria-label="Priority queue">
              <div className="panel-head">
                <h2>Priority queue</h2>
                {filtered
                  ? <button className="link-btn clear" onClick={() => setFilter({})}><X size={13} aria-hidden />{filtered}: clear filter</button>
                  : <Link to="/incidents">All incidents</Link>}
              </div>
              {shown.length ? <Queue rows={shown} selected={selected?.id} onSelect={setChosen} />
                : <p className="muted none-open">{active.length ? "Nothing open matches this filter." : "Nothing is open."}</p>}
            </section>
            {selected && <Dossier summary={selected} />}
          </div>

          <div className="below">
            <section className="panel">
              <div className="panel-head"><h2>Service exposure</h2></div>
              <Exposure queue={queue} selected={selected?.id} filter={filter} onSelect={setChosen} onFilter={setFilter} />
            </section>
            <section className="panel">
              <div className="panel-head"><h2>Recent activity</h2><Link to="/analytics">Analytics</Link></div>
              <Ledger items={a.recent_activity} />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
