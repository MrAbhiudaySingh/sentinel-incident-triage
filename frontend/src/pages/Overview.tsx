import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import type { Analytics, Summary } from "../api";
import { Bars } from "../charts";
import { Badge, day, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad, VerificationBadge } from "../ui";
import { Samples } from "./Incidents";

export const SEVERITIES = ["critical", "high", "medium", "low"];
export const severityTone = (s: string) => (s === "critical" || s === "high" ? "bad" : s === "medium" ? "warn" : "neutral");

export function IncidentRows({ rows }: { rows: Summary[] }) {
  return (
    <ul className="rows">
      {rows.map((r) => (
        <li key={r.id}>
          <Link to={`/incidents/${r.id}`} className={`row ${severityTone(r.severity)}`}>
            <span className="row-main">
              <strong>{r.title}</strong>
              <span className="muted">{r.dataset} · {day(r.created_at)} · {r.services.slice(0, 3).join(", ") || "no services"}</span>
            </span>
            <span className="row-tags">
              <Badge value={r.severity} />
              <VerificationBadge value={r.verification} />
              <span className="workflow">{r.workflow}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function Overview() {
  const analytics = useLoad<Analytics>("/analytics");
  const incidents = useLoad<Summary[]>("/investigations");
  if (analytics.error) return <Problem message={analytics.error} retry={analytics.reload} />;
  const a = analytics.data, rows = incidents.data;
  if (!a || !rows) return <Skeleton rows={8} />;
  const active = rows.filter((r) => r.workflow === "open" || r.workflow === "investigating");
  const urgent = active.filter((r) => r.severity === "critical" || r.severity === "high").length;
  const unverified = rows.filter((r) => r.verification !== "verified").length;
  const rejected = a.records.total_records ? Math.round((a.records.noise_records / a.records.total_records) * 100) : 0;

  return (
    <>
      <PageHeader title="Overview" sub="What needs attention across your investigations.">
        <Link to="/incidents?new=1" className="btn primary"><Plus size={16} aria-hidden />New investigation</Link>
      </PageHeader>
      {!rows.length ? (
        <Panel title="Start with a sample incident" note="Synthetic data, processed live by the engine">
          <Samples />
        </Panel>
      ) : (
        <>
          <div className="health">
            <div className={`health-lead ${urgent ? "bad" : active.length ? "warn" : "good"}`}>
              <h2>{urgent ? `${urgent} high-priority incident${urgent > 1 ? "s" : ""} open` : active.length ? `${active.length} incident${active.length > 1 ? "s" : ""} open` : "No open incidents"}</h2>
              <p>{unverified ? `${unverified} report${unverified > 1 ? "s are" : " is"} not fully verified.` : "Every stored report passed verification."}</p>
            </div>
            <dl className="stats">
              <div><dt>Investigations</dt><dd>{number(a.investigations)}</dd></div>
              <div><dt>Records processed</dt><dd>{number(a.records.total_records)}</dd></div>
              <div><dt>Filtered as noise</dt><dd>{rejected}%</dd></div>
              <div><dt>Median analysis time</dt><dd>{number(a.median_duration_ms)} ms</dd></div>
            </dl>
          </div>
          <div className="grid two-one">
            <Panel title="Active incidents" note={<Link to="/incidents">All incidents</Link>}>
              {active.length ? <IncidentRows rows={active.slice(0, 6)} /> : <Empty title="Nothing open">Resolved investigations stay in Incidents.</Empty>}
            </Panel>
            <div className="stack">
              <Panel title="Severity"><Bars rows={SEVERITIES.map((s) => [s, a.severity[s] ?? 0])} tone={severityTone} /></Panel>
              <Panel title="Frequently affected services"><Bars verbatim rows={a.services.slice(0, 5).map((s) => [s.name, s.incidents])} /></Panel>
            </div>
          </div>
          <div className="grid two">
            <Panel title="Investigations per day"><Bars rows={a.activity_by_day.slice(-7).map((d) => [d.day, d.investigations])} /></Panel>
            <Panel title="Recent activity">
              <ul className="activity">
                {a.recent_activity.slice(0, 7).map((item, i) => (
                  <li key={i}><span>{item.detail}</span><span className="muted">{item.kind}, {day(item.at)}</span></li>
                ))}
              </ul>
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
