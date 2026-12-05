import { BookOpen, Check, Download, FileSearch, MoreHorizontal, RefreshCw, Trash2, X } from "lucide-react";
import { ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, Evidence, Investigation as Data, Report, Step, TimelineEntry, Workflow } from "../api";
import { Composition, ServiceMap, SignalTrace } from "../charts";
import { CodeBlock, Confirm, Menu, Tabs } from "../kit";
import { Badge, capital, clock, Empty, Meter, number, PageHeader, Problem, Skeleton, useLoad, useToast, VerificationBadge } from "../ui";

export const logLink = (run: string, record: string) => `/logs/${run}?record=${encodeURIComponent(record)}`;
const sourceLink = (documentId: string, from: number, to: number) => `/runbooks/${documentId}?from=${from}&to=${to}`;
const WORKFLOW: [Workflow, string][] = [["open", "Open"], ["investigating", "Investigating"], ["mitigated", "Mitigated"], ["resolved", "Resolved"]];

function EvidenceBlock({ run, item, report }: { run: string; item: Evidence; report: Report }) {
  const citation = report.citations.find((c) => c.citation_id === item.citation_id);
  const to = item.record_id ? logLink(run, item.record_id) : citation && sourceLink(citation.document_id, citation.line_start, citation.line_end);
  return <CodeBlock text={item.excerpt} meta={capital(item.note)} copyLabel="Copy evidence" to={to || undefined}
                    title={to ? (item.kind === "log" ? item.record_id! : `${citation!.source_path}:${citation!.line_start}`) : item.kind} />;
}

const EvidenceList = ({ run, items, report }: { run: string; items: Evidence[]; report: Report }) => (
  <div className="stack tight">{items.map((e) => <EvidenceBlock key={e.evidence_id} run={run} item={e} report={report} />)}</div>
);

/** One time-ordered account: each event, with the cited log line and any stack trace hung where it happened. */
function Sequence({ run, report, onOpen }: { run: string; report: Report; onOpen: (e: TimelineEntry) => void }) {
  const cause = report.probable_root_cause;
  const cited = cause ? report.supporting_evidence.filter((e) => cause.evidence_ids.includes(e.evidence_id)) : report.supporting_evidence;
  const placed = new Set<string>();
  const events = report.timeline.map((e) => {
    const lines = cited.filter((c) => c.record_id && !placed.has(c.evidence_id) && e.record_ids.includes(c.record_id));
    lines.forEach((c) => placed.add(c.evidence_id));
    return { e, lines, trace: report.detected_anomalies.find((a) => a.group_id === e.group_id)?.stack_trace };
  });
  const rest = cited.filter((c) => !placed.has(c.evidence_id));
  return (
    <div className="stack">
      <SignalTrace report={report} onOpen={onOpen} compact />
      <ol className="sequence">
        {events.map(({ e, lines, trace }) => (
          <li key={e.group_id} className={`${e.role} ${lines.length ? "cited" : ""}`}>
            <time className="mono">{clock(e.timestamp)}</time>
            <div>
              <p><b>{e.service}</b> <Link to={logLink(run, e.record_ids[0])}>{e.title}</Link></p>
              <small>{capital(e.role)}, {e.occurrences}×{lines.length > 0 && ", cited as evidence"}</small>
              {lines.map((c) => <EvidenceBlock key={c.evidence_id} run={run} item={c} report={report} />)}
              {trace && <details className="fold"><summary>Stack trace</summary><CodeBlock text={trace} /></details>}
            </div>
          </li>
        ))}
      </ol>
      {rest.length > 0 && <div className="stack tight"><h3>Other cited evidence</h3><EvidenceList run={run} items={rest} report={report} /></div>}
    </div>
  );
}

