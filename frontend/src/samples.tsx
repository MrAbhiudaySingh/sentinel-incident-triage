import { Play } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, Created, keepReturned, Scenario } from "./api";
import { Analysing, Empty, Problem, Skeleton, useLoad, useToast } from "./ui";

/** The built-in sample incidents, each investigated on request. */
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
      const created = await api<Created>(`/scenarios/${name}/investigate`, { method: "POST" });
      keepReturned(created);
      toast("Investigation complete", "ok");
      navigate(`/incidents/${created.id}`);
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
