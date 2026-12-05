export type Level = "debug" | "info" | "warning" | "error" | "critical";
export type Severity = "critical" | "high" | "medium" | "low";
export type Workflow = "open" | "investigating" | "mitigated" | "resolved";
export type Verification = "verified" | "partially_verified" | "unverified";

export interface Citation {
  citation_id: string; document_id: string; source_path: string; section: string; passage: string;
  line_start: number; line_end: number; content_sha256: string;
  verification_status: "verified" | "rejected"; failure_reason: string | null;
}
export interface Step {
  step_id: string; order: number; phase: "diagnose" | "remediate" | "verify"; description: string;
  commands: string[]; risk: "review" | "destructive"; citation: Citation;
}
export interface TimelineEntry {
  timestamp: string | null; service: string; level: Level; title: string;
  role: "initiating" | "symptom" | "related"; group_id: string; occurrences: number; record_ids: string[];
}
export interface Anomaly {
  group_id: string; service: string; level: Level; category: string; sample_message: string; occurrences: number;
  first_seen: string | null; last_seen: string | null; record_ids: string[]; stack_trace: string | null;
}
export interface Evidence {
  evidence_id: string; kind: "log" | "runbook"; record_id: string | null; citation_id: string | null;
  excerpt: string; note: string;
}
export interface Report {
  incident_id: string; incident_title: string; summary: string; severity: Severity;
  status: "root_cause_identified" | "inconclusive";
  affected_services: { name: string; impact: "origin" | "degraded" | "observed"; error_events: number; depends_on: string[] }[];
  timeline: TimelineEntry[]; detected_anomalies: Anomaly[];
  probable_root_cause: null | {
    category: string; service: string; statement: string; explanation: string; explanation_source: "rules" | "model";
    observed_facts: string[]; inferences: string[]; causal_chain: string[]; evidence_ids: string[];
  };
  confidence: { score: number; level: "low" | "medium" | "high" | "none"; factors: string[] };
  supporting_evidence: Evidence[];
  alternative_hypotheses: { statement: string; service: string; score: number; evidence_ids: string[]; why_less_likely: string }[];
  remediation_checklist: Step[];
  citations: Citation[];
  verification_results: { status: Verification; checks: { name: string; passed: boolean; detail: string }[] };
  investigation_limitations: string[];
  noise_statistics: { total_records: number; noise_records: number; info_records: number; signal_records: number; groups: number };
  analysis: { provider: string; model: string | null; routing_reason: string };
}
export interface Investigation {
  id: string; title: string; dataset: string; created_at: string; workflow: Workflow; report: Report;
  metrics: { duration_ms: number; embedder: string; documents: number; chunks: number;
    model_calls: { provider: string; ok: boolean; latency_ms?: number; input_tokens?: number; output_tokens?: number; error?: string }[] };
}
export interface Summary {
  id: string; title: string; dataset: string; created_at: string; workflow: Workflow; severity: Severity;
  outcome: string; verification: Verification; services: string[]; confidence: number; root_category: string | null; duration_ms: number;
}
export interface LogRow {
  record_id: string; file: string; line_start: number; line_end: number; ts: string | null; level: Level;
  service: string; message: string; raw: string; stack: string | null; group_id: string; category: string;
}
export interface Created { id: string; investigation?: Investigation }
// a hosted demo returns the report with the new id, because the server asked next may not have it
const returned = new Map<string, Investigation>(); // memory only: gone on reload, never written to the browser
export const keepReturned = ({ id, investigation }: Created) => { if (investigation) returned.set(id, investigation); };
export const returnedCopy = (id: string) => returned.get(id);
export const dropReturned = (id: string) => returned.delete(id);
export interface LogPage { total: number; offset: number; limit: number; records: LogRow[] }
export interface Facets {
  levels: Record<string, number>; services: Record<string, number>; categories: Record<string, number>;
  histogram: { minute: string; total: number; errors: number; warnings: number }[];
  groups: { group_id: string; service: string; level: Level; message: string; n: number; first_seen: string | null }[];
}
export interface Analytics {
  public_demo?: boolean;
  workspace_reset?: boolean;
  upload_limits?: { files: number; file_bytes: number; request_bytes: number };
  investigations: number; active: number; runbooks: number; median_duration_ms: number;
  severity: Record<string, number>; outcome: Record<string, number>; verification: Record<string, number>;
  root_categories: Record<string, number>; workflow: Record<string, number>;
  services: { name: string; incidents: number }[]; activity_by_day: { day: string; investigations: number }[];
  records: { total_records: number; noise_records: number; signal_records: number };
  recent_activity: { at: string; kind: string; detail: string }[];
}
export interface Doc { id: string; collection_id: string; collection: string; path: string; title: string; lines: number; sha256: string; indexed_at: string }
/** One runbook with its source. Title and length are optional so a reply without them still renders. */
export interface DocDetail extends Omit<Doc, "title" | "lines"> { title?: string; lines?: number; content: string }
export interface Collection { id: string; name: string; documents: number }
export interface Scenario { name: string; title: string; logs: number; runbooks: number }
export interface Policy {
  use_local_model: boolean; local_only: boolean; allow_cloud: boolean;
  complexity_services: number; ambiguity_margin: number; max_local_prompt_chars: number;
}
export interface Providers {
  embedder: string;
  providers: { name: string; model: string; cloud: boolean; available: boolean; detail: string; permitted: boolean }[];
}

function message(status: number, body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((d) => `${d.loc?.at(-1)}: ${d.msg}`).join(". ");
  // a hosting platform can refuse a body before the app sees it, with a reply that carries no detail
  if (status === 413) return "The upload is too large for this server.";
  return `The request failed (${status}).`;
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  const json = options.body !== undefined && !(options.body instanceof FormData);
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? "GET",
      signal: options.signal,
      headers: json ? { "Content-Type": "application/json" } : undefined,
      body: json ? JSON.stringify(options.body) : (options.body as FormData | undefined),
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new Error("Can't reach the SENTINEL server. Check that it is running.");
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(message(response.status, body));
  return body as T;
}

/** Multipart upload with progress; fetch cannot report upload progress. */
export function upload<T>(path: string, form: FormData, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api${path}`);
    request.responseType = "json";
    request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    request.onload = () =>
      request.status < 300 ? resolve(request.response as T) : reject(new Error(message(request.status, request.response)));
    request.onerror = () => reject(new Error("The upload was interrupted. Check that the server is running."));
    request.send(form);
  });
}
