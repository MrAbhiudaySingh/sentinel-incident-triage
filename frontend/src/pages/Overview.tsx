import { ArrowRight, FileSearch, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import type { Analytics, Summary } from "../api";
import { Illustration } from "../art";
import { Columns } from "../charts";
import { SEVERITIES, severityTone, sortIncidents } from "../incidents";
import { isOpen } from "../shell";
import { Badge, capital, causeName, Confidence, day, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad, VerificationBadge } from "../ui";
import { Samples } from "./Incidents";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The current situation: how bad, what leads the queue, and how the open work splits by severity. */
function Situation({ active, unverified }: { active: Summary[]; unverified: number }) {
  const queue = sortIncidents(active, "severity", "descending"), lead = queue[0];
  const urgent = active.filter((r) => r.severity === "critical" || r.severity === "high").length;
  return (
    <section className="deck situation" aria-label="Current situation">
      <div className="situation-main">
        <p className="display headline">
          {urgent ? `${plural(urgent, "high-priority incident")} open` : active.length ? `${plural(active.length, "incident")} open` : "No open incidents"}
        </p>
        <p className="muted">{unverified ? `${plural(unverified, "report")} not fully verified` : "Every stored report passed verification"}</p>
        {lead && (
          <article className="lead-incident">
            <div className="meta"><Badge value={lead.severity} /><VerificationBadge value={lead.verification} /><span className="muted">{day(lead.created_at)}</span></div>
            <h2><Link to={`/incidents/${lead.id}`}>{lead.title}</Link></h2>
            <dl className="inline-facts">
              <div><dt>Probable cause</dt><dd>{lead.root_category ? causeName(lead.root_category) : "Undetermined"}</dd></div>
              {lead.root_category && <div><dt>Confidence</dt><dd><Confidence score={lead.confidence} /></dd></div>}
              <div><dt>Services</dt><dd className="tags">{lead.services.map((s) => <span key={s}>{s}</span>)}</dd></div>
            </dl>
            <div className="actions">
              <Link className="btn primary" to={`/incidents/${lead.id}`}>Open investigation<ArrowRight size={15} aria-hidden /></Link>
              <Link className="btn" to={`/logs/${lead.id}`}><FileSearch size={15} aria-hidden />Logs</Link>
            </div>
          </article>
        )}
      </div>
      <div className="situation-side">
        <h2>Open by severity</h2>
        <ul className="severity-ladder">
          {SEVERITIES.map((s) => {
            const n = active.filter((r) => r.severity === s).length;
            return (
              <li key={s}>
                <Link to={`/incidents?severity=${s}`}>
                  <span>{capital(s)}</span>
                  <span className="bar-track"><span className={`bar ${severityTone(s)}`} style={{ width: `${active.length ? (n / active.length) * 100 : 0}%` }} /></span>
                  <b className="display">{n}</b>
                </Link>
              </li>
            );
          })}
        </ul>
        <Illustration scene="topology" decorative />
      </div>
    </section>
  );
}

/** Not live monitoring: only the services that open investigations name, with their worst severity. */
function OpenServices({ active }: { active: Summary[] }) {
  const services = new Map<string, { severity: string; count: number }>();
  for (const r of sortIncidents(active, "severity", "descending"))
    for (const name of r.services) {
      const seen = services.get(name);
      if (seen) seen.count++;
      else services.set(name, { severity: r.severity, count: 1 });
    }
  if (!services.size) return <p className="muted">No open investigation names a service.</p>;
  return (
    <ul className="rows services">
      {[...services].sort((a, b) => b[1].count - a[1].count).slice(0, 8).map(([name, s]) => (
        <li key={name}>
          <Link to={`/incidents?service=${encodeURIComponent(name)}`}>
            <span>{name}<small>{plural(s.count, "open incident")}</small></span>
            <Badge value={s.severity} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function Overview() {
  const analytics = useLoad<Analytics>("/analytics");
  const incidents = useLoad<Summary[]>("/investigations");
  const failed = analytics.error ?? incidents.error;
  if (failed) return <Problem message={failed} retry={() => { analytics.reload(); incidents.reload(); }} />;
  const a = analytics.data, rows = incidents.data;
  if (!a || !rows) return <Skeleton rows={8} />;
  const active = rows.filter(isOpen);
  const queue = sortIncidents(active, "severity", "descending").slice(1, 7);
  const unverified = rows.filter((r) => r.verification !== "verified").length;
  const undetermined = active.filter((r) => !r.root_category).length;
  const noise = a.records.total_records ? Math.round((a.records.noise_records / a.records.total_records) * 100) : 0;

  return (
    <>
      <PageHeader title="Overview">
        <Link to="/incidents?new=1" className="btn primary"><Plus size={16} aria-hidden />New investigation</Link>
      </PageHeader>
      {!rows.length ? (
        <Panel title="Start with a sample incident" note="Synthetic data">
          <figure className="first-run"><Illustration scene="topology" /></figure>
          <Samples />
        </Panel>
      ) : (
        <>
          <Situation active={active} unverified={unverified} />

          <dl className="band" aria-label="Totals">
            <div><dt>Investigations</dt><dd>{number(a.investigations)}<small>{active.length} open</small></dd></div>
            <div><dt>Cause undetermined</dt><dd>{undetermined}<small>of {active.length} open</small></dd></div>
            <div className="wide">
              <dt>Records processed</dt>
              <dd>{number(a.records.total_records)}<small>{noise}% classed as noise</small></dd>
              <span className="split" aria-hidden><i style={{ flexGrow: a.records.signal_records }} /><i style={{ flexGrow: a.records.total_records - a.records.signal_records }} /></span>
            </div>
            <div><dt>Median analysis</dt><dd>{number(a.median_duration_ms)} ms<small>per investigation</small></dd></div>
          </dl>

          <div className="grid two-one">
            <Panel title="Next in the queue" note={<Link to="/incidents">All incidents</Link>}>
              {queue.length ? (
                <ul className="rows queue">
                  {queue.map((r) => (
                    <li key={r.id}>
                      <Link to={`/incidents/${r.id}`}>
                        <Badge value={r.severity} />
                        <span>{r.title}<small>{r.services.slice(0, 3).join(", ") || "no services"}</small></span>
                        <em>{r.root_category ? <Confidence score={r.confidence} /> : <span className="muted">Undetermined</span>}<small>{day(r.created_at)}</small></em>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <Empty title="Nothing else is open" art={<Illustration scene="quiet" decorative />} />}
            </Panel>
            <Panel title="Services in open incidents"><OpenServices active={active} /></Panel>
          </div>

          <div className="grid two-one">
            <Panel title="Investigations per day" note="Last 14 days">
              <Columns unit="investigations" rows={a.activity_by_day.slice(-14).map((d) => [d.day, d.investigations])} />
            </Panel>
            <Panel title="Recent activity">
              <ol className="timeline">
                {a.recent_activity.slice(0, 6).map((item, i) => (
                  <li key={i}><time>{day(item.at)}</time><span>{item.detail}</span><small>{capital(item.kind)}</small></li>
                ))}
              </ol>
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
