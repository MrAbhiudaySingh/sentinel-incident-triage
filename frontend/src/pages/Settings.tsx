import { ArrowRight, Ban, Cloud, HardDrive } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, Analytics, Policy, Providers } from "../api";
import { Segmented } from "../kit";
import { Theme, useTheme } from "../theme";
import { Badge, capital, number, PageHeader, Panel, Problem, Skeleton, useLoad, useToast } from "../ui";

const SECTIONS = [["privacy", "Privacy and data"], ["local", "Local model"], ["cloud", "Cloud model"], ["runtime", "Runtime status"], ["preferences", "Preferences"]];

/** Where evidence is processed under the saved policy, drawn as the two places it could go. */
function DataRoute({ sends, demo }: { sends: boolean; demo: boolean }) {
  return (
    <section className={`deck route ${sends ? "sends" : ""}`} aria-label="Where your data goes">
      <p className="display headline">{sends ? "Redacted evidence and runbook steps may be sent to Anthropic" : demo ? "Nothing is sent to an AI provider" : "Nothing leaves this machine"}</p>
      {sends && <p className="muted">Redaction can miss things.</p>}
      <div className="lanes">
        <div>
          <HardDrive size={20} aria-hidden />
          <h2>{demo ? "Demo server" : "This machine"}</h2>
          <p className="tags"><span>Logs</span><span>Runbooks</span><span>Search index</span><span>Rules engine</span><span>Reports</span></p>
        </div>
        <span className="gate">{sends ? <ArrowRight size={18} aria-hidden /> : <Ban size={18} aria-hidden />}<b>{sends ? "Redacted" : "Blocked"}</b></span>
        <div className="far">
          <Cloud size={20} aria-hidden />
          <h2>Anthropic cloud</h2>
          <p className="tags">{sends ? <><span>Redacted evidence</span><span>Runbook steps</span></> : <span>Receives nothing</span>}</p>
        </div>
      </div>
    </section>
  );
}

function Provider({ providers, cloud, demo }: { providers?: Providers; cloud: boolean; demo: boolean }) {
  if (!providers) return <Skeleton rows={1} />;
  const p = providers.providers.find((x) => x.cloud === cloud);
  if (!p) return null;
  return (
    <div className="provider">
      <i>{cloud ? <Cloud size={18} aria-hidden /> : <HardDrive size={18} aria-hidden />}</i>
      <span><strong>{cloud ? "Anthropic (cloud)" : demo ? "Ollama" : "Ollama (this machine)"}</strong><small><span className="mono">{p.model}</span>: {p.detail}</small></span>
      <Badge value={p.available && p.permitted ? "verified" : "low"} label={!p.permitted ? "Not permitted" : p.available ? "Ready" : "Unavailable"} />
    </div>
  );
}

export default function Settings() {
  const stored = useLoad<Policy>("/settings");
  const providers = useLoad<Providers>("/providers");
  const analytics = useLoad<Analytics>("/analytics");
  const [policy, setPolicy] = useState<Policy>();
  const [theme, setTheme] = useTheme();
  const toast = useToast();
  useEffect(() => { if (stored.data) setPolicy(stored.data); }, [stored.data]);
  if (stored.error) return <Problem message={stored.error} retry={stored.reload} />;
  if (!policy || !stored.data) return <Skeleton />;
  const saved = stored.data;
  const demo = !!analytics.data?.public_demo;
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
      <strong>{label}</strong>
      <input type="checkbox" role="switch" checked={policy[key]} disabled={demo || disabled} onChange={(e) => setPolicy({ ...policy, [key]: e.target.checked })} />
    </label>
  );
  const numeric = (key: "complexity_services" | "ambiguity_margin" | "max_local_prompt_chars", label: string, min: number, max: number, step = 1) => (
    <label className="field">{label}
      <input type="number" min={min} max={max} step={step} required disabled={demo} value={policy[key]} onChange={(e) => setPolicy({ ...policy, [key]: Number(e.target.value) })} />
    </label>
  );
  const a = analytics.data;
  return (
    <>
      <PageHeader title="Settings" />
      <div className="settings">
        <nav aria-label="Settings sections" className="section-nav">
          {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
        </nav>
        <form onSubmit={save} className="stack">
          {providers.error && <Problem message={providers.error} retry={providers.reload} />}
          {demo && <p className="muted">Settings are fixed in the public demo.</p>}
          <DataRoute sends={sends} demo={demo} />
          <Panel id="privacy" title="Privacy and data">{toggle("local_only", "Local only")}</Panel>
          <Panel id="local" title="Local model">
            <div className="stack tight">
              <Provider providers={providers.data} cloud={false} demo={demo} />
              {toggle("use_local_model", "Use the local model")}
              <div className="grid two">{numeric("max_local_prompt_chars", "Largest prompt for the local model", 2000, 200000, 1000)}</div>
            </div>
          </Panel>
          <Panel id="cloud" title="Cloud model">
            <div className="stack tight">
              <Provider providers={providers.data} cloud demo={demo} />
              {toggle("allow_cloud", "Allow cloud analysis", policy.local_only)}
              <div className="grid two">
                {numeric("complexity_services", "Prefer cloud from this many services", 2, 50)}
                {numeric("ambiguity_margin", "Prefer cloud below this hypothesis margin", 0, 10, 0.1)}
              </div>
            </div>
          </Panel>
          {dirty && (
            <div className="save-bar" role="status">
              <span>Unsaved changes</span>
              <button type="button" className="btn" onClick={() => setPolicy(saved)}>Discard</button>
              <button className="btn primary">Save settings</button>
            </div>
          )}
          <Panel id="runtime" title="Runtime status">
            <dl className="fields wide">
              <dt>Retrieval embeddings</dt><dd className="mono">{providers.data?.embedder ?? "Checking"}</dd>
              {providers.data?.providers.map((p) => [
                <dt key={`${p.name}-t`}>{capital(p.name)}</dt>,
                <dd key={`${p.name}-d`}>{p.available ? "Reachable" : "Unavailable"}, {p.permitted ? "permitted" : "not permitted"}</dd>,
              ])}
              <dt>Runbooks indexed</dt><dd>{a ? number(a.runbooks ?? 0) : "Checking"}</dd>
              <dt>Investigations stored</dt><dd>{a ? number(a.investigations ?? 0) : "Checking"}</dd>
            </dl>
          </Panel>
          <Panel id="preferences" title="Preferences">
            <div className="switch">
              <strong>Theme</strong>
              <Segmented<Theme> label="Theme" value={theme} onChange={setTheme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} />
            </div>
          </Panel>
        </form>
      </div>
    </>
  );
}
