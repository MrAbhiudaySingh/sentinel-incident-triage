import { BookOpen, Check, Copy, Download, FileSearch, RefreshCw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, Evidence, Investigation as Data, Report, Step, TimelineEntry, Workflow } from "../api";
import { ServiceMap, SignalTrace } from "../charts";
import { Badge, capital, clock, Empty, Meter, number, PageHeader, Panel, Problem, Skeleton, useLoad, useToast, VerificationBadge } from "../ui";

export const logLink = (run: string, record: string) => `/logs/${run}?record=${encodeURIComponent(record)}`;
const sourceLink = (documentId: string, from: number, to: number) => `/runbooks/${documentId}?from=${from}&to=${to}`;

function EvidenceList({ run, items, report }: { run: string; items: Evidence[]; report: Report }) {
  return (
    <ul className="evidence">
      {items.map((e) => {
        const citation = report.citations.find((c) => c.citation_id === e.citation_id);
        const to = e.record_id ? logLink(run, e.record_id) : citation && sourceLink(citation.document_id, citation.line_start, citation.line_end);
        return (
          <li key={e.evidence_id}>
            <div className="evidence-head">
              <span className="muted">{capital(e.note)}</span>
              {to && <Link to={to}>{e.kind === "log" ? e.record_id : `${citation!.source_path}:${citation!.line_start}`}</Link>}
            </div>
            <code>{e.excerpt}</code>
          </li>
        );
      })}
    </ul>
  );
}

