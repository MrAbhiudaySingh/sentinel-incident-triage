import { Link } from "react-router-dom";
import type { Analytics as Data, Summary } from "../api";
import { Illustration } from "../art";
import { Bars, Columns, Composition } from "../charts";
import { severityTone, SEVERITIES, sortIncidents } from "../incidents";
import { isOpen } from "../shell";
import { Badge, capital, causeName, day, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad } from "../ui";

type Fill = "accent" | "neutral" | "other" | "bad" | "warn" | "good";

/** Counts in the order that matters to a reader, dropping the states nothing is in. */
const parts = (values: Record<string, number>, order: [string, Fill][]): [string, number, Fill][] =>
  order.filter(([key]) => values[key]).map(([key, fill]) => [capital(key), values[key], fill]);

function ServicePatterns({ rows }: { rows: Summary[] }) {
  const services = new Map<string, Summary[]>();
  rows.forEach((r) => r.services.forEach((name) => services.set(name, [...(services.get(name) ?? []), r])));
  const list = [...services].sort((a, b) => b[1].length - a[1].length).slice(0, 10);
  const peak = list[0]?.[1].length ?? 1;
  if (!list.length) return <p className="muted">No investigation names a service.</p>;
  return (
    <div className="scroll-x">
      <table className="plain">
        <thead><tr><th>Service</th><th>Incidents</th><th>Open</th><th>Worst severity</th></tr></thead>
        <tbody>
          {list.map(([name, found]) => (
            <tr key={name}>
              <th scope="row"><Link to={`/incidents?service=${encodeURIComponent(name)}`}>{name}</Link></th>
              <td><span className="inbar"><span className="bar-track"><span className="bar accent" style={{ width: `${(found.length / peak) * 100}%` }} /></span>{found.length}</span></td>
              <td>{found.filter(isOpen).length}</td>
              <td><Badge value={sortIncidents(found, "severity", "descending")[0].severity} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Analytics() {
  const analytics = useLoad<Data>("/analytics");
  const incidents = useLoad<Summary[]>("/investigations");
  const failed = analytics.error ?? incidents.error;
  if (failed) return <Problem message={failed} retry={() => { analytics.reload(); incidents.reload(); }} />;
  const a = analytics.data, rows = incidents.data;
  if (!a || !rows) return <Skeleton rows={8} />;
  const { total_records: total, noise_records: noise, signal_records: signal } = a.records;
  const timed = [...rows].sort((x, y) => x.created_at.localeCompare(y.created_at)).slice(-30);
  const identified = rows.filter((r) => r.root_category).length;
  return (
    <>
      <PageHeader title="Analytics" />
      {!a.investigations ? <Panel><Empty title="Nothing to chart yet" art={<Illustration scene="quiet" decorative />}><Link to="/incidents">Run an investigation</Link></Empty></Panel> : (
        <>
          <dl className="band" aria-label="Totals">
            <div><dt>Investigations</dt><dd>{number(a.investigations)}<small>{rows.filter(isOpen).length} open</small></dd></div>
            <div><dt>Cause identified</dt><dd>{identified}<small>{rows.length - identified} inconclusive or undetermined</small></dd></div>
            <div><dt>Resolved</dt><dd>{a.workflow.resolved ?? 0}<small>{a.workflow.mitigated ?? 0} mitigated</small></dd></div>
            <div><dt>Median analysis</dt><dd>{number(a.median_duration_ms)} ms<small>per investigation</small></dd></div>
            <div><dt>Runbooks indexed</dt><dd>{number(a.runbooks)}</dd></div>
          </dl>
          <div className="grid two-one">
            <Panel title="Incident trend" note="Last 30 days">
              <Columns unit="investigations" rows={a.activity_by_day.map((d) => [d.day, d.investigations])} />
            </Panel>
            <Panel title="Severity distribution">
              <Composition parts={parts(a.severity, [["critical", "bad"], ["high", "bad"], ["medium", "warn"], ["low", "neutral"]])} />
            </Panel>
          </div>
          <div className="grid two-one">
            <Panel title="Patterns by service" note="Top ten"><ServicePatterns rows={rows} /></Panel>
            <Panel title="Root cause types" note="Investigations">
              <Bars verbatim rows={Object.entries(a.root_categories).sort((x, y) => y[1] - x[1]).map(([name, n]) => [causeName(name), n])} />
            </Panel>
          </div>
          <div className="grid three">
            <Panel title="Resolution"><Composition parts={parts(a.workflow, [["open", "bad"], ["investigating", "warn"], ["mitigated", "accent"], ["resolved", "good"]])} /></Panel>
            <Panel title="Investigation outcomes"><Composition parts={parts(a.outcome, [["root_cause_identified", "accent"], ["inconclusive", "warn"]])} /></Panel>
            <Panel title="Verification results"><Composition parts={parts(a.verification, [["verified", "good"], ["partially_verified", "warn"], ["unverified", "bad"]])} /></Panel>
          </div>
          <div className="grid two-one">
            <Panel title="Analysis time" note={`Last ${timed.length} investigations, oldest first`}>
              <Columns unit="ms" caption="Milliseconds per investigation" rows={timed.map((r) => [day(r.created_at), r.duration_ms])} />
            </Panel>
            <Panel title="Log processing" note={`${number(total)} records`}>
              <Composition parts={[["Signal", signal, "accent"], ["Information", total - signal - noise, "neutral"], ["Noise", noise, "other"]]} />
            </Panel>
          </div>
          <Panel title="Open work by severity">
            <Bars rows={SEVERITIES.map((s) => [s, rows.filter((r) => isOpen(r) && r.severity === s).length])} tone={severityTone} />
          </Panel>
        </>
      )}
    </>
  );
}
