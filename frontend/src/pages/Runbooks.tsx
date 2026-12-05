import { FileText, Folder, MoreHorizontal, Trash2, Upload } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, Doc, upload } from "../api";
import { Confirm, CopyButton, Menu } from "../kit";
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

/** Marks each source line as heading, fence or code so the document reads as a document while staying plain text. */
export function lineKinds(content: string) {
  let fenced = false;
  return content.split("\n").map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return "fence"; }
    if (fenced) return "command";
    const heading = /^(#{1,4})\s/.exec(line);
    return heading ? `h${heading[1].length}` : "";
  });
}

/** Source is shown as numbered plain text: line numbers are what citations point at, and no HTML is rendered. */
function Viewer({ id }: { id: string }) {
  const { data, error, reload } = useLoad<Doc>(`/documents/${encodeURIComponent(id)}`);
  const [params] = useSearchParams();
  const from = Number(params.get("from")), to = Number(params.get("to"));
  const [confirming, setConfirming] = useState(false);
  const [at, setAt] = useState(0);
  const toast = useToast(), navigate = useNavigate();
  const jump = (line: number) => { setAt(line); document.getElementById(`L${line}`)?.scrollIntoView({ block: "center" }); };
  useEffect(() => { if (data && from) jump(from); }, [data, from]);
  if (error) return <Panel><Problem message={`${error} It may have been replaced or removed since it was cited.`} retry={reload} /></Panel>;
  if (!data) return <Panel><Skeleton rows={10} /></Panel>;
  const lines = data.content!.split("\n"), kinds = lineKinds(data.content!);
  // the single-document endpoint returns no title, so the first heading names it
  const title = data.title ?? headings(data.content!)[0]?.title ?? data.path;
  const remove = () => api(`/documents/${id}`, { method: "DELETE" })
    .then(() => { toast("Runbook deleted", "ok"); navigate("/runbooks"); }, (e: Error) => { setConfirming(false); toast(e.message, "error"); });
  return (
    <article className="panel document">
      <header>
        <div>
          <h2>{title}</h2>
          <p className="meta"><Badge value="verified" label="Indexed" /><span className="muted">{data.collection}</span></p>
        </div>
        <Menu label="Runbook actions" items={[{ label: "Delete runbook", icon: <Trash2 size={15} />, danger: true, onSelect: () => setConfirming(true) }]}>
          <MoreHorizontal size={16} aria-hidden />
        </Menu>
      </header>
      <dl className="inline-facts">
        <div><dt>Source file</dt><dd className="mono">{data.path}</dd></div>
        <div><dt>Lines</dt><dd>{data.lines ?? lines.length}</dd></div>
        <div><dt>Indexed</dt><dd>{day(data.indexed_at)}</dd></div>
        <div><dt>sha256</dt><dd className="mono">{data.sha256.slice(0, 12)}</dd></div>
      </dl>
      {from > 0 && (
        <button className="cited-banner" onClick={() => jump(from)}>Cited lines {from}{to > from && `–${to}`} are highlighted</button>
      )}
      <div className="reader">
        <nav aria-label="Sections" className="outline">
          {headings(data.content!).map((h) => (
            <button key={h.line} aria-current={at === h.line ? "location" : undefined} style={{ paddingLeft: 10 + (h.level - 1) * 12 }} onClick={() => jump(h.line)}>{h.title}</button>
          ))}
        </nav>
        <div className="source-wrap">
          <ol className="source">
            {lines.map((line, i) => <li key={i} id={`L${i + 1}`} className={`${kinds[i]} ${i + 1 >= from && i + 1 <= to ? "cited" : ""}`}><code>{line || " "}</code></li>)}
          </ol>
          <CopyButton text={data.content!} label="Copy document" />
        </div>
      </div>
      {confirming && <Confirm title="Delete this runbook?" action="Delete permanently" onConfirm={remove} onClose={() => setConfirming(false)}>Reports citing this file will fail re-verification.</Confirm>}
    </article>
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
      <PageHeader title="Runbooks" trail={id ? [["Runbooks", "/runbooks"]] : undefined}>
        {!empty && <button className="btn" aria-expanded={adding} onClick={() => setAdding(!adding)}><Upload size={15} aria-hidden />Add runbooks</button>}
      </PageHeader>
      {showUpload && (
        <Panel title={empty ? "Your runbook library is empty" : "Add runbooks"}>
          {empty && <figure className="first-run small"><Illustration scene="archive" /></figure>}
          <form className="filters" onSubmit={submit}>
            <input aria-label="Collection name" placeholder="Collection name" maxLength={80} value={collection} onChange={(e) => setCollection(e.target.value)} />
            <input type="file" aria-label="Markdown files" accept=".md,.markdown" multiple onChange={(e) => setFiles(e.target.files)} />
            <button className="btn primary" disabled={progress !== null}>Index runbooks</button>
            {progress !== null && <progress value={progress} max={1} aria-label="Upload progress" />}
          </form>
        </Panel>
      )}
      {error ? <Problem message={error} retry={reload} /> : !shown ? <Skeleton /> : !empty && (
        <div className={`library ${id ? "reading" : ""}`}>
          <Panel title="Library" note={`${data!.length} documents`}>
            <input type="search" aria-label="Search runbooks" placeholder="Search runbooks" value={query} onChange={(e) => setQuery(e.target.value)} />
            {!shown.length ? <Empty title="No runbooks match" art={<Illustration scene="archive" decorative />} /> :
              groups.map((g) => (
                <details key={g} className="collection" open={!!query || groups.length < 3 || shown.some((d) => d.collection === g && d.id === id) || (!id && g === groups[0])}>
                  <summary><Folder size={14} aria-hidden /><span>{g}</span><span className="count">{shown.filter((d) => d.collection === g).length}</span></summary>
                  <ul className="doc-list">
                    {shown.filter((d) => d.collection === g).map((d) => (
                      <li key={d.id}><Link to={`/runbooks/${d.id}`} aria-current={d.id === id ? "page" : undefined}>
                        <FileText size={14} aria-hidden /><span>{d.title}<span className="muted">{d.path}</span></span></Link></li>
                    ))}
                  </ul>
                </details>
              ))}
          </Panel>
          {id ? <Viewer key={id} id={id} /> : <Panel><Empty title="Select a runbook" art={<Illustration scene="archive" decorative />} /></Panel>}
        </div>
      )}
    </>
  );
}
