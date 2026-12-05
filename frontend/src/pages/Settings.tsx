import { Cloud, HardDrive } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, Policy, Providers } from "../api";
import { Badge, PageHeader, Panel, Problem, Skeleton, useLoad, useToast } from "../ui";
import { Theme, useTheme } from "../theme";

export default function Settings() {
  const stored = useLoad<Policy>("/settings");
  const providers = useLoad<Providers>("/providers");
  const [policy, setPolicy] = useState<Policy>();
  const [theme, setTheme] = useTheme();
  const toast = useToast();
  useEffect(() => { if (stored.data) setPolicy(stored.data); }, [stored.data]);
  if (stored.error) return <Problem message={stored.error} retry={stored.reload} />;
  if (!policy) return <Skeleton />;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await api("/settings", { method: "PUT", body: policy });
      toast("Settings saved", "ok");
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
      <Panel title="Model providers" note={providers.data && `Retrieval embeddings: ${providers.data.embedder}`}>
        {!providers.data ? <Skeleton rows={2} /> : (
          <ul className="providers">
            {providers.data.providers.map((p) => (
              <li key={p.name}>
                {p.cloud ? <Cloud size={20} aria-hidden /> : <HardDrive size={20} aria-hidden />}
                <span><strong>{p.cloud ? "Anthropic (cloud)" : "Ollama (this machine)"}</strong><span className="muted">{p.model}: {p.detail}</span></span>
                <Badge value={p.available && p.permitted ? "verified" : "low"} label={!p.permitted ? "Not permitted" : p.available ? "Ready" : "Unavailable"} />
              </li>
            ))}
          </ul>
        )}
        <p className="muted">API keys are read from the server environment and are never shown or stored here.</p>
      </Panel>
      <Panel title="Data sharing and routing">
        <form onSubmit={save} className="stack">
          {toggle("use_local_model", "Use the local model", "Ask Ollama to review the ranked hypotheses.")}
          {toggle("local_only", "Local only", "Nothing leaves this machine.")}
          {toggle("allow_cloud", "Allow cloud analysis", "Sends redacted evidence excerpts and runbook step text to Anthropic. Redaction is pattern based and can miss things.", policy.local_only)}
          <div className="grid three">
            {numeric("complexity_services", "Prefer cloud from this many services", 2, 50)}
            {numeric("ambiguity_margin", "Prefer cloud below this hypothesis margin", 0, 10, 0.1)}
            {numeric("max_local_prompt_chars", "Largest prompt for the local model", 2000, 200000, 1000)}
          </div>
          <div><button className="btn primary">Save settings</button></div>
        </form>
      </Panel>
      <Panel title="Appearance">
        <label className="inline">Theme
          <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </label>
      </Panel>
    </>
  );
}
