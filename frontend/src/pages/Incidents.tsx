import { FileText, Play, Plus, Upload, X } from "lucide-react";
import { FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, Collection, Scenario, Summary, upload } from "../api";
import { IncidentTable, SEVERITIES } from "../incidents";
import { Analysing, capital, Empty, PageHeader, Panel, Problem, Skeleton, useLoad, useToast } from "../ui";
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
      <label className={`drop ${over ? "over" : ""}`}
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
    <Panel title="New investigation" note="Up to 20 files, 5 MB each">
      <form onSubmit={submit} className="stack">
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

export default function Incidents() {
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad<Summary[]>("/investigations");
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState("");
  const [workflow, setWorkflow] = useState("");
  const creating = params.has("new");
  const rows = data?.filter((r) => (!severity || r.severity === severity) && (!workflow || r.workflow === workflow)
    && `${r.title} ${r.dataset} ${r.services.join(" ")} ${r.root_category ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <>
      <PageHeader title="Incidents" sub="Every investigation is stored with its source logs.">
        <button className="btn primary" onClick={() => setParams(creating ? {} : { new: "1" })}>
          {creating ? <X size={16} aria-hidden /> : <Plus size={16} aria-hidden />}{creating ? "Close" : "New investigation"}
        </button>
      </PageHeader>
      {creating && <NewInvestigation />}
      <Panel title="History">
        <div className="filters">
          <input type="search" aria-label="Search incidents" placeholder="Search title, dataset or service" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select aria-label="Severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">All severities</option>{SEVERITIES.map((s) => <option key={s} value={s}>{capital(s)}</option>)}
          </select>
          <select aria-label="Status" value={workflow} onChange={(e) => setWorkflow(e.target.value)}>
            <option value="">All statuses</option>{["open", "investigating", "mitigated", "resolved"].map((w) => <option key={w} value={w}>{capital(w)}</option>)}
          </select>
        </div>
        {error ? <Problem message={error} retry={reload} /> : !rows ? <Skeleton /> :
          rows.length ? <IncidentTable rows={rows} /> :
          <Empty title={data!.length ? "No incidents match" : "No investigations yet"} art={<Illustration scene="quiet" decorative />}>{data!.length ? "Clear the search or filters." : "Upload logs with New investigation, or run a sample below."}</Empty>}
      </Panel>
      <Panel title="Sample incidents" note="Synthetic benchmark data"><Samples /></Panel>
    </>
  );
}
