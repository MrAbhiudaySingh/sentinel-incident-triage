import { Link } from "react-router-dom";
import type { Analytics as Data } from "../api";
import { Bars, Columns, Composition } from "../charts";
import { severityTone } from "../incidents";
import { causeName, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad } from "../ui";
import { Illustration } from "../art";

const outcomeTone = (v: string) => (v === "verified" ? "good" : v === "unverified" ? "bad" : v === "partially_verified" ? "warn" : "accent");

export default function Analytics() {
  const { data: a, error, reload } = useLoad<Data>("/analytics");
  if (error) return <Problem message={error} retry={reload} />;
  if (!a) return <Skeleton rows={8} />;
  const chart = (title: string, values: Record<string, number>, tone?: (l: string) => string) => (
    <Panel title={title} note="Investigations"><Bars rows={Object.entries(values).sort((x, y) => y[1] - x[1])} tone={tone} /></Panel>
  );
  const { total_records: total, noise_records: noise, signal_records: signal } = a.records;
  return (
    <>
      <PageHeader title="Analytics" sub={`Computed from the ${number(a.investigations)} investigations stored on this machine.`} />
      {!a.investigations ? <Panel><Empty title="Nothing to chart yet" art={<Illustration scene="quiet" decorative />}><Link to="/incidents">Run an investigation</Link> first.</Empty></Panel> : (
        <>
          <div className="grid two-one">
            <Panel title="Investigations per day" note="Days with activity, last 30">
              <Columns unit="investigations" rows={a.activity_by_day.map((d) => [d.day, d.investigations])} />
            </Panel>
            <Panel title="Log processing" note={`${number(total)} records`}>
              <Composition parts={[["Signal", signal, "accent"], ["Information", total - signal - noise, "neutral"], ["Noise", noise, "other"]]} />
            </Panel>
          </div>
          <div className="grid two">
            <Panel title="Root cause types" note="Investigations"><Bars verbatim rows={Object.entries(a.root_categories).sort((x, y) => y[1] - x[1]).map(([name, n]) => [causeName(name), n])} /></Panel>
            <Panel title="Affected services" note="Incidents naming the service"><Bars verbatim rows={a.services.map((s) => [s.name, s.incidents])} /></Panel>
          </div>
          <div className="grid two">
            {chart("Severity", a.severity, severityTone)}
            {chart("Verification results", a.verification, outcomeTone)}
            {chart("Outcome", a.outcome)}
            {chart("Workflow status", a.workflow)}
          </div>
        </>
      )}
    </>
  );
}
