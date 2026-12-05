# Architecture

SENTINEL is a modular monolith: one Python process serving a JSON API and the built React app, with SQLite beside it.

## Directory layout

| Path | Responsibility |
|---|---|
| `backend/sentinel/logs/` | Parse logs, group by signature, classify, failure taxonomy |
| `backend/sentinel/correlation.py` | Service relations and cause candidate scoring |
| `backend/sentinel/retrieval/` | Markdown chunking with exact lines, FAISS + BM25 index, step extraction |
| `backend/sentinel/analysis.py` | Runs an investigation and assembles the report |
| `backend/sentinel/evidence.py`, `remediation.py`, `sections.py` | Evidence ids and excerpts, runbook steps, the report's sections |
| `backend/sentinel/model_pass.py` | The optional model pass over the rules' hypotheses |
| `backend/sentinel/ai/` | Redaction, providers, routing, constrained model reasoning |
| `backend/sentinel/verification.py` | Independent checks of a finished report |
| `backend/sentinel/schemas.py` | The report contract |
| `backend/sentinel/storage.py`, `service.py`, `ingest.py` | Persistence, orchestration, upload validation |
| `backend/sentinel/api.py`, `guard.py`, `demo.py` | HTTP routes; request limits, write checks and headers; public demo workspaces |
| `backend/sentinel/analytics.py` | Totals over stored investigations |
| `frontend/src/` | React and TypeScript interface |
| `benchmarks/`, `scripts/` | Synthetic scenarios, their generator, measured results |

## Data flow

upload → validate → parse → group → classify → correlate → retrieve runbooks → extract steps → build report → optional model pass → verify → store → display or export JSON.

## Storage

SQLite through the standard library with parameterised queries. Tables: `collections`, `documents` (runbook text and hash), `embeddings` (cache), `investigations` (report and workflow state), `log_files`, `log_records`, `activity`, `settings`. SQLAlchemy was left out because the queries are few and simple.

## API

| Method and path | Purpose |
|---|---|
| `GET /api/health`, `/api/providers` | Liveness and model availability |
| `GET, PUT /api/settings` | AI data-sharing policy |
| `GET /api/schema/incident-report` | JSON Schema of the report, for webhook consumers |
| `GET /api/collections`, `DELETE /api/collections/{id}` | Runbook collections |
| `GET /api/documents`, `GET, DELETE /api/documents/{id}`, `POST /api/runbooks` | Runbooks |
| `GET /api/scenarios`, `POST /api/scenarios/{name}/investigate` | Bundled samples |
| `POST, GET /api/investigations` | Create (multipart upload) and list |
| `GET, PATCH, DELETE /api/investigations/{id}` | Read, set workflow state, delete |
| `GET /api/investigations/{id}/report.json` | Export the strict report |
| `POST /api/investigations/{id}/verify` | Verify again against current runbooks |
| `GET /api/investigations/{id}/logs`, `/facets` | Paginated log explorer |
| `GET /api/analytics` | Aggregates over stored investigations |

## AI runtime

The rules engine produces a complete report without any model. When a model is allowed:

* **Policy.** Local only by default. Cloud needs `allow_cloud` on and `local_only` off.
* **Routing.** From measurable inputs only: number of services, score gap between hypotheses and prompt size. The reason is recorded in the report.
* **Scope.** Only the root-cause step uses a model. Classification and retrieval are deterministic.
* **Contract.** The model returns ids chosen from the supplied hypotheses, evidence and steps, plus an explanation. Unknown ids and command-like free text cause rejection, and the rules result stands.
* **Privacy.** Credentials and personal data patterns are redacted from every prompt sent to the cloud; the local model receives the text unchanged. Redaction is pattern based and cannot catch everything.

## Verification

The verifier does not trust the report. It checks citation integrity (document, path, section, lines, passage, hash), re-derives each step's description and commands from the passage, resolves every evidence item to an original record, checks that a claimed cause has support, and validates the schema. The result is `verified`, `partially_verified` or `unverified`; rejected items stay visible and are labelled.

## Interface

Inter type, neutral surfaces, one accent, separate light and dark tokens. Colour is reserved for severity and verification state and is always paired with text or shape. The signature view is the signal trace, a per-service timeline drawn in SVG. Layouts adapt at 1060 px and 760 px, `Ctrl+K` opens the command palette, and reduced motion is respected.

## Threat model

| Threat | Mitigation |
|---|---|
| Instructions hidden in logs or runbooks | Data is delimited with random markers; runbook steps addressing the assistant are excluded; a model can only pick ids |
| Invented or altered commands | Commands are sliced from source and re-derived by the verifier; destructive ones are labelled; nothing is executed |
| Hostile uploads | Extension, UTF-8 and binary checks; size, file and record limits; filenames are never used as paths; bounded regular expressions |
| Cross-site requests and DNS rebinding | Origin check on writes, trusted-host list, localhost binding (public demo: same-origin check, listed host suffixes) |
| XSS | React escaping and a Content Security Policy |
| Secret leakage | Keys read from the environment only and never returned by the API |
| Data leaving the machine | Cloud off by default; redaction before sending |
| Request floods | In-memory rate limit, adequate for a single process |
| Visitors of a public demo reading each other's data | One expiring database per browser cookie; settings read-only; storage, concurrency and per-client limits (see [DEPLOYMENT.md](DEPLOYMENT.md)) |

Not covered: other users or processes on the same machine, authentication, and encryption at rest.

## Testing

Unit and end-to-end tests with `pytest`, interface tests with Vitest, and a benchmark that compares reports with line-level labels. Results are measured by `sentinel.benchmark`, never written by hand.

## Repository size

Dependencies, builds, databases, model weights and virtual environments are ignored. Samples are generated by a small script and kept small.

## Risks and next steps

1. Overfitting to the synthetic benchmark. Next: label real, sanitised incidents held out from development.
2. Narrow failure taxonomy. Next: add types only with matching scenarios.
3. Untested live models. Next: run both providers and record accuracy and latency.
4. No authentication. The public demo mode only separates visitors; authentication and durable storage are required before real data is shared with a deployment.
