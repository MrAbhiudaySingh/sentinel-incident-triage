import { BookOpen, Check, Download, FileSearch, MoreHorizontal, RefreshCw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, dropReturned, Evidence, Investigation as Data, Report, returnedCopy, Step, TimelineEntry, Workflow } from "../api";
import { Composition, ServiceMap, SignalTrace } from "../charts";
import { WORKFLOWS } from "../incidents";
import { CodeBlock, Confirm, Drawer, Menu, Segmented, Tabs } from "../kit";
import { Badge, capital, clock, Empty, Meter, number, PageHeader, Panel, Problem, Skeleton, useLoad, useToast, VerificationBadge } from "../ui";

export const logLink = (run: string, record: string) => `/logs/${run}?record=${encodeURIComponent(record)}`;
const sourceLink = (documentId: string, from: number, to: number) => `/runbooks/${documentId}?from=${from}&to=${to}`;

/** Saved ticks for a run. Browser storage is outside our control, so anything unreadable means none. */
export function readTicks(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function EvidenceList({ run, items, report, limit = 4 }: { run: string; items: Evidence[]; report: Report; limit?: number }) {
  const [all, setAll] = useState(false);
  return (
    <div className="stack tight">
      {(all ? items : items.slice(0, limit)).map((e) => {
        const citation = report.citations.find((c) => c.citation_id === e.citation_id);
        const to = e.record_id ? logLink(run, e.record_id) : citation && sourceLink(citation.document_id, citation.line_start, citation.line_end);
        return (
          <CodeBlock key={e.evidence_id} text={e.excerpt} meta={capital(e.note)} copyLabel="Copy evidence"
                     title={to ? (e.kind === "log" ? e.record_id! : `${citation!.source_path}:${citation!.line_start}`) : e.kind} to={to || undefined} />
        );
      })}
      {items.length > limit && <button className="link-btn" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${items.length} pieces of evidence`}</button>}
    </div>
  );
}

function Remediation({ run, steps }: { run: string; steps: Step[] }) {
  // ticks are a personal working aid, kept in this browser only
  const key = `sentinel.done.${run}`;
  const [done, setDone] = useState(() => readTicks(key));
  const [source, setSource] = useState<Step | null>(null);
  const toggle = (id: string) => {
    const next = done.includes(id) ? done.filter((d) => d !== id) : [...done, id];
    setDone(next);
    localStorage.setItem(key, JSON.stringify(next));
  };
  if (!steps.length)
    return <Empty title="No remediation steps offered" />;
  const ticked = steps.filter((s) => done.includes(s.step_id)).length;
  const cited = source?.citation;
  return (
    <>
      <div className="progress-line">
        <Meter score={ticked / steps.length} label="Steps ticked off" />
        <span className="muted">{ticked} of {steps.length} done</span>
      </div>
      <ol className="steps">
        {steps.map((s, i) => (
          <li key={s.step_id} className={done.includes(s.step_id) ? "done" : ""}>
            {s.phase !== steps[i - 1]?.phase && <h3 className="phase">{capital(s.phase)}</h3>}
            <div className="step">
              <input type="checkbox" checked={done.includes(s.step_id)} onChange={() => toggle(s.step_id)} aria-label={`Mark step ${s.order} done`} />
              <div className="stack tight">
                <p>{s.description}</p>
                {s.risk === "destructive" && <div><Badge value="critical" label="Destructive, confirm first" /></div>}
                {s.citation.failure_reason && <p className="reject">{s.citation.failure_reason}</p>}
                {s.commands.map((c) => (
                  <CodeBlock key={c} text={c} copy={s.citation.verification_status === "verified"} copyLabel="Copy command" copyMessage="Copied. Review before running." />
                ))}
                <button className={`cite ${s.citation.verification_status}`} onClick={() => setSource(s)} aria-haspopup="dialog">
                  <BookOpen size={13} aria-hidden />
                  <span>{s.citation.source_path}, lines {s.citation.line_start}–{s.citation.line_end}</span>
                  <b>{s.citation.verification_status === "verified" ? "Source verified" : "Source rejected"}</b>
                </button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {cited && (
        <Drawer title="Runbook passage" onClose={() => setSource(null)}
                footer={<Link className="btn primary" to={sourceLink(cited.document_id, cited.line_start, cited.line_end)}>Open in runbook</Link>}>
          <p>{source.description}</p>
          <div className="meta"><Badge value={cited.verification_status} label={cited.verification_status === "verified" ? "Source verified" : "Source rejected"} /><span className="muted">{cited.section}</span></div>
          {cited.failure_reason && <p className="reject">{cited.failure_reason}</p>}
          <CodeBlock title={cited.source_path} meta={`lines ${cited.line_start}–${cited.line_end}`} text={cited.passage} start={cited.line_start} copyLabel="Copy passage" />
          <p className="muted mono">sha256 {cited.content_sha256.slice(0, 16)}</p>
        </Drawer>
      )}
    </>
  );
}

/** Identity and verdict: what happened, how bad, where, how sure, and whether it checked out. */
function CaseHeader({ data, actions, status }: { data: Data; actions: React.ReactNode; status: React.ReactNode }) {
  const r = data.report, cause = r.probable_root_cause;
  const checks = r.verification_results.checks, passed = checks.filter((c) => c.passed).length;
  const first = r.timeline.find((e) => e.timestamp);
  return (
    <section className="deck case">
      <PageHeader title={r.incident_title} trail={[["Incidents", "/incidents"]]}
        sub={<div className="meta"><Badge value={r.severity} /><Badge value={r.status} /><VerificationBadge value={r.verification_results.status} /><span className="mono muted">{r.incident_id}</span></div>}>
        {actions}
      </PageHeader>
      <p className="case-summary">{r.summary}</p>
      <dl className="case-facts" aria-label="Incident summary">
        <div>
          <dt>Confidence</dt>
          <dd>{cause ? <><span className="display figure">{Math.round(r.confidence.score * 100)}%</span> {r.confidence.level}<Meter score={r.confidence.score} label="Confidence" /></> : "Not scored"}</dd>
        </div>
        <div><dt>Origin service</dt><dd>{cause?.service ?? "Undetermined"}</dd></div>
        <div className="wide"><dt>Affected services</dt><dd className="tags">{r.affected_services.length ? r.affected_services.map((s) => <span key={s.name} className={s.impact}>{s.name}</span>) : "None logged failures"}</dd></div>
        <div><dt>First signal</dt><dd className="mono">{first ? clock(first.timestamp) : "No timestamp"}<small>{first?.service}</small></dd></div>
        <div><dt>Checks passed</dt><dd><span className="display figure">{passed}</span> of {checks.length}</dd></div>
      </dl>
      <div className="case-foot">{status}<span className="muted">{data.dataset}</span></div>
    </section>
  );
}

export default function Investigation() {
  const { id = "" } = useParams();
  const { data: stored, error, reload } = useLoad<Data>(`/investigations/${encodeURIComponent(id)}`);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const toast = useToast(), navigate = useNavigate();
  const copy = error ? returnedCopy(id) : undefined;
  const data = stored ?? copy;
  if (error && !copy) return <Problem message={error} retry={reload} />;
  if (!data) return <Skeleton rows={10} />;
  const r = data.report, cause = r.probable_root_cause, noise = r.noise_statistics;
  const act = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try { await work(); toast(success, "ok"); reload(); }
    catch (e) { toast((e as Error).message, "error"); }
    setBusy(false);
  };
  const open = (e: TimelineEntry) => navigate(logLink(id, e.record_ids[0]));
  const download = () => (copy ? Promise.resolve(r) : api(`/investigations/${id}/report.json`)).then((report) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: `${r.incident_id}.json` }).click();
    URL.revokeObjectURL(url);
  }).catch((e: Error) => toast(e.message, "error"));
  const remove = () => api(`/investigations/${id}`, { method: "DELETE" })
    .then(() => { dropReturned(id); toast("Investigation deleted", "ok"); navigate("/incidents"); }, (e: Error) => { setConfirming(false); toast(e.message, "error"); });
  const byId = (ids: string[]) => r.supporting_evidence.filter((e) => ids.includes(e.evidence_id));
  const evidence = cause ? byId(cause.evidence_ids) : r.supporting_evidence;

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
    <>
      {copy && <Problem message="The stored result could not be loaded. This is the copy returned when the analysis ran, so keep this page open: reloading it loses the copy. Logs, runbook sources, status changes and re-verification need the stored result." retry={reload} />}
      <CaseHeader data={data}
        status={<div className="scroll-x"><Segmented label="Status" options={WORKFLOWS.map((w): [Workflow, string] => [w, capital(w)])} value={data.workflow} disabled={busy || !!copy}
          onChange={(workflow) => act(() => api(`/investigations/${id}`, { method: "PATCH", body: { workflow } }), "Status saved")} /></div>}
        actions={<>
          <Link className="btn" to={`/logs/${id}`}><FileSearch size={15} aria-hidden />Logs</Link>
          <button className="btn" disabled={busy || !!copy} onClick={() => act(() => api(`/investigations/${id}/verify`, { method: "POST" }), "Verification re-run")}>
            <RefreshCw size={15} aria-hidden />Re-verify
          </button>
          <Menu label="More actions" items={[
            { label: "Download JSON report", icon: <Download size={15} />, onSelect: download },
            { label: "Delete investigation", icon: <Trash2 size={15} />, danger: true, disabled: !!copy, onSelect: () => setConfirming(true) },
          ]}><MoreHorizontal size={16} aria-hidden /></Menu>
        </>} />
      {confirming && <Confirm title="Delete this investigation?" action="Delete permanently" onConfirm={remove} onClose={() => setConfirming(false)}>The report and its logs are removed. This cannot be undone.</Confirm>}

      <div className="workspace">
        <div className="stack finding">
          <Panel id="cause" title={cause ? "Probable root cause" : "Result: inconclusive"} className="verdict"
                 note={cause && `Explained by ${cause.explanation_source === "model" ? r.analysis.model : "deterministic rules"}`}>
            {cause ? (
              <div className="stack">
                <div><p className="display statement">{cause.statement}</p><p className="lead">{cause.explanation}</p></div>
                {cause.causal_chain.length > 1 && (
                  <div><h3>Propagation</h3><ol className="timeline">{cause.causal_chain.map((c, i) => <li key={c} className={i ? "" : "first"}>{c}</li>)}</ol></div>
                )}
                <div className="facts">
                  <div className="observed"><h3>Observed in the logs</h3><ul>{cause.observed_facts.map((f) => <li key={f}>{f}</li>)}</ul></div>
                  <div className="inferred"><h3>Inferred (hypothesis)</h3><ul>{cause.inferences.map((f) => <li key={f}>{f}</li>)}</ul></div>
                </div>
                <details className="fold"><summary>How confidence was scored: {r.confidence.factors.length} factors</summary><ul className="factors">{r.confidence.factors.map((f) => <li key={f}>{f}</li>)}</ul></details>
              </div>
            ) : <><p className="lead">Review the competing explanations and the missing evidence below.</p><h3>Competing explanations</h3>{alternatives}</>}
          </Panel>

          <Panel id="evidence" title="Supporting evidence" note={`${evidence.length} cited`}>
            {evidence.length ? <EvidenceList run={id} items={evidence} report={r} />
              : <p className="muted">No log line directly evidenced a known failure.</p>}
          </Panel>

          <Panel title="Limitations and missing evidence">
            <ul className="limits">{r.investigation_limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          </Panel>
        </div>

        <aside className="stack rail">
          <Panel id="remediation" title="Next actions" note="Run by hand">
            <Remediation key={id} run={id} steps={r.remediation_checklist} />
          </Panel>
        </aside>
      </div>

      <section className="panel">
        <Tabs label="Investigation detail" tabs={[
          { id: "timeline", label: "Timeline", count: r.timeline.length, content: (
            <div className="stack">
              <SignalTrace report={r} onOpen={open} />
              <ol className="timeline events">
                {r.timeline.map((e) => (
                  <li key={e.group_id} className={e.role === "initiating" ? "first" : ""}>
                    <time className="mono">{clock(e.timestamp)}</time>
                    <span><b>{e.service}</b> <Link to={logLink(id, e.record_ids[0])}>{e.title}</Link></span>
                    <small>{capital(e.role)}, {e.occurrences}×</small>
                  </li>
                ))}
              </ol>
            </div>
          ) },
          { id: "services", label: "Services", count: r.affected_services.length, content: (
            <div className="grid two">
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
          { id: "events", label: "Critical events", count: r.detected_anomalies.length, content: (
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
          ...(cause ? [{ id: "alternatives", label: "Alternatives", count: r.alternative_hypotheses.length, content: alternatives }] : []),
          { id: "verification", label: "Verification", content: (
            <>
              <p><VerificationBadge value={r.verification_results.status} /></p>
              <ul className="checks">
                {r.verification_results.checks.map((c) => (
                  <li key={c.name} className={c.passed ? "good" : "bad"}>
                    {c.passed ? <Check size={16} role="img" aria-label="Passed" /> : <X size={16} role="img" aria-label="Failed" />}
                    <strong>{capital(c.name)}</strong><span>{c.detail}</span>
                  </li>
                ))}
              </ul>
            </>
          ) },
          { id: "analysis", label: "Analysis", content: (
            <div className="grid two">
              <Composition parts={[["Signal", noise.signal_records, "accent"], ["Information", noise.info_records, "neutral"], ["Noise", noise.noise_records, "other"]]} />
              <div className="stack tight">
                <p>{number(noise.signal_records)} of {number(noise.total_records)} records carry signal; all are kept.</p>
                <p className="muted">Analysed in {data.metrics.duration_ms} ms by {r.analysis.provider}. {r.analysis.routing_reason}.</p>
                {data.metrics.model_calls.map((c, i) => <p className="muted" key={i}>{c.provider}: {c.ok ? `${c.input_tokens} in, ${c.output_tokens} out tokens, ${c.latency_ms} ms` : `failed (${c.error})`}</p>)}
              </div>
            </div>
          ) },
        ]} />
      </section>
    </>
  );
}
