import { ArrowRight, Eye, FileSearch, FileText, MoreHorizontal, Play, Plus, Upload, X } from "lucide-react";
import { FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Analytics, api, Collection, Investigation, Scenario, Summary, upload, Workflow } from "../api";
import { IncidentTable, SEVERITIES } from "../incidents";
import { CodeBlock, Drawer, Menu, MultiSelect, Segmented } from "../kit";
import { Analysing, Badge, capital, Confidence, Empty, PageHeader, Panel, Problem, Skeleton, useLoad, useToast, VerificationBadge } from "../ui";
import { Illustration } from "../art";

export function Samples() {
  const { data, error, reload } = useLoad<Scenario[]>("/scenarios");
  const [busy, setBusy] = useState("");
  const toast = useToast(), navigate = useNavigate();
  if (error) return <Problem message={error} retry={reload} />;
  if (!data) return <Skeleton />;
  if (!data.length) return <Empty title="No sample incidents found">Run scripts/generate_scenarios.py to create them.</Empty>;
  const run = async (name: string) => {
    setBusy(name);
    try {
      const { id } = await api<{ id: string }>(`/scenarios/${name}/investigate`, { method: "POST" });
      toast("Investigation complete", "ok");
      navigate(`/incidents/${id}`);
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy("");
    }
  };
  return (
    <>
    {busy && <Analysing label="Analysing logs and runbooks…" />}
    <div className="samples">
      {data.map((s) => (
        <button key={s.name} onClick={() => run(s.name)} disabled={!!busy} aria-busy={busy === s.name}>
          <Play size={15} aria-hidden />
          <span><strong>{s.title}</strong><span className="muted">{busy === s.name ? "Investigating…" : `${s.logs} log files, ${s.runbooks} runbooks`}</span></span>
        </button>
      ))}
    </div>
    </>
  );
}

function FilePicker({ label, hint, accept, files, onChange }: {
  label: string; hint: string; accept: string; files: File[]; onChange: (f: File[]) => void;
}) {
  const [over, setOver] = useState(false);
  const add = (list: FileList | null) => list && onChange([...files, ...Array.from(list)]);
  return (
    <div className="field">
      <label className={`dropzone ${over ? "over" : ""}`}
             onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
             onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
        <Upload size={18} aria-hidden />
        <strong>{label}</strong>
        <span className="muted">{hint}</span>
        <input type="file" multiple accept={accept} className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      </label>
      {!!files.length && (
        <ul className="chips">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}><FileText size={13} aria-hidden />{f.name}<span className="muted">{Math.ceil(f.size / 1024)} KB</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><X size={13} /></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewInvestigation() {
  const collections = useLoad<Collection[]>("/collections");
  const server = useLoad<Analytics>("/analytics").data;
  const demo = server?.public_demo, limits = demo ? server?.upload_limits : undefined;
  const mb = (bytes: number) => Math.floor(bytes / 1024 / 1024);
  const [logs, setLogs] = useState<File[]>([]);
  const [books, setBooks] = useState<File[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [collection, setCollection] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const toast = useToast(), navigate = useNavigate();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!logs.length) return setError("Add at least one log file.");
    // the request also carries form framing, so leave it some room
    if (limits && [...logs, ...books].reduce((sum, f) => sum + f.size, 0) > limits.request_bytes - 65_536)
      return setError(`These files are too large together. This demo accepts ${mb(limits.request_bytes)} MB per upload.`);
    const form = new FormData();
    logs.forEach((f) => form.append("logs", f));
    books.forEach((f) => form.append("runbooks", f));
    picked.forEach((id) => form.append("collection_ids", id));
    form.append("name", name);
    form.append("collection", collection);
    setError("");
    setProgress(0);
    try {
      const { id } = await upload<{ id: string }>("/investigations", form, setProgress);
      toast("Investigation complete", "ok");
      navigate(`/incidents/${id}`);
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
    }
  };

  return (
    <Panel title="New investigation" note={limits ? `Up to ${limits.files} files, ${mb(limits.request_bytes)} MB in total` : "Up to 20 files, 5 MB each"}>
      <form onSubmit={submit} className="stack">
        {demo && <p className="muted">Public demo: upload only synthetic or non-sensitive files. Your workspace is deleted after an hour without use.</p>}
        <div className="grid two">
          <FilePicker label="Add log files" hint=".log, .txt, .json, .jsonl" accept=".log,.txt,.json,.jsonl,.ndjson" files={logs} onChange={setLogs} />
          <FilePicker label="Add runbooks" hint="Markdown, optional" accept=".md,.markdown" files={books} onChange={setBooks} />
        </div>
        <div className="grid two">
          <label className="field">Investigation name
            <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Checkout errors, Friday evening" />
          </label>
          <label className="field">Save new runbooks to collection
            <input value={collection} maxLength={80} onChange={(e) => setCollection(e.target.value)} placeholder="Uploaded runbooks" />
          </label>
        </div>
        {!!collections.data?.length && (
          <fieldset><legend>Also search these runbook collections</legend>
            {collections.data.map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" checked={picked.includes(c.id)}
                       onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((p) => p !== c.id))} />
                {c.name} <span className="muted">({c.documents})</span>
              </label>
            ))}
          </fieldset>
        )}
        {error && <Problem message={error} />}
        {progress !== null && (progress < 1
          ? <div role="status"><progress value={progress} max={1} /> <span className="muted">Uploading {Math.round(progress * 100)}%</span></div>
          : <Analysing label="Analysing logs and runbooks…" />)}
        <div><button className="btn primary" disabled={progress !== null}>Investigate</button></div>
      </form>
    </Panel>
  );
}

