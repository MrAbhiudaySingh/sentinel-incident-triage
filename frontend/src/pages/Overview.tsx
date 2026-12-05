import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import type { Analytics, Summary } from "../api";
import { Bars, Columns } from "../charts";
import { IncidentTable, SEVERITIES, severityTone, sortIncidents } from "../incidents";
import { Badge, day, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad } from "../ui";
import { Samples } from "./Incidents";
import { Illustration } from "../art";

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
    <ul className="activity">
      {[...services].slice(0, 8).map(([name, s]) => (
        <li key={name}>
          <span>{name}</span>
          <span className="meta"><span className="muted">{s.count} open</span><Badge value={s.severity} /></span>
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
  const active = rows.filter((r) => r.workflow === "open" || r.workflow === "investigating");
  const urgent = active.filter((r) => r.severity === "critical" || r.severity === "high").length;
  const unverified = rows.filter((r) => r.verification !== "verified").length;
  const undetermined = active.filter((r) => !r.root_category).length;
  const noise = a.records.total_records ? Math.round((a.records.noise_records / a.records.total_records) * 100) : 0;

  return (
    <>
      <PageHeader title="Overview" sub="What needs attention across your investigations.">
        <Link to="/incidents?new=1" className="btn primary"><Plus size={16} aria-hidden />New investigation</Link>
      </PageHeader>
      {!rows.length ? (
        <Panel title="Start with a sample incident" note="Synthetic data, processed live by the engine">
          <figure className="scene"><Illustration scene="topology" /></figure>
          <Samples />
        </Panel>
      ) : (
        <>
          <dl className="summary" aria-label="Status summary">
            <div className={`lead-cell ${urgent ? "bad" : active.length ? "warn" : "good"}`}>
              <dt>Right now</dt>
              <dd>
                {urgent ? `${urgent} high-priority incident${urgent > 1 ? "s" : ""} open` : active.length ? `${active.length} incident${active.length > 1 ? "s" : ""} open` : "No open incidents"}
                <small>{unverified ? `${unverified} report${unverified > 1 ? "s are" : " is"} not fully verified` : "Every stored report passed verification"}</small>
              </dd>
            </div>
            <div><dt>Cause undetermined</dt><dd>{undetermined}<small>of {active.length} open</small></dd></div>
            <div><dt>Investigations</dt><dd>{number(a.investigations)}</dd></div>
            <div><dt>Records processed</dt><dd>{number(a.records.total_records)}<small>{noise}% classed as noise</small></dd></div>
            <div><dt>Median analysis time</dt><dd>{number(a.median_duration_ms)} ms</dd></div>
          </dl>

          <figure className="scene panel">
            <Illustration scene="topology" />
            <figcaption className="muted">Logs are correlated, matched to your runbooks and verified before a report is shown.</figcaption>
          </figure>

          <Panel title="Priority queue" note={<Link to="/incidents">All incidents</Link>}>
            {active.length ? <IncidentTable rows={active} limit={6} /> : <Empty title="Nothing open" art={<Illustration scene="quiet" decorative />}>Resolved investigations stay in Incidents.</Empty>}
          </Panel>

          <div className="grid three">
            <Panel title="Services in open incidents"><OpenServices active={active} /></Panel>
            <Panel title="Severity, all investigations"><Bars rows={SEVERITIES.map((s) => [s, a.severity[s] ?? 0])} tone={severityTone} /></Panel>
            <Panel title="Investigations per day"><Columns unit="investigations" rows={a.activity_by_day.slice(-14).map((d) => [d.day, d.investigations])} /></Panel>
          </div>

          <Panel title="Recent activity">
            <ul className="activity">
              {a.recent_activity.slice(0, 7).map((item, i) => (
                <li key={i}><span>{item.detail}</span><span className="muted">{item.kind}, {day(item.at)}</span></li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </>
  );
}
