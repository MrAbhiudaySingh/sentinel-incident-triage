import { Link } from "react-router-dom";
import type { Analytics as Data } from "../api";
import { Bars } from "../charts";
import { Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad } from "../ui";
import { severityTone } from "./Overview";

const outcomeTone = (v: string) => (v === "verified" ? "good" : v === "unverified" ? "bad" : v === "partially_verified" ? "warn" : "accent");

export default function Analytics() {
  const { data: a, error, reload } = useLoad<Data>("/analytics");
  if (error) return <Problem message={error} retry={reload} />;
  if (!a) return <Skeleton rows={8} />;
  const chart = (title: string, values: Record<string, number>, tone?: (l: string) => string) => (
    <Panel title={title}><Bars rows={Object.entries(values).sort((x, y) => y[1] - x[1])} tone={tone} /></Panel>
  );
  return (
    <>
      <PageHeader title="Analytics" sub="Computed from the investigations stored on this machine." />
      {!a.investigations ? <Panel><Empty title="Nothing to chart yet"><Link to="/incidents">Run an investigation</Link> first.</Empty></Panel> : (
        <div className="grid two">
          {chart("Root cause types", a.root_categories)}
          {chart("Severity", a.severity, severityTone)}
          {chart("Verification results", a.verification, outcomeTone)}
          {chart("Outcome", a.outcome)}
          {chart("Workflow status", a.workflow)}
          <Panel title="Affected services"><Bars verbatim rows={a.services.map((s) => [s.name, s.incidents])} /></Panel>
          <Panel title="Log processing" note={`${number(a.records.total_records)} records`}>
            <Bars rows={[["signal", a.records.signal_records], ["noise", a.records.noise_records],
              ["information", a.records.total_records - a.records.signal_records - a.records.noise_records]]} />
          </Panel>
          <Panel title="Investigations per day"><Bars rows={a.activity_by_day.map((d) => [d.day, d.investigations])} /></Panel>
        </div>
      )}
    </>
  );
}