/** Enough of a report to decide whether to open it, without losing your place in the list. */
function Preview({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, reload } = useLoad<Investigation>(`/investigations/${encodeURIComponent(id)}`);
  const r = data?.report, cause = r?.probable_root_cause;
  const first = r?.supporting_evidence.find((e) => e.kind === "log");
  return (
    <Drawer title={r?.incident_title ?? "Incident"} onClose={onClose}
            footer={<><Link className="btn primary" to={`/incidents/${id}`}>Open investigation<ArrowRight size={15} aria-hidden /></Link><Link className="btn" to={`/logs/${id}`}>Logs</Link></>}>
      {error ? <Problem message={error} retry={reload} /> : !r ? <Skeleton rows={6} /> : (
        <>
          <div className="meta"><Badge value={r.severity} /><Badge value={r.status} /><VerificationBadge value={r.verification_results.status} /></div>
          <p>{r.summary}</p>
          <h3>Probable cause</h3>
          {cause ? <><p>{cause.statement}</p><Confidence score={r.confidence.score} /></> : <p className="muted">Undetermined</p>}
          <h3>Affected services</h3>
          <p className="tags">{r.affected_services.map((s) => <span key={s.name} className={s.impact}>{s.name}</span>)}</p>
          {first && <><h3>First cited log line</h3><CodeBlock title={first.record_id ?? "log"} text={first.excerpt} /></>}
          {r.remediation_checklist[0] && <><h3>First action</h3><p>{r.remediation_checklist[0].description}</p></>}
        </>
      )}
    </Drawer>
  );
}

const STATUSES = ["open", "investigating", "mitigated", "resolved"] as const;

export default function Incidents() {
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad<Summary[]>("/investigations");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState("");
  const toast = useToast(), navigate = useNavigate();
  const creating = params.has("new");
  const severity = params.getAll("severity"), service = params.getAll("service"), status = params.get("status") ?? "all";
  const filter = (key: string, values: string[]) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    next.delete(key);
    values.forEach((v) => next.append(key, v));
    return next;
  }, { replace: true });
  const matching = (data ?? []).filter((r) => (!severity.length || severity.includes(r.severity))
    && (!service.length || r.services.some((s) => service.includes(s)))
    && `${r.title} ${r.dataset} ${r.services.join(" ")} ${r.root_category ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const rows = matching.filter((r) => status === "all" || r.workflow === status);
  const count = (pick: (r: Summary) => string[]) => {
    const totals = new Map<string, number>();
    (data ?? []).forEach((r) => pick(r).forEach((v) => totals.set(v, (totals.get(v) ?? 0) + 1)));
    return totals;
  };
  const severities = count((r) => [r.severity]), services = count((r) => r.services);
  const filtered = !!(query || severity.length || service.length || status !== "all");
  const setStatus = (id: string, workflow: Workflow) =>
    api(`/investigations/${id}`, { method: "PATCH", body: { workflow } }).then(() => { toast("Status saved", "ok"); reload(); }, (e: Error) => toast(e.message, "error"));

  return (
    <>
      <PageHeader title="Incidents">
        <button className="btn primary" onClick={() => filter("new", creating ? [] : ["1"])}>
          {creating ? <X size={16} aria-hidden /> : <Plus size={16} aria-hidden />}{creating ? "Close" : "New investigation"}
        </button>
      </PageHeader>
      {creating && <NewInvestigation />}
      <section className="panel history" aria-label="Incident history">
        <div className="scroll-x">
          <Segmented label="Status" value={status} onChange={(v) => filter("status", v === "all" ? [] : [v])}
            options={["all", ...STATUSES].map((w) => [w, <>{capital(w)}<span className="count">{w === "all" ? matching.length : matching.filter((r) => r.workflow === w).length}</span></>])} />
        </div>
        <div className="filters">
          <input type="search" aria-label="Search incidents" placeholder="Search title, dataset or service" value={query} onChange={(e) => setQuery(e.target.value)} />
          <MultiSelect label="Severity" format={capital} value={severity} onChange={(v) => filter("severity", v)}
                       options={SEVERITIES.map((s) => [s, severities.get(s) ?? 0])} />
          <MultiSelect label="Service" value={service} onChange={(v) => filter("service", v)} options={[...services].sort((a, b) => b[1] - a[1])} />
          {filtered && <button className="btn" onClick={() => { setQuery(""); setParams({}, { replace: true }); }}>Clear filters</button>}
        </div>
        {error ? <Problem message={error} retry={reload} /> : !data ? <Skeleton /> :
          rows.length ? (
            <>
              <IncidentTable rows={rows} actions={(r) => (
                <Menu label={`Actions for ${r.title}`} items={[
                  { label: "Quick preview", icon: <Eye size={15} />, onSelect: () => setPreview(r.id) },
                  { label: "Open investigation", icon: <ArrowRight size={15} />, onSelect: () => navigate(`/incidents/${r.id}`) },
                  { label: "View logs", icon: <FileSearch size={15} />, onSelect: () => navigate(`/logs/${r.id}`) },
                  ...STATUSES.filter((w) => w !== r.workflow).map((w) => ({ label: `Mark ${w}`, onSelect: () => setStatus(r.id, w) })),
                ]}><MoreHorizontal size={16} aria-hidden /></Menu>
              )} />
              <p className="muted table-count" role="status">{rows.length} of {data.length} incidents</p>
            </>
          ) : <Empty title={data.length ? "No incidents match" : "No investigations yet"} art={<Illustration scene="quiet" decorative />} />}
      </section>
      <Panel title="Sample incidents" note="Synthetic benchmark data"><Samples /></Panel>
      {preview && <Preview id={preview} onClose={() => setPreview("")} />}
    </>
  );
}
