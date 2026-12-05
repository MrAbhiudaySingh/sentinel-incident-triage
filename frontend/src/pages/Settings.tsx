import { Cloud, HardDrive, ShieldAlert, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, Policy, Providers } from "../api";
import { Badge, PageHeader, Panel, Problem, Skeleton, useLoad, useToast } from "../ui";
import { centre, Theme, useTheme } from "../theme";

function Provider({ providers, cloud }: { providers?: Providers; cloud: boolean }) {
  if (!providers) return <Skeleton rows={1} />;
  const p = providers.providers.find((x) => x.cloud === cloud);
  if (!p) return null;
  return (
    <div className="provider">
      {cloud ? <Cloud size={20} aria-hidden /> : <HardDrive size={20} aria-hidden />}
      <span><strong>{cloud ? "Anthropic (cloud)" : "Ollama (this machine)"}</strong><span className="muted">{p.model}: {p.detail}</span></span>
      <Badge value={p.available && p.permitted ? "verified" : "low"} label={!p.permitted ? "Not permitted" : p.available ? "Ready" : "Unavailable"} />
    </div>
  );
}

export default function Settings() {
  const stored = useLoad<Policy>("/settings");
  const providers = useLoad<Providers>("/providers");
  const [policy, setPolicy] = useState<Policy>();
  const [theme, setTheme] = useTheme();
  const toast = useToast();
  useEffect(() => { if (stored.data) setPolicy(stored.data); }, [stored.data]);
  if (stored.error) return <Problem message={stored.error} retry={stored.reload} />;
  if (!policy || !stored.data) return <Skeleton />;
  const saved = stored.data;
  const sends = !saved.local_only && saved.allow_cloud;
  const dirty = JSON.stringify(policy) !== JSON.stringify(saved);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await api("/settings", { method: "PUT", body: policy });
      toast("Settings saved", "ok");
      stored.reload();
      providers.reload();
    } catch (e) { toast((e as Error).message, "error"); }
  };
  const toggle = (key: "use_local_model" | "local_only" | "allow_cloud", label: string, help: string, disabled = false) => (
    <label className="switch">
      <input type="checkbox" checked={policy[key]} disabled={disabled} onChange={(e) => setPolicy({ ...policy, [key]: e.target.checked })} />
      <span><strong>{label}</strong><span className="muted">{help}</span></span>
    </label>
  );
  const numeric = (key: "complexity_services" | "ambiguity_margin" | "max_local_prompt_chars", label: string, min: number, max: number, step = 1) => (
    <label className="field">{label}
      <input type="number" min={min} max={max} step={step} required value={policy[key]} onChange={(e) => setPolicy({ ...policy, [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <>
      <PageHeader title="Settings" sub="The rules engine always works. Models are optional." />
      <form onSubmit={save} className="settings">
        {providers.error && <Problem message={providers.error} retry={providers.reload} />}
        <Panel title="Privacy">
          <div className={`flow ${sends ? "warn" : ""}`}>
            {sends ? <ShieldAlert size={18} aria-hidden /> : <ShieldCheck size={18} aria-hidden />}
            <div>
              <strong>{sends ? "Some incident text may be sent to Anthropic" : "Nothing leaves this machine"}</strong>
              <p className="muted">{sends
                ? "When an analysis is routed to the cloud, redacted evidence excerpts and runbook step text are sent. Redaction is pattern based and can miss things."
                : "Logs, runbooks and reports are analysed and stored locally."}</p>
            </div>
          </div>
          <div className="stack below">
            {toggle("local_only", "Local only", "Blocks cloud analysis, whatever is set below.")}
          </div>
        </Panel>
        <Panel title="Local model" note={providers.data && `Retrieval embeddings: ${providers.data.embedder}`}>
          <div className="stack">
            <Provider providers={providers.data} cloud={false} />
            {toggle("use_local_model", "Use the local model", "Ask Ollama to review the ranked hypotheses.")}
            <div className="grid two">{numeric("max_local_prompt_chars", "Largest prompt for the local model", 2000, 200000, 1000)}</div>
          </div>
        </Panel>
        <Panel title="Cloud model" note="Off by default">
          <div className="stack">
            <Provider providers={providers.data} cloud />
            {toggle("allow_cloud", "Allow cloud analysis", policy.local_only ? "Turn off Local only to change this." : "Sends redacted evidence excerpts and runbook step text to Anthropic.", policy.local_only)}
            <div className="grid two">
              {numeric("complexity_services", "Prefer cloud from this many services", 2, 50)}
              {numeric("ambiguity_margin", "Prefer cloud below this hypothesis margin", 0, 10, 0.1)}
            </div>
            <p className="muted">The API key is read from the server environment and is never shown or stored here.</p>
          </div>
        </Panel>
        <div className="save-bar">
          <button className="btn primary">Save settings</button>
          {dirty && <span className="muted" role="status">Unsaved changes</span>}
        </div>
        <Panel title="Preferences" note="Applies at once, in this browser">
          <label className="inline">Theme
            <select value={theme} onChange={(e) => setTheme(e.target.value as Theme, centre(e.target))}>
              <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option>
            </select>
          </label>
        </Panel>
      </form>
    </>
  );
}
