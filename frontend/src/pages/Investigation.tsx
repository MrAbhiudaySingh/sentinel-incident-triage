import { BookOpen, Check, Copy, Download, FileSearch, RefreshCw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, Evidence, Investigation as Data, Step, TimelineEntry, Workflow } from "../api";
import { ServiceMap, SignalTrace } from "../charts";
import { Badge, capital, clock, Empty, number, PageHeader, Panel, Problem, Skeleton, useLoad, useToast, VerificationBadge } from "../ui";

export const logLink = (run: string, record: string) => `/logs/${run}?record=${encodeURIComponent(record)}`;
const sourceLink = (documentId: string, from: number, to: number) => `/runbooks/${documentId}?from=${from}&to=${to}`;

function EvidenceList({ run, items, report }: { run: string; items: Evidence[]; report: Data["report"] }) {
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
  return (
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

  return (
    <>
      <PageHeader title={r.incident_title} trail={[["Incidents", "/incidents"]]}
        sub={<div className="meta">
          <Badge value={r.severity} label={`${capital(r.severity)} severity`} />
          <VerificationBadge value={r.verification_results.status} />
          <Badge value={r.status} />
          <span className="muted">{data.dataset}</span>
        </div>}>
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
        ) : <button className="btn icon" aria-label="Delete investigation" onClick={() => setConfirming(true)}><Trash2 size={15} /></button>}
      </PageHeader>

      <nav className="jump" aria-label="Sections">
        {[["cause", "Root cause"], ["timeline", "Timeline"], ["remediation", "Remediation"], ["evidence", "Evidence"], ["events", "Critical events"], ["verification", "Verification"]].map(([anchor, text]) =>
          <a key={anchor} href={`#${anchor}`}>{text}</a>)}
      </nav>

      <div className="grid two-one">
        <Panel id="cause" title={cause ? "Probable root cause" : "Result: inconclusive"} className={`cause ${cause ? "" : "open-question"}`}
               note={cause && `Explained by ${cause.explanation_source === "model" ? r.analysis.model : "deterministic rules"}`}>
          {cause ? (
            <>
              <h3>{cause.statement}</h3>
              <p className="lead">{cause.explanation}</p>
              <div className="grid two">
                <div><h4>Observed in the logs</h4><ul>{cause.observed_facts.map((f) => <li key={f}>{f}</li>)}</ul></div>
                <div><h4>Inferred (hypothesis)</h4><ul>{cause.inferences.map((f) => <li key={f}>{f}</li>)}</ul></div>
              </div>
              {cause.causal_chain.length > 1 && <><h4>Propagation</h4><ol className="chain">{cause.causal_chain.map((c) => <li key={c}>{c}</li>)}</ol></>}
            </>
          ) : <p className="lead">{r.summary} Review the competing explanations and the missing evidence below.</p>}
        </Panel>
        <Panel title="Confidence" note="Computed from evidence rules">
          <div className="meter-value">{cause ? `${Math.round(r.confidence.score * 100)}%` : "None"}<span>{cause && capital(r.confidence.level)}</span></div>
          <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(r.confidence.score * 100)} aria-label="Confidence"><span style={{ width: `${r.confidence.score * 100}%` }} /></div>
          <details><summary>How this was scored</summary><ul className="factors">{r.confidence.factors.map((f) => <li key={f}>{f}</li>)}</ul></details>
          <h4>Noise filtering</h4>
          <p>{number(noise.signal_records)} of {number(noise.total_records)} records carry signal. {number(noise.noise_records)} were classed as noise and {number(noise.info_records)} as information; all are kept.</p>
          <p className="muted">Analysed in {data.metrics.duration_ms} ms by {r.analysis.provider}. {r.analysis.routing_reason}.</p>
          {data.metrics.model_calls.map((c, i) => <p className="muted" key={i}>{c.provider}: {c.ok ? `${c.input_tokens} in, ${c.output_tokens} out tokens, ${c.latency_ms} ms` : `failed (${c.error})`}</p>)}
        </Panel>
      </div>

      <Panel id="timeline" title="Signal trace" note={`${r.timeline.length} event groups`}><SignalTrace report={r} onOpen={open} /></Panel>

      <div className="grid two-one">
        <Panel id="remediation" title="Remediation checklist" note="Quoted from runbooks. Nothing is executed.">
          <Remediation run={id} steps={r.remediation_checklist} />
        </Panel>
        <div className="stack">
          <Panel title="Service impact" note="Arrows point at the referenced service"><ServiceMap report={r} /></Panel>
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

      <Panel id="evidence" title="Supporting evidence" note="Each line links to its source">
        {cause ? <EvidenceList run={id} items={byId(cause.evidence_ids)} report={r} />
          : r.supporting_evidence.length ? <EvidenceList run={id} items={r.supporting_evidence} report={r} />
          : <p className="muted">No log line directly evidenced a known failure.</p>}
      </Panel>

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
    </>
  );
}