function Remediation({ run, steps }: { run: string; steps: Step[] }) {
  // ticks are a personal working aid, kept in this browser only
  const key = `sentinel.done.${run}`;
  const [done, setDone] = useState<string[]>(() => JSON.parse(localStorage.getItem(key) ?? "[]"));
  const [source, setSource] = useState<string>();
  const toggle = (id: string) => {
    const next = done.includes(id) ? done.filter((d) => d !== id) : [...done, id];
    setDone(next);
    localStorage.setItem(key, JSON.stringify(next));
  };
  if (!steps.length) return <Empty title="No remediation steps offered" />;
  const ticked = steps.filter((s) => done.includes(s.step_id)).length;
  return (
    <>
      <div className="progress-line">
        <Meter score={ticked / steps.length} label="Steps ticked off" />
        <span className="muted">{ticked} of {steps.length} done</span>
      </div>
      <ol className="steps">
        {steps.map((s, i) => {
          const c = s.citation, ok = c.verification_status === "verified", open = source === s.step_id;
          return (
            <li key={s.step_id} className={done.includes(s.step_id) ? "done" : ""}>
              {s.phase !== steps[i - 1]?.phase && <h3 className="phase">{capital(s.phase)}</h3>}
              <div className="step">
                <input type="checkbox" checked={done.includes(s.step_id)} onChange={() => toggle(s.step_id)} aria-label={`Mark step ${s.order} done`} />
                <div className="stack tight">
                  <p>{s.description}</p>
                  {s.risk === "destructive" && <div><Badge value="critical" label="Destructive, confirm first" /></div>}
                  {c.failure_reason && <p className="reject">{c.failure_reason}</p>}
                  {s.commands.map((command) => <CodeBlock key={command} text={command} copy={ok} copyLabel="Copy command" copyMessage="Copied. Review before running." />)}
                  <button className={`cite ${c.verification_status}`} aria-expanded={open} onClick={() => setSource(open ? undefined : s.step_id)}>
                    <BookOpen size={13} aria-hidden />
                    <span>{c.source_path}, lines {c.line_start}–{c.line_end}</span>
                    <b>{ok ? "Source verified" : "Source rejected"}</b>
                  </button>
                  {open && (
                    <div className="passage">
                      <CodeBlock title={c.section} text={c.passage} start={c.line_start} copyLabel="Copy passage" />
                      <p className="muted mono">sha256 {c.content_sha256.slice(0, 16)}</p>
                      <Link to={sourceLink(c.document_id, c.line_start, c.line_end)}>Open in runbook</Link>
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** What stays in view while reading: how sure, where, whether it checked out, and the case's own state. */
function Context({ data, status }: { data: Data; status: ReactNode }) {
  const r = data.report, cause = r.probable_root_cause, noise = r.noise_statistics;
  const checks = r.verification_results.checks, passed = checks.filter((c) => c.passed).length;
  return (
    <aside className="context" aria-label="Incident context">
      <section>
        <h2>Confidence</h2>
        {cause ? (
          <>
            <p className="score display">{Math.round(r.confidence.score * 100)}<span>%</span><small>{r.confidence.level}</small></p>
            <Meter score={r.confidence.score} label="Confidence" />
            <details><summary>{r.confidence.factors.length} scoring factors</summary><ul className="factors">{r.confidence.factors.map((f) => <li key={f}>{f}</li>)}</ul></details>
          </>
        ) : <p className="muted">Not scored: no cause identified.</p>}
      </section>
      <section><h2>Status</h2>{status}</section>
      <section>
        <h2>Affected services</h2>
        {r.affected_services.length ? (
          <ul className="impacts">
            {r.affected_services.map((s) => (
              <li key={s.name} className={s.impact}>
                <Link to={`/logs/${data.id}?service=${encodeURIComponent(s.name)}`}>{s.name}<small>{capital(s.impact)}, {s.error_events} errors</small></Link>
              </li>
            ))}
          </ul>
        ) : <p className="muted">None logged failures.</p>}
      </section>
      <section>
        <h2>Verification</h2>
        <div><VerificationBadge value={r.verification_results.status} /></div>
        <p className="muted">{passed} of {checks.length} checks passed</p>
        <ul className="verdicts">
          {checks.map((c) => (
            <li key={c.name} className={c.passed ? "good" : "bad"}>
              <details>
                <summary>{c.passed ? <Check size={14} aria-label="Passed" /> : <X size={14} aria-label="Failed" />}{capital(c.name)}</summary>
                <p className="muted">{c.detail}</p>
              </details>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Input</h2>
        <Composition parts={[["Signal", noise.signal_records, "accent"], ["Information", noise.info_records, "neutral"], ["Noise", noise.noise_records, "other"]]} />
        <p className="muted">{number(noise.total_records)} records, all kept. Analysed in {data.metrics.duration_ms} ms by {r.analysis.provider}. {r.analysis.routing_reason}.</p>
        {data.metrics.model_calls.map((c, i) => <p className="muted" key={i}>{c.provider}: {c.ok ? `${c.input_tokens} in, ${c.output_tokens} out tokens, ${c.latency_ms} ms` : `failed (${c.error})`}</p>)}
        <p className="muted">{r.summary}</p>
        <p className="muted">{data.dataset}</p>
      </section>
    </aside>
  );
}

export default function Investigation() {
  const { id = "" } = useParams();
  const { data, error, reload } = useLoad<Data>(`/investigations/${encodeURIComponent(id)}`);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const toast = useToast(), navigate = useNavigate();
  if (error) return <Problem message={error} retry={reload} />;
  if (!data) return <Skeleton rows={10} />;
  const r = data.report, cause = r.probable_root_cause;
  const act = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try { await work(); toast(success, "ok"); reload(); }
    catch (e) { toast((e as Error).message, "error"); }
    setBusy(false);
  };
  const open = (e: TimelineEntry) => navigate(logLink(id, e.record_ids[0]));
  const download = () => api(`/investigations/${id}/report.json`).then((report) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: `${r.incident_id}.json` }).click();
    URL.revokeObjectURL(url);
  }).catch((e: Error) => toast(e.message, "error"));
  const remove = () => api(`/investigations/${id}`, { method: "DELETE" })
    .then(() => { toast("Investigation deleted", "ok"); navigate("/incidents"); }, (e: Error) => { setConfirming(false); toast(e.message, "error"); });
  const byId = (ids: string[]) => r.supporting_evidence.filter((e) => ids.includes(e.evidence_id));
  const first = r.timeline.find((e) => e.timestamp);

  const alternatives = r.alternative_hypotheses.length ? (
    <div className="stack tight">
      {r.alternative_hypotheses.map((h) => (
        <details key={h.statement} className="fold">
          <summary>{h.statement}</summary>
          <p>Less likely because {h.why_less_likely}.</p>
          <EvidenceList run={id} items={byId(h.evidence_ids)} report={r} />
        </details>
      ))}
    </div>
  ) : <p className="muted">No other message evidenced a competing failure.</p>;

  return (
    <div className="case">
      <header className="case-head">
        <PageHeader title={r.incident_title} trail={[["Incidents", "/incidents"]]}
          sub={<div className="meta"><Badge value={r.severity} /><Badge value={r.status} /><span className="mono muted">{r.incident_id}</span>
            {first && <span className="muted">First signal {clock(first.timestamp)} on {first.service}</span>}</div>}>
          <Link className="btn" to={`/logs/${id}`}><FileSearch size={15} aria-hidden />Logs</Link>
          <button className="btn" disabled={busy} onClick={() => act(() => api(`/investigations/${id}/verify`, { method: "POST" }), "Verification re-run")}>
            <RefreshCw size={15} aria-hidden />Re-verify
          </button>
          <Menu label="More actions" items={[
            { label: "Download JSON report", icon: <Download size={15} />, onSelect: download },
            { label: "Delete investigation", icon: <Trash2 size={15} />, danger: true, onSelect: () => setConfirming(true) },
          ]}><MoreHorizontal size={16} aria-hidden /></Menu>
        </PageHeader>
      </header>
      {confirming && <Confirm title="Delete this investigation?" action="Delete permanently" onConfirm={remove} onClose={() => setConfirming(false)}>The report and its logs are removed. This cannot be undone.</Confirm>}

      <div className="workspace">
        <Context data={data} status={
          <fieldset className="stages" disabled={busy}>
            <legend className="sr-only">Status</legend>
            {WORKFLOW.map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="workflow" value={value} checked={data.workflow === value}
                       onChange={() => act(() => api(`/investigations/${id}`, { method: "PATCH", body: { workflow: value } }), "Status saved")} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>} />

        <div className="finding">
          <section id="cause" className="diagnosis">
            <h2>{cause ? "Probable root cause" : "Result: inconclusive"}</h2>
            {cause ? (
              <>
                {cause.statement !== r.incident_title && <p className="statement display">{cause.statement}</p>}
                <p className="statement-body">{cause.explanation}</p>
                <p className="muted">Explained by {cause.explanation_source === "model" ? r.analysis.model : "deterministic rules"}</p>
                {cause.causal_chain.length > 1 && <ol className="chain across" aria-label="Propagation">{cause.causal_chain.map((c) => <li key={c}>{c}</li>)}</ol>}
                <div className="facts">
                  <div><h3>Observed in the logs</h3><ul>{cause.observed_facts.map((f) => <li key={f}>{f}</li>)}</ul></div>
                  <div className="inferred"><h3>Inferred (hypothesis)</h3><ul>{cause.inferences.map((f) => <li key={f}>{f}</li>)}</ul></div>
                </div>
              </>
            ) : <><p className="lead">Review the competing explanations and the missing evidence below.</p><h3>Competing explanations</h3>{alternatives}</>}
            <div className="limits"><h3>Limitations and missing evidence</h3><ul>{r.investigation_limitations.map((l) => <li key={l}>{l}</li>)}</ul></div>
          </section>

          <Tabs label="Investigation detail" tabs={[
            { id: "sequence", label: "Sequence", count: r.timeline.length, content: <Sequence run={id} report={r} onOpen={open} /> },
            { id: "events", label: "Events", count: r.detected_anomalies.length, content: (
              <div className="stack tight">
                {r.detected_anomalies.map((a) => (
                  <details key={a.group_id} className="fold anomaly">
                    <summary><Badge value={a.level} /><b>{a.service}</b><span className="mono msg">{a.sample_message}</span><span className="muted">{a.occurrences}× from {clock(a.first_seen)}</span></summary>
                    <CodeBlock text={a.stack_trace ?? a.sample_message} meta={a.stack_trace ? "Stack trace" : "Sample record"} />
                    <p><Link to={`/logs/${id}?group=${a.group_id}`}>View all {a.occurrences} in logs</Link></p>
                  </details>
                ))}
                {!r.detected_anomalies.length && <p className="muted">No warnings or errors were found.</p>}
              </div>
            ) },
            { id: "services", label: "Services", count: r.affected_services.length, content: (
              <div className="stack">
                <ServiceMap report={r} />
                <ul className="rows">
                  {r.affected_services.map((s) => (
                    <li key={s.name}><Link to={`/logs/${id}?service=${encodeURIComponent(s.name)}`}>
                      <span>{s.name}<small>{s.error_events} error events{s.depends_on.length > 0 && `, references ${s.depends_on.join(", ")}`}</small></span>
                      <Badge value={s.impact === "origin" ? "critical" : s.impact === "degraded" ? "warning" : "info"} label={capital(s.impact)} />
                    </Link></li>
                  ))}
                </ul>
              </div>
            ) },
            ...(cause ? [{ id: "alternatives", label: "Alternatives", count: r.alternative_hypotheses.length, content: alternatives }] : []),
          ]} />
        </div>

        <aside id="remediation" className="remedy" aria-label="Remediation">
          <div className="panel-head"><h2>Next actions</h2><span className="muted">Run by hand</span></div>
          <Remediation key={id} run={id} steps={r.remediation_checklist} />
        </aside>
      </div>
    </div>
  );
}
