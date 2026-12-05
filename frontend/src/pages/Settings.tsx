import { Cloud, HardDrive, ShieldAlert, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, Policy, Providers } from "../api";
import { Badge, PageHeader, Panel, Problem, Skeleton, useLoad, useToast } from "../ui";
import { Theme, useTheme } from "../theme";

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
  const toggle = (key: "use_local_model" | "local_only" | "allow_cloud", label: string, disabled = false) => (
    <label className="switch">
      <input type="checkbox" checked={policy[key]} disabled={disabled} onChange={(e) => setPolicy({ ...policy, [key]: e.target.checked })} />
      <strong>{label}</strong>
    </label>
  );
  const numeric = (key: "complexity_services" | "ambiguity_margin" | "max_local_prompt_chars", label: string, min: number, max: number, step = 1) => (
    <label className="field">{label}
      <input type="number" min={min} max={max} step={step} required value={policy[key]} onChange={(e) => setPolicy({ ...policy, [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <>
      <PageHeader title="Settings" />
      <form onSubmit={save} className="settings">
        {providers.error && <Problem message={providers.error} retry={providers.reload} />}
        <Panel title="Privacy">
          <div className={`flow ${sends ? "warn" : ""}`}>
            {sends ? <ShieldAlert size={18} aria-hidden /> : <ShieldCheck size={18} aria-hidden />}
            <div>
              <strong>{sends ? "Redacted evidence and runbook steps may be sent to Anthropic" : "Nothing leaves this machine"}</strong>
              {sends && <p className="muted">Redaction can miss things.</p>}
            </div>
          </div>
          <div className="stack below">
            {toggle("local_only", "Local only")}
          </div>
        </Panel>
        <Panel title="Local model" note={providers.data && `Retrieval embeddings: ${providers.data.embedder}`}>
          <div className="stack">
            <Provider providers={providers.data} cloud={false} />
            {toggle("use_local_model", "Use the local model")}
            <div className="grid two">{numeric("max_local_prompt_chars", "Largest prompt for the local model", 2000, 200000, 1000)}</div>
          </div>
        </Panel>
        <Panel title="Cloud model">
          <div className="stack">
            <Provider providers={providers.data} cloud />
            {toggle("allow_cloud", "Allow cloud analysis", policy.local_only)}
            <div className="grid two">
              {numeric("complexity_services", "Prefer cloud from this many services", 2, 50)}
              {numeric("ambiguity_margin", "Prefer cloud below this hypothesis margin", 0, 10, 0.1)}
            </div>
          </div>
        </Panel>
        <div className="save-bar">
          <button className="btn primary">Save settings</button>
          {dirty && <span className="muted" role="status">Unsaved changes</span>}
        </div>
        <Panel title="Preferences">
          <label className="inline">Theme
            <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
              <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option>
            </select>
          </label>
        </Panel>
      </form>
    </>
  );
}
