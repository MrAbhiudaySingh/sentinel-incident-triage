import { FileText, Trash2, Upload } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, Doc, upload } from "../api";
import { Badge, day, Empty, PageHeader, Panel, Problem, Skeleton, useLoad, useToast } from "../ui";
import { Illustration } from "../art";

export function headings(content: string) {
  let fenced = false;
  return content.split("\n").flatMap((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const match = !fenced && /^(#{1,4})\s+(.+)/.exec(line);
    return match ? [{ level: match[1].length, title: match[2], line: i + 1 }] : [];
  });
}

/** Source is shown as numbered plain text: line numbers are what citations point at, and no HTML is rendered. */
function Viewer({ id }: { id: string }) {
  const { data, error, reload } = useLoad<Doc>(`/documents/${encodeURIComponent(id)}`);
  const [params] = useSearchParams();
  const from = Number(params.get("from")), to = Number(params.get("to"));
  const [confirming, setConfirming] = useState(false);
  const toast = useToast(), navigate = useNavigate();
  const jump = (line: number) => document.getElementById(`L${line}`)?.scrollIntoView({ block: "center" });
  useEffect(() => { if (data && from) jump(from); }, [data, from]);
  if (error) return <Panel><Problem message={`${error} It may have been replaced or removed since it was cited.`} retry={reload} /></Panel>;
  if (!data) return <Panel><Skeleton rows={10} /></Panel>;
  const lines = data.content!.split("\n");
  return (
    <Panel title={data.title} note={<Badge value="verified" label="Indexed" />}>
      <p className="muted">{data.collection} / {data.path} · {lines.length} lines · indexed {day(data.indexed_at)} · sha256 {data.sha256.slice(0, 12)}</p>
      {from > 0 && <p><button className="link-btn" onClick={() => jump(from)}>Cited lines {from}{to > from && `–${to}`} are highlighted</button></p>}
      <div className="reader">
        <nav aria-label="Sections" className="outline">
          {headings(data.content!).map((h) => <button key={h.line} className="link-btn" style={{ marginLeft: (h.level - 1) * 10 }} onClick={() => jump(h.line)}>{h.title}</button>)}
        </nav>
        <ol className="source">
          {lines.map((line, i) => <li key={i} id={`L${i + 1}`} className={i + 1 >= from && i + 1 <= to ? "cited" : ""}><code>{line || " "}</code></li>)}
        </ol>
      </div>
      <div className="actions below">
        {confirming ? (
          <>
            <span>Reports citing this file will fail re-verification.</span>
            <button className="btn danger" onClick={() => api(`/documents/${id}`, { method: "DELETE" }).then(() => { toast("Runbook deleted", "ok"); navigate("/runbooks"); }, (e: Error) => toast(e.message, "error"))}>Delete permanently</button>
            <button className="btn" onClick={() => setConfirming(false)}>Keep</button>
          </>
        ) : <button className="btn" onClick={() => setConfirming(true)}><Trash2 size={14} aria-hidden />Delete runbook</button>}
      </div>
    </Panel>
  );
}

export default function Runbooks() {
  const { id } = useParams();
  const { data, error, reload } = useLoad<Doc[]>(`/documents${id ? `?v=${id}` : ""}`);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [files, setFiles] = useState<FileList | null>(null);
  const [collection, setCollection] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const toast = useToast();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!files?.length) return toast("Choose at least one Markdown file.", "error");
    const body = new FormData();
    body.append("collection", collection.trim() || "Runbooks");
    Array.from(files).forEach((f) => body.append("files", f));
    setProgress(0);
    try {
      const result = await upload<{ documents: string[]; chunks: number; chunks_embedded: number }>("/runbooks", body, setProgress);
      toast(`Indexed ${result.documents.length} file(s); ${result.chunks_embedded} of ${result.chunks} sections were new`, "ok");
      form.reset();
      setFiles(null);
      reload();
    } catch (e) { toast((e as Error).message, "error"); }
    setProgress(null);
  };
  const shown = data?.filter((d) => `${d.title} ${d.path} ${d.collection}`.toLowerCase().includes(query.toLowerCase()));
  const groups = [...new Set(shown?.map((d) => d.collection))];
  const empty = data?.length === 0;
  const showUpload = adding || empty;
  return (
    <>
      <PageHeader title="Runbooks" sub="The only source of remediation steps." trail={id ? [["Runbooks", "/runbooks"]] : undefined}>
        {!empty && <button className="btn" aria-expanded={adding} onClick={() => setAdding(!adding)}><Upload size={15} aria-hidden />Add runbooks</button>}
      </PageHeader>
      {showUpload && (
        <Panel title={empty ? "Your runbook library is empty" : "Add runbooks"} note="Markdown files">
          {empty && <figure className="scene small"><Illustration scene="archive" /></figure>}
          {empty && <p className="section-head">Index your Markdown runbooks, or run a sample incident, to give investigations steps they can quote.</p>}
          <form className="filters" onSubmit={submit}>
            <input aria-label="Collection name" placeholder="Collection name" maxLength={80} value={collection} onChange={(e) => setCollection(e.target.value)} />
            <input type="file" aria-label="Markdown files" accept=".md,.markdown" multiple onChange={(e) => setFiles(e.target.files)} />
            <button className="btn primary" disabled={progress !== null}>Index runbooks</button>
            {progress !== null && <progress value={progress} max={1} aria-label="Upload progress" />}
          </form>
        </Panel>
      )}
      {error ? <Problem message={error} retry={reload} /> : !shown ? <Skeleton /> : !empty && (
        <div className="library">
          <Panel title="Library" note={`${data!.length} documents`}>
            <input type="search" aria-label="Search runbooks" placeholder="Search runbooks" value={query} onChange={(e) => setQuery(e.target.value)} />
            {!shown.length ? <Empty title="No runbooks match" art={<Illustration scene="archive" decorative />}>Try another search.</Empty> :
              groups.map((g) => (
                <div key={g}>
                  <h3 className="group">{g}</h3>
                  <ul className="doc-list">
                    {shown.filter((d) => d.collection === g).map((d) => (
                      <li key={d.id}><Link to={`/runbooks/${d.id}`} aria-current={d.id === id ? "page" : undefined}>
                        <FileText size={14} aria-hidden /><span>{d.title}<span className="muted">{d.path}</span></span></Link></li>
                    ))}
                  </ul>
                </div>
              ))}
          </Panel>
          {id ? <Viewer key={id} id={id} /> : <Panel><Empty title="Select a runbook" art={<Illustration scene="archive" decorative />}>Its source opens here with line numbers.</Empty></Panel>}
        </div>
      )}
    </>
  );
}