function Remediation({ run, steps }: { run: string; steps: Step[] }) {
  // ticks are a personal working aid, kept in this browser only
  const key = `sentinel.done.${run}`;
  const [done, setDone] = useState<string[]>(() => JSON.parse(localStorage.getItem(key) ?? "[]"));
  const toast = useToast();
  const toggle = (id: string) => {
    const next = done.includes(id) ? done.filter((d) => d !== id) : [...done, id];
    setDone(next);
    localStorage.setItem(key, JSON.stringify(next));
  };
  if (!steps.length)
    return <Empty title="No remediation steps offered">SENTINEL only lists steps it can quote from an applicable runbook. Add a runbook for this failure and run the investigation again.</Empty>;
  const ticked = steps.filter((s) => done.includes(s.step_id)).length;
  return (
    <>
      <div className="progress-line">
        <Meter score={ticked / steps.length} label="Steps ticked off" />
        <span className="muted">{ticked} of {steps.length} done</span>
      </div>
      <ol className="steps">
        {steps.map((s) => (
          <li key={s.step_id} className={done.includes(s.step_id) ? "done" : ""}>
            <input type="checkbox" checked={done.includes(s.step_id)} onChange={() => toggle(s.step_id)} aria-label={`Mark step ${s.order} done`} />
            <div>
              <div className="step-tags">
                <span className="phase">{s.order}. {capital(s.phase)}</span>
                <Badge value={s.citation.verification_status} label={s.citation.verification_status === "verified" ? "Source verified" : "Source rejected"} />
                {s.risk === "destructive" && <Badge value="critical" label="Destructive, confirm first" />}
              </div>
              <p>{s.description}</p>
              {s.citation.failure_reason && <p className="reject">{s.citation.failure_reason}</p>}
              {s.commands.map((c) => (
                <div className="command" key={c}>
                  <code>{c}</code>
                  <button aria-label="Copy command" title="Copy. Review before running." disabled={s.citation.verification_status !== "verified"}
                          onClick={() => navigator.clipboard.writeText(c).then(() => toast("Copied. Review before running.", "ok"), () => toast("Copy was blocked by the browser.", "error"))}>
                    <Copy size={14} />
                  </button>
                </div>
              ))}
              <details>
                <summary><BookOpen size={13} aria-hidden />{s.citation.source_path}, lines {s.citation.line_start}–{s.citation.line_end}</summary>
                <p className="muted">{s.citation.section}</p>
                <pre>{s.citation.passage}</pre>
                <Link to={sourceLink(s.citation.document_id, s.citation.line_start, s.citation.line_end)}>Open in runbook</Link>
              </details>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

/** The answers an on-call engineer needs first, in one band. */
function Summary({ data }: { data: Data }) {
  const r = data.report, cause = r.probable_root_cause;
  const checks = r.verification_results.checks, passed = checks.filter((c) => c.passed).length;
  const first = r.timeline.find((e) => e.timestamp);
  return (
    <dl className="summary" aria-label="Incident summary">
      <div><dt>Severity</dt><dd><Badge value={r.severity} /></dd></div>
      <div>
        <dt>Confidence</dt>
        <dd>
          {cause ? <>{Math.round(r.confidence.score * 100)}% {r.confidence.level}<Meter score={r.confidence.score} label="Confidence" /></> : "Not scored"}
        </dd>
      </div>
      <div><dt>Verification</dt><dd><VerificationBadge value={r.verification_results.status} /><small>{passed} of {checks.length} checks passed</small></dd></div>
      <div><dt>Origin service</dt><dd>{cause?.service ?? "Undetermined"}</dd></div>
      <div><dt>Affected services</dt><dd>{r.affected_services.length}<small>{r.affected_services.map((s) => s.name).join(", ") || "none logged failures"}</small></dd></div>
      <div><dt>First signal</dt><dd>{first ? clock(first.timestamp) : "No timestamp"}<small>{first?.service}</small></dd></div>
    </dl>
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
  const r = data.report, cause = r.probable_root_cause, noise = r.noise_statistics;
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
  const byId = (ids: string[]) => r.supporting_evidence.filter((e) => ids.includes(e.evidence_id));
  const evidence = cause ? byId(cause.evidence_ids) : r.supporting_evidence;
  const sections = [["cause", "Root cause"], ["evidence", "Evidence"], ["remediation", "Next actions"], ["timeline", "Timeline"],
    ["services", "Services"], ["events", "Critical events"], ["verification", "Verification"]];

  return (
    <>
      <PageHeader title={r.incident_title} trail={[["Incidents", "/incidents"]]}
        sub={<div className="meta"><Badge value={r.status} /><span className="muted">{data.dataset} · {r.incident_id}</span></div>}>
        <label className="inline">Status
          <select value={data.workflow} disabled={busy}
                  onChange={(e) => act(() => api(`/investigations/${id}`, { method: "PATCH", body: { workflow: e.target.value as Workflow } }), "Status saved")}>
            {["open", "investigating", "mitigated", "resolved"].map((w) => <option key={w} value={w}>{capital(w)}</option>)}
          </select>
        </label>
        <Link className="btn" to={`/logs/${id}`}><FileSearch size={15} aria-hidden />Logs</Link>
        <button className="btn" onClick={download}><Download size={15} aria-hidden />JSON report</button>
        <button className="btn" disabled={busy} onClick={() => act(() => api(`/investigations/${id}/verify`, { method: "POST" }), "Verification re-run")}>
          <RefreshCw size={15} aria-hidden />Re-verify
        </button>
        {confirming ? (
          <>
            <button className="btn danger" onClick={() => api(`/investigations/${id}`, { method: "DELETE" }).then(() => { toast("Investigation deleted", "ok"); navigate("/incidents"); }, (e: Error) => toast(e.message, "error"))}>Delete permanently</button>
            <button className="btn" onClick={() => setConfirming(false)}>Keep</button>
          </>
        ) : <button className="btn icon" aria-label="Delete investigation" title="Delete investigation" onClick={() => setConfirming(true)}><Trash2 size={15} /></button>}
      </PageHeader>

      <Summary data={data} />

      <nav className="jump" aria-label="Sections">
        {sections.map(([anchor, text]) => <a key={anchor} href={`#${anchor}`}>{text}</a>)}
      </nav>

      <div className="workspace">
        <div className="stack finding">
          <Panel id="cause" title={cause ? "Probable root cause" : "Result: inconclusive"} className="verdict"
                 note={cause && `Explained by ${cause.explanation_source === "model" ? r.analysis.model : "deterministic rules"}`}>
            {cause ? (
              <>
                <h3>{cause.statement}</h3>
                <p className="lead">{cause.explanation}</p>
                {cause.causal_chain.length > 1 && <><h4>Propagation</h4><ol className="chain">{cause.causal_chain.map((c) => <li key={c}><span>{c}</span></li>)}</ol></>}
                <div className="facts">
                  <div><h4>Observed in the logs</h4><ul>{cause.observed_facts.map((f) => <li key={f}>{f}</li>)}</ul></div>
                  <div><h4>Inferred (hypothesis)</h4><ul>{cause.inferences.map((f) => <li key={f}>{f}</li>)}</ul></div>
                </div>
                <h4>How confidence was scored</h4>
                <details><summary>{r.confidence.factors.length} factors from evidence rules</summary><ul className="factors">{r.confidence.factors.map((f) => <li key={f}>{f}</li>)}</ul></details>
              </>
            ) : <p className="lead">{r.summary} Review the competing explanations and the missing evidence below.</p>}
          </Panel>

          <Panel id="evidence" title="Supporting evidence" note="Each line links to its source">
            {evidence.length ? <EvidenceList run={id} items={evidence} report={r} />
              : <p className="muted">No log line directly evidenced a known failure.</p>}
          </Panel>
        </div>

        <aside className="stack rail">
          <Panel id="remediation" title="Next actions" note="Quoted from runbooks. Nothing is executed.">
            <Remediation key={id} run={id} steps={r.remediation_checklist} />
          </Panel>
        </aside>

        <div className="stack detail">
          <Panel id="timeline" title="Signal trace" note={`${r.timeline.length} event groups`}><SignalTrace report={r} onOpen={open} /></Panel>

          <div className="grid two">
            <Panel id="services" title="Service relationships" note="Arrows point at the referenced service"><ServiceMap report={r} /></Panel>
            <div className="stack">
              <Panel title={cause ? "Alternative hypotheses" : "Competing explanations"}>
                {r.alternative_hypotheses.length ? r.alternative_hypotheses.map((h) => (
                  <details key={h.statement} className="hypothesis">
                    <summary>{h.statement}</summary>
                    <p>Less likely because {h.why_less_likely}.</p>
                    <EvidenceList run={id} items={byId(h.evidence_ids)} report={r} />
                  </details>
                )) : <p className="muted">No other message evidenced a competing failure.</p>}
              </Panel>
              <Panel title="Limitations and missing evidence">
                <ul className="limits">{r.investigation_limitations.map((l) => <li key={l}>{l}</li>)}</ul>
              </Panel>
            </div>
          </div>

          <Panel id="events" title="Critical events" note="Grouped; every occurrence is preserved">
            {r.detected_anomalies.map((a) => (
              <details key={a.group_id} className="anomaly">
                <summary>
                  <Badge value={a.level} /><span className="svc">{a.service}</span><span className="msg">{a.sample_message}</span>
                  <span className="muted">{a.occurrences}× from {clock(a.first_seen)}</span>
                </summary>
                {a.stack_trace && <pre>{a.stack_trace}</pre>}
                <p><Link to={`/logs/${id}?group=${a.group_id}`}>View all {a.occurrences} in logs</Link></p>
              </details>
            ))}
            {!r.detected_anomalies.length && <p className="muted">No warnings or errors were found.</p>}
          </Panel>

          <Panel id="verification" title="Independent verification" note={<VerificationBadge value={r.verification_results.status} />}>
            <ul className="checks">
              {r.verification_results.checks.map((c) => (
                <li key={c.name} className={c.passed ? "good" : "bad"}>
                  {c.passed ? <Check size={16} aria-label="Passed" /> : <X size={16} aria-label="Failed" />}
                  <strong>{capital(c.name)}</strong><span>{c.detail}</span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="How this was analysed">
            <p>{number(noise.signal_records)} of {number(noise.total_records)} records carry signal. {number(noise.noise_records)} were classed as noise and {number(noise.info_records)} as information; all are kept.</p>
            <p className="muted">Analysed in {data.metrics.duration_ms} ms by {r.analysis.provider}. {r.analysis.routing_reason}.</p>
            {data.metrics.model_calls.map((c, i) => <p className="muted" key={i}>{c.provider}: {c.ok ? `${c.input_tokens} in, ${c.output_tokens} out tokens, ${c.latency_ms} ms` : `failed (${c.error})`}</p>)}
          </Panel>
        </div>
      </div>
    </>
  );
}
